import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileCheck2,
  Flag,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import { MathText } from '../components/common/MathText';
import { ChessRatingGlyph } from '../components/teaching/ChessRatingGlyph';
import {
  renderWhiteboardStrokesToPngBase64,
  WhiteboardHandle,
  WhiteboardPane,
  WhiteboardStroke,
} from '../components/teaching/WhiteboardPane';
import {
  cancelPracticePaper,
  getPracticePaperReview,
  getPracticePoolSummary,
  startPracticePaper,
  submitPracticePaper,
} from '../lib/tauri';
import { CHESS_RATINGS, ChessRatingId, NORDIC } from '../theme/nordic';
import {
  PracticePaperReviewView,
  PracticePaperSessionView,
  PracticePoolSummary,
} from '../types/domain';

interface PracticeViewProps {
  onNavigateCourses: () => void;
  onNavigateConsolidation: () => void;
}

interface QuestionDraftState {
  text: string;
  strokes: WhiteboardStroke[];
  flagged: boolean;
  elapsedSeconds: number;
}

interface FrozenSnapshotEntry {
  text: string;
  strokes: WhiteboardStroke[];
  elapsedSeconds: number;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function cloneStrokes(strokes: WhiteboardStroke[]): WhiteboardStroke[] {
  return strokes.map((s) => ({
    ...s,
    points: s.points.map((p) => ({ x: p.x, y: p.y })),
  }));
}

export function PracticeView({
  onNavigateCourses,
  onNavigateConsolidation,
}: PracticeViewProps) {
  const [mode, setMode] = useState<'hub' | 'paper' | 'review'>('hub');
  const [pool, setPool] = useState<PracticePoolSummary | null>(null);
  const [loadingPool, setLoadingPool] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Filter & builder controls
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [selectedTopicId, setSelectedTopicId] = useState<string>('');
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [startingPaper, setStartingPaper] = useState(false);

  // Active exam paper state (zero chat, single Submit Paper on dedicated final Review & Submit tab)
  const [paper, setPaper] = useState<PracticePaperSessionView | null>(null);
  const [activeTab, setActiveTab] = useState<number | 'submit'>(0);
  const [drafts, setDrafts] = useState<QuestionDraftState[]>([]);
  const [totalElapsed, setTotalElapsed] = useState(0);
  const [reachedOvertime, setReachedOvertime] = useState(false);
  const [swappedFocus, setSwappedFocus] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);

  // Silent 0:00 snapshot stored in ref so capturing it causes zero UI interruption
  const snapshotRef = useRef<FrozenSnapshotEntry[] | null>(null);
  const draftsRef = useRef<QuestionDraftState[]>([]);
  draftsRef.current = drafts;
  const activeTabRef = useRef<number | 'submit'>(0);
  activeTabRef.current = activeTab;
  const whiteboardRef = useRef<WhiteboardHandle | null>(null);

  // Post-mortem review state
  const [review, setReview] = useState<PracticePaperReviewView | null>(null);
  const [expandedReviewQs, setExpandedReviewQs] = useState<Record<number, boolean>>({});
  const [loadingReviewId, setLoadingReviewId] = useState<string | null>(null);

