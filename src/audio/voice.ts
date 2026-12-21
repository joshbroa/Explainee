import { synthesizeTtsAudio } from '../lib/tauri';
import { AppSettings, parseAiProviderConfig } from '../types/domain';
import {
  cancelLowPriorityKokoroJobs,
  cancelPendingKokoroJobs,
  ensureKokoroReady,
  KokoroAudioChunk,
  prewarmKokoroChunk,
  synthesizeKokoroChunk,
} from './kokoro';

export type VoiceRole = 'narrator' | 'student' | 'mentor' | 'review';

export interface VoicePlaybackState {
  activeSourceId: string | null;
  status: 'idle' | 'loading' | 'playing' | 'paused';
  progress?: number;
  activeCharIndex?: number;
}

export interface WordSpan {
  text: string;
  start: number;
  end: number;
  cumStart: number; // 0..1 normalized weighted start
  cumEnd: number; // 0..1 normalized weighted end
}

/**
 * Splits a narration string into non-whitespace word tokens with syllable &
 * punctuation-weighted timing spans (0..1) so word highlighting tracks spoken
 * cadence naturally even when audio lacks per-word timestamps.
 */
export function buildWordTimingSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  const weights: number[] = [];

  while ((match = regex.exec(text)) !== null) {
    const word = match[0];
    const start = match.index;
    const end = start + word.length;
    const alphaLen = word.replace(/[^a-zA-Z0-9]/g, '').length;
    let w = Math.max(2.2, alphaLen * 0.92 + 1.4);
    if (/[.!?]$/.test(word)) w += 5.5;
    else if (/[,;:]$/.test(word)) w += 2.8;
    else if (/[\u2014\u2013-]$/.test(word)) w += 2.2;

    weights.push(w);
    spans.push({ text: word, start, end, cumStart: 0, cumEnd: 0 });
  }

  const total = Math.max(1, weights.reduce((a, b) => a + b, 0));
  let acc = 0;
  for (let i = 0; i < spans.length; i += 1) {
    spans[i].cumStart = acc / total;
    acc += weights[i];
    spans[i].cumEnd = acc / total;
  }
  return spans;
}

export function resolveCharIndexForProgress(text: string, progress: number): number {
  const spans = buildWordTimingSpans(text);
  if (spans.length === 0) return 0;
  const clamped = Math.max(0, Math.min(0.9999, progress));
  for (let i = 0; i < spans.length; i += 1) {
    if (clamped < spans[i].cumEnd) {
      return spans[i].start;
    }
  }
  return spans[spans.length - 1].start;
}

// ============================================================================
// SHARED GAPLESS WEB AUDIO CONTEXT (Sample-Accurate Scheduling + Zero Gaps)
// ============================================================================

let sharedAudioCtx: AudioContext | null = null;
let activeBufferSources = new Set<AudioBufferSourceNode>();
let activeFallbackAudioEl: HTMLAudioElement | null = null;
let progressRafId: number | null = null;
let playbackToken = 0;
let playbackState: VoicePlaybackState = {
  activeSourceId: null,
  status: 'idle',
  progress: 0,
  activeCharIndex: -1,
};

const playbackListeners = new Set<(s: VoicePlaybackState) => void>();

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    return sharedAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  sharedAudioCtx = new AudioCtx();
  return sharedAudioCtx;
}

// Unlock AudioContext automatically on the user's very first interaction anywhere in the app
if (typeof window !== 'undefined') {
  const unlockOnce = () => {
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended' && playbackState.status !== 'paused') {
      void sharedAudioCtx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });
}

function stopProgressLoop(): void {
  if (progressRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(progressRafId);
    progressRafId = null;
  }
}

function emitPlayback(next: VoicePlaybackState): void {
  playbackState = next;
  playbackListeners.forEach((fn) => fn(next));
}

export function getVoicePlaybackState(): VoicePlaybackState {
  return playbackState;
}

