/**
 * Native Rust Kokoro-82M TTS bridge (multi-threaded ONNX Runtime + pure-Rust G2P
 * running inside src-tauri/src/native_tts.rs with permanent disk WAV caching).
 *
 * - Tracks rolling real synthesis throughput (ms/char) to power accurate per-paragraph
 *   generation progress bars and ETA countdowns.
 * - Runs background prewarms strictly sequentially and yields immediately whenever
 *   a high-priority active beat needs the Rust ONNX session.
 */

import { isTauriRuntime, synthesizeTtsAudio, warmUpNativeTts } from '../lib/tauri';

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

const audioChunkCache = new Map<string, KokoroAudioChunk>();
const inFlightByKey = new Map<string, Promise<KokoroAudioChunk>>();

let warmUpPromise: Promise<void> | null = null;
let nativeReady = false;

// Adaptive rolling synthesis speed estimate (updated from real Rust synthesis timings)
let rollingMsPerChar = 24;
let activeHighPriorityCount = 0;

interface PrewarmItem {
  text: string;
  voiceId: string;
  speed: number;
  cacheKey: string;
}

const prewarmQueue: PrewarmItem[] = [];
let drainingPrewarm = false;

let currentProgress: KokoroLoadProgress = {
  status: 'idle',
  percent: 0,
  message: 'Native Rust Kokoro-82M neural engine (multi-threaded ONNX Runtime)',
};

const listeners = new Set<(p: KokoroLoadProgress) => void>();

function emitProgress(next: KokoroLoadProgress): void {
  currentProgress = next;
  listeners.forEach((fn) => fn(next));
}

export function getKokoroProgress(): KokoroLoadProgress {
  return currentProgress;
}

