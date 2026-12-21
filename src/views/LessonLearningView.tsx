import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Captions,
  CheckCircle2,
  ExternalLink,
  FileText,
  HelpCircle,
  Lightbulb,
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
  pauseSpeaking,
  prewarmSlideNarration,
  resumeSpeaking,
  speakNarration,
  stopSpeaking,
  subscribeVoicePlayback,
  VoicePlaybackState,
} from '../audio/voice';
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

type RailTab = 'script' | 'check' | 'sources';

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
  const [showCaptions, setShowCaptions] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);
  const [railTab, setRailTab] = useState<RailTab>('script');

  // Visual progress within the current beat (0..1)
  const [visualProgress, setVisualProgress] = useState(0);
  const [fallbackSilentBeat, setFallbackSilentBeat] = useState(false);

  // Interactive parameter values for the active scene
  const [params, setParams] = useState<Record<string, number>>(() =>
    getInitialParamValues(scenes[0].visual),
  );
  const userTouchedParamsRef = useRef(false);
  const paramAnimRafRef = useRef<number | null>(null);

  // Completion & Pause-and-Predict Checkpoint tracking per scene
  const [completedScenes, setCompletedScenes] = useState<Record<number, boolean>>({});
  const [checkpointAnswers, setCheckpointAnswers] = useState<Record<number, number>>({});
  const [showStageCheckpoint, setShowStageCheckpoint] = useState(false);

  // Voice & Kokoro telemetry
  const [playback, setPlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
    progress: 0,
  });
  const [kokoroProgress, setKokoroProgress] = useState<KokoroLoadProgress>({
    status: 'idle',
    percent: 0,
    message: '',
  });

  // Sources & Context Vault preview
  const [selectedRefIdx, setSelectedRefIdx] = useState(0);
  const [vaultPreview, setVaultPreview] = useState<{
    preview: ContextAssetPreview;
    highlightPage?: number;
  } | null>(null);

  const activeBeatCardRef = useRef<HTMLButtonElement | null>(null);
  const beatPlayStartedAtRef = useRef<number>(0);
  const beatRunIdRef = useRef<number>(0);

  const safeSceneIdx = Math.min(sceneIdx, Math.max(0, scenes.length - 1));
  const activeScene = scenes[safeSceneIdx];
  const safeBeatIdx = Math.min(beatIdx, Math.max(0, activeScene.beats.length - 1));
  const activeBeat = activeScene.beats[safeBeatIdx];
  const refs: SlideReference[] = activeScene.references;
  const activeRef = refs[selectedRefIdx] ?? null;

  const beatSourceId = `explainer-${concept.id}-${safeSceneIdx}-${safeBeatIdx}`;
  const isThisBeatSpeaking =
    playback.activeSourceId === beatSourceId &&
    (playback.status === 'playing' || playback.status === 'loading');

  const isMinimalMotion = settings.animationIntensity === 'minimal';

  // Reset entire player cleanly when switching concepts
  useEffect(() => {
    stopSpeaking();
    setSceneIdx(0);
    setBeatIdx(0);
    setIsPlaying(true);
    setShowStageCheckpoint(false);
    setCompletedScenes({});
    setCheckpointAnswers({});
    setSelectedRefIdx(0);
    setVaultPreview(null);
    setVisualProgress(0);
    setFallbackSilentBeat(false);
    setRailTab('script');
    userTouchedParamsRef.current = false;
    setParams(getInitialParamValues(scenes[0].visual));
  }, [concept.id, scenes]);

  // Subscribe to Kokoro worker load state and voice playback progress
  useEffect(() => {
    const unsubKokoro = subscribeKokoroProgress(setKokoroProgress);
    const unsubVoice = subscribeVoicePlayback(setPlayback);
    return () => {
      unsubKokoro();
      unsubVoice();
      stopSpeaking();
      if (paramAnimRafRef.current !== null) {
        window.cancelAnimationFrame(paramAnimRafRef.current);
      }
    };
  }, []);

  // Initialize interactive scene parameters when switching scenes
  useEffect(() => {
    userTouchedParamsRef.current = false;
    setParams(getInitialParamValues(activeScene.visual));
    setSelectedRefIdx(0);
    setVaultPreview(null);
    setShowStageCheckpoint(false);
  }, [activeScene.id, activeScene.visual]);

  // Smoothly animate interactive parameters to a beat's paramPreset (unless user manually dragged)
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
    const duration = 420;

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

  // Keep active beat card smoothly scrolled into view in the right Script rail
  useEffect(() => {
    if (railTab === 'script' && !theaterMode) {
      activeBeatCardRef.current?.scrollIntoView({
        behavior: isMinimalMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [safeSceneIdx, safeBeatIdx, railTab, theaterMode, isMinimalMotion]);

  // Load Course Vault excerpt automatically when a vault_asset reference is selected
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

  // Helper: locate next beat/scene or trigger checkpoint / end of concept
  const advanceAfterBeat = useCallback(() => {
    if (safeBeatIdx + 1 < activeScene.beats.length) {
      sfx.play('slide_step');
      setBeatIdx(safeBeatIdx + 1);
      setVisualProgress(0);
      setFallbackSilentBeat(false);
      return;
    }

    // Reached end of current scene
    setCompletedScenes((prev) => ({ ...prev, [safeSceneIdx]: true }));

    // If this scene has an unanswered Pause & Predict checkpoint, present it on stage!
    if (activeScene.checkpoint && checkpointAnswers[safeSceneIdx] === undefined) {
      sfx.play('ui_click');
      setIsPlaying(false);
      setVisualProgress(1);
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

    // Completed all scenes in this concept
    setVisualProgress(1);
    setIsPlaying(false);
  }, [
    safeBeatIdx,
    activeScene.beats.length,
    activeScene.checkpoint,
    safeSceneIdx,
    checkpointAnswers,
    scenes.length,
  ]);

  // Prewarm next beat narration in Kokoro worker
  useEffect(() => {
    if (!voiceEnabled) return;
    const nextBeat =
      activeScene.beats[safeBeatIdx + 1] ?? scenes[safeSceneIdx + 1]?.beats[0];
    if (nextBeat?.narration) {
      prewarmSlideNarration(nextBeat.narration, settings, 'narrator');
    }
  }, [activeScene, safeBeatIdx, safeSceneIdx, scenes, voiceEnabled, settings]);

  // Synchronized Audio Playback Engine (Voice ON)
  useEffect(() => {
    if (!isPlaying || !voiceEnabled || fallbackSilentBeat || showStageCheckpoint) {
      return;
    }

    const runId = ++beatRunIdRef.current;
    beatPlayStartedAtRef.current = performance.now();
    setVisualProgress(0);

    const script = activeBeat.narration || activeBeat.explanation;
    void speakNarration(
      script,
      settings,
      () => {
        if (beatRunIdRef.current !== runId) return;
        const elapsed = performance.now() - beatPlayStartedAtRef.current;
        // If TTS returned almost instantaneously (e.g. autoplay blocked or offline fallback),
        // seamlessly fall back to timed visual playback so the explainer never races ahead!
        if (elapsed < 350 && script.length > 18) {
          setFallbackSilentBeat(true);
          return;
        }
        advanceAfterBeat();
      },
      {
        role: 'narrator',
        sourceId: beatSourceId,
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
    isPlaying,
    voiceEnabled,
    fallbackSilentBeat,
    showStageCheckpoint,
    settings.ttsProvider,
    settings.ttsVoiceId,
    settings.ttsSpeed,
  ]);

  // Synchronized Visual Autoplay Clock (Voice OFF or silent fallback)
  useEffect(() => {
    if (!isPlaying || (voiceEnabled && !fallbackSilentBeat) || showStageCheckpoint) {
      return;
    }

    const baseSec = activeBeat.durationSec ?? 5.5;
    const durationMs = Math.max(1800, (baseSec / Math.max(0.5, settings.ttsSpeed || 1)) * 1000);
    let rafId = 0;
    let startTime = performance.now() - visualProgress * durationMs;

    const tick = (now: number) => {
      const frac = Math.max(0, Math.min(1, (now - startTime) / durationMs));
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
    settings.ttsSpeed,
    advanceAfterBeat,
  ]);

  // Live progress value for the active beat (from audio when speaking, or visual clock)
  const activeBeatProgress =
    voiceEnabled && !fallbackSilentBeat && playback.activeSourceId === beatSourceId
      ? playback.progress ?? 0
      : visualProgress;

  const jumpToBeat = useCallback(
    (targetSceneIdx: number, targetBeatIdx: number, autoPlay = true) => {
      stopSpeaking();
      sfx.play('slide_step');
      setShowStageCheckpoint(false);
      setSceneIdx(targetSceneIdx);
      setBeatIdx(targetBeatIdx);
      setVisualProgress(0);
      setFallbackSilentBeat(false);
      setIsPlaying(autoPlay);
    },
    [],
  );

  const handleTogglePlayPause = useCallback(() => {
    sfx.play('ui_click');
    if (showStageCheckpoint) {
      setShowStageCheckpoint(false);
    }

    // If paused mid-audio on the exact same beat, resume natively!
    if (
      !isPlaying &&
      voiceEnabled &&
      !fallbackSilentBeat &&
      playback.activeSourceId === beatSourceId &&
      playback.status === 'paused'
    ) {
      resumeSpeaking();
      setIsPlaying(true);
      return;
    }

    if (isPlaying) {
      if (voiceEnabled && !fallbackSilentBeat && playback.activeSourceId === beatSourceId) {
        pauseSpeaking();
      } else {
        stopSpeaking();
      }
      setIsPlaying(false);
    } else {
      // If we were at the very end (100% progress on last beat), replay from current beat
      if (visualProgress >= 0.99) {
        setVisualProgress(0);
        setFallbackSilentBeat(false);
      }
      setIsPlaying(true);
    }
  }, [
    isPlaying,
    voiceEnabled,
    fallbackSilentBeat,
    playback.activeSourceId,
    playback.status,
    beatSourceId,
    showStageCheckpoint,
    visualProgress,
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

  const handleReplayBeat = useCallback(() => {
    stopSpeaking();
    sfx.play('ui_click');
    setShowStageCheckpoint(false);
    setVisualProgress(0);
    setFallbackSilentBeat(false);
    // Force re-trigger even if already playing
    setIsPlaying(false);
    window.setTimeout(() => setIsPlaying(true), 20);
  }, []);

  // Video-player keyboard controls (Space, Arrows, C, T)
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
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        sfx.play('ui_click');
        setShowCaptions((v) => !v);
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
    const updated = await updateAiVoiceSettings({ ttsSpeed: nextSpeed });
    onBootstrapChange(updated);
  };

  const handleVoiceChange = async (voiceId: string) => {
    sfx.play('ui_click');
    const updated = await updateAiVoiceSettings({ ttsVoiceId: voiceId });
    onBootstrapChange(updated);
  };

  // Compute global beat index across all scenes for unified scrubber
  const flatBeats = useMemo(() => {
    const list: Array<{
      sceneIdx: number;
      beatIdx: number;
      sceneTitle: string;
      beatLabel: string;
      isFirstInScene: boolean;
    }> = [];
    scenes.forEach((sc, sI) => {
      sc.beats.forEach((b, bI) => {
        list.push({
          sceneIdx: sI,
          beatIdx: bI,
          sceneTitle: sc.title,
          beatLabel: b.label,
          isFirstInScene: bI === 0 && sI > 0,
        });
      });
    });
    return list;
  }, [scenes]);

  const currentGlobalBeatIdx = flatBeats.findIndex(
    (item) => item.sceneIdx === safeSceneIdx && item.beatIdx === safeBeatIdx,
  );

  // Extract key glossary elements from the active scene's visual spec for the Check tab
  const glossaryItems = useMemo(() => {
    const v = activeScene.visual;
    if (v.terms && v.terms.length > 0) {
      return v.terms.map((t) => ({
        title: `${t.symbol} — ${t.name}`,
        meta: t.unit,
        detail: t.role,
      }));
    }
    if (v.nodes && v.nodes.length > 0) {
      return v.nodes.map((n) => ({
        title: n.label,
        meta: n.sublabel,
        detail: n.detail || '',
      }));
    }
    if (v.layers && v.layers.length > 0) {
      return v.layers.map((l) => ({
        title: l.label,
        meta: l.metric,
        detail: l.detail || l.summary,
      }));
    }
    if (v.stages && v.stages.length > 0) {
      return v.stages.map((st) => ({
        title: `${st.stepLabel}: ${st.title}`,
        meta: st.stateBadge,
        detail: st.summary,
      }));
    }
    return [];
  }, [activeScene.visual]);

  const isLastScene = safeSceneIdx + 1 >= scenes.length;
  const isAtVeryEnd = isLastScene && safeBeatIdx + 1 >= activeScene.beats.length;

  return (
    <>
      {/* LEFT PANE (68%, or 100% in Theater Mode): Interactive Visual Explainer Cinema */}
      <section
        className={`${
          theaterMode ? 'w-full' : 'w-[68%]'
        } h-full bg-white flex flex-col overflow-hidden transition-[width] duration-200`}
      >
        {/* Top Cinema Header */}
        <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className={`${NORDIC.paneHeadingClass} truncate`}>
              C{conceptIndex}: {concept.title}
            </h2>

            {/* Compact Scene Chapter Selector */}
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
                className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                  showStageCheckpoint
                    ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                    : checkpointAnswers[safeSceneIdx] !== undefined
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                      : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC]'
                }`}
                title="Open Pause & Predict checkpoint for this scene"
              >
                {checkpointAnswers[safeSceneIdx] !== undefined ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <HelpCircle className="w-3.5 h-3.5 text-[#2563EB]" />
                )}
                <span>Check</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setTheaterMode((v) => !v);
              }}
              className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              title={theaterMode ? 'Show Script & Sources rail (T)' : 'Expand Stage / Theater Mode (T)'}
            >
              {theaterMode ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Notes</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Expand</span>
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
              title={isLastScene ? nextStepTooltip || nextStepLabel : 'Go to next scene'}
              className={`h-7 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <span>{isLastScene ? `Continue: ${nextStepLabel}` : 'Next Scene'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* Active Scene & Beat Storyboard Header Strip */}
        <div className="px-5 py-2.5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[10.5px] font-mono-tabular font-bold uppercase tracking-wider text-[#2563EB] shrink-0">
                Scene 0{safeSceneIdx + 1}
              </span>
              <h3 className="text-[15px] font-bold text-[#0F172A] tracking-tight truncate">
                {activeScene.title}
              </h3>
            </div>
            <motion.p
              key={activeBeat.id}
              initial={isMinimalMotion ? false : { opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="text-[12.5px] text-[#334155] truncate mt-0.5 select-text"
            >
              <span className="font-semibold text-[#0F172A] mr-1.5">
                {activeBeat.headline}:
              </span>
              {activeBeat.explanation}
            </motion.p>
          </div>

          {isAtVeryEnd && !isPlaying && (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                void onCompleteLearnStep();
              }}
              className="h-7 px-2.5 rounded-md bg-[#F0FDF4] border border-[#86EFAC] text-[#15803D] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer hover:bg-[#DCFCE7]"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Ready to Teach</span>
            </button>
          )}
        </div>

        {/* Main Visual Cinema Stage + Optional Stage Checkpoint Overlay */}
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <SceneVisualStage
            visual={activeScene.visual}
            activeBeat={activeBeat}
            beatIndex={safeBeatIdx}
            totalBeats={activeScene.beats.length}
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

          {/* Optional Synchronized Closed-Caption Bar */}
          {showCaptions && !showStageCheckpoint && (
            <div className="px-5 py-2 bg-white/95 border-t border-[#E2E8F0] flex items-center gap-2.5 shrink-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isPlaying ? 'bg-[#2563EB] animate-pulse' : 'bg-[#CBD5E1]'
                }`}
              />
              <p className="text-[12.5px] text-[#0F172A] leading-snug line-clamp-2 select-text">
                {activeBeat.narration}
              </p>
            </div>
          )}

          {/* On-Stage Pause & Predict Interactive Checkpoint Overlay */}
          <AnimatePresence>
            {showStageCheckpoint && activeScene.checkpoint && (
              <motion.div
                initial={isMinimalMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={isMinimalMotion ? undefined : { opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="absolute inset-0 z-20 bg-[#F8FAFC]/92 backdrop-blur-[2px] flex flex-col items-center justify-center p-6 overflow-y-auto"
              >
                <div className="w-full max-w-2xl space-y-2.5">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setShowStageCheckpoint(false);
                      }}
                      className="text-[11.5px] font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    >
                      Back to Visual Stage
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

        {/* Bottom Interactive Video Transport & Segmented Timeline Bar */}
        <footer className="px-4 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] shrink-0 space-y-2">
          {/* Segmented Chapter + Beat Scrubber */}
          <div
            className="flex items-center gap-1 h-4"
            role="group"
            aria-label="Interactive lesson timeline"
          >
            {flatBeats.map((item, globalIdx) => {
              const isPast = globalIdx < currentGlobalBeatIdx;
              const isCurrent = globalIdx === currentGlobalBeatIdx;
              const fillPct = isPast
                ? 100
                : isCurrent
                  ? Math.max(4, Math.min(100, activeBeatProgress * 100))
                  : 0;

              return (
                <button
                  key={`${item.sceneIdx}-${item.beatIdx}`}
                  type="button"
                  onClick={() => jumpToBeat(item.sceneIdx, item.beatIdx, true)}
                  title={`Scene ${item.sceneIdx + 1} (${item.sceneTitle}) · Beat ${
                    item.beatIdx + 1
                  }: ${item.beatLabel}`}
                  className={`group flex-1 h-4 flex items-center cursor-pointer ${
                    item.isFirstInScene ? 'ml-1.5' : ''
                  }`}
                >
                  <div className="w-full h-1.5 group-hover:h-2.5 rounded-full bg-[#E2E8F0] overflow-hidden transition-all">
                    <div
                      className={`h-full rounded-full ${
                        isCurrent ? 'bg-[#2563EB]' : 'bg-[#60A5FA]'
                      }`}
                      style={{
                        width: `${fillPct}%`,
                        transition: isCurrent ? 'none' : 'width 180ms ease',
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Video Transport Controls Row — strictly single-row */}
          <div className="flex items-center justify-between gap-2 flex-nowrap">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                disabled={safeSceneIdx === 0 && safeBeatIdx === 0 && !showStageCheckpoint}
                onClick={handlePrevBeat}
                className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                title="Previous beat (Left Arrow)"
                aria-label="Previous beat"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleTogglePlayPause}
                className={`h-7 w-7 inline-flex items-center justify-center shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
                title={isPlaying ? 'Pause explainer (Space)' : 'Play explainer (Space)'}
                aria-label={isPlaying ? 'Pause explainer' : 'Play explainer'}
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={handleNextBeat}
                className={`h-7 w-7 inline-flex items-center justify-center shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                title="Next beat (Right Arrow)"
                aria-label="Next beat"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleReplayBeat}
                className={`h-7 w-7 inline-flex items-center justify-center shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                title="Replay current beat"
                aria-label="Replay current beat"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <span className="text-[11px] text-[#475569] font-mono-tabular pl-1.5 whitespace-nowrap truncate">
                {currentGlobalBeatIdx + 1}/{flatBeats.length}
                <span className="hidden 2xl:inline text-[#94A3B8] mx-1.5">·</span>
                <span className="hidden 2xl:inline text-[#0F172A] font-medium">
                  {activeBeat.label}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {settings.ttsProvider === 'builtin_kokoro' &&
                voiceEnabled &&
                !fallbackSilentBeat &&
                (kokoroProgress.status === 'loading' ||
                  (isThisBeatSpeaking && playback.status === 'loading')) && (
                  <span className="text-[10.5px] font-mono-tabular text-[#2563EB] mr-0.5 whitespace-nowrap">
                    {kokoroProgress.status === 'loading'
                      ? `Kokoro ${kokoroProgress.percent}%`
                      : 'Voice…'}
                  </span>
                )}

              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setShowCaptions((v) => !v);
                }}
                className={`h-7 px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  showCaptions
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                    : 'bg-white border-[#CBD5E1] text-[#64748B]'
                }`}
                title="Toggle Closed Captions (C)"
              >
                <Captions className="w-3.5 h-3.5" />
                <span>CC</span>
              </button>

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
                title={
                  voiceEnabled
                    ? 'Voice narration active (click for silent visual autoplay)'
                    : 'Silent visual playback (click to enable voice narration)'
                }
              >
                {voiceEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>{voiceEnabled ? 'Voice' : 'Silent'}</span>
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

      {/* RIGHT PANE (32%): Synchronized Companion Rail (Script & Notes / Check / Sources) */}
      {!theaterMode && (
        <aside className="w-[32%] h-full bg-white flex flex-col overflow-hidden">
          <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-3.5 h-full overflow-x-auto">
              {(
                [
                  { id: 'script', label: 'Notes' },
                  { id: 'check', label: 'Check' },
                  { id: 'sources', label: `Sources (${refs.length})` },
                ] as const
              ).map((tab) => {
                const active = railTab === tab.id;
                const checkDone =
                  tab.id === 'check' && checkpointAnswers[safeSceneIdx] !== undefined;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      sfx.play('ui_click');
                      setRailTab(tab.id);
                    }}
                    className={`h-full text-[12px] font-semibold border-b-2 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#2563EB] text-[#2563EB]'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {checkDone && <CheckCircle2 className="w-3 h-3 text-[#16A34A]" />}
                  </button>
                );
              })}
            </div>
          </header>

          {/* TAB 1: SYNCHRONIZED SCRIPT, BEAT BREAKDOWN & DEEP DIVE NOTES */}
          {railTab === 'script' && (
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
              {/* Interactive Beat Timeline List */}
              <div className="p-3 space-y-1.5">
                <div className="px-1 flex items-center justify-between">
                  <span className="text-[10.5px] font-mono-tabular font-semibold uppercase tracking-wider text-[#64748B]">
                    Scene Beats
                  </span>
                  <span className="text-[10.5px] font-mono-tabular text-[#94A3B8]">
                    Click to jump
                  </span>
                </div>

                {activeScene.beats.map((b, idx) => {
                  const isCurrent = idx === safeBeatIdx;
                  const isPast = idx < safeBeatIdx;

                  return (
                    <button
                      key={b.id}
                      ref={isCurrent ? activeBeatCardRef : undefined}
                      type="button"
                      onClick={() => jumpToBeat(safeSceneIdx, idx, true)}
                      className={`w-full p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#EFF6FF]/75 border-[#2563EB]'
                          : isPast
                            ? 'bg-white border-[#E2E8F0] hover:bg-[#F8FAFC]'
                            : 'bg-[#F8FAFC]/70 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`text-[10.5px] font-mono-tabular font-bold shrink-0 ${
                              isCurrent
                                ? 'text-[#2563EB]'
                                : isPast
                                  ? 'text-[#16A34A]'
                                  : 'text-[#64748B]'
                            }`}
                          >
                            0{idx + 1}
                          </span>
                          <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                            {b.headline}
                          </span>
                        </div>
                        {isCurrent && (
                          <span className="text-[10px] font-mono-tabular font-semibold text-[#2563EB] shrink-0">
                            {isPlaying ? 'Playing' : 'Focused'}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-[#334155] leading-relaxed select-text">
                        {b.explanation}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Key Takeaway */}
              {activeScene.keyTakeaway && (
                <div className="p-4 bg-[#F8FAFC]/60 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] font-mono-tabular">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Key Takeaway</span>
                  </div>
                  <p className="text-[12.5px] text-[#0F172A] leading-relaxed font-medium select-text">
                    {activeScene.keyTakeaway}
                  </p>
                </div>
              )}

              {/* Deep-Dive Intuition, Common Pitfall & Worked Example */}
              {activeScene.deepDive && (
                <div className="p-4 space-y-3">
                  {activeScene.deepDive.intuition && (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0369A1]">
                        <Lightbulb className="w-3.5 h-3.5" />
                        <span>Mental Model &amp; Intuition</span>
                      </div>
                      <p className="text-[12px] text-[#334155] leading-relaxed select-text">
                        {activeScene.deepDive.intuition}
                      </p>
                    </div>
                  )}

                  {activeScene.deepDive.pitfall && (
                    <div className="p-3 rounded-md bg-[#FFFBEB] border border-[#FDE68A] space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#B45309]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Watch Out — Common Misconception</span>
                      </div>
                      <p className="text-[12px] text-[#78350F] leading-relaxed select-text">
                        {activeScene.deepDive.pitfall}
                      </p>
                    </div>
                  )}

                  {activeScene.deepDive.workedExample && (
                    <div className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#334155]">
                        <BookOpen className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>Worked Mini-Example</span>
                      </div>
                      <p className="text-[12px] text-[#0F172A] font-mono-tabular leading-relaxed select-text">
                        {activeScene.deepDive.workedExample}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PAUSE & PREDICT CHECKPOINT + KEY ELEMENTS GLOSSARY */}
          {railTab === 'check' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {activeScene.checkpoint ? (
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
                  compact
                  isMinimalMotion={isMinimalMotion}
                />
              ) : (
                <div className="p-4 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-[12px] text-[#64748B] leading-relaxed">
                  No micro-checkpoint attached to this scene. Use the visual stage to test your intuition, then teach it back during the Teach step.
                </div>
              )}

              {glossaryItems.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[10.5px] font-mono-tabular font-semibold uppercase tracking-wider text-[#64748B]">
                    Key Elements in This Scene
                  </div>
                  <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg bg-white overflow-hidden">
                    {glossaryItems.map((item, idx) => (
                      <div key={idx} className="p-3 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-semibold text-[#0F172A]">
                            {item.title}
                          </span>
                          {item.meta && (
                            <span className="text-[10.5px] font-mono-tabular text-[#64748B]">
                              {item.meta}
                            </span>
                          )}
                        </div>
                        {item.detail && (
                          <p className="text-[11.5px] text-[#475569] leading-relaxed select-text">
                            {item.detail}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CLICKABLE SOURCES & COURSE CONTEXT VAULT EXCERPT VIEWER */}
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

                  {/* In-App Cited Vault Excerpt Viewer */}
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
