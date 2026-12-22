/**
 * Dedicated ES Module Web Worker for Built-In Kokoro-82M Neural TTS.
 * - Prefers native GPU acceleration via WebGPU (Direct3D 12 on Windows WebView2)
 *   with automatic seamless fallback to quantized q8 ONNX WASM.
 * - Transfers trimmed Float32 PCM directly (zero WAV encode/decode overhead)
 *   with automatic dead-silence trimming so sentence transitions are gapless.
 * - Uses a priority queue so active playback preempts background prewarms
 *   without ever throwing away already-synthesizing prewarm work.
 */

type WorkerInMessage =
  | { type: 'init'; proxyBase: string | null; origin: string }
  | {
      type: 'generate';
      reqId: number;
      text: string;
      voiceId: string;
      speed: number;
      priority?: 'high' | 'low';
    }
  | { type: 'promote'; reqId: number }
  | { type: 'cancel_low_priority' }
  | { type: 'cancel_all' };

type RawAudioLike = {
  audio?: Float32Array;
  sampling_rate?: number;
  toBlob?: () => Blob;
};

type KokoroInstance = {
  generate: (
    text: string,
    options?: { voice?: string; speed?: number },
  ) => Promise<RawAudioLike>;
};

const HF_KOKORO_PREFIX = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/';

let activeProxyBase: string | null = null;
let activeOrigin = '';
let fetchPatched = false;
let kokoroInstance: KokoroInstance | null = null;
let activeBackendLabel: 'WebGPU' | 'WASM' = 'WASM';
let initPromise: Promise<KokoroInstance> | null = null;

