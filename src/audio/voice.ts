import { synthesizeTtsAudio } from '../lib/tauri';
import { AppSettings, parseAiProviderConfig } from '../types/domain';
import { synthesizeKokoroAudioUrl } from './kokoro';

export type VoiceRole = 'narrator' | 'student' | 'mentor' | 'review';

let activeAudioEl: HTMLAudioElement | null = null;
let playbackToken = 0;

export function stopSpeaking(): void {
  playbackToken += 1;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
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

export async function speakNarration(
  text: string,
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'> & {
    aiConfigJson?: string;
  },
  onEnd?: () => void,
  options?: { role?: VoiceRole; voiceIdOverride?: string },
): Promise<void> {
  stopSpeaking();
  const myToken = playbackToken;
  const clean = text.trim();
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

  // 1) Built-in Zero-Setup Kokoro-82M Neural TTS (Default — crisp studio quality!)
  if (settings.ttsProvider === 'builtin_kokoro') {
    try {
      const audioUrl = await synthesizeKokoroAudioUrl(
        clean,
        resolvedVoiceId || 'af_bella',
        settings.ttsSpeed || 1.0,
      );
      if (myToken !== playbackToken) return;
      const audio = new Audio(audioUrl);
      activeAudioEl = audio;
      audio.onended = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        onEnd?.();
      };
      audio.onerror = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        onEnd?.();
      };
      await audio.play();
      return;
    } catch (err) {
      // Do NOT silently masquerade as Kokoro using the robotic OS voice; surface the error via Kokoro status
      console.error('Kokoro-82M playback failed:', err);
      onEnd?.();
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
        const audio = new Audio(`data:${result.mimeType};base64,${result.audioBase64}`);
        activeAudioEl = audio;
        audio.onended = () => {
          if (activeAudioEl === audio) activeAudioEl = null;
          onEnd?.();
        };
        audio.onerror = () => {
          if (activeAudioEl === audio) activeAudioEl = null;
          onEnd?.();
        };
        await audio.play();
        return;
      }
    } catch {
      if (myToken !== playbackToken) return;
    }
  }

  // 3) Zero-setup OS Web Speech API fallback
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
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
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utterance);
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
