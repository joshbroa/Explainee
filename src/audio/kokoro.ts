/**
 * Main-thread bridge to the dedicated Kokoro-82M Web Worker.
 * - Caches silence-trimmed Float32 PCM buffers directly in memory for instant,
 *   zero-decode, gapless Web Audio scheduling.
 * - Uses priority queuing + in-flight promotion so background prewarms NEVER
 *   get killed on beat transitions — if a prewarmed beat is already running,
 *   active playback seamlessly promotes & awaits it!
 */

import { ensureKokoroProxy } from '../lib/tauri';

export interface KokoroVoiceOption {
  id: string;
  label: string;
  accent: string;
  note: string;
}

export const KOKORO_VOICES: KokoroVoiceOption[] = [
  { id: 'af_bella', label: 'Bella (US)', accent: 'US', note: 'Warm, expressive studio narration' },
  { id: 'af_heart', label: 'Heart (US)', accent: 'US', note: 'Natural, conversational clarity' },
  { id: 'bf_emma', label: 'Emma (UK)', accent: 'UK', note: 'Crisp British academic tone' },
  { id: 'bm_george', label: 'George (UK)', accent: 'UK', note: 'Measured British lecturer' },
  { id: 'am_michael', label: 'Michael (US)', accent: 'US', note: 'Clear, steady explainer' },
  { id: 'bf_isabella', label: 'Isabella (UK)', accent: 'UK', note: 'Calm Socratic coaching voice' },
  { id: 'bm_lewis', label: 'Lewis (UK)', accent: 'UK', note: 'Deep analytical narrator' },
  { id: 'af_sky', label: 'Sky (US)', accent: 'US', note: 'Light, upbeat walkthrough voice' },
];

export interface KokoroLoadProgress {
  status: 'idle' | 'loading' | 'synthesizing' | 'ready' | 'error';
  percent: number;
  message: string;
}

export interface KokoroAudioChunk {
  pcm?: Float32Array;
  sampleRate?: number;
  wavBuffer?: ArrayBuffer;
  mimeType?: string;
}

type WorkerOutMessage =
  | {
      type: 'progress';
      status: KokoroLoadProgress['status'];
      percent: number;
      message: string;
    }
  | { type: 'generated_pcm'; reqId: number; pcm: ArrayBuffer; sampleRate: number }
  | { type: 'generated'; reqId: number; buffer: ArrayBuffer; mimeType: string }
  | { type: 'cancelled'; reqId: number }
  | { type: 'error'; reqId: number; message: string };

let worker: Worker | null = null;
let workerInitPromise: Promise<Worker> | null = null;
let nextReqId = 1;

const pendingRequests = new Map<
  number,
  {
    cacheKey: string;
    resolve: (chunk: KokoroAudioChunk) => void;
    reject: (err: Error) => void;
  }
>();

const audioChunkCache = new Map<string, KokoroAudioChunk>();
const inFlightByKey = new Map<
  string,
  { reqId: number; promise: Promise<KokoroAudioChunk> }
>();

let currentProgress: KokoroLoadProgress = {
  status: 'idle',
  percent: 0,
  message: 'Built-in Kokoro-82M ready (runs in background worker)',
};

const listeners = new Set<(p: KokoroLoadProgress) => void>();

function emitProgress(next: KokoroLoadProgress): void {
  currentProgress = next;
  listeners.forEach((fn) => fn(next));
}

export function getKokoroProgress(): KokoroLoadProgress {
  return currentProgress;
}

export function subscribeKokoroProgress(
  listener: (p: KokoroLoadProgress) => void,
): () => void {
  listeners.add(listener);
  listener(currentProgress);
  return () => {
    listeners.delete(listener);
  };
}

