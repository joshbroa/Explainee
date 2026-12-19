/**
 * Built-In Zero-Setup Kokoro-82M Neural TTS Engine (via kokoro-js / ONNX Runtime Web).
 * Uses universal WASM q8 quantized weights (~86 MB downloaded once & cached in CacheStorage).
 * Note: WebGPU is intentionally avoided for q8 because onnx-community/Kokoro-82M-v1.0-ONNX q8
 * only executes reliably on WASM; using WebGPU with q8 throws on NVIDIA/desktop GPUs.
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

let kokoroInstance: KokoroInstance | null = null;
let loadingPromise: Promise<KokoroInstance> | null = null;
let currentProgress: KokoroLoadProgress = {
  status: 'idle',
  percent: 0,
  message: 'Built-in Kokoro-82M ready (~86 MB downloaded once & cached locally on first playback)',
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

export async function ensureKokoroReady(): Promise<KokoroInstance> {
  if (kokoroInstance) return kokoroInstance;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    emitProgress({
      status: 'loading',
      percent: 5,
      message: 'Loading built-in Kokoro-82M neural engine (WASM q8)...',
    });

    try {
      // Configure HuggingFace Transformers runtime for desktop webview / browser
      const transformers = await import('@huggingface/transformers');
      if (transformers?.env) {
        transformers.env.allowLocalModels = false;
        transformers.env.useBrowserCache = true;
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
        message: 'Built-in Kokoro-82M neural voice engine ready (cached locally)',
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
      message: 'Built-in Kokoro-82M neural voice engine ready (cached locally)',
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
