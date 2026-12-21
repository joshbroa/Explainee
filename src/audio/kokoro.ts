/**
 * Native Rust Kokoro-82M TTS bridge (multi-threaded ONNX Runtime + pure-Rust G2P
 * running inside src-tauri/src/native_tts.rs with permanent disk WAV caching).
 *
 * Eliminates all WebView2 WASM/WebGPU fragility while caching decoded WAV buffers
 * in memory for 0ms instant replays and gapless beat-to-beat pre-buffering.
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

export function subscribeKokoroProgress(
  listener: (p: KokoroLoadProgress) => void,
): () => void {
  listeners.add(listener);
  listener(currentProgress);
  return () => {
    listeners.delete(listener);
  };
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
  // Native Rust backend caches synthesized WAVs permanently on disk, so let in-flight
  // synthesis finish cleanly and warm the disk cache for future replays.
}

export function cancelPendingKokoroJobs(): void {
  // No-op: native Rust calls complete cleanly without risking worker epoch cancellation races.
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
      inFlightByKey.delete(cacheKey);
    }
  })();

  inFlightByKey.set(cacheKey, jobPromise);
  return jobPromise;
}

/** Fire-and-forget background pre-synthesis into Rust disk cache & memory */
export function prewarmKokoroChunk(
  text: string,
  voiceId: string,
  speed: number,
): void {
  if (!isTauriRuntime() || !text.trim()) return;
  void synthesizeKokoroChunk(text, voiceId, speed, 'low').catch(() => {
    // Silent background prewarm
  });
}
