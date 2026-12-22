import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileText,
  HelpCircle,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  KOKORO_VOICES,
  KokoroLoadProgress,
  subscribeKokoroProgress,
} from '../audio/kokoro';
import { sfx } from '../audio/sfx';
import {
  buildWordTimingSpans,
  pauseSpeaking,
  prewarmNarrationBatch,
  resetKokoroSynthesisQueue,
  resolveCharIndexForProgress,
  resumeSpeaking,
  speakNarration,
  stopSpeaking,
  subscribeVoicePlayback,
  VoicePlaybackState,
} from '../audio/voice';
import { MathText } from '../components/common/MathText';
import { SceneCheckpointCard } from '../components/learning/SceneCheckpointOverlay';
import { SceneVisualStage } from '../components/learning/SceneVisualStage';
import { getInitialParamValues, normalizeSlideDeck } from '../lib/slideDeck';
import {
  getContextAssetPreview,
  openExternalUrl,
  updateAiVoiceSettings,
} from '../lib/tauri';
import { NORDIC } from '../theme/nordic';
import {
  AppSettings,
  BootstrapState,
  ConceptRecord,
  ContextAssetPreview,
  SlideReference,
} from '../types/domain';

interface LessonLearningViewProps {
  concept: ConceptRecord;
  conceptIndex: number;
  settings: AppSettings;
  nextStepLabel: string;
  nextStepTooltip?: string;
  onBootstrapChange: (next: BootstrapState) => void;
  onCompleteLearnStep: () => Promise<void>;
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

type RailTab = 'transcript' | 'sources';

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Renders a narration paragraph with live word-by-word highlighting as the
 * narrator speaks, synced to `activeCharIndex`.
 */
function HighlightedNarrationText({
  text,
  state,
  activeCharIndex,
}: {
  text: string;
  state: 'past' | 'active' | 'upcoming';
  activeCharIndex: number;
}) {
  const tokens = useMemo(() => buildWordTimingSpans(text), [text]);

  if (state === 'past') {
    return <span className="text-[#334155]">{text}</span>;
  }

  if (state === 'upcoming') {
    return <span className="text-[#64748B]">{text}</span>;
  }

  // Active beat: highlight the exact word currently being spoken!
  return (
    <span>
      {tokens.map((tok, idx) => {
        const nextTok = tokens[idx + 1];
        const trailingSpace = nextTok ? text.slice(tok.end, nextTok.start) : '';
        const isCurrent =
          activeCharIndex >= 0 &&
          activeCharIndex >= tok.start &&
          (nextTok ? activeCharIndex < nextTok.start : activeCharIndex <= text.length);
        const isSpoken = activeCharIndex >= 0 && tok.end <= activeCharIndex;

        return (
          <span key={tok.start}>
            <span
              className={
                isCurrent
                  ? 'bg-[#DBEAFE] text-[#1D4ED8] font-semibold rounded-[3px] px-0.5 -mx-0.5 transition-colors duration-75'
                  : isSpoken
                    ? 'text-[#0F172A] transition-colors duration-100'
                    : 'text-[#64748B] transition-colors duration-100'
              }
            >
              {tok.text}
            </span>
            {trailingSpace}
          </span>
        );
      })}
    </span>
  );
}

export function LessonLearningView({
  concept,
  conceptIndex,
  settings,
  nextStepLabel,
  nextStepTooltip,
  onBootstrapChange,
  onCompleteLearnStep,
}: LessonLearningViewProps) {
  const scenes = useMemo(() => normalizeSlideDeck(concept), [concept]);

  const [sceneIdx, setSceneIdx] = useState(0);
  const [beatIdx, setBeatIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);
  const [railTab, setRailTab] = useState<RailTab>('transcript');

  const [visualProgress, setVisualProgress] = useState(0);
  const [fallbackSilentBeat, setFallbackSilentBeat] = useState(false);
  const [playTriggerSeq, setPlayTriggerSeq] = useState(0);
  const [hoverScrub, setHoverScrub] = useState<{
    pct: number;
    timeSec: number;
    label: string;
  } | null>(null);

  const isPlayingRef = useRef(true);
  const startFractionRef = useRef(0);
  const pausedFractionRef = useRef(0);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);

  // Interactive parameter state (smoothly animated by beats; user can adjust via "Try Sliders")
  const [params, setParams] = useState<Record<string, number>>(() =>
    getInitialParamValues(scenes[0].visual),
  );
  const userTouchedParamsRef = useRef(false);
  const paramAnimRafRef = useRef<number | null>(null);

  // End-of-scene Pause & Predict quick check
  const [completedScenes, setCompletedScenes] = useState<Record<number, boolean>>({});
  const [checkpointAnswers, setCheckpointAnswers] = useState<Record<number, number>>({});
  const [showStageCheckpoint, setShowStageCheckpoint] = useState(false);

