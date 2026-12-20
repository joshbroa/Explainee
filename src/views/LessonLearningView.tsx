import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  KOKORO_VOICES,
  KokoroLoadProgress,
  subscribeKokoroProgress,
} from '../audio/kokoro';
import { sfx } from '../audio/sfx';
import {
  prewarmSlideNarration,
  speakNarration,
  stopSpeaking,
  subscribeVoicePlayback,
  VoicePlaybackState,
} from '../audio/voice';
import {
  getContextAssetPreview,
  openExternalUrl,
  updateAiVoiceSettings,
} from '../lib/tauri';
import { NORDIC } from '../theme/nordic';
import {
  AnimatedSlide,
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
  onBootstrapChange: (next: BootstrapState) => void;
  onCompleteLearnStep: () => Promise<void>;
}

function parseSlides(concept: ConceptRecord): AnimatedSlide[] {
  try {
    const arr = JSON.parse(concept.slideDeckJson) as AnimatedSlide[];
    if (Array.isArray(arr) && arr.length > 0) {
      return arr.map((s) => ({
        title: s.title || concept.title,
        steps: Array.isArray(s.steps) && s.steps.length > 0 ? s.steps : [concept.teachingGoal || 'Core concept overview'],
        diagramCaption: s.diagramCaption,
        narrationScript: s.narrationScript || '',
        references: Array.isArray(s.references) ? s.references : [],
      }));
    }
  } catch {
    // fallback below
  }

  return [
    {
      title: concept.title,
      steps: [
        concept.teachingGoal || `Understand the core physical or logical mechanism of ${concept.title}.`,
        'Trace how each variable drives the observed outcome without hand-waving.',
        'Prepare to explain this concept clearly in your own words during the Teach turn.',
      ],
      diagramCaption: `${concept.title} — Conceptual Model`,
      narrationScript: `Let's study ${concept.title}. ${
        concept.teachingGoal || 'Focus on building clear first-principles intuition before teaching it back.'
      }`,
      references: [],
    },
  ];
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

export function LessonLearningView({
  concept,
  conceptIndex,
  settings,
  nextStepLabel,
  onBootstrapChange,
  onCompleteLearnStep,
}: LessonLearningViewProps) {
  const slides = parseSlides(concept);
  const [slideIdx, setSlideIdx] = useState(0);
  const [revealedStep, setRevealedStep] = useState(1);
  const [autoNarrate, setAutoNarrate] = useState(true);
  const [playback, setPlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
  });
  const [kokoroProgress, setKokoroProgress] = useState<KokoroLoadProgress>({
    status: 'idle',
    percent: 0,
    message: '',
  });
  const [selectedRefIdx, setSelectedRefIdx] = useState<number>(0);
  const [vaultPreview, setVaultPreview] = useState<{
    preview: ContextAssetPreview;
    highlightPage?: number;
  } | null>(null);

  const activeSlide = slides[Math.min(slideIdx, slides.length - 1)];
  const totalSteps = Math.max(1, activeSlide.steps.length);
  const refs: SlideReference[] = activeSlide.references ?? [];
  const activeRef = refs[selectedRefIdx] ?? null;
  const slideSourceId = `slide-${concept.id}-${slideIdx}`;
  const isThisSlideActive =
    playback.activeSourceId === slideSourceId && playback.status !== 'idle';

  useEffect(() => {
    setSlideIdx(0);
    setRevealedStep(1);
    setSelectedRefIdx(0);
    setVaultPreview(null);
    stopSpeaking();
  }, [concept.id]);

  useEffect(() => {
    const unsubKokoro = subscribeKokoroProgress(setKokoroProgress);
    const unsubVoice = subscribeVoicePlayback(setPlayback);
    return () => {
      unsubKokoro();
      unsubVoice();
      stopSpeaking();
    };
  }, []);

  // Automatically narrate each slide when opened or switched (and prewarm next slide in worker)
  useEffect(() => {
    const script =
      activeSlide.narrationScript ||
      `${activeSlide.title}. ${activeSlide.steps.join(' ')}`;

    if (autoNarrate && script.trim()) {
      void speakNarration(script, settings, undefined, {
        role: 'narrator',
        sourceId: slideSourceId,
      });
    }

    const nextSlide = slides[slideIdx + 1];
    if (nextSlide) {
      const nextScript =
        nextSlide.narrationScript ||
        `${nextSlide.title}. ${nextSlide.steps.join(' ')}`;
      prewarmSlideNarration(nextScript, settings, 'narrator');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [concept.id, slideIdx, autoNarrate]);

  // Load vault excerpt automatically when a vault_asset reference is selected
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

  const handleTogglePlay = async () => {
    if (isThisSlideActive) {
      stopSpeaking();
      return;
    }
    const script =
      activeSlide.narrationScript ||
      `${activeSlide.title}. ${activeSlide.steps.join(' ')}`;
    await speakNarration(script, settings, undefined, {
      role: 'narrator',
      sourceId: slideSourceId,
    });
  };

  const handleRevealNext = () => {
    sfx.play('slide_step');
    if (revealedStep < totalSteps) {
      setRevealedStep((s) => s + 1);
    } else if (slideIdx + 1 < slides.length) {
      stopSpeaking();
      setSlideIdx((i) => i + 1);
      setRevealedStep(1);
      setSelectedRefIdx(0);
    } else {
      stopSpeaking();
      void onCompleteLearnStep();
    }
  };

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

  const isLastStepOfConcept =
    slideIdx + 1 >= slides.length && revealedStep >= totalSteps;

  const isMinimalMotion = settings.animationIntensity === 'minimal';

  return (
    <>
      {/* Left 66%: Animated Slide Stage + Bottom Synced Kokoro-82M Narration Dock */}
      <section className="w-[66%] h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className={`${NORDIC.paneHeadingClass} truncate`}>
              Concept C{conceptIndex}: {concept.title}
            </h2>
            <span className="text-[11px] text-[#64748B] font-mono-tabular shrink-0">
              Slide {slideIdx + 1} / {slides.length} · Step {revealedStep} / {totalSteps}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {slides.length > 1 && (
              <div className="inline-flex items-center gap-0.5 mr-1">
                <button
                  type="button"
                  disabled={slideIdx === 0}
                  onClick={() => {
                    stopSpeaking();
                    setSlideIdx((i) => Math.max(0, i - 1));
                    setRevealedStep(1);
                  }}
                  className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
                  title="Previous slide"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={slideIdx + 1 >= slides.length}
                  onClick={() => {
                    stopSpeaking();
                    setSlideIdx((i) => Math.min(slides.length - 1, i + 1));
                    setRevealedStep(1);
                  }}
                  className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
                  title="Next slide"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleRevealNext}
              className={`h-7 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <span>
                {isLastStepOfConcept
                  ? `Continue: ${nextStepLabel}`
                  : revealedStep >= totalSteps
                    ? 'Next Slide'
                    : 'Reveal Next Step'}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* Animated Slide Canvas & Step-Reveal Cards */}
        <div className="flex-1 min-h-0 p-5 flex flex-col gap-4 overflow-y-auto bg-white">
          {/* Animated Diagram Stage */}
          <div className="min-h-[170px] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-5 flex flex-col justify-between gap-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold text-[#2563EB] font-mono-tabular">
                SLIDE 0{slideIdx + 1}
              </span>
              {activeSlide.diagramCaption && (
                <span className="text-[11px] text-[#64748B] truncate">
                  {activeSlide.diagramCaption}
                </span>
              )}
            </div>

            <motion.div
              key={`${concept.id}-${slideIdx}`}
              initial={isMinimalMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
              className="space-y-3"
            >
              <h3 className="text-[18px] font-bold text-[#0F172A] tracking-tight leading-snug">
                {activeSlide.title}
              </h3>

              {/* Visual animated progression track */}
              <div className="flex items-center gap-2 pt-1">
                {activeSlide.steps.map((_, idx) => {
                  const active = idx < revealedStep;
                  return (
                    <div
                      key={idx}
                      className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${
                        active ? 'bg-[#2563EB]' : 'bg-[#E2E8F0]'
                      }`}
                    />
                  );
                })}
              </div>
            </motion.div>
          </div>

          {/* Progressive Step Reveal Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeSlide.steps.map((stepText, idx) => {
              const stepNum = idx + 1;
              const visible = stepNum <= revealedStep;
              const current = stepNum === revealedStep;
              return (
                <motion.button
                  key={`${slideIdx}-${idx}`}
                  type="button"
                  initial={isMinimalMotion ? false : { opacity: 0.5, scale: 0.99 }}
                  animate={{ opacity: visible ? 1 : 0.55, scale: 1 }}
                  transition={{ duration: 0.18 }}
                  onClick={() => {
                    sfx.play('slide_step');
                    setRevealedStep(stepNum);
                  }}
                  className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    current
                      ? 'bg-[#EFF6FF]/60 border-[#2563EB]'
                      : visible
                        ? 'bg-white border-[#E2E8F0]'
                        : 'bg-[#F8FAFC] border-dashed border-[#CBD5E1]'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <span
                      className={`text-[11px] font-semibold font-mono-tabular ${
                        current ? 'text-[#2563EB]' : 'text-[#64748B]'
                      }`}
                    >
                      0{stepNum}
                    </span>
                    <span className="text-[11px] font-semibold text-[#475569]">
                      {visible ? 'Revealed' : 'Locked step'}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#0F172A] leading-relaxed">
                    {visible ? stepText : 'Click Reveal Next Step to uncover this explanation step.'}
                  </p>
                </motion.button>
              );
            })}
          </div>
        </div>

        {/* Bottom Synced Narration Bar (Powered by Built-In Kokoro-82M Neural TTS) */}
        <footer className="px-4 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] shrink-0 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] text-[#334155] leading-snug truncate">
              <span className="font-semibold text-[#2563EB] mr-2">Narration:</span>
              {activeSlide.narrationScript || activeSlide.steps[revealedStep - 1]}
            </p>
            {settings.ttsProvider === 'builtin_kokoro' &&
              (kokoroProgress.status === 'loading' ||
                (isThisSlideActive && playback.status === 'loading')) && (
                <span className="text-[11px] font-mono-tabular text-[#2563EB] shrink-0">
                  {kokoroProgress.status === 'loading'
                    ? `Loading Kokoro-82M (${kokoroProgress.percent}%)`
                    : 'Synthesizing voice...'}
                </span>
              )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleTogglePlay()}
                className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${
                  isThisSlideActive
                    ? 'rounded-md bg-[#E11D48] hover:bg-[#BE123C] text-white transition-colors'
                    : NORDIC.primaryBtn
                }`}
                title={isThisSlideActive ? 'Stop narration' : 'Play neural narration'}
                aria-label={isThisSlideActive ? 'Stop narration' : 'Play neural narration'}
              >
                {isThisSlideActive ? (
                  <Square className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
              </button>
              <div className="w-36 h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-300"
                  style={{ width: `${(revealedStep / totalSteps) * 100}%` }}
                />
              </div>
              <span className="text-[11px] text-[#64748B] font-mono-tabular">
                Step {revealedStep}/{totalSteps}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  const next = !autoNarrate;
                  setAutoNarrate(next);
                  if (!next) stopSpeaking();
                }}
                className={`h-7 px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  autoNarrate
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                    : 'bg-white border-[#CBD5E1] text-[#64748B]'
                }`}
                title={
                  autoNarrate
                    ? 'Auto-play narration enabled (click to disable)'
                    : 'Auto-play narration disabled (click to enable)'
                }
              >
                {autoNarrate ? (
                  <Volume2 className="w-3 h-3" />
                ) : (
                  <VolumeX className="w-3 h-3" />
                )}
                <span>Auto</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCycleSpeed()}
                className="h-7 px-2 rounded bg-white border border-[#CBD5E1] text-[11px] font-semibold text-[#334155] font-mono-tabular cursor-pointer"
                title="Cycle playback speed (0.75x - 2.0x)"
              >
                {settings.ttsSpeed.toFixed(2).replace(/\.00$/, '.0')}x
              </button>

              <div className="inline-flex items-center gap-1.5 h-7 px-2 rounded bg-white border border-[#CBD5E1]">
                <Volume2 className="w-3 h-3 text-[#2563EB] shrink-0" />
                <select
                  value={settings.ttsVoiceId}
                  onChange={(e) => void handleVoiceChange(e.target.value)}
                  className="bg-transparent text-[11px] font-medium text-[#334155] outline-none cursor-pointer"
                >
                  {KOKORO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} · Kokoro
                    </option>
                  ))}
                  <option value="default">System Voice</option>
                </select>
              </div>
            </div>
          </div>
        </footer>
      </section>

      {/* Right 34%: Clickable Sources & References */}
      <aside className="w-[34%] h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <h2 className={NORDIC.paneHeadingClass}>Sources & References</h2>
          <span className="text-[11px] text-[#64748B] font-mono-tabular">{refs.length}</span>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col divide-y divide-[#E2E8F0]">
          {refs.length === 0 ? (
            <div className="p-5 text-[12px] text-[#64748B] leading-relaxed">
              No external or Context Vault references attached to this slide yet. Upload PDFs or slides to the Course Context Vault and rebuild in Lesson Studio to link page-level citations automatically.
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
                    <pre className="p-3 bg-white border border-[#E2E8F0] rounded-md text-[12px] text-[#334155] whitespace-pre-wrap font-sans leading-relaxed max-h-72 overflow-y-auto">
                      {
                        (
                          vaultPreview.preview.pages.find(
                            (p) => p.pageNumber === vaultPreview.highlightPage,
                          ) ?? vaultPreview.preview.pages[0]
                        ).text
                      }
                    </pre>
                  ) : (
                    <div className="p-3 bg-white border border-[#E2E8F0] rounded-md text-[12px] text-[#64748B]">
                      {vaultPreview.preview.asset.excerptPreview}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