interface QueuedJob {
  reqId: number;
  text: string;
  voiceId: string;
  speed: number;
  priority: 'high' | 'low';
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

/**
 * Strips Kokoro's long leading/trailing silence padding (often 250-450ms) down
 * to crisp natural-breath margins (25ms lead / 55ms tail) with gentle 10ms fades
 * so consecutive sentences and beats stitch together seamlessly with zero pause.
 */
function trimSilenceAndFade(raw: Float32Array, sampleRate: number): Float32Array {
  const len = raw.length;
  if (len === 0) return new Float32Array(0);

  const threshold = 0.0045; // ~ -47 dB
  let firstActive = 0;
  while (firstActive < len && Math.abs(raw[firstActive]) < threshold) {
    firstActive += 1;
  }
  if (firstActive >= len) {
    return raw.slice(0, Math.min(len, Math.floor(sampleRate * 0.1)));
  }

  let lastActive = len - 1;
  while (lastActive > firstActive && Math.abs(raw[lastActive]) < threshold) {
    lastActive -= 1;
  }

  const leadPad = Math.floor(sampleRate * 0.025);
  const tailPad = Math.floor(sampleRate * 0.055);
  const start = Math.max(0, firstActive - leadPad);
  const end = Math.min(len, lastActive + tailPad + 1);

  const out = new Float32Array(end - start);
  out.set(raw.subarray(start, end));

  // Gentle 10ms fade-in/fade-out prevents any click at chunk boundaries
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.01), Math.floor(out.length / 4));
  for (let i = 0; i < fadeSamples; i += 1) {
    const g = i / fadeSamples;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

async function detectWebGpuAvailable(): Promise<boolean> {
  try {
    const nav = self.navigator as unknown as {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') {
      return false;
    }
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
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
      message: 'Starting Kokoro-82M neural voice engine...',
    });

    try {
      const transformers = await import('@huggingface/transformers');
      if (transformers?.env) {
        transformers.env.allowLocalModels = false;
        transformers.env.allowRemoteModels = true;

        const onnxWasm = transformers.env.backends?.onnx?.wasm;
        if (onnxWasm && activeOrigin) {
          onnxWasm.wasmPaths = `${activeOrigin}/ort/`;
          // Enable multi-threaded WASM SIMD whenever cross-origin isolation allows it
          const cores =
            typeof self.navigator?.hardwareConcurrency === 'number'
              ? self.navigator.hardwareConcurrency
              : 1;
          onnxWasm.numThreads = self.crossOriginIsolated
            ? Math.max(1, Math.min(4, cores))
            : 1;
        }

        if (activeProxyBase) {
          transformers.env.remoteHost = `${activeProxyBase}/hf/`;
          transformers.env.useBrowserCache = false;
        } else {
          transformers.env.useBrowserCache = typeof caches !== 'undefined';
        }
      }

      const { KokoroTTS } = await import('kokoro-js');

      const onProgress = (info: unknown) => {
        const p = info as { progress?: number; file?: string };
        if (typeof p?.progress === 'number') {
          const pct = Math.max(5, Math.min(99, Math.round(p.progress)));
          post({
            type: 'progress',
            status: 'loading',
            percent: pct,
            message: `Loading Kokoro-82M (${pct}%)${p.file ? ` · ${p.file}` : ''}`,
          });
        }
      };

      let instance: KokoroInstance | null = null;
      const hasWebGpu = await detectWebGpuAvailable();

      if (hasWebGpu) {
        try {
          post({
            type: 'progress',
            status: 'loading',
            percent: 10,
            message: 'Loading Kokoro-82M on GPU (WebGPU)...',
          });
          instance = (await KokoroTTS.from_pretrained(
            'onnx-community/Kokoro-82M-v1.0-ONNX',
            {
              dtype: 'fp32',
              device: 'webgpu',
              progress_callback: onProgress,
            },
          )) as unknown as KokoroInstance;
          activeBackendLabel = 'WebGPU';
        } catch (gpuErr) {
          console.warn('Kokoro WebGPU init failed, falling back to q8 WASM:', gpuErr);
          instance = null;
        }
      }

      if (!instance) {
        instance = (await KokoroTTS.from_pretrained(
          'onnx-community/Kokoro-82M-v1.0-ONNX',
          {
            dtype: 'q8',
            device: 'wasm',
            progress_callback: onProgress,
          },
        )) as unknown as KokoroInstance;
        activeBackendLabel = 'WASM';
      }

      kokoroInstance = instance;
      post({
        type: 'progress',
        status: 'ready',
        percent: 100,
        message: `Kokoro-82M ready (${activeBackendLabel})`,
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

function enqueueJob(job: QueuedJob) {
  if (job.priority === 'high') {
    // Insert ahead of all low-priority prewarms while preserving FIFO order among high-priority chunks
    const firstLowIdx = jobQueue.findIndex((j) => j.priority === 'low');
    if (firstLowIdx === -1) {
      jobQueue.push(job);
    } else {
      jobQueue.splice(firstLowIdx, 0, job);
    }
  } else {
    jobQueue.push(job);
  }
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

        if (job.priority === 'high') {
          post({
            type: 'progress',
            status: 'synthesizing',
            percent: 100,
            message: `Synthesizing (${activeBackendLabel})...`,
          });
        }

        const raw = await tts.generate(job.text, {
          voice: job.voiceId,
          speed: job.speed,
        });

        if (myEpoch !== generationEpoch) {
          post({ type: 'cancelled', reqId: job.reqId });
          continue;
        }

        if (raw.audio instanceof Float32Array && raw.audio.length > 0) {
          const sampleRate = raw.sampling_rate || 24000;
          const trimmed = trimSilenceAndFade(raw.audio, sampleRate);
          post(
            {
              type: 'generated_pcm',
              reqId: job.reqId,
              pcm: trimmed.buffer,
              sampleRate,
            },
            [trimmed.buffer],
          );
        } else if (typeof raw.toBlob === 'function') {
          const blob = raw.toBlob();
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
        } else {
          throw new Error('Kokoro returned empty audio output');
        }

        if (jobQueue.length === 0) {
          post({
            type: 'progress',
            status: 'ready',
            percent: 100,
            message: `Kokoro-82M ready (${activeBackendLabel})`,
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

  if (data.type === 'promote') {
    const idx = jobQueue.findIndex((j) => j.reqId === data.reqId);
    if (idx >= 0) {
      const [job] = jobQueue.splice(idx, 1);
      job.priority = 'high';
      enqueueJob(job);
    }
    return;
  }

  if (data.type === 'cancel_low_priority') {
    for (let i = jobQueue.length - 1; i >= 0; i -= 1) {
      if (jobQueue[i].priority === 'low') {
        const [dropped] = jobQueue.splice(i, 1);
        post({ type: 'cancelled', reqId: dropped.reqId });
      }
    }
    return;
  }

  if (data.type === 'cancel_all') {
    generationEpoch += 1;
    while (jobQueue.length > 0) {
      const dropped = jobQueue.shift()!;
      post({ type: 'cancelled', reqId: dropped.reqId });
    }
    return;
  }

  if (data.type === 'generate') {
    enqueueJob({
      reqId: data.reqId,
      text: data.text,
      voiceId: data.voiceId,
      speed: data.speed,
      priority: data.priority ?? 'high',
    });
    void drainQueue();
  }
};