  // Voice & Kokoro telemetry
  const [playback, setPlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
    progress: 0,
    activeCharIndex: -1,
  });
  const [kokoroProgress, setKokoroProgress] = useState<KokoroLoadProgress>({
    status: 'idle',
    percent: 0,
    message: '',
  });

  // Course Vault sources
  const [selectedRefIdx, setSelectedRefIdx] = useState(0);
  const [vaultPreview, setVaultPreview] = useState<{
    preview: ContextAssetPreview;
    highlightPage?: number;
  } | null>(null);

  const activeTranscriptRef = useRef<HTMLButtonElement | null>(null);
  const beatRunIdRef = useRef<number>(0);

  const safeSceneIdx = Math.min(sceneIdx, Math.max(0, scenes.length - 1));
  const activeScene = scenes[safeSceneIdx];
  const safeBeatIdx = Math.min(beatIdx, Math.max(0, activeScene.beats.length - 1));
  const activeBeat = activeScene.beats[safeBeatIdx];
  const refs: SlideReference[] = activeScene.references;
  const activeRef = refs[selectedRefIdx] ?? null;

  const beatSourceId = `video-${concept.id}-${safeSceneIdx}-${safeBeatIdx}`;
  const isThisBeatLoading =
    voiceEnabled &&
    !fallbackSilentBeat &&
    playback.activeSourceId === beatSourceId &&
    playback.status === 'loading';

  const isMinimalMotion = settings.animationIntensity === 'minimal';

  // Live smooth synthesis progress & ETA countdown while Rust generates audio for this paragraph
  const [synthLoadingUi, setSynthLoadingUi] = useState<{
    percent: number;
    etaText: string;
    label: string;
  } | null>(null);

  useEffect(() => {
    if (!isThisBeatLoading) {
      setSynthLoadingUi(null);
      return;
    }

    const startedAt = playback.loadingStartedAt ?? performance.now();
    const estimatedMs = Math.max(600, playback.loadingEstimatedMs ?? 1800);
    const label = playback.loadingLabel || 'Generating voice';

    const update = () => {
      const elapsed = Math.max(0, performance.now() - startedAt);
      const ratio = elapsed / estimatedMs;
      const percent =
        ratio < 1
          ? Math.min(88, Math.max(6, Math.round(ratio * 88)))
          : Math.min(96, Math.round(88 + 8 * (1 - Math.exp(-(elapsed - estimatedMs) / 2500))));
      const remSec = (estimatedMs - elapsed) / 1000;
      const etaText = remSec > 0.2 ? `~${remSec.toFixed(1)}s` : 'almost ready…';
      setSynthLoadingUi({ percent, etaText, label });
    };

    update();
    const timer = window.setInterval(update, 90);
    return () => window.clearInterval(timer);
  }, [
    isThisBeatLoading,
    playback.loadingStartedAt,
    playback.loadingEstimatedMs,
    playback.loadingLabel,
  ]);

  // Subscribe to Kokoro load progress & live audio word-sync state
  useEffect(() => {
    const unsubKokoro = subscribeKokoroProgress(setKokoroProgress);
    const unsubVoice = subscribeVoicePlayback(setPlayback);
    return () => {
      unsubKokoro();
      unsubVoice();
      stopSpeaking();
      resetKokoroSynthesisQueue(false);
      if (paramAnimRafRef.current !== null) {
        window.cancelAnimationFrame(paramAnimRafRef.current);
      }
    };
  }, []);

  // Reset per-scene state when switching scenes
  useEffect(() => {
    userTouchedParamsRef.current = false;
    setParams(getInitialParamValues(activeScene.visual));
    setSelectedRefIdx(0);
    setVaultPreview(null);
    setShowStageCheckpoint(false);
  }, [activeScene.id, activeScene.visual]);

  // Smoothly animate parameter presets when beat changes
  useEffect(() => {
    const preset = activeBeat.paramPreset;
    if (!preset || userTouchedParamsRef.current) return;

    if (paramAnimRafRef.current !== null) {
      window.cancelAnimationFrame(paramAnimRafRef.current);
      paramAnimRafRef.current = null;
    }

    if (isMinimalMotion) {
      setParams((prev) => ({ ...prev, ...preset }));
      return;
    }

    let startValues: Record<string, number> = {};
    setParams((prev) => {
      startValues = { ...prev };
      return prev;
    });

    const startTime = performance.now();
    const duration = 500;
    const animate = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setParams((prev) => {
        const next = { ...prev };
        for (const [k, target] of Object.entries(preset)) {
          const from = startValues[k] ?? prev[k] ?? target;
          next[k] = from + (target - from) * eased;
        }
        return next;
      });
      if (t < 1) {
        paramAnimRafRef.current = window.requestAnimationFrame(animate);
      } else {
        paramAnimRafRef.current = null;
      }
    };
    paramAnimRafRef.current = window.requestAnimationFrame(animate);
    return () => {
      if (paramAnimRafRef.current !== null) {
        window.cancelAnimationFrame(paramAnimRafRef.current);
        paramAnimRafRef.current = null;
      }
    };
  }, [activeBeat.id, activeBeat.paramPreset, isMinimalMotion]);

  // Smoothly keep the active spoken paragraph centered in the Transcript rail
  useEffect(() => {
    if (railTab === 'transcript' && !theaterMode) {
      activeTranscriptRef.current?.scrollIntoView({
        behavior: isMinimalMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [safeSceneIdx, safeBeatIdx, railTab, theaterMode, isMinimalMotion]);

  // Load cited Course Vault page preview
  useEffect(() => {
    let cancelled = false;
    if (activeRef?.kind === 'vault_asset' && activeRef.assetId) {
      getContextAssetPreview(activeRef.assetId)
        .then((preview) => {
          if (!cancelled) {
            setVaultPreview({ preview, highlightPage: activeRef.pageNumber });
          }
        })
        .catch(() => {
          if (!cancelled) setVaultPreview(null);
        });
    } else {
      setVaultPreview(null);
    }
    return () => {
      cancelled = true;
    };
  }, [activeRef]);

  const advanceAfterBeat = useCallback(() => {
    startFractionRef.current = 0;
    pausedFractionRef.current = 0;

    if (safeBeatIdx + 1 < activeScene.beats.length) {
      setBeatIdx(safeBeatIdx + 1);
      setVisualProgress(0);
      setFallbackSilentBeat(false);
      return;
    }

    setCompletedScenes((prev) => ({ ...prev, [safeSceneIdx]: true }));

    if (activeScene.checkpoint && checkpointAnswers[safeSceneIdx] === undefined) {
      sfx.play('ui_click');
      isPlayingRef.current = false;
      setIsPlaying(false);
      setVisualProgress(1);
      pausedFractionRef.current = 1;
      setShowStageCheckpoint(true);
      return;
    }

    if (safeSceneIdx + 1 < scenes.length) {
      sfx.play('nav_switch');
      setSceneIdx(safeSceneIdx + 1);
      setBeatIdx(0);
      setVisualProgress(0);
      setFallbackSilentBeat(false);
      return;
    }

    setVisualProgress(1);
    pausedFractionRef.current = 1;
    isPlayingRef.current = false;
    setIsPlaying(false);
  }, [
    safeBeatIdx,
    activeScene.beats.length,
    activeScene.checkpoint,
    safeSceneIdx,
    checkpointAnswers,
    scenes.length,
  ]);

  // Eagerly pre-buffer ALL upcoming beats in the current scene (+ next scene's Beat 1)
  // AFTER the current beat has started playing so Beat 1 gets immediate priority!
  useEffect(() => {
    if (
      !voiceEnabled ||
      settings.ttsProvider !== 'builtin_kokoro' ||
      playback.activeSourceId !== beatSourceId ||
      playback.status !== 'playing'
    ) {
      return;
    }
    const upcoming: string[] = [];
    for (let i = safeBeatIdx + 1; i < activeScene.beats.length; i += 1) {
      const t = activeScene.beats[i].narration || activeScene.beats[i].explanation;
      if (t) upcoming.push(t);
    }
    const nextSceneFirst = scenes[safeSceneIdx + 1]?.beats[0];
    if (nextSceneFirst) {
      const t = nextSceneFirst.narration || nextSceneFirst.explanation;
      if (t) upcoming.push(t);
    }
    if (upcoming.length > 0) {
      prewarmNarrationBatch(upcoming, settings, 'narrator');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeScene.id,
    safeBeatIdx,
    safeSceneIdx,
    voiceEnabled,
    playback.activeSourceId,
    playback.status,
    beatSourceId,
    settings.ttsProvider,
    settings.ttsVoiceId,
    settings.ttsSpeed,
  ]);

  // Synchronized Voice Narration Engine (True Pause/Resume + Exact Mid-Beat Seeking!)
  // NOTE: `isPlaying` is intentionally NOT in the dependency array so pausing suspends
  // the live AudioContext in-place instead of killing and restarting from 0%!
  useEffect(() => {
    if (!isPlayingRef.current || !voiceEnabled || fallbackSilentBeat || showStageCheckpoint) {
      return;
    }

    const runId = ++beatRunIdRef.current;
    const startFrac = Math.max(0, Math.min(0.98, startFractionRef.current));
    startFractionRef.current = 0;
    pausedFractionRef.current = startFrac;
    setVisualProgress(startFrac);

    const script = activeBeat.narration || activeBeat.explanation;
    void speakNarration(
      script,
      settings,
      (completed) => {
        if (beatRunIdRef.current !== runId) return;
        if (completed === false) {
          setFallbackSilentBeat(true);
          return;
        }
        advanceAfterBeat();
      },
      {
        role: 'narrator',
        sourceId: beatSourceId,
        startFraction: startFrac,
      },
    );

    return () => {
      beatRunIdRef.current += 1;
      stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    concept.id,
    safeSceneIdx,
    safeBeatIdx,
    voiceEnabled,
    fallbackSilentBeat,
    showStageCheckpoint,
    playTriggerSeq,
    settings.ttsProvider,
    settings.ttsVoiceId,
    settings.ttsSpeed,
  ]);

  // Synchronized Visual Autoplay Clock (when Voice is muted or unavailable)
  useEffect(() => {
    if (!isPlaying || (voiceEnabled && !fallbackSilentBeat) || showStageCheckpoint) {
      return;
    }

    const baseSec = activeBeat.durationSec ?? 5.5;
    const durationMs = Math.max(
      2000,
      (baseSec / Math.max(0.5, settings.ttsSpeed || 1)) * 1000,
    );
    let rafId = 0;
    const startTime = performance.now() - pausedFractionRef.current * durationMs;

    const tick = (now: number) => {
      const frac = Math.max(0, Math.min(1, (now - startTime) / durationMs));
      pausedFractionRef.current = frac;
      setVisualProgress(frac);
      if (frac >= 1) {
        advanceAfterBeat();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isPlaying,
    voiceEnabled,
    fallbackSilentBeat,
    showStageCheckpoint,
    safeSceneIdx,
    safeBeatIdx,
    playTriggerSeq,
    settings.ttsSpeed,
    advanceAfterBeat,
  ]);

  const usingLiveAudio =
    voiceEnabled &&
    !fallbackSilentBeat &&
    playback.activeSourceId === beatSourceId &&
    playback.status !== 'idle';

  const activeBeatProgress = usingLiveAudio ? (playback.progress ?? visualProgress) : visualProgress;

  // Keep pausedFractionRef continuously synced with live progress
  useEffect(() => {
    if (usingLiveAudio && typeof playback.progress === 'number') {
      pausedFractionRef.current = playback.progress;
    }
  }, [usingLiveAudio, playback.progress]);

  const activeCharIndex = useMemo(() => {
    const script = activeBeat.narration || activeBeat.explanation;
    if (usingLiveAudio && typeof playback.activeCharIndex === 'number' && playback.activeCharIndex >= 0) {
      return playback.activeCharIndex;
    }
    if (activeBeatProgress > 0 || isPlaying) {
      return resolveCharIndexForProgress(script, activeBeatProgress);
    }
    return 0;
  }, [
    activeBeat.narration,
    activeBeat.explanation,
    usingLiveAudio,
    playback.activeCharIndex,
    activeBeatProgress,
    isPlaying,
  ]);

  const seekToBeat = useCallback(
    (
      targetSceneIdx: number,
      targetBeatIdx: number,
      beatFrac = 0,
      autoPlay = true,
      playClickSfx = true,
    ) => {
      const clampedFrac = Math.max(0, Math.min(0.98, beatFrac));
      stopSpeaking();
      if (playClickSfx) sfx.play('ui_click');
      setShowStageCheckpoint(false);
      startFractionRef.current = clampedFrac;
      pausedFractionRef.current = clampedFrac;
      setVisualProgress(clampedFrac);
      setSceneIdx(targetSceneIdx);
      setBeatIdx(targetBeatIdx);
      setFallbackSilentBeat(false);
      isPlayingRef.current = autoPlay;
      setIsPlaying(autoPlay);
      if (autoPlay) {
        setPlayTriggerSeq((n) => n + 1);
      }
    },
    [],
  );

  const jumpToBeat = useCallback(
    (targetSceneIdx: number, targetBeatIdx: number, autoPlay = true) => {
      seekToBeat(targetSceneIdx, targetBeatIdx, 0, autoPlay, true);
    },
    [seekToBeat],
  );

  const handleTogglePlayPause = useCallback(() => {
    sfx.play('ui_click');
    if (showStageCheckpoint) {
      setShowStageCheckpoint(false);
    }

    if (isPlayingRef.current) {
      // PAUSE in-place at the exact millisecond!
      const exactFrac = usingLiveAudio
        ? (playback.progress ?? pausedFractionRef.current)
        : pausedFractionRef.current;
      pausedFractionRef.current = exactFrac;
      setVisualProgress(exactFrac);

      if (
        voiceEnabled &&
        !fallbackSilentBeat &&
        playback.activeSourceId === beatSourceId &&
        playback.status === 'playing'
      ) {
        pauseSpeaking();
      } else {
        // Still loading or muted: stop pending load cleanly so resume restarts from exactFrac
        stopSpeaking();
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
      return;
    }

    // UNPAUSE / RESUME from the exact paused millisecond!
    const resumeFrac = pausedFractionRef.current >= 0.99 ? 0 : pausedFractionRef.current;
    isPlayingRef.current = true;
    setIsPlaying(true);

    if (
      voiceEnabled &&
      !fallbackSilentBeat &&
      playback.activeSourceId === beatSourceId &&
      playback.status === 'paused' &&
      resumeFrac > 0
    ) {
      resumeSpeaking();
      return;
    }

    // Otherwise start audio/visual playback directly from `resumeFrac`!
    startFractionRef.current = resumeFrac;
    pausedFractionRef.current = resumeFrac;
    setVisualProgress(resumeFrac);
    setFallbackSilentBeat(false);
    setPlayTriggerSeq((n) => n + 1);
  }, [
    usingLiveAudio,
    voiceEnabled,
    fallbackSilentBeat,
    playback.activeSourceId,
    playback.status,
    playback.progress,
    beatSourceId,
    showStageCheckpoint,
  ]);

  const handlePrevBeat = useCallback(() => {
    if (showStageCheckpoint) {
      setShowStageCheckpoint(false);
      return;
    }
    if (safeBeatIdx > 0) {
      jumpToBeat(safeSceneIdx, safeBeatIdx - 1, isPlaying);
    } else if (safeSceneIdx > 0) {
      const prevScene = scenes[safeSceneIdx - 1];
      jumpToBeat(safeSceneIdx - 1, Math.max(0, prevScene.beats.length - 1), isPlaying);
    }
  }, [showStageCheckpoint, safeBeatIdx, safeSceneIdx, scenes, jumpToBeat, isPlaying]);

  const handleNextBeat = useCallback(() => {
    if (showStageCheckpoint) {
      setShowStageCheckpoint(false);
      if (safeSceneIdx + 1 < scenes.length) {
        jumpToBeat(safeSceneIdx + 1, 0, true);
      } else {
        stopSpeaking();
        void onCompleteLearnStep();
      }
      return;
    }

    if (safeBeatIdx + 1 < activeScene.beats.length) {
      jumpToBeat(safeSceneIdx, safeBeatIdx + 1, isPlaying);
    } else if (activeScene.checkpoint && checkpointAnswers[safeSceneIdx] === undefined) {
      stopSpeaking();
      setIsPlaying(false);
      setCompletedScenes((prev) => ({ ...prev, [safeSceneIdx]: true }));
      setShowStageCheckpoint(true);
    } else if (safeSceneIdx + 1 < scenes.length) {
      setCompletedScenes((prev) => ({ ...prev, [safeSceneIdx]: true }));
      jumpToBeat(safeSceneIdx + 1, 0, isPlaying);
    } else {
      stopSpeaking();
      void onCompleteLearnStep();
    }
  }, [
    showStageCheckpoint,
    safeBeatIdx,
    activeScene.beats.length,
    activeScene.checkpoint,
    checkpointAnswers,
    safeSceneIdx,
    scenes.length,
    jumpToBeat,
    isPlaying,
    onCompleteLearnStep,
  ]);

  const handleReplayConcept = useCallback(() => {
    jumpToBeat(0, 0, true);
  }, [jumpToBeat]);

  // Video keyboard shortcuts (Space, Left/Right, T)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlayPause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextBeat();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevBeat();
      } else if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        sfx.play('ui_click');
        setTheaterMode((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlayPause, handleNextBeat, handlePrevBeat]);

  const handleCycleSpeed = async () => {
    const idx = SPEED_OPTIONS.findIndex((s) => Math.abs(s - settings.ttsSpeed) < 0.05);
    const nextSpeed = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    sfx.play('ui_click');
    resetKokoroSynthesisQueue(false);
    setFallbackSilentBeat(false);
    const updated = await updateAiVoiceSettings({ ttsSpeed: nextSpeed });
    onBootstrapChange(updated);
  };

  const handleVoiceChange = async (voiceId: string) => {
    sfx.play('ui_click');
    resetKokoroSynthesisQueue(false);
    setFallbackSilentBeat(false);
    const updated = await updateAiVoiceSettings({ ttsVoiceId: voiceId });
    onBootstrapChange(updated);
  };

  // Unified flat video timeline & estimated elapsed/total video clock
  const flatBeats = useMemo(() => {
    const speed = Math.max(0.5, settings.ttsSpeed || 1);
    const list: Array<{
      sceneIdx: number;
      beatIdx: number;
      sceneTitle: string;
      beatLabel: string;
      durationSec: number;
      startSec: number;
      isFirstInScene: boolean;
    }> = [];
    let cursorSec = 0;
    scenes.forEach((sc, sI) => {
      sc.beats.forEach((b, bI) => {
        const dur = (b.durationSec ?? 5.5) / speed;
        list.push({
          sceneIdx: sI,
          beatIdx: bI,
          sceneTitle: sc.title,
          beatLabel: b.label,
          durationSec: dur,
          startSec: cursorSec,
          isFirstInScene: bI === 0 && sI > 0,
        });
        cursorSec += dur;
      });
    });
    return { items: list, totalSec: Math.max(1, cursorSec) };
  }, [scenes, settings.ttsSpeed]);

  const currentGlobalBeatIdx = flatBeats.items.findIndex(
    (item) => item.sceneIdx === safeSceneIdx && item.beatIdx === safeBeatIdx,
  );
  const currentBeatMeta = flatBeats.items[currentGlobalBeatIdx];
  const elapsedSec = currentBeatMeta
    ? currentBeatMeta.startSec + currentBeatMeta.durationSec * activeBeatProgress
    : 0;

  const isLastScene = safeSceneIdx + 1 >= scenes.length;
  const isAtVideoEnd =
    !isPlaying &&
    isLastScene &&
    safeBeatIdx + 1 >= activeScene.beats.length &&
    activeBeatProgress >= 0.99;

  return (
    <>
      {/* LEFT PANE (66%, or 100% in Theater Mode): Animated Video Player */}
      <section
        className={`${
          theaterMode ? 'w-full' : 'w-[66%]'
        } h-full bg-white flex flex-col overflow-hidden transition-[width] duration-200`}
      >
        {/* Minimal Video Header */}
        <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className={`${NORDIC.paneHeadingClass} truncate`}>
              C{conceptIndex}: {concept.title}
            </h2>

            {scenes.length > 1 && (
              <div className="flex items-center gap-1 pl-2.5 border-l border-[#E2E8F0] shrink-0">
                {scenes.map((sc, idx) => {
                  const active = idx === safeSceneIdx;
                  const done = Boolean(completedScenes[idx]);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => jumpToBeat(idx, 0, true)}
                      title={`Scene ${idx + 1}: ${sc.title}`}
                      className={`h-6 px-2 rounded text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE]'
                          : done
                            ? 'bg-[#F0FDF4] text-[#15803D] hover:bg-[#DCFCE7]'
                            : 'text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                      }`}
                    >
                      {done && !active && <CheckCircle2 className="w-3 h-3" />}
                      <span>0{idx + 1}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setTheaterMode((v) => !v);
              }}
              className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              title={theaterMode ? 'Show Transcript (T)' : 'Theater Mode (T)'}
            >
              {theaterMode ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Transcript</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Theater</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isLastScene) {
                  stopSpeaking();
                  void onCompleteLearnStep();
                } else {
                  setCompletedScenes((prev) => ({ ...prev, [safeSceneIdx]: true }));
                  jumpToBeat(safeSceneIdx + 1, 0, true);
                }
              }}
              title={isLastScene ? nextStepTooltip || nextStepLabel : 'Skip to next scene'}
              className={`h-7 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <span>{isLastScene ? `Continue: ${nextStepLabel}` : 'Next Scene'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* Click-to-Play/Pause Animated Video Stage */}
        <div
          className="relative flex-1 min-h-0 flex flex-col overflow-hidden cursor-pointer select-none"
          onClick={handleTogglePlayPause}
          title={isPlaying ? 'Click to pause' : 'Click to play'}
        >
          <SceneVisualStage
            sceneTitle={activeScene.title}
            sceneNumber={safeSceneIdx + 1}
            visual={activeScene.visual}
            beats={activeScene.beats}
            activeBeat={activeBeat}
            beatIndex={safeBeatIdx}
            beatProgress={activeBeatProgress}
            params={params}
            onParamChange={(key, val) => {
              userTouchedParamsRef.current = true;
              setParams((prev) => ({ ...prev, [key]: val }));
            }}
            onResetParams={() => {
              userTouchedParamsRef.current = false;
              setParams({
                ...getInitialParamValues(activeScene.visual),
                ...(activeBeat.paramPreset ?? {}),
              });
            }}
            isMinimalMotion={isMinimalMotion}
            isPlaying={isPlaying}
          />

          {/* Subtle Paused / End-of-Video Center Play Button (YouTube-style) */}
          <AnimatePresence>
            {!isPlaying && !showStageCheckpoint && (
              <motion.div
                initial={isMinimalMotion ? false : { opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={isMinimalMotion ? undefined : { opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.15 }}
                className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
              >
                <div className="h-14 w-14 rounded-full bg-[#0F172A]/75 text-white flex items-center justify-center shadow-lg backdrop-blur-[2px]">
                  {isAtVideoEnd ? (
                    <RotateCcw className="w-6 h-6" />
                  ) : (
                    <Play className="w-6 h-6 fill-current ml-0.5" />
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Optional End-of-Scene Pause & Predict Quick Check Overlay */}
          <AnimatePresence>
            {showStageCheckpoint && activeScene.checkpoint && (
              <motion.div
                initial={isMinimalMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={isMinimalMotion ? undefined : { opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-20 bg-[#F8FAFC]/92 backdrop-blur-[2px] flex flex-col items-center justify-center p-6 overflow-y-auto cursor-default"
              >
                <div className="w-full max-w-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono-tabular font-semibold text-[#64748B]">
                      Quick check before moving on
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setShowStageCheckpoint(false);
                      }}
                      className="text-[11.5px] font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    >
                      Back to Video
                    </button>
                  </div>
                  <SceneCheckpointCard
                    checkpoint={activeScene.checkpoint}
                    selectedOption={checkpointAnswers[safeSceneIdx] ?? null}
                    onSelectOption={(optIdx) =>
                      setCheckpointAnswers((prev) => ({ ...prev, [safeSceneIdx]: optIdx }))
                    }
                    onReset={() =>
                      setCheckpointAnswers((prev) => {
                        const next = { ...prev };
                        delete next[safeSceneIdx];
                        return next;
                      })
                    }
                    onContinue={() => {
                      setShowStageCheckpoint(false);
                      if (safeSceneIdx + 1 < scenes.length) {
                        jumpToBeat(safeSceneIdx + 1, 0, true);
                      } else {
                        stopSpeaking();
                        void onCompleteLearnStep();
                      }
                    }}
                    continueLabel={
                      isLastScene ? `Continue: ${nextStepLabel}` : 'Next Scene'
                    }
                    isMinimalMotion={isMinimalMotion}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Clean Video Scrubber & Single-Row Transport Bar */}
        <footer className="px-4 py-2.5 bg-white border-t border-[#E2E8F0] shrink-0 space-y-2">
          {/* Continuous Click-and-Drag Video Scrubber Bar (Seek to any exact point!) */}
          {(() => {
            const overallPct = Math.max(
              0,
              Math.min(100, (elapsedSec / flatBeats.totalSec) * 100),
            );

            const resolvePointAtClientX = (clientX: number) => {
              const el = scrubberRef.current;
              if (!el || flatBeats.items.length === 0) return null;
              const rect = el.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(0.998, (clientX - rect.left) / Math.max(1, rect.width)));
              const targetSec = ratio * flatBeats.totalSec;
              let found = flatBeats.items[flatBeats.items.length - 1];
              for (const item of flatBeats.items) {
                if (targetSec < item.startSec + item.durationSec) {
                  found = item;
                  break;
                }
              }
              const beatFrac = Math.max(
                0,
                Math.min(0.98, (targetSec - found.startSec) / Math.max(0.1, found.durationSec)),
              );
              return {
                pct: ratio * 100,
                timeSec: targetSec,
                item: found,
                beatFrac,
              };
            };

            return (
              <div
                ref={scrubberRef}
                role="slider"
                tabIndex={0}
                aria-label="Seek video position"
                aria-valuemin={0}
                aria-valuemax={Math.round(flatBeats.totalSec)}
                aria-valuenow={Math.round(elapsedSec)}
                onPointerDown={(e) => {
                  const hit = resolvePointAtClientX(e.clientX);
                  if (!hit) return;
                  scrubbingRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekToBeat(
                    hit.item.sceneIdx,
                    hit.item.beatIdx,
                    hit.beatFrac,
                    isPlayingRef.current,
                    true,
                  );
                }}
                onPointerMove={(e) => {
                  const hit = resolvePointAtClientX(e.clientX);
                  if (!hit) return;
                  setHoverScrub({
                    pct: hit.pct,
                    timeSec: hit.timeSec,
                    label: hit.item.beatLabel,
                  });
                  if (scrubbingRef.current) {
                    seekToBeat(
                      hit.item.sceneIdx,
                      hit.item.beatIdx,
                      hit.beatFrac,
                      isPlayingRef.current,
                      false,
                    );
                  }
                }}
                onPointerUp={(e) => {
                  if (scrubbingRef.current) {
                    scrubbingRef.current = false;
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerLeave={() => {
                  if (!scrubbingRef.current) setHoverScrub(null);
                }}
                className="group relative h-5 flex items-center cursor-pointer select-none"
              >
                {/* Hover Timestamp & Segment Preview Tooltip */}
                {hoverScrub && (
                  <div
                    className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-[#0F172A] text-white text-[10.5px] font-mono-tabular whitespace-nowrap shadow-sm z-20"
                    style={{ left: `${Math.max(8, Math.min(92, hoverScrub.pct))}%` }}
                  >
                    {formatClock(hoverScrub.timeSec)} · {hoverScrub.label}
                  </div>
                )}

                {/* Track */}
                <div className="relative w-full h-1.5 group-hover:h-2.5 bg-[#E2E8F0] rounded-full overflow-hidden transition-all">
                  {/* Live Cobalt Progress Fill */}
                  <div
                    className="h-full bg-[#2563EB] rounded-full"
                    style={{ width: `${overallPct}%` }}
                  />

                  {/* Subtle Beat / Chapter Divider Notches */}
                  {flatBeats.items.slice(1).map((item) => {
                    const leftPct = (item.startSec / flatBeats.totalSec) * 100;
                    return (
                      <div
                        key={`notch-${item.sceneIdx}-${item.beatIdx}`}
                        className={`absolute top-0 bottom-0 pointer-events-none ${
                          item.isFirstInScene
                            ? 'w-[2.5px] bg-white'
                            : 'w-[1.5px] bg-white/80'
                        }`}
                        style={{ left: `${leftPct}%` }}
                      />
                    );
                  })}
                </div>

                {/* Crisp Cobalt Playhead Thumb */}
                <div
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#2563EB] ring-2 ring-white shadow-sm opacity-90 group-hover:scale-125 transition-transform"
                  style={{ left: `${overallPct}%` }}
                />
              </div>
            );
          })()}

          {/* Intuitive Video Transport Controls */}
          <div className="flex items-center justify-between gap-2 flex-nowrap">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                disabled={safeSceneIdx === 0 && safeBeatIdx === 0 && !showStageCheckpoint}
                onClick={handlePrevBeat}
                className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                title="Previous segment (Left Arrow)"
                aria-label="Previous segment"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => (isAtVideoEnd ? handleReplayConcept() : handleTogglePlayPause())}
                className={`h-8 w-8 inline-flex items-center justify-center shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
                title={
                  isAtVideoEnd
                    ? 'Replay concept'
                    : isPlaying
                      ? 'Pause (Space)'
                      : 'Play (Space)'
                }
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isAtVideoEnd ? (
                  <RotateCcw className="w-3.5 h-3.5" />
                ) : isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={handleNextBeat}
                className={`h-7 w-7 inline-flex items-center justify-center shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                title="Next segment (Right Arrow)"
                aria-label="Next segment"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>

              <span className="text-[11.5px] text-[#334155] font-mono-tabular pl-2 whitespace-nowrap">
                {formatClock(elapsedSec)}{' '}
                <span className="text-[#94A3B8]">/ {formatClock(flatBeats.totalSec)}</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {synthLoadingUi && (
                <div
                  className="inline-flex items-center gap-2 px-2 h-7 rounded bg-[#EFF6FF] border border-[#BFDBFE] mr-0.5"
                  title={`${synthLoadingUi.label} (${synthLoadingUi.etaText})`}
                >
                  <span className="text-[10.5px] font-mono-tabular font-semibold text-[#1D4ED8] whitespace-nowrap">
                    {synthLoadingUi.label} · {synthLoadingUi.etaText}
                  </span>
                  <div className="w-14 h-1.5 bg-[#DBEAFE] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] rounded-full transition-[width] duration-150"
                      style={{ width: `${synthLoadingUi.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {!synthLoadingUi &&
                settings.ttsProvider === 'builtin_kokoro' &&
                voiceEnabled &&
                !fallbackSilentBeat &&
                kokoroProgress.status === 'loading' && (
                  <span className="text-[10.5px] font-mono-tabular text-[#2563EB] mr-0.5 whitespace-nowrap">
                    Loading model…
                  </span>
                )}

              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  const next = !voiceEnabled;
                  setVoiceEnabled(next);
                  setFallbackSilentBeat(false);
                  if (!next) stopSpeaking();
                }}
                className={`h-7 px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  voiceEnabled
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                    : 'bg-white border-[#CBD5E1] text-[#64748B]'
                }`}
                title={voiceEnabled ? 'Mute voiceover' : 'Enable voiceover'}
              >
                {voiceEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>{voiceEnabled ? 'Voice' : 'Muted'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCycleSpeed()}
                className="h-7 px-2 rounded bg-white border border-[#CBD5E1] text-[11px] font-semibold text-[#334155] font-mono-tabular whitespace-nowrap cursor-pointer hover:border-[#94A3B8]"
                title="Cycle playback speed (0.75x - 2.0x)"
              >
                {settings.ttsSpeed.toFixed(2).replace(/\.00$/, '.0')}x
              </button>

              <div className="inline-flex items-center h-7 px-1.5 rounded bg-white border border-[#CBD5E1]">
                <select
                  value={settings.ttsVoiceId}
                  onChange={(e) => void handleVoiceChange(e.target.value)}
                  className="bg-transparent text-[11px] font-medium text-[#334155] outline-none cursor-pointer max-w-[98px]"
                  aria-label="Narrator voice"
                >
                  {KOKORO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                  <option value="default">System</option>
                </select>
              </div>
            </div>
          </div>
        </footer>
      </section>

      {/* RIGHT PANE (34%): Live Word-Highlighted Narrator Script & Sources */}
      {!theaterMode && (
        <aside className="w-[34%] h-full bg-white flex flex-col overflow-hidden">
          <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-4 h-full">
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setRailTab('transcript');
                }}
                className={`h-full text-[12px] font-semibold border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  railTab === 'transcript'
                    ? 'border-[#2563EB] text-[#2563EB]'
                    : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isPlaying ? 'bg-[#2563EB] animate-pulse' : 'bg-[#CBD5E1]'
                  }`}
                />
                <span>Transcript</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setRailTab('sources');
                }}
                className={`h-full text-[12px] font-semibold border-b-2 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                  railTab === 'sources'
                    ? 'border-[#2563EB] text-[#2563EB]'
                    : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <span>Sources ({refs.length})</span>
              </button>
            </div>

            {activeScene.checkpoint && (
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  if (!showStageCheckpoint) {
                    stopSpeaking();
                    setIsPlaying(false);
                  }
                  setShowStageCheckpoint((v) => !v);
                }}
                className={`h-6 px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  checkpointAnswers[safeSceneIdx] !== undefined
                    ? 'bg-[#F0FDF4] text-[#15803D]'
                    : showStageCheckpoint
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                }`}
                title="Open Quick Check for this scene"
              >
                {checkpointAnswers[safeSceneIdx] !== undefined ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <HelpCircle className="w-3 h-3" />
                )}
                <span>Check</span>
              </button>
            )}
          </header>

          {/* TAB 1: LIVE WORD-BY-WORD HIGHLIGHTED NARRATOR SCRIPT */}
          {railTab === 'transcript' && (
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
              {scenes.map((sc, sI) => {
                const isCurrentScene = sI === safeSceneIdx;
                return (
                  <div key={sc.id} className="py-3.5 px-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10.5px] font-mono-tabular font-bold uppercase tracking-wider ${
                          isCurrentScene ? 'text-[#2563EB]' : 'text-[#94A3B8]'
                        }`}
                      >
                        Scene 0{sI + 1} · {sc.title}
                      </span>
                    </div>

                    <div className="space-y-1">
                      {sc.beats.map((b, bI) => {
                        const isActiveBeat = sI === safeSceneIdx && bI === safeBeatIdx;
                        const isPastBeat =
                          sI < safeSceneIdx || (sI === safeSceneIdx && bI < safeBeatIdx);
                        const beatState: 'past' | 'active' | 'upcoming' = isActiveBeat
                          ? 'active'
                          : isPastBeat
                            ? 'past'
                            : 'upcoming';

                        return (
                          <button
                            key={b.id}
                            ref={isActiveBeat ? activeTranscriptRef : undefined}
                            type="button"
                            onClick={() => {
                              if (isActiveBeat) {
                                handleTogglePlayPause();
                              } else {
                                seekToBeat(sI, bI, 0, true, true);
                              }
                            }}
                            className={`w-full text-left px-3 py-2 rounded-md transition-colors cursor-pointer select-text ${
                              isActiveBeat
                                ? 'bg-[#F8FAFC] border-l-2 border-[#2563EB]'
                                : 'hover:bg-[#F8FAFC] border-l-2 border-transparent'
                            }`}
                          >
                            {isActiveBeat && synthLoadingUi && (
                              <div className="mb-2 space-y-1">
                                <div className="flex items-center justify-between text-[10.5px] font-mono-tabular">
                                  <span className="font-semibold text-[#2563EB]">
                                    {synthLoadingUi.label}
                                  </span>
                                  <span className="text-[#64748B]">
                                    {synthLoadingUi.etaText}
                                  </span>
                                </div>
                                <div className="w-full h-1 bg-[#E2E8F0] rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#2563EB] rounded-full transition-[width] duration-150"
                                    style={{ width: `${synthLoadingUi.percent}%` }}
                                  />
                                </div>
                              </div>
                            )}
                            <p className="text-[13.5px] leading-[1.68]">
                              <HighlightedNarrationText
                                text={b.narration || b.explanation}
                                state={beatState}
                                activeCharIndex={isActiveBeat ? activeCharIndex : -1}
                              />
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    {/* Concise Key Takeaway / Pitfall footer for the active scene */}
                    {isCurrentScene && (sc.keyTakeaway || sc.deepDive?.pitfall) && (
                      <div className="pt-2 space-y-2">
                        {sc.keyTakeaway && (
                          <div className="px-3 py-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] space-y-0.5">
                            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#2563EB] font-mono-tabular">
                              <Sparkles className="w-3 h-3" />
                              <span>Key Takeaway</span>
                            </div>
                            <p className="text-[12px] text-[#0F172A] leading-relaxed select-text">
                              <MathText text={sc.keyTakeaway} />
                            </p>
                          </div>
                        )}

                        {sc.deepDive?.pitfall && (
                          <div className="px-3 py-2 rounded-md bg-[#FFFBEB] border border-[#FDE68A] space-y-0.5">
                            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#B45309]">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Watch Out</span>
                            </div>
                            <p className="text-[12px] text-[#78350F] leading-relaxed select-text">
                              <MathText text={sc.deepDive.pitfall} />
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 2: SOURCES & COURSE CONTEXT VAULT EXCERPT VIEWER */}
          {railTab === 'sources' && (
            <div className="flex-1 min-h-0 overflow-y-auto flex flex-col divide-y divide-[#E2E8F0]">
              {refs.length === 0 ? (
                <div className="p-5 text-[12px] text-[#64748B] leading-relaxed">
                  No external or Context Vault references attached to this scene yet. Upload PDFs or slides to the Course Context Vault and rebuild in Lesson Studio to link page-level citations automatically.
                </div>
              ) : (
                <>
                  <div className="divide-y divide-[#E2E8F0]">
                    {refs.map((ref, idx) => {
                      const selected = idx === selectedRefIdx;
                      return (
                        <div
                          key={`${ref.label}-${idx}`}
                          className={`px-4 py-3 flex items-center justify-between gap-2.5 transition-colors ${
                            selected ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              sfx.play('ui_click');
                              setSelectedRefIdx(idx);
                              if (ref.kind === 'external_url' && ref.url) {
                                void openExternalUrl(ref.url);
                              }
                            }}
                            className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {ref.kind === 'external_url' ? (
                              <ExternalLink className="w-3.5 h-3.5 text-[#2563EB] mt-0.5 shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-[#475569] mt-0.5 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="text-[12px] font-medium text-[#0F172A] truncate">
                                {ref.label}
                              </div>
                              <div className="text-[11px] text-[#64748B] truncate font-mono-tabular">
                                {ref.kind === 'external_url'
                                  ? ref.url
                                  : `Course Vault · Page ${ref.pageNumber ?? 1}`}
                              </div>
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {vaultPreview && (
                    <div className="p-4 bg-[#F8FAFC] space-y-2.5 flex-1">
                      <div className="text-[11px] font-semibold text-[#475569] font-mono-tabular">
                        {vaultPreview.preview.asset.originalFilename}
                        {vaultPreview.highlightPage
                          ? ` · Cited Page ${vaultPreview.highlightPage}`
                          : ''}
                      </div>
                      {(
                        vaultPreview.preview.pages.find(
                          (p) => p.pageNumber === vaultPreview.highlightPage,
                        ) ?? vaultPreview.preview.pages[0]
                      ) ? (
                        <pre className="p-3 bg-white border border-[#E2E8F0] rounded-md text-[12px] text-[#334155] whitespace-pre-wrap font-sans leading-relaxed max-h-72 overflow-y-auto select-text">
                          {
                            (
                              vaultPreview.preview.pages.find(
                                (p) => p.pageNumber === vaultPreview.highlightPage,
                              ) ?? vaultPreview.preview.pages[0]
                            ).text
                          }
                        </pre>
                      ) : (
                        <div className="p-3 bg-white border border-[#E2E8F0] rounded-md text-[12px] text-[#64748B] select-text">
                          {vaultPreview.preview.asset.excerptPreview}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </aside>
      )}
    </>
  );
}