export function subscribeVoicePlayback(
  listener: (s: VoicePlaybackState) => void,
): () => void {
  playbackListeners.add(listener);
  listener(playbackState);
  return () => {
    playbackListeners.delete(listener);
  };
}

export function warmUpNarrationEngine(
  settings: Pick<AppSettings, 'ttsProvider'>,
): void {
  if (settings.ttsProvider === 'builtin_kokoro') {
    void ensureKokoroReady().catch(() => {});
  }
}

export function resetKokoroSynthesisQueue(hard = false): void {
  if (hard) {
    cancelPendingKokoroJobs();
  } else {
    cancelLowPriorityKokoroJobs();
  }
}

export function pauseSpeaking(): void {
  if (playbackState.status !== 'playing') return;
  if (sharedAudioCtx && sharedAudioCtx.state === 'running' && activeBufferSources.size > 0) {
    void sharedAudioCtx.suspend().catch(() => {});
  } else if (activeFallbackAudioEl && !activeFallbackAudioEl.paused) {
    activeFallbackAudioEl.pause();
  } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.pause();
  }
  emitPlayback({ ...playbackState, status: 'paused' });
}

export function resumeSpeaking(): void {
  if (playbackState.status !== 'paused') return;
  if (sharedAudioCtx && sharedAudioCtx.state === 'suspended' && activeBufferSources.size > 0) {
    void sharedAudioCtx.resume().catch(() => {});
  } else if (activeFallbackAudioEl && activeFallbackAudioEl.paused) {
    void activeFallbackAudioEl.play().catch(() => {});
  } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.resume();
  }
  emitPlayback({ ...playbackState, status: 'playing' });
}

/**
 * Stops active audio playback immediately WITHOUT cancelling background
 * prewarmed synthesis jobs — so advancing to the next beat uses cached/in-flight
 * audio with zero wasted compute or pauses!
 */
export function stopSpeaking(): void {
  playbackToken += 1;
  stopProgressLoop();

  // Stop all scheduled Web Audio sources cleanly
  for (const src of activeBufferSources) {
    src.onended = null;
    try {
      src.stop();
      src.disconnect();
    } catch {
      // Already stopped
    }
  }
  activeBufferSources.clear();

  // If context was suspended by pauseSpeaking(), resume it so next play starts cleanly
  if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (activeFallbackAudioEl) {
    activeFallbackAudioEl.onended = null;
    activeFallbackAudioEl.onerror = null;
    activeFallbackAudioEl.pause();
    activeFallbackAudioEl.currentTime = 0;
    activeFallbackAudioEl = null;
  }
  if (playbackState.status !== 'idle' || playbackState.activeSourceId !== null) {
    emitPlayback({ activeSourceId: null, status: 'idle', progress: 0, activeCharIndex: -1 });
  }
}

export function listBrowserSpeechVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  return window.speechSynthesis.getVoices();
}

export function resolveVoiceIdForRole(
  settings: Pick<AppSettings, 'ttsVoiceId' | 'aiConfigJson'>,
  role: VoiceRole = 'narrator',
): string {
  if (role === 'narrator') {
    return settings.ttsVoiceId || 'af_bella';
  }
  const cfg = parseAiProviderConfig(settings.aiConfigJson);
  if (role === 'student') return cfg.studentTtsVoiceId || 'am_michael';
  if (role === 'mentor') return cfg.mentorTtsVoiceId || 'bf_emma';
  if (role === 'review') return cfg.reviewTtsVoiceId || 'bf_isabella';
  return settings.ttsVoiceId || 'af_bella';
}

/**
 * Packs adjacent short sentences into cohesive speakable chunks (up to 260 chars each)
 * so:
 * 1) Most 1–3 sentence beats synthesize as ONE continuous utterance with natural prosody
 *    and ZERO artificial pause between sentences!
 * 2) Long passages still split safely below Kokoro-82M's 510-phoneme ceiling.
 */
