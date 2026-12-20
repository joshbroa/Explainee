/**
 * Built-In Zero-Setup Kokoro-82M Neural TTS Engine (via kokoro-js / ONNX Runtime Web).
 * - Serves ONNX Runtime Web WASM binaries locally from `/ort/` (no external CDN dependency).
 * - In Tauri desktop mode, routes HuggingFace model & voice `.bin` downloads through
 *   Explainee's local Rust disk-cached proxy (`127.0.0.1`) so WebView2 never hits CORS,
 *   redirect, or CacheStorage quota failures, and persists weights permanently in app data.
 * - Uses single-threaded WASM `q8` quantized weights for universal reliability across GPUs/CPUs.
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

type KokoroInstance = {
  generate: (
    text: string,
    options?: { voice?: string; speed?: number },
  ) => Promise<{ toBlob: () => Blob }>;
};

const HF_KOKORO_PREFIX = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/';

let kokoroInstance: KokoroInstance | null = null;
let loadingPromise: Promise<KokoroInstance> | null = null;
let activeProxyBase: string | null = null;
let fetchPatchedForProxy = false;

let currentProgress: KokoroLoadProgress = {
  status: 'idle',
  percent: 0,
  message: 'Built-in Kokoro-82M ready (~86 MB downloaded once & cached to local disk on first playback)',
};

const listeners = new Set<(p: KokoroLoadProgress) => void>();
const audioBlobCache = new Map<string, string>();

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

/**
 * Rewrites ONLY Kokoro-82M HuggingFace URLs (such as kokoro-js's hardcoded voice `.bin` fetch)
 * to route through our local Rust disk-cached proxy when running inside Tauri desktop.
 */
function installScopedKokoroFetchProxy(proxyBase: string): void {
  activeProxyBase = proxyBase;
  if (fetchPatchedForProxy || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;

    if (activeProxyBase && rawUrl.startsWith(HF_KOKORO_PREFIX)) {
      const rewritten = `${activeProxyBase}/hf/${rawUrl.slice('https://huggingface.co/'.length)}`;
      if (typeof input === 'string' || input instanceof URL) {
        return originalFetch(rewritten, init);
      }
      return originalFetch(new Request(rewritten, input), init);
    }
    return originalFetch(input, init);
  };
  fetchPatchedForProxy = true;
}

export async function ensureKokoroReady(): Promise<KokoroInstance> {
  if (kokoroInstance) return kokoroInstance;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    emitProgress({
      status: 'loading',
      percent: 5,
      message: 'Starting local Kokoro-82M cache & loading neural engine (WASM q8)...',
    });

    try {
      const proxyBase = await ensureKokoroProxy();
      if (proxyBase) {
        installScopedKokoroFetchProxy(proxyBase);
      }

      // Configure HuggingFace Transformers runtime for desktop WebView2 / browser
      const transformers = await import('@huggingface/transformers');
      if (transformers?.env) {
        transformers.env.allowLocalModels = false;
        transformers.env.allowRemoteModels = true;

        // Point ONNX Runtime Web WASM binaries strictly to local `/ort/` (never external jsDelivr CDN)
        const onnxWasm = transformers.env.backends?.onnx?.wasm;
        if (onnxWasm && typeof window !== 'undefined') {
          onnxWasm.wasmPaths = new URL('/ort/', window.location.origin).href;
          onnxWasm.numThreads = 1;
        }

        if (proxyBase) {
          // Route model downloads through Rust disk cache & disable browser CacheStorage quota limits
          transformers.env.remoteHost = `${proxyBase}/hf/`;
          transformers.env.useBrowserCache = false;
        } else {
          transformers.env.useBrowserCache = typeof caches !== 'undefined';
        }
      }

      const { KokoroTTS } = await import('kokoro-js');

      const instance = (await KokoroTTS.from_pretrained(
        'onnx-community/Kokoro-82M-v1.0-ONNX',
        {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: (info: unknown) => {
            const p = info as {
              status?: string;
              progress?: number;
              file?: string;
            };
            if (typeof p?.progress === 'number') {
              const pct = Math.max(5, Math.min(99, Math.round(p.progress)));
              emitProgress({
                status: 'loading',
                percent: pct,
                message: `Caching Kokoro-82M (${pct}%)${p.file ? ` · ${p.file}` : ''}`,
              });
            }
          },
        },
      )) as unknown as KokoroInstance;

      kokoroInstance = instance;
      emitProgress({
        status: 'ready',
        percent: 100,
        message: 'Built-in Kokoro-82M neural voice engine ready (cached on local disk)',
      });
      return instance;
    } catch (err) {
      loadingPromise = null;
      const msg = err instanceof Error ? err.message : String(err);
      emitProgress({
        status: 'error',
        percent: 0,
        message: `Kokoro-82M load error: ${msg}`,
      });
      throw err;
    }
  })();

  return loadingPromise;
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
  const key = `${safeVoice}|${clampedSpeed.toFixed(2)}|${text.trim()}`;

  const cached = audioBlobCache.get(key);
  if (cached) return cached;

  const tts = await ensureKokoroReady();
  emitProgress({
    status: 'synthesizing',
    percent: 100,
    message: `Synthesizing Kokoro-82M (${safeVoice})...`,
  });

  try {
    const audio = await tts.generate(text.trim(), {
      voice: safeVoice,
      speed: clampedSpeed,
    });
    const blob = audio.toBlob();
    const objectUrl = URL.createObjectURL(blob);
    audioBlobCache.set(key, objectUrl);
    emitProgress({
      status: 'ready',
      percent: 100,
      message: 'Built-in Kokoro-82M neural voice engine ready (cached on local disk)',
    });
    return objectUrl;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emitProgress({
      status: 'error',
      percent: 0,
      message: `Kokoro-82M synthesis error: ${msg}`,
    });
    throw err;
  }
}