  const loadPool = useCallback(async () => {
    setLoadingPool(true);
    try {
      const summary = await getPracticePoolSummary({
        courseId: selectedCourseId || null,
        topicId: selectedTopicId || null,
        tag: selectedTag || null,
      });
      setPool(summary);
      setQuestionCount((prev) => {
        const cap = Math.max(1, Math.min(15, summary.totalEligible || 1));
        return Math.min(prev, cap);
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPool(false);
    }
  }, [selectedCourseId, selectedTopicId, selectedTag]);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  const selectedCourse = useMemo(
    () => pool?.courses.find((c) => c.id === selectedCourseId) ?? null,
    [pool, selectedCourseId],
  );

  // Exam timer + silent per-question stopwatch + silent 0:00 snapshot capture
  useEffect(() => {
    if (mode !== 'paper' || !paper || submitting) return;

    const id = window.setInterval(() => {
      setTotalElapsed((prev) => {
        const next = prev + 1;
        // Silently freeze exact 0:00 snapshot the instant target time is reached
        if (next >= paper.targetTotalSeconds && snapshotRef.current === null) {
          snapshotRef.current = draftsRef.current.map((d) => ({
            text: d.text,
            strokes: cloneStrokes(d.strokes),
            elapsedSeconds: d.elapsedSeconds,
          }));
          setReachedOvertime(true);
        }
        return next;
      });

      const currentTab = activeTabRef.current;
      if (typeof currentTab === 'number') {
        setDrafts((prev) =>
          prev.map((d, i) =>
            i === currentTab ? { ...d, elapsedSeconds: d.elapsedSeconds + 1 } : d,
          ),
        );
      }
    }, 1000);

    return () => window.clearInterval(id);
  }, [mode, paper, submitting]);

  // Alt+W swaps Answer Sheet and Whiteboard focus (1:1 with Teaching & Consolidation Arena)
  useEffect(() => {
    if (mode !== 'paper' || typeof activeTab !== 'number') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        sfx.play('ui_click');
        setSwappedFocus((s) => !s);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, activeTab]);

  const handleStartPaper = async () => {
    if (!pool || pool.totalEligible === 0 || startingPaper) return;
    setStartingPaper(true);
    setErrorBanner(null);
    try {
      const session = await startPracticePaper({
        courseId: selectedCourseId || null,
        topicId: selectedTopicId || null,
        tag: selectedTag || null,
        questionCount: Math.max(1, Math.min(15, questionCount, pool.totalEligible)),
      });
      snapshotRef.current = null;
      setPaper(session);
      setActiveTab(0);
      setTotalElapsed(0);
      setReachedOvertime(false);
      setSwappedFocus(false);
      setConfirmExitOpen(false);
      setDrafts(
        session.questions.map(() => ({
          text: '',
          strokes: [],
          flagged: false,
          elapsedSeconds: 0,
        })),
      );
      setMode('paper');
      sfx.play('nav_switch');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingPaper(false);
    }
  };

  const handleSubmitPaper = async () => {
    if (!paper || submitting) return;
    setSubmitting(true);
    setErrorBanner(null);
    try {
      const currentDrafts = draftsRef.current;
      const frozen = snapshotRef.current;
      const didReachOvertime = reachedOvertime || frozen !== null;

      const answers = paper.questions.map((q, idx) => {
        const finalDraft = currentDrafts[idx] ?? {
          text: '',
          strokes: [],
          flagged: false,
          elapsedSeconds: 0,
        };
        const snapDraft =
          didReachOvertime && frozen && frozen[idx] ? frozen[idx] : finalDraft;

        const finalStrokesJson =
          finalDraft.strokes.length > 0 ? JSON.stringify(finalDraft.strokes) : null;
        const snapStrokesJson =
          snapDraft.strokes.length > 0 ? JSON.stringify(snapDraft.strokes) : null;

        const finalPng = renderWhiteboardStrokesToPngBase64(finalDraft.strokes);
        const snapChanged =
          didReachOvertime && snapStrokesJson !== finalStrokesJson;
        const snapPng = snapChanged
          ? renderWhiteboardStrokesToPngBase64(snapDraft.strokes)
          : finalPng;

        return {
          questionIndex: q.index,
          elapsedSeconds: finalDraft.elapsedSeconds,
          snapshotText: snapDraft.text,
          snapshotWhiteboardPngBase64: snapPng,
          snapshotWhiteboardStrokesJson: snapStrokesJson,
          finalText: finalDraft.text,
          finalWhiteboardPngBase64: finalPng,
          finalWhiteboardStrokesJson: finalStrokesJson,
        };
      });

      const result = await submitPracticePaper({
        paperId: paper.paperId,
        totalElapsedSeconds: totalElapsed,
        reachedOvertime: didReachOvertime,
        answers,
      });

      setReview(result);
      const defaultExpanded: Record<number, boolean> = {};
      result.questions.forEach((q) => {
        if (q.editedInOvertime || q.finalGrade.marksAwarded < q.marks) {
          defaultExpanded[q.index] = true;
        }
      });
      if (Object.keys(defaultExpanded).length === 0 && result.questions[0]) {
        defaultExpanded[0] = true;
      }
      setExpandedReviewQs(defaultExpanded);
      setMode('review');
      sfx.play('chest_fanfare');
      void loadPool();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleExitPaper = async () => {
    if (paper) {
      await cancelPracticePaper(paper.paperId).catch(() => {});
    }
    snapshotRef.current = null;
    setPaper(null);
    setConfirmExitOpen(false);
    setMode('hub');
    sfx.play('nav_switch');
    void loadPool();
  };

  const handleOpenPastReview = async (paperId: string) => {
    setLoadingReviewId(paperId);
    setErrorBanner(null);
    try {
      const loaded = await getPracticePaperReview(paperId);
      setReview(loaded);
      setExpandedReviewQs({ 0: true });
      setMode('review');
      sfx.play('nav_switch');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingReviewId(null);
    }
  };

  // Update active question's whiteboard strokes cleanly
  const setActiveStrokes: React.Dispatch<React.SetStateAction<WhiteboardStroke[]>> =
    useCallback((updater) => {
      const idx = activeTabRef.current;
      if (typeof idx !== 'number') return;
      setDrafts((prev) =>
        prev.map((d, i) => {
          if (i !== idx) return d;
          const nextStrokes =
            typeof updater === 'function' ? updater(d.strokes) : updater;
          return { ...d, strokes: nextStrokes };
        }),
      );
    }, []);

  // ============================================================================
  // MODE 2: EXAM PAPER WORKSPACE (SWAP-FOCUS ANSWER/WHITEBOARD + FINAL SUBMIT TAB)
  // ============================================================================
  if (mode === 'paper' && paper) {
    const isSubmitTab = activeTab === 'submit';
    const activeIdx = typeof activeTab === 'number' ? activeTab : 0;
    const activeQ = paper.questions[activeIdx];
    const activeDraft = drafts[activeIdx] ?? {
      text: '',
      strokes: [],
      flagged: false,
      elapsedSeconds: 0,
    };
    const remaining = paper.targetTotalSeconds - totalElapsed;
    const overtimeSecs = Math.max(0, totalElapsed - paper.targetTotalSeconds);
    const isUrgent = !reachedOvertime && remaining <= 60;
    const isWarning =
      !reachedOvertime &&
      !isUrgent &&
      remaining <= Math.max(90, Math.round(paper.targetTotalSeconds * 0.2));

    const answeredCount = drafts.filter(
      (d) => d.text.trim().length > 0 || d.strokes.length > 0,
    ).length;
    const flaggedCount = drafts.filter((d) => d.flagged).length;
    const unansweredCount = paper.questions.length - answeredCount;

    const answerPane = (isPrimary: boolean) => (
      <section className="h-full w-full min-w-0 min-h-0 bg-white flex flex-col overflow-hidden">
        <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] shrink-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] font-mono-tabular font-bold px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] whitespace-nowrap shrink-0">
                {isPrimary
                  ? `Question ${activeIdx + 1} of ${paper.questions.length}`
                  : `Q${activeIdx + 1}/${paper.questions.length}`}
              </span>
              <span className="text-[11px] font-mono-tabular font-semibold text-[#475569] whitespace-nowrap shrink-0">
                {activeQ.marks} {activeQ.marks === 1 ? 'mark' : 'marks'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {!isPrimary && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setSwappedFocus(false);
                  }}
                  className={`h-7 px-2 inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                  title="Swap Answer Sheet back to primary focus (Alt+W)"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                  <span>Expand Answer</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setDrafts((prev) =>
                    prev.map((d, i) =>
                      i === activeIdx ? { ...d, flagged: !d.flagged } : d,
                    ),
                  );
                }}
                className={`h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeDraft.flagged
                    ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#B45309]'
                    : 'bg-white border-[#CBD5E1] text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <Flag className="w-3 h-3 shrink-0" />
                <span>{activeDraft.flagged ? 'Flagged' : 'Flag'}</span>
              </button>
            </div>
          </div>

          <div className="text-[11px] text-[#64748B] truncate">
            {activeQ.courseTitle}
            {activeQ.topicTitle ? ` · ${activeQ.topicTitle}` : ''} ·{' '}
            {activeQ.lessonTitle}
          </div>

          <div className="text-[14px] font-medium text-[#0F172A] leading-relaxed select-text pt-0.5">
            <MathText text={activeQ.prompt} />
          </div>
        </div>

        {/* Single Exam Answer Textbox */}
        <div className="flex-1 min-h-0 flex flex-col p-4 gap-2">
          <div className="flex items-center justify-between text-[11px] text-[#64748B]">
            <span className="font-semibold text-[#475569]">
              Written Answer (optional if answering on Whiteboard)
            </span>
            <span className="font-mono-tabular">
              {activeDraft.strokes.length > 0
                ? `Whiteboard active (${activeDraft.strokes.length} strokes)`
                : 'Whiteboard blank'}
            </span>
          </div>
          <textarea
            value={activeDraft.text}
            onChange={(e) => {
              const val = e.target.value;
              setDrafts((prev) =>
                prev.map((d, i) => (i === activeIdx ? { ...d, text: val } : d)),
              );
            }}
            placeholder="Write your full exam answer clearly here, or show derivations and diagrams on the Whiteboard..."
            className="flex-1 min-h-0 w-full p-3.5 bg-[#F8FAFC] border border-[#CBD5E1] focus:border-[#2563EB] focus:bg-white rounded-lg text-[13.5px] text-[#0F172A] leading-relaxed resize-none focus:outline-none transition-colors"
          />
        </div>

        {/* Footer Navigation (Previous / Next -> Review & Submit — ZERO per-question submit) */}
        <footer className="h-12 px-4 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between shrink-0">
          <button
            type="button"
            disabled={activeIdx === 0}
            onClick={() => {
              sfx.play('ui_click');
              setActiveTab(Math.max(0, activeIdx - 1));
            }}
            className={`h-8 px-3 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer disabled:opacity-40 ${NORDIC.secondaryBtn}`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>

          <span className="text-[11.5px] font-mono-tabular text-[#64748B]">
            {answeredCount}/{paper.questions.length} answered
          </span>

          {activeIdx >= paper.questions.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                setActiveTab('submit');
              }}
              className={`h-8 px-3 inline-flex items-center gap-1 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <span>Review &amp; Submit</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setActiveTab(activeIdx + 1);
              }}
              className={`h-8 px-3 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
            >
              <span>Next</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </footer>
      </section>
    );

    const whiteboardPane = (isPrimary: boolean) => (
      <WhiteboardPane
        ref={whiteboardRef}
        conceptLabel={`Q${activeIdx + 1}`}
        isPrimary={isPrimary}
        onSwapFocus={() => setSwappedFocus((s) => !s)}
        strokes={activeDraft.strokes}
        setStrokes={setActiveStrokes}
        statusNotice={
          reachedOvertime
            ? 'Overtime — 0:00 board snapshot preserved'
            : null
        }
      />
    );

    return (
      <div className="relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-[#F4F6F9]">
        {errorBanner && (
          <div className="px-4 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[#CA3431] text-[12px] flex items-center justify-between gap-3 shrink-0">
            <span className="truncate">{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Paper Header Bar: Q1..QN Tabs + Final Review & Submit Tab + Exam Countdown + Exit */}
        <header className="h-12 px-4 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
            {paper.questions.map((q, idx) => {
              const d = drafts[idx];
              const isAnswered = Boolean(
                d && (d.text.trim().length > 0 || d.strokes.length > 0),
              );
              const isCurrent = activeTab === idx;
              return (
                <button
                  key={q.index}
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setActiveTab(idx);
                  }}
                  className={`h-8 px-2.5 rounded-md border text-[12px] font-mono-tabular font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : isAnswered
                        ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D] hover:border-[#86EFAC]'
                        : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#475569] hover:border-[#94A3B8]'
                  }`}
                  title={`Question ${idx + 1} (${q.marks} marks)`}
                >
                  <span>Q{idx + 1}</span>
                  {d?.flagged && (
                    <Flag
                      className={`w-3 h-3 ${
                        isCurrent ? 'text-[#FDE68A]' : 'text-[#D97706]'
                      }`}
                    />
                  )}
                </button>
              );
            })}

            <span className="h-5 w-[1px] bg-[#CBD5E1] mx-1 shrink-0" />

            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                setActiveTab('submit');
              }}
              className={`h-8 px-3 rounded-md border text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isSubmitTab
                  ? 'bg-[#2563EB] border-[#2563EB] text-white'
                  : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] hover:border-[#2563EB] hover:text-[#2563EB]'
              }`}
              title="Check answered status for all questions and submit the whole paper"
            >
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Review &amp; Submit</span>
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Exam Countdown Clock -> Silent Overtime Switch */}
            <div
              className={`h-8 px-3 rounded-md border inline-flex items-center gap-2 font-mono-tabular text-[12.5px] font-bold transition-colors ${
                reachedOvertime
                  ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#CA3431]'
                  : isUrgent
                    ? 'bg-[#FEF2F2] border-[#EF4444] text-[#CA3431] animate-pulse'
                    : isWarning
                      ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#B45309]'
                      : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A]'
              }`}
              title={
                reachedOvertime
                  ? 'Target time reached — your 0:00 snapshot is locked in. Finish calmly and submit on the Review & Submit tab.'
                  : 'Exam target countdown. When this reaches 00:00, a silent snapshot is recorded and you may continue in overtime.'
              }
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              {reachedOvertime ? (
                <>
                  <span>+{formatClock(overtimeSecs)} OT</span>
                  <span className="text-[10.5px] font-sans font-semibold px-1.5 py-0.25 rounded bg-white/80 text-[#991B1B] border border-[#FECACA]">
                    0:00 Snapshot Locked
                  </span>
                </>
              ) : (
                <>
                  <span>{formatClock(remaining)}</span>
                  <span className="text-[10px] font-sans font-medium opacity-75">
                    Target
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setConfirmExitOpen(true)}
              className={`h-8 px-2.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
            >
              Exit
            </button>
          </div>
        </header>

        {/* Body: Either the Dedicated Review & Submit Page OR Swappable 60% / 40% Question+Whiteboard Workspace */}
        {isSubmitTab ? (
          <div className="flex-1 min-h-0 overflow-y-auto bg-white p-6">
            <div className="max-w-3xl mx-auto space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-[16px] font-bold text-[#0F172A]">
                    Review &amp; Submit Paper
                  </h2>
                  <p className="text-[12.5px] text-[#475569]">
                    Check which questions have been answered before submitting the entire paper for blind grading. Click any question below to jump back and edit it.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setActiveTab(paper.questions.length - 1);
                  }}
                  className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Q{paper.questions.length}</span>
                </button>
              </div>

              {/* Paper Completion Summary Strip */}
              <div className="grid grid-cols-3 border border-[#E2E8F0] rounded-lg divide-x divide-[#E2E8F0] bg-[#F8FAFC]">
                <div className="p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Answered
                  </div>
                  <div className="text-[18px] font-bold text-[#15803D] font-mono-tabular mt-0.5">
                    {answeredCount}/{paper.questions.length}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Unanswered
                  </div>
                  <div
                    className={`text-[18px] font-bold font-mono-tabular mt-0.5 ${
                      unansweredCount > 0 ? 'text-[#CA3431]' : 'text-[#0F172A]'
                    }`}
                  >
                    {unansweredCount}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Flagged for Review
                  </div>
                  <div
                    className={`text-[18px] font-bold font-mono-tabular mt-0.5 ${
                      flaggedCount > 0 ? 'text-[#D97706]' : 'text-[#0F172A]'
                    }`}
                  >
                    {flaggedCount}
                  </div>
                </div>
              </div>

              {/* Per-Question Checklist */}
              <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] overflow-hidden">
                {paper.questions.map((q, idx) => {
                  const d = drafts[idx];
                  const hasText = Boolean(d?.text.trim());
                  const hasBoard = Boolean(d && d.strokes.length > 0);
                  const isAnswered = hasText || hasBoard;

                  return (
                    <button
                      key={q.index}
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setActiveTab(idx);
                      }}
                      className="w-full px-4 py-3 bg-white hover:bg-[#F8FAFC] transition-colors text-left flex items-center justify-between gap-4 cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[11px] font-mono-tabular font-bold px-1.5 py-0.5 rounded bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]">
                            Q{idx + 1}
                          </span>
                          <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                            {q.conceptTitle}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-[#64748B]">
                            ({q.marks} {q.marks === 1 ? 'mark' : 'marks'})
                          </span>
                          {d?.flagged && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#FCD34D] text-[10.5px] font-semibold text-[#B45309]">
                              <Flag className="w-2.5 h-2.5" />
                              Flagged
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#64748B] truncate">
                          {hasText
                            ? d.text.trim()
                            : hasBoard
                              ? `Answered on Whiteboard (${d.strokes.length} strokes)`
                              : 'No written answer or whiteboard strokes yet'}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] font-mono-tabular text-[#64748B]">
                          {formatClock(d?.elapsedSeconds ?? 0)}
                        </span>
                        {isAnswered ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F0FDF4] border border-[#BBF7D0] text-[11px] font-semibold text-[#15803D]">
                            <CheckCircle2 className="w-3 h-3" />
                            Answered
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[11px] font-semibold text-[#CA3431]">
                            <AlertTriangle className="w-3 h-3" />
                            Unanswered
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {unansweredCount > 0 && (
                <div className="px-4 py-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] flex items-center gap-2.5 text-[12px] text-[#92400E]">
                  <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                  <span>
                    You still have{' '}
                    <strong className="text-[#78350F]">
                      {unansweredCount}{' '}
                      {unansweredCount === 1 ? 'unanswered question' : 'unanswered questions'}
                    </strong>
                    . Click any row above to answer it, or submit the paper as-is below.
                  </span>
                </div>
              )}

              {/* THE ONLY SUBMIT BUTTON FOR THE ENTIRE PAPER */}
              <div className="pt-2 flex items-center justify-between gap-4 border-t border-[#E2E8F0]">
                <div className="text-[12px] text-[#64748B]">
                  {reachedOvertime
                    ? 'Your 0:00 snapshot and final overtime answers will be marked by two blind graders.'
                    : 'All answers will be marked against the mark scheme and summarized by the Final Review Coach.'}
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmitPaper()}
                  className={`h-10 px-5 inline-flex items-center gap-2 text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${NORDIC.primaryBtn}`}
                >
                  <Send className="w-4 h-4" />
                  <span>
                    Submit Whole Paper ({paper.questions.length}{' '}
                    {paper.questions.length === 1 ? 'Question' : 'Questions'})
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Swappable 60% Primary / 40% Secondary Split — 1:1 with Teaching & Consolidation Arena */
          <div className="flex-1 min-h-0 w-full flex gap-[1px] bg-[#E2E8F0] overflow-hidden">
            <div className="w-[60%] h-full min-w-0 min-h-0 flex flex-col">
              {swappedFocus ? whiteboardPane(true) : answerPane(true)}
            </div>
            <div className="w-[40%] h-full min-w-0 min-h-0 flex flex-col">
              {swappedFocus ? answerPane(false) : whiteboardPane(false)}
            </div>
          </div>
        )}

        {/* Confirm Exit Modal */}
        {confirmExitOpen && (
          <div
            className="fixed inset-0 z-50 bg-[#0F172A]/35 backdrop-blur-[1px] flex items-center justify-center p-6"
            onClick={() => setConfirmExitOpen(false)}
          >
            <div
              className="w-full max-w-md bg-white border border-[#CBD5E1] rounded-xl shadow-xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-1">
                <h3 className="text-[14px] font-bold text-[#0F172A]">
                  Abandon Practice Paper?
                </h3>
                <p className="text-[12.5px] text-[#475569]">
                  Leaving without submitting will discard your current answers and exit back to the Practice Hub.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmExitOpen(false)}
                  className={`h-8 px-3.5 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  Resume Paper
                </button>
                <button
                  type="button"
                  onClick={() => void handleExitPaper()}
                  className="h-8 px-3.5 rounded-md bg-[#CA3431] hover:bg-[#B91C1C] text-white text-[12px] font-semibold cursor-pointer"
                >
                  Discard &amp; Exit
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Submitting & Blind Dual-Grading Progress Overlay */}
        {submitting && (
          <div className="fixed inset-0 z-50 bg-[#0F172A]/35 backdrop-blur-[1px] flex items-center justify-center p-6">
            <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded-xl shadow-xl p-6 text-center space-y-3">
              <Loader2 className="w-7 h-7 text-[#2563EB] animate-spin mx-auto" />
              <div className="space-y-1">
                <h3 className="text-[14px] font-bold text-[#0F172A]">
                  Marking Paper &amp; Synthesizing Post-Mortem
                </h3>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  {reachedOvertime
                    ? 'Running Blind Grader A on your 0:00 snapshot, Blind Grader B on your final answers, and assembling your Final Review Coach report...'
                    : 'Marking all questions against the mark scheme and assembling your Final Review Coach report...'}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // MODE 3: POST-MORTEM REVIEW (IN-TIME 0:00 VS FINAL + REVIEW AGENT SYNTHESIS)
  // ============================================================================
  if (mode === 'review' && review) {
    const inTimePct = Math.round(
      (review.inTimeMarks / Math.max(1, review.totalMarks)) * 100,
    );
    const finalPct = Math.round(
      (review.finalMarks / Math.max(1, review.totalMarks)) * 100,
    );
    const overtimeDelta = review.finalMarks - review.inTimeMarks;
    const overtimeSecs = Math.max(
      0,
      review.totalElapsedSeconds - review.targetTotalSeconds,
    );

    return (
      <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-white overflow-hidden">
        <header className="h-12 px-5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                setMode('hub');
              }}
              className={`h-7 px-2.5 inline-flex items-center gap-1 text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Practice Hub</span>
            </button>
            <span className="text-[#CBD5E1]">|</span>
            <h2 className="text-[13.5px] font-bold text-[#0F172A] truncate">
              {review.title} — Post-Mortem Review
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                onNavigateConsolidation();
              }}
              className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Open Consolidation</span>
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                setMode('hub');
              }}
              className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>New Practice Paper</span>
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-6">
          <div className="max-w-4xl mx-auto space-y-5">
            {/* Top Score & Pacing Strip */}
            <div className="grid grid-cols-3 border border-[#E2E8F0] rounded-lg divide-x divide-[#E2E8F0] bg-[#F8FAFC]">
              <div className="p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  In-Time Score (0:00 Snapshot)
                </div>
                <div className="mt-1 flex items-baseline gap-2 font-mono-tabular">
                  <span className="text-[22px] font-bold text-[#0F172A]">
                    {review.inTimeMarks}/{review.totalMarks}
                  </span>
                  <span className="text-[13px] font-semibold text-[#475569]">
                    {inTimePct}%
                  </span>
                </div>
              </div>

              <div className="p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  Final Submitted Score
                </div>
                <div className="mt-1 flex items-baseline gap-2 font-mono-tabular">
                  <span className="text-[22px] font-bold text-[#2563EB]">
                    {review.finalMarks}/{review.totalMarks}
                  </span>
                  <span className="text-[13px] font-semibold text-[#475569]">
                    {finalPct}%
                  </span>
                  {review.reachedOvertime && overtimeDelta !== 0 && (
                    <span
                      className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                        overtimeDelta > 0
                          ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'bg-[#FEF2F2] text-[#CA3431]'
                      }`}
                    >
                      {overtimeDelta > 0 ? `+${overtimeDelta}` : overtimeDelta} in OT
                    </span>
                  )}
                </div>
              </div>

              <div className="p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  Elapsed vs Target Time
                </div>
                <div className="mt-1 flex items-baseline gap-2 font-mono-tabular">
                  <span className="text-[22px] font-bold text-[#0F172A]">
                    {formatClock(review.totalElapsedSeconds)}
                  </span>
                  <span className="text-[12px] text-[#64748B]">
                    / {formatClock(review.targetTotalSeconds)}
                  </span>
                </div>
                <div className="text-[11px] font-medium mt-0.5">
                  {review.reachedOvertime ? (
                    <span className="text-[#CA3431]">
                      +{formatClock(overtimeSecs)} overtime
                    </span>
                  ) : (
                    <span className="text-[#15803D]">
                      Finished within target time
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Final Review Agent Executive Post-Mortem */}
            <section className="border border-[#BFDBFE] bg-[#EFF6FF]/45 rounded-lg p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-[13px] font-bold text-[#0F172A]">
                  Final Review Coach Analysis
                </h3>
              </div>
              <p className="text-[13.5px] font-semibold text-[#0F172A] leading-snug">
                {review.synthesis.headline}
              </p>
              <p className="text-[12.5px] text-[#334155] leading-relaxed">
                <span className="font-semibold text-[#0F172A]">Pacing Diagnosis: </span>
                {review.synthesis.pacingDiagnosis}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {review.synthesis.strengths.length > 0 && (
                  <div className="p-3 rounded-md bg-white border border-[#E2E8F0] space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#15803D]">
                      Secured Within Time
                    </div>
                    <ul className="space-y-1 text-[12px] text-[#334155]">
                      {review.synthesis.strengths.map((s, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5" />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {review.synthesis.knowledgeGaps.length > 0 && (
                  <div className="p-3 rounded-md bg-white border border-[#E2E8F0] space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#CA3431]">
                      Remaining Knowledge Gaps
                    </div>
                    <ul className="space-y-1 text-[12px] text-[#334155]">
                      {review.synthesis.knowledgeGaps.map((g, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#E6912C] shrink-0 mt-0.5" />
                          <span>{g}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="text-[12px] text-[#1E3A8A] bg-white/80 border border-[#BFDBFE] rounded-md px-3 py-2">
                <span className="font-semibold">Recommended Next Step: </span>
                {review.synthesis.nextSteps}
              </div>
            </section>

            {/* Per-Question Mark-by-Mark Breakdown */}
            <section className="space-y-3">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#64748B]">
                Question-by-Question Breakdown ({review.questions.length})
              </h3>

              {review.questions.map((q) => {
                const isOpen = Boolean(expandedReviewQs[q.index]);
                const finalRatingKey = q.finalGrade.chessRating as ChessRatingId;
                const ratingMeta =
                  finalRatingKey in CHESS_RATINGS
                    ? CHESS_RATINGS[finalRatingKey]
                    : null;
                const timeDelta = q.actualSeconds - q.estimatedSeconds;
                const gain =
                  q.finalGrade.marksAwarded - q.inTimeGrade.marksAwarded;

                return (
                  <div
                    key={q.index}
                    className="border border-[#E2E8F0] rounded-lg bg-white overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setExpandedReviewQs((prev) => ({
                          ...prev,
                          [q.index]: !prev[q.index],
                        }));
                      }}
                      className="w-full px-4 py-3 bg-[#F8FAFC] hover:bg-[#F1F5F9] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0" />
                        )}
                        <span className="text-[11px] font-mono-tabular font-bold px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#0F172A] shrink-0">
                          Q{q.index + 1}
                        </span>
                        <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                          {q.conceptTitle}
                        </span>
                        {ratingMeta && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border bg-white text-[10.5px] font-semibold shrink-0"
                            style={{
                              borderColor: ratingMeta.hex,
                              color: ratingMeta.hex,
                            }}
                          >
                            <ChessRatingGlyph
                              ratingId={finalRatingKey}
                              size="sm"
                            />
                            <span>{ratingMeta.label}</span>
                          </span>
                        )}
                        {q.gradedBlindTwice && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] shrink-0">
                            2 Blind Graders
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-4 shrink-0 font-mono-tabular text-[12px]">
                        <span
                          className={
                            timeDelta > 20 ? 'text-[#CA3431] font-semibold' : 'text-[#64748B]'
                          }
                          title={`Spent ${formatClock(q.actualSeconds)} vs ${formatClock(q.estimatedSeconds)} target`}
                        >
                          {formatClock(q.actualSeconds)} / {formatClock(q.estimatedSeconds)}
                        </span>
                        <span className="text-[#475569]">
                          0:00:{' '}
                          <strong className="text-[#0F172A]">
                            {q.inTimeGrade.marksAwarded}/{q.marks}
                          </strong>
                        </span>
                        <span className="text-[#2563EB] font-bold">
                          Final: {q.finalGrade.marksAwarded}/{q.marks}
                          {gain > 0 && (
                            <span className="ml-1 text-[10.5px] text-[#15803D]">
                              (+{gain})
                            </span>
                          )}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="p-4 border-t border-[#E2E8F0] space-y-4">
                        <div className="text-[13px] text-[#0F172A] select-text">
                          <span className="font-semibold">Prompt: </span>
                          <MathText text={q.prompt} />
                        </div>

                        {/* Mark-Scheme Criteria Breakdown */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                            Mark-Scheme Breakdown
                          </div>
                          <div className="space-y-1.5">
                            {q.criteria.map((crit, cIdx) => {
                              const inTimeOk =
                                q.inTimeGrade.clearedIndices.includes(cIdx);
                              const finalOk =
                                q.finalGrade.clearedIndices.includes(cIdx);
                              const badge = inTimeOk
                                ? {
                                    text: 'Earned in time',
                                    cls: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]',
                                  }
                                : finalOk
                                  ? {
                                      text: 'Earned in overtime',
                                      cls: 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]',
                                    }
                                  : {
                                      text: 'Missed',
                                      cls: 'bg-[#FEF2F2] border-[#FECACA] text-[#CA3431]',
                                    };
                              return (
                                <div
                                  key={cIdx}
                                  className="px-3 py-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 text-[12px]"
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <span className="font-mono-tabular font-semibold text-[#64748B] shrink-0">
                                      M{cIdx + 1}
                                    </span>
                                    <span className="text-[#0F172A] select-text">
                                      {crit}
                                    </span>
                                  </div>
                                  <span
                                    className={`text-[10.5px] font-semibold px-2 py-0.5 rounded border shrink-0 ${badge.cls}`}
                                  >
                                    {badge.text}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Answer & Blind Grader Comparison */}
                        <div
                          className={`grid gap-3 ${
                            q.editedInOvertime ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
                          }`}
                        >
                          {q.editedInOvertime && (
                            <div className="p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
                              <div className="flex items-center justify-between text-[11px] font-semibold text-[#475569]">
                                <span>At 0:00 Snapshot (Blind Grader A)</span>
                                <span className="font-mono-tabular text-[#0F172A]">
                                  {q.inTimeGrade.marksAwarded}/{q.marks}
                                </span>
                              </div>
                              <p className="text-[12px] text-[#0F172A] whitespace-pre-wrap select-text bg-white border border-[#E2E8F0] rounded p-2.5 min-h-[56px]">
                                {q.snapshotText.trim() ||
                                  (q.snapshotWhiteboardDataUrl
                                    ? '[Answered on Whiteboard]'
                                    : '(Blank at 0:00)')}
                              </p>
                              {q.snapshotWhiteboardDataUrl && (
                                <img
                                  src={q.snapshotWhiteboardDataUrl}
                                  alt={`Q${q.index + 1} 0:00 whiteboard snapshot`}
                                  className="w-full max-h-44 object-contain bg-white border border-[#CBD5E1] rounded"
                                />
                              )}
                              <div className="text-[11.5px] text-[#475569]">
                                <span className="font-semibold">Grader A: </span>
                                {q.inTimeGrade.rationale}
                              </div>
                            </div>
                          )}

                          <div className="p-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF]/25 space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-[#1D4ED8]">
                              <span>
                                {q.editedInOvertime
                                  ? 'Final Submission (Blind Grader B)'
                                  : 'Submitted Answer (Deduplicated Grade)'}
                              </span>
                              <span className="font-mono-tabular">
                                {q.finalGrade.marksAwarded}/{q.marks}
                              </span>
                            </div>
                            <p className="text-[12px] text-[#0F172A] whitespace-pre-wrap select-text bg-white border border-[#E2E8F0] rounded p-2.5 min-h-[56px]">
                              {q.finalText.trim() ||
                                (q.finalWhiteboardDataUrl
                                  ? '[Answered on Whiteboard]'
                                  : '(No answer submitted)')}
                            </p>
                            {q.finalWhiteboardDataUrl && (
                              <img
                                src={q.finalWhiteboardDataUrl}
                                alt={`Q${q.index + 1} final whiteboard`}
                                className="w-full max-h-44 object-contain bg-white border border-[#CBD5E1] rounded"
                              />
                            )}
                            <div className="text-[11.5px] text-[#334155]">
                              <span className="font-semibold">
                                {q.editedInOvertime ? 'Grader B: ' : 'Marker: '}
                              </span>
                              {q.finalGrade.rationale}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // MODE 1: PRACTICE HUB (FILTER BUILDER + RECENT COMPLETED PAPERS)
  // ============================================================================
  const maxSelectable = Math.max(1, Math.min(15, pool?.totalEligible ?? 1));

  return (
    <div
      className={`relative flex-1 min-w-0 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}
    >
      {/* Left 44%: Filtered Practice Paper Builder */}
      <section className="w-[44%] h-full min-w-0 bg-white flex flex-col overflow-hidden">
        <header
          className={`h-11 px-4 flex items-center justify-between shrink-0 ${NORDIC.paneHeader}`}
        >
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#2563EB]" />
            <h2 className={NORDIC.paneHeadingClass}>Practice Paper Builder</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              void loadPool();
            }}
            className={`h-6 w-6 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
            title="Refresh question pool"
          >
            <RefreshCw className={`w-3 h-3 ${loadingPool ? 'animate-spin' : ''}`} />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {errorBanner && (
            <div className="px-3 py-2 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#CA3431] text-[12px] flex items-center justify-between gap-2">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="space-y-1">
            <h1 className="text-[15px] font-bold text-[#0F172A]">
              Simulated Exam Practice
            </h1>
            <p className="text-[12px] text-[#475569] leading-relaxed">
              Filter by course, topic, or tag and choose how many questions to answer.
              Questions stay hidden until you begin.
            </p>
          </div>

          {/* Course Filter */}
          <div className="space-y-1.5">
            <label className="block text-[11.5px] font-semibold text-[#334155]">
              Course Scope
            </label>
            <select
              value={selectedCourseId}
              onChange={(e) => {
                setSelectedCourseId(e.target.value);
                setSelectedTopicId('');
              }}
              className="w-full h-9 px-3 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
            >
              <option value="">All Courses</option>
              {(pool?.courses ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.eligibleCount} concepts)
                </option>
              ))}
            </select>
          </div>

          {/* Topic Filter (shown when selected course has topics) */}
          {selectedCourse && selectedCourse.topics.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-[11.5px] font-semibold text-[#334155]">
                Topic Scope
              </label>
              <select
                value={selectedTopicId}
                onChange={(e) => setSelectedTopicId(e.target.value)}
                className="w-full h-9 px-3 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
              >
                <option value="">All Topics in {selectedCourse.title}</option>
                {selectedCourse.topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.eligibleCount} concepts)
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Optional Tag Filter */}
          {pool && pool.availableTags.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-[11.5px] font-semibold text-[#334155]">
                Tag Filter (Optional)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {pool.availableTags.map((tag) => {
                  const active = selectedTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setSelectedTag(active ? '' : tag);
                      }}
                      className={`h-7 px-2.5 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#2563EB] border-[#2563EB] text-white'
                          : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:border-[#94A3B8]'
                      }`}
                    >
                      <Tag className="w-3 h-3" />
                      <span>{tag}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Question Count */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11.5px] font-semibold text-[#334155]">
                Number of Questions
              </label>
              <span className="text-[11px] font-mono-tabular text-[#64748B]">
                {pool ? `${pool.totalEligible} eligible in pool` : 'Loading...'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {[3, 5, 8, 10].map((preset) => {
                const disabled = !pool || pool.totalEligible < preset;
                const active = questionCount === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      sfx.play('ui_click');
                      setQuestionCount(preset);
                    }}
                    className={`h-8 px-3 rounded-md border text-[12px] font-mono-tabular font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 transition-colors ${
                      active
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:border-[#94A3B8]'
                    }`}
                  >
                    {preset} Q
                  </button>
                );
              })}
              <input
                type="number"
                min={1}
                max={maxSelectable}
                value={questionCount}
                onChange={(e) =>
                  setQuestionCount(
                    Math.max(1, Math.min(maxSelectable, Number(e.target.value) || 1)),
                  )
                }
                className="w-16 h-8 px-2.5 bg-white border border-[#CBD5E1] rounded-md text-[12px] font-mono-tabular text-center text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          {/* Transparent Target-Time & Blind Dual-Grading Spec Card */}
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5 text-[11.5px] text-[#475569] leading-relaxed">
            <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Target Countdown + Silent 0:00 Snapshot</span>
            </div>
            <p>
              An agent estimates a realistic exam target timer before you begin. When the
              countdown reaches <span className="font-mono-tabular font-semibold">00:00</span>,
              Explainee silently freezes a snapshot of all textboxes &amp; whiteboards without
              cutting you off — keep working until you click{' '}
              <span className="font-semibold text-[#0F172A]">Submit Paper</span>.
            </p>
            <p>
              Two blind markers grade your <span className="font-mono-tabular">0:00</span>{' '}
              snapshot and final answers independently, and a Final Review Coach separates
              exam-speed gaps from knowledge gaps.
            </p>
          </div>

          {pool && pool.totalEligible === 0 ? (
            <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-center space-y-2.5">
              <p className="text-[12px] text-[#64748B]">
                No concepts match this filter yet. Add lessons to a course first.
              </p>
              <button
                type="button"
                onClick={onNavigateCourses}
                className={`h-8 px-3.5 text-[12px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
              >
                Open Courses
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={startingPaper || !pool || pool.totalEligible === 0}
              onClick={() => void handleStartPaper()}
              className={`w-full h-10 inline-flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer disabled:opacity-45 ${NORDIC.primaryBtn}`}
            >
              {startingPaper ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Estimating Target Time &amp; Building Paper...</span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4" />
                  <span>
                    Start Practice Paper (
                    {Math.min(questionCount, pool?.totalEligible ?? questionCount)} Q)
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </section>

      {/* Right 56%: Completed Practice Papers & Post-Mortem Archive */}
      <section className="w-[56%] h-full min-w-0 bg-white flex flex-col overflow-hidden">
        <header
          className={`h-11 px-4 flex items-center justify-between shrink-0 ${NORDIC.paneHeader}`}
        >
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-[#2563EB]" />
            <h2 className={NORDIC.paneHeadingClass}>Past Practice Reviews</h2>
          </div>
          <span className="text-[11px] font-mono-tabular text-[#64748B]">
            {pool?.recentPapers.length ?? 0} completed
          </span>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {!pool || pool.recentPapers.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center max-w-sm mx-auto">
              <div className="space-y-2.5">
                <FileCheck2 className="w-8 h-8 text-[#94A3B8] mx-auto" />
                <h3 className="text-[14px] font-semibold text-[#0F172A]">
                  No completed practice papers yet
                </h3>
                <p className="text-[12px] text-[#64748B] leading-relaxed">
                  Configure a filtered set on the left and start your first paper. Every
                  completed review is saved locally so you can inspect your 0:00 vs.
                  overtime scores anytime.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {pool.recentPapers.map((item) => {
                const delta = item.finalMarks - item.inTimeMarks;
                return (
                  <button
                    key={item.paperId}
                    type="button"
                    disabled={loadingReviewId === item.paperId}
                    onClick={() => void handleOpenPastReview(item.paperId)}
                    className="w-full p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white hover:border-[#CBD5E1] transition-colors text-left flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                        <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                          {item.title}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#64748B] font-mono-tabular flex items-center gap-3">
                        <span>
                          {formatClock(item.totalElapsedSeconds)} /{' '}
                          {formatClock(item.targetTotalSeconds)} target
                        </span>
                        {item.reachedOvertime && (
                          <span className="text-[#CA3431]">Overtime used</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono-tabular">
                      <div className="text-[12px] text-[#475569]">
                        0:00:{' '}
                        <strong className="text-[#0F172A]">
                          {item.inTimeMarks}/{item.totalMarks}
                        </strong>
                      </div>
                      <div className="text-[12.5px] font-bold text-[#2563EB]">
                        Final: {item.finalMarks}/{item.totalMarks}
                        {delta > 0 && (
                          <span className="ml-1 text-[10.5px] text-[#15803D]">
                            (+{delta})
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