export function splitIntoSpeakableChunks(raw: string): string[] {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const MAX_LEN = 260;
  if (normalized.length <= MAX_LEN) {
    return [normalized];
  }

  const sentences = normalized
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let packed = '';

  const flushPacked = () => {
    if (packed.trim()) {
      chunks.push(packed.trim());
      packed = '';
    }
  };

  for (const sentence of sentences) {
    if (sentence.length <= MAX_LEN) {
      if (packed && packed.length + 1 + sentence.length <= MAX_LEN) {
        packed = `${packed} ${sentence}`;
      } else {
        flushPacked();
        packed = sentence;
      }
      continue;
    }

    // Extra-long single sentence: flush current pack, then split on clause boundaries
    flushPacked();
    const clauses = sentence.split(/(?<=[,;:\u2014-])\s+/).filter(Boolean);
    let current = '';
    for (const clause of clauses) {
      if (current && current.length + 1 + clause.length > MAX_LEN) {
        chunks.push(current.trim());
        current = clause;
      } else {
        current = current ? `${current} ${clause}` : clause;
      }
      while (current.length > MAX_LEN) {
        const cutAt = current.lastIndexOf(' ', MAX_LEN);
        const splitIdx = cutAt > 40 ? cutAt : MAX_LEN;
        chunks.push(current.slice(0, splitIdx).trim());
        current = current.slice(splitIdx).trim();
      }
    }
    if (current.trim()) chunks.push(current.trim());
  }

  flushPacked();
  return chunks;
}

interface TimedChunk {
  text: string;
  startChar: number;
  endChar: number;
}

function splitIntoTimedChunks(raw: string): TimedChunk[] {
  const chunks = splitIntoSpeakableChunks(raw);
  const timed: TimedChunk[] = [];
  let cursor = 0;
  for (const chunk of chunks) {
    const found = raw.indexOf(chunk, cursor);
    const startChar = found >= 0 ? found : cursor;
    const endChar = startChar + chunk.length;
    timed.push({ text: chunk, startChar, endChar });
    cursor = Math.min(raw.length, endChar);
  }
  return timed;
}

async function decodeKokoroChunkToAudioBuffer(
  ctx: AudioContext,
  chunk: KokoroAudioChunk,
): Promise<AudioBuffer> {
  if (chunk.pcm && chunk.pcm.length > 0) {
    const sr = chunk.sampleRate || 24000;
    const buf = ctx.createBuffer(1, chunk.pcm.length, sr);
    buf.getChannelData(0).set(chunk.pcm);
    return buf;
  }
  if (chunk.wavBuffer) {
    // Clone buffer because decodeAudioData detaches the passed ArrayBuffer
    const copy = chunk.wavBuffer.slice(0);
    return ctx.decodeAudioData(copy);
  }
  throw new Error('Empty Kokoro audio chunk');
}

function playAudioUrlFallback(
  url: string,
  myToken: number,
  onChunkProgress?: (frac: number) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (myToken !== playbackToken) {
      resolve(false);
      return;
    }
    const audio = new Audio(url);
    activeFallbackAudioEl = audio;

    const tick = () => {
      if (myToken !== playbackToken || activeFallbackAudioEl !== audio) {
        stopProgressLoop();
        return;
      }
      if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
        onChunkProgress?.(Math.max(0, Math.min(1, audio.currentTime / audio.duration)));
      }
      if (!audio.ended) {
        progressRafId = window.requestAnimationFrame(tick);
      }
    };

    const finish = (ok: boolean) => {
      stopProgressLoop();
      if (activeFallbackAudioEl === audio) {
        activeFallbackAudioEl = null;
      }
      audio.onended = null;
      audio.onerror = null;
      if (ok) onChunkProgress?.(1);
      resolve(ok);
    };

    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);

    audio
      .play()
      .then(() => {
        if (myToken === playbackToken && typeof window !== 'undefined') {
          stopProgressLoop();
          progressRafId = window.requestAnimationFrame(tick);
        }
      })
      .catch(() => finish(false));
  });
}

