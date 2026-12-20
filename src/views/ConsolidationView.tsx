import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Brain,
  CheckCircle2,
  Clock,
  Gem,
  Layers,
  Lock,
  PenTool,
  RefreshCw,
  SendHorizontal,
  Sigma,
  Sparkles,
  Square,
  Timer,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import {
  stopSpeaking,
  subscribeVoicePlayback,
  toggleSpeakNarration,
  VoicePlaybackState,
} from '../audio/voice';
import { AGENT_CATALOG, AgentPortrait } from '../components/agents/AgentPortrait';
import { ChessRatingGlyph } from '../components/teaching/ChessRatingGlyph';
import {
  TIMER_STAGES,
  TimerStageId,
} from '../components/teaching/StudentChatPane';
import {
  WhiteboardHandle,
  WhiteboardPane,
  WhiteboardStroke,
} from '../components/teaching/WhiteboardPane';
import {
  advanceConsolidationItem,
  cancelConsolidationSession,
  getConsolidationQueue,
  startConsolidationSession,
  submitConsolidationAnswer,
  syncConsolidationTimer,
} from '../lib/tauri';
import { CHESS_RATINGS, ChessRatingId, NORDIC } from '../theme/nordic';
import {
  AppSettings,
  ConsolidationMessage,
  ConsolidationQueueItem,
  ConsolidationQueueView,
  ConsolidationSessionView,
  UserProfile,
} from '../types/domain';

