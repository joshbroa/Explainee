import { synthesizeTtsAudio } from '../lib/tauri';
import { AppSettings, parseAiProviderConfig } from '../types/domain';
import {
  cancelPendingKokoroJobs,
  prewarmKokoroChunk,
  synthesizeKokoroAudioUrl,
} from './kokoro';

export type VoiceRole = 'narrator' | 'student' | 'mentor' | 'review';

export interface VoicePlaybackState {
  activeSourceId: string | null;
  status: 'idle' | 'loading' | 'playing' | 'paused';
  progress?: number;
}

let activeAudioEl: HTMLAudioElement | null = null;
let progressRafId: number | null = null;
let playbackToken = 0;
let playbackState: VoicePlaybackState = {
  activeSourceId: null,
  status: 'idle',
  progress: 0,
};

const playbackListeners = new Set<(s: VoicePlaybackState) => void>();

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

export function pauseSpeaking(): void {
  if (playbackState.status !== 'playing') return;
  if (activeAudioEl && !activeAudioEl.paused) {
    activeAudioEl.pause();
  } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.pause();
  }
  emitPlayback({ ...playbackState, status: 'paused' });
}

export function resumeSpeaking(): void {
  if (playbackState.status !== 'paused') return;
  if (activeAudioEl && activeAudioEl.paused) {
    void activeAudioEl.play().catch(() => {});
  } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.resume();
  }
  emitPlayback({ ...playbackState, status: 'playing' });
}

export function stopSpeaking(): void {
  playbackToken += 1;
  stopProgressLoop();
  cancelPendingKokoroJobs();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioEl) {
    activeAudioEl.onended = null;
    activeAudioEl.onerror = null;
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
  }
  if (playbackState.status !== 'idle' || playbackState.activeSourceId !== null) {
    emitPlayback({ activeSourceId: null, status: 'idle', progress: 0 });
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
 * Splits long narration into natural sentence chunks (<= 210 chars each) so:
 * 1) Kokoro-82M NEVER hits its 510-phoneme token truncation ceiling (no mid-sentence cutoffs!)
 * 2) Sentence 1 starts playing in ~1s while sentences 2..N synthesize in parallel in the Web Worker!
 */
export function splitIntoSpeakableChunks(raw: string): string[] {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const sentences = normalized
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  const MAX_LEN = 210;

  for (const sentence of sentences) {
    if (sentence.length <= MAX_LEN) {
      chunks.push(sentence);
      continue;
    }
    // Safely split extra-long sentences on clause punctuation or word boundaries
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

  return chunks;
}

function playAudioUrlOnce(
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
    activeAudioEl = audio;

    const tick = () => {
      if (myToken !== playbackToken || activeAudioEl !== audio) {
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
      if (activeAudioEl === audio) {
        activeAudioEl = null;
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
  prewarmKokoroChunk(chunks[0], voiceId, settings.ttsSpeed || 1.0);
}

export async function speakNarration(
  text: string,
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'> & {
    aiConfigJson?: string;
  },
  onEnd?: () => void,
  options?: { role?: VoiceRole; voiceIdOverride?: string; sourceId?: string },
): Promise<void> {
  stopSpeaking();
  const myToken = playbackToken;
  const clean = text.trim();
  const sourceId = options?.sourceId ?? '__global__';

  if (!clean) {
    onEnd?.();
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

  emitPlayback({ activeSourceId: sourceId, status: 'loading', progress: 0 });

  // 1) Built-in Zero-Setup Kokoro-82M Neural TTS (Web Worker + Sentence Pipelining!)
  if (settings.ttsProvider === 'builtin_kokoro') {
    try {
      const chunks = splitIntoSpeakableChunks(clean);
      const speed = settings.ttsSpeed || 1.0;
      const totalChars = Math.max(1, chunks.reduce((acc, c) => acc + c.length, 0));
      let consumedChars = 0;

      for (let i = 0; i < chunks.length; i += 1) {
        if (myToken !== playbackToken) return;

        // Kick off synthesis for the NEXT sentence while we wait/play the current sentence!
        const currentPromise = synthesizeKokoroAudioUrl(chunks[i], resolvedVoiceId, speed);
        if (i + 1 < chunks.length) {
          prewarmKokoroChunk(chunks[i + 1], resolvedVoiceId, speed);
        }

        const audioUrl = await currentPromise;
        if (myToken !== playbackToken) return;

        const baseChars = consumedChars;
        const chunkLen = chunks[i].length;
        emitPlayback({
          activeSourceId: sourceId,
          status: 'playing',
          progress: baseChars / totalChars,
        });

        const ok = await playAudioUrlOnce(audioUrl, myToken, (frac) => {
          if (myToken !== playbackToken) return;
          const overall = Math.max(
            0,
            Math.min(1, (baseChars + chunkLen * frac) / totalChars),
          );
          if (playbackState.status === 'playing') {
            emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: overall });
          }
        });
        if (!ok || myToken !== playbackToken) break;
        consumedChars += chunkLen;
      }

      if (myToken === playbackToken) {
        emitPlayback({ activeSourceId: null, status: 'idle', progress: 1 });
        onEnd?.();
      }
      return;
    } catch (err) {
      if (myToken === playbackToken) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg !== 'KOKORO_CANCELLED') {
          console.warn('Kokoro-82M unavailable in current runtime; falling back cleanly:', msg);
        }
        emitPlayback({ activeSourceId: null, status: 'idle', progress: 0 });
        onEnd?.();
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
        emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: 0 });
        await playAudioUrlOnce(
          `data:${result.mimeType};base64,${result.audioBase64}`,
          myToken,
          (frac) => {
            if (myToken === playbackToken && playbackState.status === 'playing') {
              emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: frac });
            }
          },
        );
        if (myToken === playbackToken) {
          emitPlayback({ activeSourceId: null, status: 'idle', progress: 1 });
          onEnd?.();
        }
        return;
      }
    } catch {
      if (myToken !== playbackToken) return;
    }
  }

  // 3) Zero-setup OS Web Speech API fallback
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    emitPlayback({ activeSourceId: null, status: 'idle', progress: 0 });
    onEnd?.();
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
  emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: 0 });
  utterance.onboundary = (ev) => {
    if (myToken === playbackToken && playbackState.status === 'playing' && clean.length > 0) {
      const frac = Math.max(0, Math.min(0.98, ev.charIndex / clean.length));
      emitPlayback({ activeSourceId: sourceId, status: 'playing', progress: frac });
    }
  };
  utterance.onend = () => {
    if (myToken === playbackToken) {
      emitPlayback({ activeSourceId: null, status: 'idle', progress: 1 });
      onEnd?.();
    }
  };
  utterance.onerror = () => {
    if (myToken === playbackToken) {
      emitPlayback({ activeSourceId: null, status: 'idle', progress: 0 });
      onEnd?.();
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
  await speakNarration(text, settings, options?.onEnd, {
    role: options?.role,
    voiceIdOverride: options?.voiceIdOverride,
    sourceId,
  });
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