export function prewarmSlideNarration(
  text: string,
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'> & {
    aiConfigJson?: string;
  },
  role: VoiceRole = 'narrator',
): void {
  if (settings.ttsProvider !== 'builtin_kokoro') return;
  const chunks = splitIntoSpeakableChunks(text);
  if (chunks.length === 0) return;
  const voiceId = resolveVoiceIdForRole(
    { ttsVoiceId: settings.ttsVoiceId, aiConfigJson: settings.aiConfigJson ?? '{}' },
    role,
  );
  for (const chunk of chunks) {
    prewarmKokoroChunk(chunk, voiceId, settings.ttsSpeed || 1.0);
  }
}

/**
 * Eagerly pre-synthesizes a list of upcoming narration texts in low-priority
 * background order so every beat plays instantaneously with 0ms wait.
 */
export function prewarmNarrationBatch(
  texts: string[],
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'> & {
    aiConfigJson?: string;
  },
  role: VoiceRole = 'narrator',
): void {
  if (settings.ttsProvider !== 'builtin_kokoro') return;
  const voiceId = resolveVoiceIdForRole(
    { ttsVoiceId: settings.ttsVoiceId, aiConfigJson: settings.aiConfigJson ?? '{}' },
    role,
  );
  const speed = settings.ttsSpeed || 1.0;
  for (const text of texts) {
    const chunks = splitIntoSpeakableChunks(text);
    for (const chunk of chunks) {
      prewarmKokoroChunk(chunk, voiceId, speed);
    }
  }
}