async function getWorker(): Promise<Worker> {
  if (worker) return worker;
  if (workerInitPromise) return workerInitPromise;

  workerInitPromise = (async () => {
    const proxyBase = await ensureKokoroProxy();
    const w = new Worker(new URL('./kokoro.worker.ts', import.meta.url), {
      type: 'module',
    });

    w.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'progress') {
        emitProgress({
          status: msg.status,
          percent: msg.percent,
          message: msg.message,
        });
        return;
      }

      const pending = pendingRequests.get(msg.reqId);
      if (!pending) return;
      pendingRequests.delete(msg.reqId);
      inFlightByKey.delete(pending.cacheKey);

      if (msg.type === 'generated_pcm') {
        const chunk: KokoroAudioChunk = {
          pcm: new Float32Array(msg.pcm),
          sampleRate: msg.sampleRate || 24000,
        };
        audioChunkCache.set(pending.cacheKey, chunk);
        pending.resolve(chunk);
      } else if (msg.type === 'generated') {
        const chunk: KokoroAudioChunk = {
          wavBuffer: msg.buffer,
          mimeType: msg.mimeType || 'audio/wav',
        };
        audioChunkCache.set(pending.cacheKey, chunk);
        pending.resolve(chunk);
      } else if (msg.type === 'cancelled') {
        pending.reject(new Error('KOKORO_CANCELLED'));
      } else if (msg.type === 'error') {
        emitProgress({
          status: 'error',
          percent: 0,
          message: `Kokoro-82M error: ${msg.message}`,
        });
        pending.reject(new Error(msg.message));
      }
    };

    w.onerror = (ev) => {
      const message = ev.message || 'Kokoro worker crashed';
      emitProgress({ status: 'error', percent: 0, message });
      pendingRequests.forEach((p) => {
        inFlightByKey.delete(p.cacheKey);
        p.reject(new Error(message));
      });
      pendingRequests.clear();
      worker = null;
      workerInitPromise = null;
    };

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    w.postMessage({ type: 'init', proxyBase, origin });
    worker = w;
    return w;
  })();

  return workerInitPromise;
}

/** Eagerly spins up the worker and loads Kokoro-82M into GPU/RAM ahead of time */
export async function ensureKokoroReady(): Promise<void> {
  await getWorker();
}

/** Cancels queued low-priority prewarms (e.g., when changing voice/speed or leaving a lesson) */
export function cancelLowPriorityKokoroJobs(): void {
  if (worker) {
    worker.postMessage({ type: 'cancel_low_priority' });
  }
}

/** Hard-cancels all pending synthesis jobs (only for explicit voice/speed reset) */
export function cancelPendingKokoroJobs(): void {
  if (worker) {
    worker.postMessage({ type: 'cancel_all' });
  }
}

export async function synthesizeKokoroChunk(
  text: string,
  voiceId: string,
  speed: number,
  priority: 'high' | 'low' = 'high',
): Promise<KokoroAudioChunk> {
  const safeVoice = KOKORO_VOICES.some((v) => v.id === voiceId)
    ? voiceId
    : 'af_bella';
  const clampedSpeed = Math.max(0.75, Math.min(2.0, speed || 1.0));
  const cleanText = text.trim();
  const cacheKey = `${safeVoice}|${clampedSpeed.toFixed(2)}|${cleanText}`;

  const cached = audioChunkCache.get(cacheKey);
  if (cached) return cached;

  const existing = inFlightByKey.get(cacheKey);
  if (existing) {
    if (priority === 'high' && worker) {
      worker.postMessage({ type: 'promote', reqId: existing.reqId });
    }
    return existing.promise;
  }

  const reqId = nextReqId++;
  const jobPromise = (async () => {
    const w = await getWorker();
    return new Promise<KokoroAudioChunk>((resolve, reject) => {
      pendingRequests.set(reqId, { cacheKey, resolve, reject });
      w.postMessage({
        type: 'generate',
        reqId,
        text: cleanText,
        voiceId: safeVoice,
        speed: clampedSpeed,
        priority,
      });
    });
  })();

  inFlightByKey.set(cacheKey, { reqId, promise: jobPromise });
  return jobPromise;
}

/** Fire-and-forget low-priority background pre-synthesis (never blocks active speech!) */
export function prewarmKokoroChunk(
  text: string,
  voiceId: string,
  speed: number,
): void {
  if (!text.trim()) return;
  void synthesizeKokoroChunk(text, voiceId, speed, 'low').catch(() => {
    // Silent background prewarm
  });
}
