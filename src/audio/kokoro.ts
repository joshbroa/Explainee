/**
 * Built-In Zero-Setup Kokoro-82M Neural TTS Engine (via kokoro-js / ONNX Runtime Web).
 * Runs natively inside Explainee (WebGPU when available, WASM fallback) with zero external servers.
 * Quantized q8 ONNX weights (~86 MB) are downloaded and cached persistently in browser/webview CacheStorage on first use.
 */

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
  status: 'idle' | 'loading' | 'ready' | 'error';
  percent: number;
  message: string;
}

type KokoroInstance = {
  generate: (
    text: string,
    options?: { voice?: string; speed?: number },
  ) => Promise<{ toBlob: () => Blob }>;
};

let kokoroInstance: KokoroInstance | null = null;
let loadingPromise: Promise<KokoroInstance> | null = null;
let currentProgress: KokoroLoadProgress = {
  status: 'idle',
  percent: 0,
  message: 'Built-in Kokoro-82M ready to initialize on first playback (~86 MB cached locally)',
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

async function detectDevice(): Promise<'webgpu' | 'wasm'> {
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    // Fall back to WASM cleanly
  }
  return 'wasm';
}

export async function ensureKokoroReady(): Promise<KokoroInstance> {
  if (kokoroInstance) return kokoroInstance;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    emitProgress({
      status: 'loading',
      percent: 5,
      message: 'Initializing built-in Kokoro-82M neural engine...',
    });

    try {
      const device = await detectDevice();
      const { KokoroTTS } = await import('kokoro-js');

      const instance = (await KokoroTTS.from_pretrained(
        'onnx-community/Kokoro-82M-v1.0-ONNX',
        {
          dtype: 'q8',
          device,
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
        message: `Built-in Kokoro-82M ready (${device.toUpperCase()})`,
      });
      return instance;
    } catch (err) {
      loadingPromise = null;
      const msg = err instanceof Error ? err.message : String(err);
      emitProgress({
        status: 'error',
        percent: 0,
        message: `Kokoro-82M unavailable: ${msg}`,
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
  const audio = await tts.generate(text.trim(), {
    voice: safeVoice,
    speed: clampedSpeed,
  });
  const blob = audio.toBlob();
  const objectUrl = URL.createObjectURL(blob);
  audioBlobCache.set(key, objectUrl);
  return objectUrl;
}