export async function speakNarration(
  text: string,
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'> & {
    aiConfigJson?: string;
  },
  onEnd?: (completed?: boolean) => void,
  options?: { role?: VoiceRole; voiceIdOverride?: string; sourceId?: string },
): Promise<void> {
  stopSpeaking();
  const myToken = playbackToken;
  const clean = text.trim();
  const sourceId = options?.sourceId ?? '__global__';

  if (!clean) {
    onEnd?.(true);
    return;
  }

  const resolvedVoiceId =
    options?.voiceIdOverride ??
    resolveVoiceIdForRole(
      {
        ttsVoiceId: settings.ttsVoiceId,
        aiConfigJson: settings.aiConfigJson ?? '{}',
      },
      options?.role ?? 'narrator',
    );

  emitPlayback({ activeSourceId: sourceId, status: 'loading', progress: 0, activeCharIndex: 0 });

  // 1) Built-in Kokoro-82M Neural TTS — Gapless Web Audio API Scheduling!
  if (settings.ttsProvider === 'builtin_kokoro') {
    try {
      const ctx = getOrCreateAudioContext();
      if (!ctx) throw new Error('Web Audio API unavailable');
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const timedChunks = splitIntoTimedChunks(clean);
      const speed = settings.ttsSpeed || 1.0;
      const totalChars = Math.max(1, timedChunks.reduce((acc, c) => acc + c.text.length, 0));

      // Kick off high-priority synthesis for ALL chunks of this beat in order so chunk 1
      // finishes while chunk 0 is still speaking!
      const chunkPromises = timedChunks.map((c) =>
        synthesizeKokoroChunk(c.text, resolvedVoiceId, speed, 'high'),
      );

      interface ScheduledSegment {
        chunk: TimedChunk;
        startTime: number;
        endTime: number;
        baseChars: number;
      }

      const scheduledSegments: ScheduledSegment[] = [];
      let nextScheduleTime = 0;
      let consumedChars = 0;
      let lastSourceEndedPromise: Promise<void> = Promise.resolve();

      // Start 60fps word-highlighting RAF tracker synced directly to hardware AudioContext clock!
      const startClockTracker = () => {
        stopProgressLoop();
        const tick = () => {
          if (myToken !== playbackToken) {
            stopProgressLoop();
            return;
          }
          if (playbackState.status === 'playing' && scheduledSegments.length > 0) {
            const now = ctx.currentTime;
            // Find active scheduled segment
            let seg = scheduledSegments[scheduledSegments.length - 1];
            for (let i = 0; i < scheduledSegments.length; i += 1) {
              if (now <= scheduledSegments[i].endTime) {
                seg = scheduledSegments[i];
                break;
              }
            }
            const segDur = Math.max(0.05, seg.endTime - seg.startTime);
            const segFrac = Math.max(0, Math.min(1, (now - seg.startTime) / segDur));
            const overall = Math.max(
              0,
              Math.min(1, (seg.baseChars + seg.chunk.text.length * segFrac) / totalChars),
            );
            const localChar = resolveCharIndexForProgress(seg.chunk.text, segFrac);
            emitPlayback({
              activeSourceId: sourceId,
              status: 'playing',
              progress: overall,
              activeCharIndex: seg.chunk.startChar + localChar,
            });
          }
          progressRafId = window.requestAnimationFrame(tick);
        };
        progressRafId = window.requestAnimationFrame(tick);
      };

      for (let i = 0; i < timedChunks.length; i += 1) {
        const chunkData = await chunkPromises[i];
        if (myToken !== playbackToken) return;

        const audioBuffer = await decodeKokoroChunkToAudioBuffer(ctx, chunkData);
        if (myToken !== playbackToken) return;

        if (ctx.state === 'suspended' && playbackState.status !== 'paused') {
          await ctx.resume().catch(() => {});
        }

        const now = ctx.currentTime;
        const startAt = i === 0 ? now + 0.01 : Math.max(now + 0.005, nextScheduleTime);
        const endAt = startAt + audioBuffer.duration;
        nextScheduleTime = endAt;

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        activeBufferSources.add(source);

        const seg: ScheduledSegment = {
          chunk: timedChunks[i],
          startTime: startAt,
          endTime: endAt,
          baseChars: consumedChars,
        };
        scheduledSegments.push(seg);
        consumedChars += timedChunks[i].text.length;

        const endedP = new Promise<void>((resolve) => {
          source.onended = () => {
            activeBufferSources.delete(source);
            resolve();
          };
        });
        lastSourceEndedPromise = endedP;

        source.start(startAt);

        if (i === 0) {
          emitPlayback({
            activeSourceId: sourceId,
            status: 'playing',
            progress: 0,
            activeCharIndex: timedChunks[0].startChar,
          });
          startClockTracker();
        }
      }

      // Wait cleanly for the final scheduled AudioBufferSourceNode to finish playing
      await lastSourceEndedPromise;
      stopProgressLoop();

      if (myToken === playbackToken) {
        emitPlayback({
          activeSourceId: null,
          status: 'idle',
          progress: 1,
          activeCharIndex: clean.length,
        });
        onEnd?.(true);
      }
      return;
    } catch (err) {
      stopProgressLoop();
      if (myToken === playbackToken) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg !== 'KOKORO_CANCELLED') {
          console.warn('Kokoro-82M unavailable in current runtime; falling back cleanly:', msg);
        }
        emitPlayback({ activeSourceId: null, status: 'idle', progress: 0, activeCharIndex: -1 });
        onEnd?.(false);
      }
      return;
    }
  }

  // 2) External Local Sidecar (Kokoro/Piper) or OpenAI-compatible TTS via Rust
  if (settings.ttsProvider === 'local_kokoro' || settings.ttsProvider === 'openai_tts') {
    try {
      const result = await synthesizeTtsAudio({
        text: clean,
        provider: settings.ttsProvider,
        voiceId: resolvedVoiceId,
        speed: settings.ttsSpeed,
      });
      if (myToken !== playbackToken) return;
      if (!result.useWebSpeech && result.audioBase64) {
        emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: 0, activeCharIndex: 0 });
        const ok = await playAudioUrlFallback(
          `data:${result.mimeType};base64,${result.audioBase64}`,
          myToken,
          (frac) => {
            if (myToken === playbackToken && playbackState.status === 'playing') {
              emitPlayback({
                activeSourceId: sourceId,
                status: 'playing',
                progress: frac,
                activeCharIndex: resolveCharIndexForProgress(clean, frac),
              });
            }
          },
        );
        if (myToken === playbackToken) {
          emitPlayback({
            activeSourceId: null,
            status: 'idle',
            progress: ok ? 1 : 0,
            activeCharIndex: ok ? clean.length : -1,
          });
          onEnd?.(ok);
        }
        return;
      }
    } catch {
      if (myToken !== playbackToken) return;
    }
  }

  // 3) Zero-setup OS Web Speech API fallback
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    emitPlayback({ activeSourceId: null, status: 'idle', progress: 0, activeCharIndex: -1 });
    onEnd?.(false);
    return;
  }

  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.rate = Math.max(0.75, Math.min(2.0, settings.ttsSpeed || 1.0));
  const voices = window.speechSynthesis.getVoices();
  if (resolvedVoiceId && resolvedVoiceId !== 'default') {
    const match = voices.find(
      (v) => v.name === resolvedVoiceId || v.voiceURI === resolvedVoiceId,
    );
    if (match) utterance.voice = match;
  }
  emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: 0, activeCharIndex: 0 });
  utterance.onboundary = (ev) => {
    if (myToken === playbackToken && playbackState.status === 'playing' && clean.length > 0) {
      const frac = Math.max(0, Math.min(0.98, ev.charIndex / clean.length));
      emitPlayback({
        activeSourceId: sourceId,
        status: 'playing',
        progress: frac,
        activeCharIndex: ev.charIndex,
      });
    }
  };
  utterance.onend = () => {
    if (myToken === playbackToken) {
      emitPlayback({
        activeSourceId: null,
        status: 'idle',
        progress: 1,
        activeCharIndex: clean.length,
      });
      onEnd?.(true);
    }
  };
  utterance.onerror = () => {
    if (myToken === playbackToken) {
      emitPlayback({ activeSourceId: null, status: 'idle', progress: 0, activeCharIndex: -1 });
      onEnd?.(false);
    }
  };
  window.speechSynthesis.speak(utterance);
}

