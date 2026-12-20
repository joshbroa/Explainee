/**
 * Main-thread bridge to the dedicated Kokoro-82M Web Worker.
 * Keeps UI rendering 100% fluid (zero freezing) while caching every synthesized
 * sentence WAV blob URL in memory for instant replays.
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

type WorkerOutMessage =
  | {
      type: 'progress';
      status: KokoroLoadProgress['status'];
      percent: number;
      message: string;
    }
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
    resolve: (url: string) => void;
    reject: (err: Error) => void;
  }
>();

const audioBlobCache = new Map<string, string>();
const inFlightByKey = new Map<string, Promise<string>>();

let currentProgress: KokoroLoadProgress = {
  status: 'idle',
  percent: 0,
  message: 'Built-in Kokoro-82M ready (runs in background worker — zero UI freeze)',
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

      if (msg.type === 'generated') {
        const blob = new Blob([msg.buffer], { type: msg.mimeType || 'audio/wav' });
        const url = URL.createObjectURL(blob);
        audioBlobCache.set(pending.cacheKey, url);
        pending.resolve(url);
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

export async function ensureKokoroReady(): Promise<void> {
  await getWorker();
}

export function cancelPendingKokoroJobs(): void {
  if (worker) {
    worker.postMessage({ type: 'cancel_pending' });
  }
}

export async function synthesizeKokoroAudioUrl(
  text: string,
  voiceId: string,
  speed: number,
): Promise<string> {
  const safeVoice = KOKORO_VOICES.some((v) => v.id === voiceId)
    ? voiceId
    : 'af_bella';
  const clampedSpeed = Math.max(0.75, Math.min(2.0, speed || 1.0));
  const cleanText = text.trim();
  const cacheKey = `${safeVoice}|${clampedSpeed.toFixed(2)}|${cleanText}`;

  const cached = audioBlobCache.get(cacheKey);
  if (cached) return cached;

  const existingPromise = inFlightByKey.get(cacheKey);
  if (existingPromise) return existingPromise;

  const jobPromise = (async () => {
    const w = await getWorker();
    return new Promise<string>((resolve, reject) => {
      const reqId = nextReqId++;
      pendingRequests.set(reqId, { cacheKey, resolve, reject });
      w.postMessage({
        type: 'generate',
        reqId,
        text: cleanText,
        voiceId: safeVoice,
        speed: clampedSpeed,
      });
    });
  })();

  inFlightByKey.set(cacheKey, jobPromise);
  return jobPromise;
}

/** Fire-and-forget background pre-synthesis (e.g. next sentence or next slide) */
export function prewarmKokoroChunk(
  text: string,
  voiceId: string,
  speed: number,
): void {
  if (!text.trim()) return;
  void synthesizeKokoroAudioUrl(text, voiceId, speed).catch(() => {
    // Silent background prewarm
  });
}