export function isKokoroEngineLoaded(): boolean {
  return nativeReady;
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

function makeCacheKey(text: string, voiceId: string, speed: number): string {
  const safeVoice = KOKORO_VOICES.some((v) => v.id === voiceId) ? voiceId : 'af_bella';
  const clampedSpeed = Math.max(0.75, Math.min(2.0, speed || 1.0));
  return `${safeVoice}|${clampedSpeed.toFixed(2)}|${text.trim()}`;
}

export function isKokoroChunkCached(text: string, voiceId: string, speed: number): boolean {
  return audioChunkCache.has(makeCacheKey(text, voiceId, speed));
}

/**
 * Estimates synthesis duration in ms for a given narration paragraph based on
 * whether the chunk is cached, whether the ONNX model is warm, and rolling throughput.
 */
export function estimateKokoroSynthesisMs(
  text: string,
  voiceId: string,
  speed: number,
): number {
  if (isKokoroChunkCached(text, voiceId, speed)) return 0;
  const charLen = Math.max(20, text.trim().length);
  const synthMs = Math.max(550, Math.round(charLen * rollingMsPerChar));
  return nativeReady ? synthMs : synthMs + 3200;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/** Eagerly downloads (once) and loads the Native Rust Kokoro-82M ONNX model into RAM */
export async function ensureKokoroReady(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  if (nativeReady) return;
  if (warmUpPromise) return warmUpPromise;

  warmUpPromise = (async () => {
    emitProgress({
      status: 'loading',
      percent: 25,
      message: 'Initializing native Rust Kokoro-82M ONNX engine...',
    });
    try {
      const msg = await warmUpNativeTts();
      nativeReady = true;
      emitProgress({
        status: 'ready',
        percent: 100,
        message: msg || 'Native Rust Kokoro-82M ready (multi-threaded ONNX)',
      });
    } catch (err) {
      warmUpPromise = null;
      const msg = err instanceof Error ? err.message : String(err);
      emitProgress({
        status: 'error',
        percent: 0,
        message: `Native Kokoro error: ${msg}`,
      });
      throw err;
    }
  })();

  return warmUpPromise;
}

export function cancelLowPriorityKokoroJobs(): void {
  prewarmQueue.length = 0;
}

export function cancelPendingKokoroJobs(): void {
  prewarmQueue.length = 0;
}

async function drainPrewarmQueue(): Promise<void> {
  if (drainingPrewarm) return;
  drainingPrewarm = true;

  try {
    while (prewarmQueue.length > 0) {
      // Yield immediately if an active high-priority beat is currently waiting on Rust ONNX
      if (activeHighPriorityCount > 0) {
        await new Promise((r) => window.setTimeout(r, 150));
        continue;
      }

      const item = prewarmQueue.shift()!;
      if (audioChunkCache.has(item.cacheKey) || inFlightByKey.has(item.cacheKey)) {
        continue;
      }

      try {
        await synthesizeKokoroChunk(item.text, item.voiceId, item.speed, 'low');
      } catch {
        // Silent background prewarm
      }
    }
  } finally {
    drainingPrewarm = false;
  }
}

export async function synthesizeKokoroChunk(
  text: string,
  voiceId: string,
  speed: number,
  priority: 'high' | 'low' = 'high',
): Promise<KokoroAudioChunk> {
  if (!isTauriRuntime()) {
    throw new Error('NATIVE_RUST_TTS_UNAVAILABLE_IN_BROWSER_PREVIEW');
  }

  const safeVoice = KOKORO_VOICES.some((v) => v.id === voiceId)
    ? voiceId
    : 'af_bella';
  const clampedSpeed = Math.max(0.75, Math.min(2.0, speed || 1.0));
  const cleanText = text.trim();
  const cacheKey = `${safeVoice}|${clampedSpeed.toFixed(2)}|${cleanText}`;

  const cached = audioChunkCache.get(cacheKey);
  if (cached) return cached;

  const existing = inFlightByKey.get(cacheKey);
  if (existing) return existing;

  const wasWarmBeforeCall = nativeReady;
  const startedAt = performance.now();
  if (priority === 'high') activeHighPriorityCount += 1;

  const jobPromise = (async () => {
    if (priority === 'high') {
      emitProgress({
        status: nativeReady ? 'synthesizing' : 'loading',
        percent: nativeReady ? 100 : 40,
        message: nativeReady
          ? `Synthesizing (${safeVoice})...`
          : 'Loading native Rust Kokoro-82M ONNX model...',
      });
    }

    try {
      const res = await synthesizeTtsAudio({
        text: cleanText,
        provider: 'builtin_kokoro',
        voiceId: safeVoice,
        speed: clampedSpeed,
      });

      if (!res.audioBase64) {
        throw new Error('Native Rust Kokoro returned empty audio payload');
      }

      const elapsedMs = performance.now() - startedAt;
      // Update rolling throughput ONLY on real synthesis runs (ignore <120ms disk-cache hits and cold model loads)
      if (wasWarmBeforeCall && elapsedMs > 180 && cleanText.length >= 15) {
        const sampleMsPerChar = Math.max(4, Math.min(90, elapsedMs / cleanText.length));
        rollingMsPerChar = rollingMsPerChar * 0.65 + sampleMsPerChar * 0.35;
      }

      const wavBuffer = base64ToArrayBuffer(res.audioBase64);
      const chunk: KokoroAudioChunk = {
        wavBuffer,
        mimeType: res.mimeType || 'audio/wav',
      };
      audioChunkCache.set(cacheKey, chunk);
      nativeReady = true;

      if (priority === 'high') {
        emitProgress({
          status: 'ready',
          percent: 100,
          message: 'Native Rust Kokoro-82M ready (multi-threaded ONNX)',
        });
      }

      return chunk;
    } catch (err) {
      if (priority === 'high') {
        const msg = err instanceof Error ? err.message : String(err);
        emitProgress({
          status: 'error',
          percent: 0,
          message: `Native Kokoro error: ${msg}`,
        });
      }
      throw err;
    } finally {
      if (priority === 'high') {
        activeHighPriorityCount = Math.max(0, activeHighPriorityCount - 1);
      }
      inFlightByKey.delete(cacheKey);
    }
  })();

  inFlightByKey.set(cacheKey, jobPromise);
  return jobPromise;
}

/** Queues background pre-synthesis strictly sequentially so it never blocks active beats */
export function prewarmKokoroChunk(
  text: string,
  voiceId: string,
  speed: number,
): void {
  if (!isTauriRuntime() || !text.trim()) return;
  const cacheKey = makeCacheKey(text, voiceId, speed);
  if (
    audioChunkCache.has(cacheKey) ||
    inFlightByKey.has(cacheKey) ||
    prewarmQueue.some((q) => q.cacheKey === cacheKey)
  ) {
    return;
  }
  prewarmQueue.push({ text: text.trim(), voiceId, speed, cacheKey });
  void drainPrewarmQueue();
}