interface FlyingGemBurst {
  id: number;
  amount: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

const TIER_PIPS = [
  { id: 'S1', gems: 30, index: 0 },
  { id: 'S2', gems: 15, index: 1 },
  { id: 'S3', gems: 5, index: 2 },
];

function formatClock(sec: number | null): string {
  if (sec === null) return '∞';
  const clamped = Math.max(0, Math.floor(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

interface ConsolidationViewProps {
  profile: UserProfile;
  settings: AppSettings;
  autoLaunchSprint?: boolean;
  onAutoLaunchConsumed?: () => void;
  onRefreshBootstrap: () => Promise<void>;
  onNavigateCourses: () => void;
}

export function ConsolidationView({
  profile,
  settings,
  autoLaunchSprint,
  onAutoLaunchConsumed,
  onRefreshBootstrap,
  onNavigateCourses,
}: ConsolidationViewProps) {
  const [queue, setQueue] = useState<ConsolidationQueueView | null>(null);
  const [session, setSession] = useState<ConsolidationSessionView | null>(null);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [startingSprint, setStartingSprint] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [inspectedMsgId, setInspectedMsgId] = useState<string | null>(null);
  const [pendingMsg, setPendingMsg] = useState<{
    text: string;
    whiteboardPreviewDataUrl: string | null;
  } | null>(null);

  // Optional embedded Whiteboard inside Active Recall Arena
  const [showWhiteboard, setShowWhiteboard] = useState(false);
  const [strokes, setStrokes] = useState<WhiteboardStroke[]>([]);
  const [boardNotice, setBoardNotice] = useState<string | null>(null);
  const whiteboardRef = useRef<WhiteboardHandle | null>(null);

  // Voice playback Stop toggle state
  const [playback, setPlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
  });

  // Flying gem animation
  const [flyingGems, setFlyingGems] = useState<FlyingGemBurst[]>([]);
  const gemOriginRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Persisted anti-reset per-item stepped gem timer
  const [timerStage, setTimerStage] = useState<TimerStageId>('S1');
  const [secondsLeft, setSecondsLeft] = useState<number | null>(TIMER_STAGES.S1.durationSec);
  const latestTimerRef = useRef<{
    sessionId: string | null;
    itemIndex: number;
    stage: TimerStageId;
    secondsLeft: number | null;
    firstAttemptDone: boolean;
  }>({
    sessionId: null,
    itemIndex: 0,
    stage: 'S1',
    secondsLeft: TIMER_STAGES.S1.durationSec,
    firstAttemptDone: false,
  });

  const agent = AGENT_CATALOG[profile.activeStudentAgentId] ?? AGENT_CATALOG.alex;

  useEffect(() => subscribeVoicePlayback(setPlayback), []);
  useEffect(() => () => stopSpeaking(), []);

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const q = await getConsolidationQueue();
      setQueue(q);
      if (q.activeSession) {
        setSession(q.activeSession);
        const active = q.activeSession.activeItem;
        if (active) {
          setSelectedConceptId(active.conceptId);
          setTimerStage(active.timerStage);
          setSecondsLeft(active.timerSecondsLeft);
        }
      } else if (!selectedConceptId) {
        const firstItem = q.groups[0]?.items[0];
        if (firstItem) setSelectedConceptId(firstItem.conceptId);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingQueue(false);
    }
  }, [selectedConceptId]);

  useEffect(() => {
    void loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStartSprint = useCallback(
    async (conceptIds?: string[]) => {
      setStartingSprint(true);
      setErrorBanner(null);
      stopSpeaking();
      sfx.play('nav_switch');
      try {
        const created = await startConsolidationSession({
          conceptIds: conceptIds ?? null,
          maxItems: conceptIds ? conceptIds.length : 5,
          includeUpcomingIfNoneDue: true,
        });
        setSession(created);
        setStrokes([]);
        setDraft('');
        setPendingMsg(null);
        setInspectedMsgId(null);
        const first = created.activeItem;
        if (first) {
          setSelectedConceptId(first.conceptId);
          setTimerStage(first.timerStage);
          setSecondsLeft(first.timerSecondsLeft);
        }
        await loadQueue();
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        setStartingSprint(false);
      }
    },
    [loadQueue],
  );

  // Support direct 1-click launch from Home Dashboard "Start 5-Min Recall Sprint"
  useEffect(() => {
    if (!autoLaunchSprint || loadingQueue || startingSprint) return;
    onAutoLaunchConsumed?.();
    if (!session || session.status !== 'active') {
      void handleStartSprint();
    }
  }, [autoLaunchSprint, loadingQueue, startingSprint, session, onAutoLaunchConsumed, handleStartSprint]);

  const activeItem = session?.activeItem ?? null;
  const isActiveSprint = Boolean(session && session.status === 'active' && activeItem);
  const showGemTimer = Boolean(isActiveSprint && activeItem && !activeItem.firstAttemptDone);

  // Sync timer when switching to a new item index inside an active sprint
  useEffect(() => {
    if (!session || !activeItem) return;
    setTimerStage(activeItem.timerStage);
    setSecondsLeft(activeItem.timerSecondsLeft);
    setStrokes([]);
    setPendingMsg(null);
    setBoardNotice(null);
    stopSpeaking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.sessionId, session?.currentItemIndex]);

  useEffect(() => {
    latestTimerRef.current = {
      sessionId: isActiveSprint && session ? session.sessionId : null,
      itemIndex: session?.currentItemIndex ?? 0,
      stage: timerStage,
      secondsLeft,
      firstAttemptDone: Boolean(activeItem?.firstAttemptDone),
    };
  }, [isActiveSprint, session, timerStage, secondsLeft, activeItem?.firstAttemptDone]);

  // Flush timer to SQLite when unmounting so navigating away never resets it
  useEffect(() => {
    return () => {
      const cur = latestTimerRef.current;
      if (cur.sessionId && !cur.firstAttemptDone) {
        void syncConsolidationTimer({
          sessionId: cur.sessionId,
          itemIndex: cur.itemIndex,
          timerStage: cur.stage,
          timerSecondsLeft: cur.secondsLeft,
        }).catch(() => {});
      }
    };
  }, []);

  // Stepped Fixed-Gem Countdown Tick
  const timerPaused = !showGemTimer || submitting || Boolean(activeItem?.mastered);

  useEffect(() => {
    if (timerPaused || timerStage === 'INF' || !session) return undefined;

    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null) return null;
        if (prev > 1) {
          const next = prev - 1;
          if (next % 5 === 0) {
            void syncConsolidationTimer({
              sessionId: session.sessionId,
              itemIndex: session.currentItemIndex,
              timerStage,
              timerSecondsLeft: next,
            }).catch(() => {});
          }
          return next;
        }
        const nextStage = TIMER_STAGES[timerStage].nextStage;
        if (nextStage) {
          sfx.play('timer_shift');
          const nextSecs = TIMER_STAGES[nextStage].durationSec;
          setTimerStage(nextStage);
          void syncConsolidationTimer({
            sessionId: session.sessionId,
            itemIndex: session.currentItemIndex,
            timerStage: nextStage,
            timerSecondsLeft: nextSecs,
          }).catch(() => {});
          return nextSecs;
        }
        return 0;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timerPaused, timerStage, session]);

  // Auto-scroll recall chat smoothly
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [session?.messages.length, pendingMsg, submitting]);

  const triggerFlyingGemAnimation = useCallback(
    (amount: number) => {
      if (amount <= 0) return;
      const originEl = gemOriginRef.current;
      const targetEl = document.getElementById('header-gem-counter');
      if (!originEl || !targetEl || settings.animationIntensity === 'minimal') {
        sfx.play('gem_clink');
        return;
      }

      const oRect = originEl.getBoundingClientRect();
      const tRect = targetEl.getBoundingClientRect();
      const burstId = Date.now() + Math.random();

      setFlyingGems((prev) => [
        ...prev,
        {
          id: burstId,
          amount,
          fromX: oRect.left + 84,
          fromY: oRect.top + 14,
          toX: tRect.left + tRect.width / 2,
          toY: tRect.top + tRect.height / 2,
        },
      ]);

      window.setTimeout(() => {
        sfx.play('gem_clink');
        targetEl.animate(
          [
            { transform: 'scale(1)' },
            { transform: 'scale(1.28)' },
            { transform: 'scale(1)' },
          ],
          { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }, 620);

      window.setTimeout(() => {
        setFlyingGems((prev) => prev.filter((g) => g.id !== burstId));
      }, 950);
    },
    [settings.animationIntensity],
  );

  const handleLoadSnapshot = useCallback((msg: ConsolidationMessage) => {
    if (!msg.whiteboardStrokesJson) return;
    try {
      const parsed = JSON.parse(msg.whiteboardStrokesJson) as WhiteboardStroke[];
      if (Array.isArray(parsed)) {
        sfx.play('ui_click');
        setShowWhiteboard(true);
        setStrokes(parsed);
        whiteboardRef.current?.resetView();
        setBoardNotice('Loaded snapshot onto whiteboard');
        window.setTimeout(() => setBoardNotice(null), 2400);
      }
    } catch {
      // ignore invalid strokes
    }
  }, []);

  const handleSubmitAnswer = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !session || submitting) return;

    const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
    const strokesJson = whiteboardRef.current?.exportStrokesJson() ?? null;
    const availableGems = showGemTimer ? TIMER_STAGES[timerStage].gems : 0;

    setDraft('');
    setPendingMsg({ text: trimmed, whiteboardPreviewDataUrl: snapshotPng });
    setSubmitting(true);
    setErrorBanner(null);
    sfx.play('ui_click');

    try {
      const updated = await submitConsolidationAnswer({
        sessionId: session.sessionId,
        userText: trimmed,
        whiteboardPngBase64: snapshotPng,
        whiteboardStrokesJson: strokesJson,
        timerGemsAvailable: availableGems,
      });

      setPendingMsg(null);
      setSession(updated);

      const lastUserMsg = [...updated.messages]
        .reverse()
        .find((m) => m.senderRole === 'user');

      if (lastUserMsg && lastUserMsg.gemsAwarded > 0) {
        triggerFlyingGemAnimation(lastUserMsg.gemsAwarded);
        window.setTimeout(() => {
          void onRefreshBootstrap();
        }, 620);
      } else {
        await onRefreshBootstrap();
      }

      if (lastUserMsg?.chessRating) {
        const rating = lastUserMsg.chessRating as ChessRatingId;
        sfx.playChessRating(
          rating,
          profile.activeStudentAgentId === 'quacksworth' && rating === 'brilliant',
        );
        if (rating === 'brilliant' && settings.animationIntensity === 'full') {
          void confetti({ particleCount: 40, spread: 50, origin: { y: 0.7 } });
        }
      }

      if (updated.activeItem?.mastered && snapshotPng) {
        setStrokes([]);
      }

      // Refresh queue so updated FSRS retrievability & due badges reflect immediately!
      const freshQueue = await getConsolidationQueue();
      setQueue(freshQueue);
    } catch (err) {
      setPendingMsg(null);
      setDraft(trimmed);
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdvanceItem = async () => {
    if (!session) return;
    stopSpeaking();
    try {
      const updated = await advanceConsolidationItem(session.sessionId);
      setSession(updated);
      await onRefreshBootstrap();
      const freshQueue = await getConsolidationQueue();
      setQueue(freshQueue);

      if (updated.status === 'completed') {
        sfx.play('level_up');
        if (settings.animationIntensity === 'full') {
          void confetti({ particleCount: 65, spread: 60, origin: { y: 0.65 } });
        }
      } else {
        sfx.play('nav_switch');
        if (updated.activeItem) {
          setSelectedConceptId(updated.activeItem.conceptId);
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelSprint = async () => {
    if (!session) return;
    stopSpeaking();
    sfx.play('ui_click');
    await cancelConsolidationSession(session.sessionId);
    setSession(null);
    setStrokes([]);
    setPendingMsg(null);
    await loadQueue();
  };

  const allQueueItems: ConsolidationQueueItem[] =
    queue?.groups.flatMap((g) => g.items) ?? [];
  const selectedQueueItem =
    allQueueItems.find((i) => i.conceptId === selectedConceptId) ?? allQueueItems[0] ?? null;

  const stage = TIMER_STAGES[timerStage];
  const progressPct =
    stage.durationSec && secondsLeft !== null
      ? Math.max(0, Math.min(100, (secondsLeft / stage.durationSec) * 100))
      : 100;

  const isFinalItem = Boolean(
    session && session.currentItemIndex + 1 >= session.totalItems,
  );

  return (
    <div className={`relative flex-1 min-w-0 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}>
      {/* Left 34%: Spaced-Repetition Due Queue + 5-Min Recall Sprint Launcher */}
      <aside className="w-[34%] h-full min-w-0 bg-white flex flex-col overflow-hidden">
        <div className="p-4 bg-[#F8FAFC] border-b border-[#E2E8F0] shrink-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className={NORDIC.paneHeadingClass}>Spaced-Repetition Queue</h2>
            <div className="flex items-center gap-2">
              {queue && queue.potentialSprintGems > 0 && (
                <span className="text-[11px] font-semibold text-[#0284C7] font-mono-tabular inline-flex items-center gap-1">
                  <Gem className="w-3 h-3" />+{queue.potentialSprintGems}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  void loadQueue();
                }}
                className={`h-6 w-6 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                title="Refresh FSRS queue"
              >
                <RefreshCw className={`w-3 h-3 ${loadingQueue ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={startingSprint || (queue?.totalTracked ?? 0) === 0}
            onClick={() => void handleStartSprint()}
            className={`w-full h-8 inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold cursor-pointer disabled:opacity-45 ${NORDIC.primaryBtn}`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>
              {startingSprint
                ? 'Crafting Recall Questions...'
                : queue && queue.dueCount > 0
                  ? `5-Min Recall Sprint (${queue.dueCount} Due)`
                  : queue && queue.totalTracked > 0
                    ? `5-Min Recall Practice (${queue.totalTracked} Tracked)`
                    : '5-Min Recall Sprint (0 Due)'}
            </span>
          </button>
        </div>

        {/* Grouped Due Queue List */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
          {loadingQueue && !queue ? (
            <div className="p-5 text-[12px] text-[#64748B]">Loading FSRS memory states...</div>
          ) : !queue || queue.groups.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <div className="w-10 h-10 rounded-full bg-[#F1F5F9] text-[#64748B] flex items-center justify-center mx-auto">
                <Layers className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-semibold text-[#0F172A]">
                  No concepts tracked in FSRS yet
                </div>
                <p className="text-[12px] text-[#64748B] leading-relaxed">
                  Teach your first concept inside a lesson and Explainee will automatically schedule spaced-repetition recall cards here.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  sfx.play('nav_switch');
                  onNavigateCourses();
                }}
                className={`h-8 px-3.5 text-[12px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
              >
                Open Courses
              </button>
            </div>
          ) : (
            queue.groups.map((grp) => (
              <div key={grp.groupKey}>
                <div className="px-4 py-2 bg-[#F8FAFC] flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#475569] truncate">
                    {grp.label}
                  </span>
                  {grp.dueCount > 0 && (
                    <span className="text-[10px] font-semibold text-[#E11D48] font-mono-tabular shrink-0">
                      {grp.dueCount} due
                    </span>
                  )}
                </div>

                <div className="divide-y divide-[#E2E8F0]/70">
                  {grp.items.map((item) => {
                    const active = item.conceptId === selectedConceptId;
                    const inSprintNow =
                      isActiveSprint && activeItem?.conceptId === item.conceptId;
                    return (
                      <button
                        key={item.conceptId}
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          setSelectedConceptId(item.conceptId);
                        }}
                        className={`w-full px-4 py-2.5 text-left transition-colors cursor-pointer ${
                          inSprintNow || active
                            ? 'bg-[#EFF6FF]/75'
                            : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-[#0F172A] truncate">
                            {item.conceptTitle}
                          </span>
                          <span
                            className={`text-[10px] font-semibold shrink-0 font-mono-tabular ${
                              item.isDue ? 'text-[#E11D48]' : 'text-[#64748B]'
                            }`}
                          >
                            {item.dueLabel}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="h-1 flex-1 bg-[#E2E8F0] rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                item.retrievabilityPct < 65
                                  ? 'bg-[#EAB308]'
                                  : 'bg-[#16A34A]'
                              }`}
                              style={{ width: `${item.retrievabilityPct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-[#64748B] font-mono-tabular">
                            {item.retrievabilityPct}%
                          </span>
                          <span
                            className="text-[10px] text-[#94A3B8] font-mono-tabular"
                            title={`FSRS Stability: ${item.stabilityDays} days · Difficulty: ${item.difficulty}`}
                          >
                            S:{item.stabilityDays}d
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Right 66%: Active Recall Arena (with optional side Whiteboard split!) */}
      <section className="w-[66%] h-full min-w-0 bg-white flex flex-col overflow-hidden">
        {errorBanner && (
          <div className="px-4 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[#CA3431] text-[12px] flex items-center justify-between gap-3 shrink-0 select-text">
            <span className="truncate font-mono-tabular">{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Sprint Completed Summary View */}
        {session && session.status === 'completed' ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-8 flex items-center justify-center">
            <div className="max-w-lg w-full border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-6 space-y-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-[15px] font-bold text-[#0F172A]">
                    Consolidation Sprint Complete
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    FSRS memory stability and next-review intervals have been updated.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg bg-white py-3 text-center">
                <div>
                  <div className="text-[15px] font-bold text-[#0284C7] font-mono-tabular inline-flex items-center gap-1">
                    <Gem className="w-4 h-4" />+{session.totalGemsEarned}
                  </div>
                  <div className="text-[11px] text-[#64748B]">Gems Earned</div>
                </div>
                <div>
                  <div className="text-[15px] font-bold text-[#2563EB] font-mono-tabular inline-flex items-center gap-1">
                    <Sparkles className="w-4 h-4" />+{session.totalXpEarned}
                  </div>
                  <div className="text-[11px] text-[#64748B]">XP Gained</div>
                </div>
                <div>
                  <div className="text-[15px] font-bold text-[#0F172A] font-mono-tabular">
                    {session.totalItems}
                  </div>
                  <div className="text-[11px] text-[#64748B]">Cards Reviewed</div>
                </div>
              </div>

              <div className="border border-[#E2E8F0] rounded-lg bg-white divide-y divide-[#E2E8F0]">
                {session.items.map((it) => (
                  <div
                    key={it.conceptId}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12px]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] truncate">
                        {it.conceptTitle}
                      </div>
                      <div className="text-[11px] text-[#64748B] font-mono-tabular">
                        {it.marksAwarded}/{it.marksTotal} marks
                        {it.fsrsOutcome ? ` · Stability ${it.fsrsOutcome.stability}d` : ''}
                      </div>
                    </div>
                    {it.fsrsOutcome && (
                      <div className="text-right shrink-0 font-mono-tabular">
                        <div className="text-[11px] font-semibold text-[#2563EB]">
                          FSRS: {it.fsrsOutcome.rating}
                        </div>
                        <div className="text-[10px] text-[#64748B]">
                          Next: {it.fsrsOutcome.nextIntervalLabel}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSession(null)}
                  className={`h-8 px-3.5 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  Back to Queue
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartSprint()}
                  className={`h-8 px-4 text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${NORDIC.primaryBtn}`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Start Another Sprint</span>
                </button>
              </div>
            </div>
          </div>
        ) : !isActiveSprint || !session || !activeItem ? (
          /* Idle Focused Overview / Selected Concept FSRS Inspector */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <AgentPortrait agentId={profile.activeStudentAgentId} size={26} />
                <h2 className={NORDIC.paneHeadingClass}>Active Recall Arena</h2>
              </div>
              <span className="text-[11px] text-[#64748B] font-mono-tabular">
                FSRS v5 · 90% Target Retention
              </span>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto p-6 flex flex-col justify-center max-w-xl mx-auto w-full space-y-5">
              {selectedQueueItem ? (
                <>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#2563EB] uppercase tracking-wider">
                      {selectedQueueItem.courseTitle}
                      {selectedQueueItem.topicTitle ? ` · ${selectedQueueItem.topicTitle}` : ''}
                    </div>
                    <h3 className="text-[16px] font-bold text-[#0F172A]">
                      {selectedQueueItem.conceptTitle}
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      From lesson: {selectedQueueItem.lessonTitle}
                    </p>
                  </div>

                  <div className="grid grid-cols-4 divide-x divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] py-3 text-center">
                    <div>
                      <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                        {selectedQueueItem.retrievabilityPct}%
                      </div>
                      <div className="text-[10px] text-[#64748B]">Retrievability</div>
                    </div>
                    <div>
                      <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                        {selectedQueueItem.stabilityDays}d
                      </div>
                      <div className="text-[10px] text-[#64748B]">Stability</div>
                    </div>
                    <div>
                      <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                        {selectedQueueItem.difficulty.toFixed(1)}
                      </div>
                      <div className="text-[10px] text-[#64748B]">Difficulty</div>
                    </div>
                    <div>
                      <div
                        className={`text-[13px] font-bold font-mono-tabular ${
                          selectedQueueItem.isDue ? 'text-[#E11D48]' : 'text-[#16A34A]'
                        }`}
                      >
                        {selectedQueueItem.dueLabel}
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        {selectedQueueItem.reps} reps · {selectedQueueItem.lapses} lapses
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={startingSprint}
                      onClick={() => void handleStartSprint()}
                      className={`h-9 px-4 inline-flex items-center gap-2 text-[12px] font-semibold cursor-pointer disabled:opacity-50 ${NORDIC.primaryBtn}`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>
                        {startingSprint
                          ? 'Generating Recall Questions...'
                          : `Launch 5-Min Recall Sprint (${Math.min(5, Math.max(1, queue?.dueCount || queue?.totalTracked || 1))} Cards)`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={startingSprint}
                      onClick={() => void handleStartSprint([selectedQueueItem.conceptId])}
                      className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-50 ${NORDIC.secondaryBtn}`}
                    >
                      <Brain className="w-3.5 h-3.5" />
                      <span>Recall Only This Concept</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mx-auto">
                    <Brain className="w-6 h-6" />
                  </div>
                  <h3 className="text-[15px] font-bold text-[#0F172A]">
                    FSRS Active Recall Arena
                  </h3>
                  <p className="text-[12px] text-[#64748B] leading-relaxed">
                    Every concept you teach during a lesson enters your personal FSRS forgetting-curve queue. Return here for 5-minute exam-grade recall sprints with stepped gem timers, spoiler protection, and border-only Chess ratings.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Active Recall Sprint View */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0 select-none">
              <div className="flex items-center gap-2.5 min-w-0">
                <AgentPortrait agentId={profile.activeStudentAgentId} size={26} />
                <h2 className={`${NORDIC.paneHeadingClass} truncate`}>Active Recall Arena</h2>
                <span className="text-[11px] text-[#64748B] font-mono-tabular shrink-0">
                  Item {session.currentItemIndex + 1} of {session.totalItems}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setShowWhiteboard((v) => !v);
                  }}
                  className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${
                    showWhiteboard ? NORDIC.toolbarActive : NORDIC.ghostBtn
                  }`}
                  title="Toggle scratch whiteboard (automatically attached if drawn)"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Whiteboard</span>
                </button>

                {activeItem.firstAttemptDone && (
                  <button
                    type="button"
                    onClick={() => void handleAdvanceItem()}
                    className={`h-7 px-2.5 inline-flex items-center gap-1 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                  >
                    <span>{isFinalItem ? 'Finish Sprint' : 'Next Card'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCancelSprint()}
                  className={`h-7 px-2 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
                  title="End active recall sprint"
                >
                  End
                </button>
              </div>
            </header>

            {/* Recall Workspace: Chat + Optional Collapsible Whiteboard */}
            <div className={`flex-1 min-h-0 flex overflow-hidden ${showWhiteboard ? 'bg-[#E2E8F0] gap-[1px]' : ''}`}>
              <div className={`${showWhiteboard ? 'w-[56%]' : 'w-full'} h-full min-w-0 bg-white flex flex-col overflow-hidden`}>
                {/* Scrollable Recall Thread */}
                <div
                  ref={scrollRef}
                  className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 select-text"
                >
                  {session.messages.map((msg) => {
                    if (msg.senderRole === 'student') {
                      const srcId = `recall-student-${msg.id}`;
                      const isSpeaking =
                        playback.activeSourceId === srcId && playback.status !== 'idle';
                      return (
                        <div key={msg.id} className="flex flex-col items-start max-w-[88%]">
                          {(msg.marksLabel || msg.sourceLabel) && (
                            <div className="flex items-center gap-2.5 mb-1 pl-0.5 text-[11px]">
                              {msg.marksLabel && (
                                <span className="font-semibold text-[#475569] font-mono-tabular">
                                  {msg.marksLabel}
                                </span>
                              )}
                              {msg.sourceLabel && (
                                <span className="text-[#64748B]">{msg.sourceLabel}</span>
                              )}
                            </div>
                          )}
                          <div className="flex items-end gap-1.5 max-w-full">
                            <div
                              className={`px-3.5 py-2.5 text-[13px] leading-[1.5] select-text ${NORDIC.bubbleRadiusStudent} ${NORDIC.studentBubble}`}
                            >
                              {msg.content}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void toggleSpeakNarration(srcId, msg.content, settings, {
                                  role: 'student',
                                })
                              }
                              className={`h-6 w-6 inline-flex items-center justify-center rounded shrink-0 cursor-pointer select-none transition-colors ${
                                isSpeaking
                                  ? 'text-[#E11D48] bg-[#FFE4E6] hover:bg-[#FECDD3]'
                                  : 'text-[#94A3B8] hover:text-[#2563EB] hover:bg-[#F1F5F9]'
                              }`}
                              title={isSpeaking ? 'Stop narration' : `Listen to ${agent.name}`}
                            >
                              {isSpeaking ? (
                                <Square className="w-2.5 h-2.5 fill-current" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    // User recall message — Border-only Chess.com rating!
                    const ratingKey = (msg.chessRating ?? 'good') as ChessRatingId;
                    const ratingSpec = CHESS_RATINGS[ratingKey] ?? CHESS_RATINGS.good;
                    const isOpen = inspectedMsgId === msg.id;
                    const isPostMastery = Boolean(msg.evaluation?.isPostMasteryFollowup);

                    return (
                      <div key={msg.id} className="flex flex-col items-end">
                        <div className="relative max-w-[84%]">
                          <div
                            style={{ borderColor: ratingSpec.hex }}
                            className={`px-3.5 py-2.5 border-2 text-[13px] leading-[1.5] select-text ${NORDIC.bubbleRadiusUser} ${NORDIC.userBubbleBg}`}
                          >
                            <div>{msg.content}</div>
                            {msg.hasWhiteboard && msg.whiteboardPreviewDataUrl && (
                              <button
                                type="button"
                                onClick={() => handleLoadSnapshot(msg)}
                                className="mt-2 block group text-left rounded-md overflow-hidden border border-[#CBD5E1] hover:border-[#2563EB] transition-colors bg-white cursor-pointer select-none"
                                title="Click to load this drawing back onto the Whiteboard"
                              >
                                <img
                                  src={msg.whiteboardPreviewDataUrl}
                                  alt="Whiteboard snapshot"
                                  className="max-h-32 w-auto max-w-[240px] object-contain bg-white block"
                                />
                                <div className="px-2 py-1 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-[10px] font-medium text-[#475569] group-hover:text-[#2563EB]">
                                  <span>Whiteboard snapshot</span>
                                  <span>Click to load</span>
                                </div>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              sfx.play('ui_click');
                              setInspectedMsgId(isOpen ? null : msg.id);
                            }}
                            style={{ backgroundColor: ratingSpec.hex }}
                            className={`absolute -top-2.5 -right-2.5 text-[11px] font-bold text-white font-mono-tabular flex items-center justify-center shadow-sm ring-2 ring-white hover:scale-105 transition-transform cursor-pointer select-none ${NORDIC.ratingBadgeShape}`}
                            title={`Inspect ${ratingSpec.label} rationale`}
                          >
                            <ChessRatingGlyph ratingId={ratingKey} size="sm" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-3 mt-1 pr-1 select-none">
                          {isPostMastery ? (
                            <span className="text-[11px] font-medium text-[#64748B]">Follow-up</span>
                          ) : msg.marksTotal !== null ? (
                            <span className="text-[11px] font-medium text-[#475569] font-mono-tabular">
                              {msg.marksAwarded ?? 0}/{msg.marksTotal} marks
                            </span>
                          ) : null}
                          {msg.gemsAwarded > 0 && (
                            <span className="text-[11px] font-semibold text-[#0284C7] font-mono-tabular inline-flex items-center gap-0.5">
                              <Gem className="w-3 h-3" />+{msg.gemsAwarded}
                            </span>
                          )}
                          {msg.fsrsOutcome && (
                            <span className="text-[11px] font-medium text-[#2563EB] font-mono-tabular inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              FSRS {msg.fsrsOutcome.rating} · {msg.fsrsOutcome.nextIntervalLabel}
                            </span>
                          )}
                          {msg.evaluation && (
                            <button
                              type="button"
                              onClick={() => setInspectedMsgId(isOpen ? null : msg.id)}
                              className="text-[11px] text-[#64748B] hover:text-[#0F172A] underline decoration-slate-300 underline-offset-2 cursor-pointer"
                            >
                              {isOpen ? 'Hide review' : 'Inspect rating'}
                            </button>
                          )}
                        </div>

                        {isOpen && msg.evaluation && (
                          <div className={`mt-2 w-full max-w-[88%] p-3 text-left select-text ${NORDIC.popoverBg}`}>
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <div className="flex items-center gap-2">
                                <span
                                  style={{ backgroundColor: ratingSpec.hex }}
                                  className="px-1.5 py-0.5 rounded text-[11px] font-bold text-white font-mono-tabular leading-none select-none inline-flex items-center justify-center"
                                >
                                  <ChessRatingGlyph ratingId={ratingKey} size="sm" />
                                </span>
                                <span className="text-[12px] font-semibold text-[#0F172A]">
                                  {ratingSpec.label}
                                </span>
                                {!isPostMastery && (
                                  <span className="text-[11px] text-[#64748B] font-mono-tabular">
                                    {msg.evaluation.marksAwarded}/{msg.evaluation.marksTotal} marks
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 select-none">
                                {(() => {
                                  const revId = `recall-review-${msg.id}`;
                                  const revSpeaking =
                                    playback.activeSourceId === revId &&
                                    playback.status !== 'idle';
                                  return (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const text = `${ratingSpec.label}, ${msg.evaluation?.marksAwarded ?? 0} out of ${msg.evaluation?.marksTotal ?? 0} marks. ${msg.evaluation?.rationale ?? ''}`;
                                        void toggleSpeakNarration(revId, text, settings, {
                                          role: 'review',
                                        });
                                      }}
                                      className={`h-6 w-6 inline-flex items-center justify-center rounded cursor-pointer transition-colors ${
                                        revSpeaking
                                          ? 'text-[#E11D48] bg-[#FFE4E6]'
                                          : 'text-[#64748B] hover:text-[#2563EB] hover:bg-[#F1F5F9]'
                                      }`}
                                      title={revSpeaking ? 'Stop review' : 'Listen to marking review'}
                                    >
                                      {revSpeaking ? (
                                        <Square className="w-2.5 h-2.5 fill-current" />
                                      ) : (
                                        <Volume2 className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  );
                                })()}
                                <button
                                  type="button"
                                  onClick={() => setInspectedMsgId(null)}
                                  className="p-0.5 text-[#64748B] hover:text-[#0F172A] rounded cursor-pointer"
                                  aria-label="Close rationale"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <p className="text-[12px] text-[#334155] leading-snug mb-2">
                              {msg.evaluation.rationale}
                            </p>

                            <ul className="space-y-1.5">
                              {msg.evaluation.criteria.map((c) => (
                                <li
                                  key={c.index}
                                  className="flex items-center gap-2 text-[11px] leading-snug"
                                >
                                  {c.cleared ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                                  ) : (
                                    <Lock className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                                  )}
                                  {c.obscured ? (
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        aria-hidden="true"
                                        className="inline-block select-none pointer-events-none blur-[4.5px] opacity-60 text-[#475569] bg-slate-200/80 px-1.5 rounded-sm truncate"
                                      >
                                        {c.text}
                                      </span>
                                      <span className="text-[10px] text-[#64748B] shrink-0 select-none">
                                        Hidden until explained
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-[#0F172A]">{c.text}</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Optimistic outgoing user message */}
                  {pendingMsg && (
                    <div className="flex flex-col items-end">
                      <div className="max-w-[84%] px-3.5 py-2.5 border-2 border-[#CBD5E1] text-[13px] leading-[1.5] bg-white text-[#0F172A] rounded-[12px] rounded-tr-[4px]">
                        <div>{pendingMsg.text}</div>
                        {pendingMsg.whiteboardPreviewDataUrl && (
                          <img
                            src={pendingMsg.whiteboardPreviewDataUrl}
                            alt="Attached whiteboard"
                            className="mt-2 max-h-28 w-auto rounded border border-[#E2E8F0]"
                          />
                        )}
                      </div>
                      <span className="text-[10px] text-[#94A3B8] mt-1 pr-1 select-none">
                        Grading recall &amp; scheduling FSRS...
                      </span>
                    </div>
                  )}

                  {submitting && (
                    <div className="flex flex-col items-start max-w-[86%]">
                      <div
                        className={`px-3.5 py-2.5 text-[12px] text-[#64748B] inline-flex items-center gap-2.5 ${NORDIC.bubbleRadiusStudent} ${NORDIC.studentBubble}`}
                      >
                        <span className="inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:0ms]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:150ms]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:300ms]" />
                        </span>
                        <span>{agent.name} is checking your recall...</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Stepped Composer Timer Dock */}
                <form
                  onSubmit={(e) => void handleSubmitAnswer(e)}
                  className={`shrink-0 ${NORDIC.composerOuter}`}
                >
                  {activeItem.firstAttemptDone && (
                    <div className="mb-2 px-3 py-1.5 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] flex items-center justify-between gap-3 text-[12px]">
                      <span className="text-[#166534] font-medium truncate">
                        {activeItem.fsrsOutcome
                          ? `FSRS updated (${activeItem.fsrsOutcome.rating} · Next review ${activeItem.fsrsOutcome.nextIntervalLabel})`
                          : 'Recall card graded — ready to continue.'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleAdvanceItem()}
                        className="text-[#16A34A] hover:text-[#15803D] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>{isFinalItem ? 'Finish Sprint' : 'Next Card'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div
                    ref={gemOriginRef}
                    className={`overflow-hidden transition-colors ${NORDIC.composerBox}`}
                  >
                    {showGemTimer && (
                      <div
                        className={`relative h-8 px-3 flex items-center justify-between gap-3 select-none ${NORDIC.timerBarBg}`}
                      >
                        <div className="flex items-center gap-3 shrink-0">
                          <div
                            className={`flex items-center gap-1.5 text-[12px] font-semibold font-mono-tabular ${stage.textColor}`}
                          >
                            <Timer className="w-3.5 h-3.5 shrink-0" />
                            <span>{submitting ? 'Paused' : formatClock(secondsLeft)}</span>
                          </div>
                          <div className={`flex items-center gap-1 text-[11px] font-semibold font-mono-tabular ${stage.gemColor}`}>
                            <Gem className="w-3 h-3 shrink-0" />
                            <span>{stage.gemsLabel}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="hidden sm:flex items-center gap-1 font-mono-tabular">
                            {TIER_PIPS.map((pip) => {
                              const isCurrent = stage.tierIndex === pip.index;
                              const isSpent = stage.tierIndex > pip.index;
                              return (
                                <span
                                  key={pip.id}
                                  className={`px-1.5 py-0.5 rounded text-[10px] leading-none ${
                                    isCurrent
                                      ? 'bg-white text-[#0F172A] font-semibold ring-1 ring-[#CBD5E1]'
                                      : isSpent
                                        ? 'text-[#94A3B8] line-through'
                                        : 'text-[#64748B]'
                                  }`}
                                >
                                  {pip.gems}
                                </span>
                              );
                            })}
                          </div>
                          <span className="text-[11px] text-[#64748B] truncate">{stage.subnote}</span>
                        </div>
                        <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#E2E8F0]">
                          <div
                            className={`h-full transition-[width] duration-700 ease-linear ${stage.barColor}`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {strokes.length > 0 && (
                      <div className="px-3 pt-1.5 flex items-center gap-1.5 text-[11px] text-[#2563EB] select-none">
                        <PenTool className="w-3 h-3" />
                        <span>Whiteboard edits automatically attached</span>
                      </div>
                    )}

                    <div className="px-3 py-2 flex items-end gap-2 bg-white">
                      <textarea
                        rows={2}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleSubmitAnswer();
                          }
                        }}
                        placeholder="Type your concise exam-grade recall answer..."
                        className="flex-1 min-w-0 resize-none bg-transparent outline-none text-[13px] leading-snug text-[#0F172A] placeholder:text-[#94A3B8]"
                      />
                      <div className="flex items-center gap-1.5 shrink-0 pb-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            sfx.play('ui_click');
                            setDraft((p) => `${p}${p.endsWith(' ') || !p ? '' : ' '}λ = `);
                          }}
                          className={`h-8 w-8 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                          title="Insert physics/math symbol"
                        >
                          <Sigma className="w-4 h-4" />
                        </button>
                        <button
                          type="submit"
                          disabled={!draft.trim() || submitting}
                          className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold disabled:opacity-40 cursor-pointer ${NORDIC.primaryBtn}`}
                        >
                          <span>Submit</span>
                          <SendHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </form>
              </div>

              {showWhiteboard && (
                <div className="w-[44%] h-full min-w-0 bg-white flex flex-col overflow-hidden">
                  <WhiteboardPane
                    ref={whiteboardRef}
                    conceptLabel={`Recall ${session.currentItemIndex + 1}`}
                    isPrimary={false}
                    onSwapFocus={() => setShowWhiteboard(false)}
                    strokes={strokes}
                    setStrokes={setStrokes}
                    statusNotice={boardNotice}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Flying Gem Animation Layer */}
      <AnimatePresence>
        {flyingGems.map((burst) => (
          <div
            key={burst.id}
            className="fixed inset-0 pointer-events-none z-50 overflow-hidden"
          >
            {[0, 1, 2].map((idx) => (
              <motion.div
                key={idx}
                initial={{
                  x: burst.fromX + idx * 10 - 10,
                  y: burst.fromY,
                  scale: 0.9,
                  opacity: 1,
                }}
                animate={{
                  x: burst.toX,
                  y: burst.toY,
                  scale: [1.15, 1.0, 0.55],
                  opacity: [1, 1, 0],
                }}
                transition={{
                  duration: 0.65,
                  delay: idx * 0.06,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="fixed top-0 left-0 inline-flex items-center gap-0.5 text-[#0284C7] font-mono-tabular font-bold text-[12px] drop-shadow-sm"
              >
                <Gem className="w-4 h-4 fill-[#38BDF8]/40" />
                {idx === 0 && <span>+{burst.amount}</span>}
              </motion.div>
            ))}
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}
