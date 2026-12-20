/**
 * Dedicated ES Module Web Worker for Built-In Kokoro-82M Neural TTS.
 * Runs ALL model loading, phonemization, and ONNX WASM inference strictly off the
 * main UI thread so Explainee stays 100% responsive at 60 FPS during voice synthesis.
 */

type WorkerInMessage =
  | { type: 'init'; proxyBase: string | null; origin: string }
  | {
      type: 'generate';
      reqId: number;
      text: string;
      voiceId: string;
      speed: number;
    }
  | { type: 'cancel_pending' };

type KokoroInstance = {
  generate: (
    text: string,
    options?: { voice?: string; speed?: number },
  ) => Promise<{ toBlob: () => Blob }>;
};

const HF_KOKORO_PREFIX = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/';

let activeProxyBase: string | null = null;
let activeOrigin = '';
let fetchPatched = false;
let kokoroInstance: KokoroInstance | null = null;
let initPromise: Promise<KokoroInstance> | null = null;

interface QueuedJob {
  reqId: number;
  text: string;
  voiceId: string;
  speed: number;
}

const jobQueue: QueuedJob[] = [];
let processingQueue = false;
let generationEpoch = 0;

function post(msg: unknown, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    (self as unknown as Worker).postMessage(msg, transfer);
  } else {
    (self as unknown as Worker).postMessage(msg);
  }
}

function installScopedFetchProxy(proxyBase: string) {
  activeProxyBase = proxyBase;
  if (fetchPatched || typeof self.fetch !== 'function') return;
  const originalFetch = self.fetch.bind(self);
  self.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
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
  fetchPatched = true;
}

async function ensureModelLoaded(
  proxyBase: string | null,
  origin: string,
): Promise<KokoroInstance> {
  if (proxyBase) installScopedFetchProxy(proxyBase);
  if (origin) activeOrigin = origin;

  if (kokoroInstance) return kokoroInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    post({
      type: 'progress',
      status: 'loading',
      percent: 5,
      message: 'Loading built-in Kokoro-82M neural engine in background worker...',
    });

    try {
      const transformers = await import('@huggingface/transformers');
      if (transformers?.env) {
        transformers.env.allowLocalModels = false;
        transformers.env.allowRemoteModels = true;

        const onnxWasm = transformers.env.backends?.onnx?.wasm;
        if (onnxWasm && activeOrigin) {
          onnxWasm.wasmPaths = `${activeOrigin}/ort/`;
          onnxWasm.numThreads = 1;
        }

        if (activeProxyBase) {
          transformers.env.remoteHost = `${activeProxyBase}/hf/`;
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
            const p = info as { progress?: number; file?: string };
            if (typeof p?.progress === 'number') {
              const pct = Math.max(5, Math.min(99, Math.round(p.progress)));
              post({
                type: 'progress',
                status: 'loading',
                percent: pct,
                message: `Caching Kokoro-82M (${pct}%)${p.file ? ` · ${p.file}` : ''}`,
              });
            }
          },
        },
      )) as unknown as KokoroInstance;

      kokoroInstance = instance;
      post({
        type: 'progress',
        status: 'ready',
        percent: 100,
        message: 'Built-in Kokoro-82M neural voice engine ready (background worker)',
      });
      return instance;
    } catch (err) {
      initPromise = null;
      const msg = err instanceof Error ? err.message : String(err);
      post({
        type: 'progress',
        status: 'error',
        percent: 0,
        message: `Kokoro-82M load error: ${msg}`,
      });
      throw err;
    }
  })();

  return initPromise;
}

async function drainQueue() {
  if (processingQueue) return;
  processingQueue = true;

  try {
    while (jobQueue.length > 0) {
      const job = jobQueue.shift()!;
      const myEpoch = generationEpoch;

      try {
        const tts = await ensureModelLoaded(activeProxyBase, activeOrigin);
        if (myEpoch !== generationEpoch) {
          post({ type: 'cancelled', reqId: job.reqId });
          continue;
        }

        post({
          type: 'progress',
          status: 'synthesizing',
          percent: 100,
          message: `Synthesizing Kokoro-82M (${job.voiceId})...`,
        });

        const audio = await tts.generate(job.text, {
          voice: job.voiceId,
          speed: job.speed,
        });

        if (myEpoch !== generationEpoch) {
          post({ type: 'cancelled', reqId: job.reqId });
          continue;
        }

        const blob = audio.toBlob();
        const buffer = await blob.arrayBuffer();
        post(
          {
            type: 'generated',
            reqId: job.reqId,
            buffer,
            mimeType: blob.type || 'audio/wav',
          },
          [buffer],
        );

        if (jobQueue.length === 0) {
          post({
            type: 'progress',
            status: 'ready',
            percent: 100,
            message: 'Built-in Kokoro-82M neural voice engine ready (background worker)',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        post({
          type: 'error',
          reqId: job.reqId,
          message: msg,
        });
      }
    }
  } finally {
    processingQueue = false;
  }
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'init') {
    void ensureModelLoaded(data.proxyBase, data.origin).catch(() => {});
    return;
  }

  if (data.type === 'cancel_pending') {
    generationEpoch += 1;
    while (jobQueue.length > 0) {
      const dropped = jobQueue.shift()!;
      post({ type: 'cancelled', reqId: dropped.reqId });
    }
    return;
  }

  if (data.type === 'generate') {
    jobQueue.push({
      reqId: data.reqId,
      text: data.text,
      voiceId: data.voiceId,
      speed: data.speed,
    });
    void drainQueue();
  }
};