/**
 * Click-to-play / click-again-to-stop toggle for chat bubbles, rating reviews, and previews.
 */
export async function toggleSpeakNarration(
  sourceId: string,
  text: string,
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'> & {
    aiConfigJson?: string;
  },
  options?: { role?: VoiceRole; voiceIdOverride?: string; onEnd?: () => void },
): Promise<void> {
  if (playbackState.activeSourceId === sourceId && playbackState.status !== 'idle') {
    stopSpeaking();
    return;
  }
  await speakNarration(
    text,
    settings,
    () => options?.onEnd?.(),
    {
      role: options?.role,
      voiceIdOverride: options?.voiceIdOverride,
      sourceId,
    },
  );
}

// ============================================================================
// SPEECH-TO-TEXT (Mentor Voice Chat — Zero-setup Web Speech API)
// ============================================================================

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((ev: { results: ArrayLike<{ 0: { transcript: string }; isFinal?: boolean }> }) => void)
    | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isWebSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function startWebVoiceCapture(callbacks: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onError: (msg: string) => void;
  onEnd: () => void;
}): (() => void) | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError('Speech recognition is not supported in this runtime.');
    return null;
  }

  const rec = new Ctor();
  rec.continuous = false;
  rec.interimResults = true;
  rec.lang = 'en-US';

  rec.onresult = (ev) => {
    let combined = '';
    let isFinal = false;
    for (let i = 0; i < ev.results.length; i++) {
      const item = ev.results[i];
      combined += item[0]?.transcript ?? '';
      if (item.isFinal) isFinal = true;
    }
    callbacks.onTranscript(combined.trim(), isFinal);
  };

  rec.onerror = (ev) => {
    callbacks.onError(ev.error || 'Microphone capture error');
  };

  rec.onend = () => {
    callbacks.onEnd();
  };

  rec.start();
  return () => {
    try {
      rec.stop();
    } catch {
      // Ignore already stopped
    }
  };
}
