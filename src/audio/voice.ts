import { synthesizeTtsAudio } from '../lib/tauri';
import { AppSettings } from '../types/domain';

let activeAudioEl: HTMLAudioElement | null = null;

export function stopSpeaking(): void {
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

export async function speakNarration(
  text: string,
  settings: Pick<AppSettings, 'ttsProvider' | 'ttsVoiceId' | 'ttsSpeed'>,
  onEnd?: () => void,
): Promise<void> {
  stopSpeaking();
  const clean = text.trim();
  if (!clean) {
    onEnd?.();
    return;
  }

  // Try Rust TTS backend when local Kokoro/Piper or OpenAI TTS is configured
  if (settings.ttsProvider !== 'web_speech') {
    try {
      const result = await synthesizeTtsAudio({
        text: clean,
        provider: settings.ttsProvider,
        voiceId: settings.ttsVoiceId,
        speed: settings.ttsSpeed,
      });
      if (!result.useWebSpeech && result.audioBase64) {
        const audio = new Audio(`data:${result.mimeType};base64,${result.audioBase64}`);
        audio.playbackRate = 1.0;
        activeAudioEl = audio;
        audio.onended = () => {
          activeAudioEl = null;
          onEnd?.();
        };
        audio.onerror = () => {
          activeAudioEl = null;
          onEnd?.();
        };
        await audio.play();
        return;
      }
    } catch {
      // Fall back gracefully to zero-setup OS Web Speech API if local sidecar is offline
    }
  }

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }

  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.rate = Math.max(0.75, Math.min(2.0, settings.ttsSpeed || 1.0));
  const voices = window.speechSynthesis.getVoices();
  if (settings.ttsVoiceId && settings.ttsVoiceId !== 'default') {
    const match = voices.find(
      (v) => v.name === settings.ttsVoiceId || v.voiceURI === settings.ttsVoiceId,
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
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string }; isFinal?: boolean }> }) => void) | null;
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
