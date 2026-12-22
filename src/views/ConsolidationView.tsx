import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Gem,
  Layers,
  Play,
  RefreshCw,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import { stopSpeaking } from '../audio/voice';
import { AGENT_CATALOG } from '../components/agents/AgentPortrait';
import { ChessRatingGlyph } from '../components/teaching/ChessRatingGlyph';
import {
  PendingStudentMessage,
  StudentChatPane,
  TIMER_STAGES,
  TimerStageId,
} from '../components/teaching/StudentChatPane';
import {
  PendingMentorMessage,
  TeachingMentorPane,
} from '../components/teaching/TeachingMentorPane';
import {
  WhiteboardHandle,
  WhiteboardPane,
  WhiteboardStroke,
} from '../components/teaching/WhiteboardPane';
import {
  advanceConsolidationItem,
  cancelConsolidationSession,
  getConsolidationQueue,
  getWeakSpotsReport,
  sendConsolidationMentorMessage,
  startConsolidationSession,
  submitConsolidationAnswer,
  syncConsolidationTimer,
} from '../lib/tauri';
import { CHESS_RATINGS, ChessRatingId, NORDIC } from '../theme/nordic';
import {
  ActiveTeachSnapshot,
  AppSettings,
  ConsolidationQueueItem,
  ConsolidationQueueView,
  ConsolidationSessionView,
  FsrsOutcome,
  SessionMessageDto,
  UserProfile,
  WeakSpotsReport,
} from '../types/domain';

interface FlyingGemBurst {
  id: number;
  amount: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

interface ConsolidationViewProps {
  profile: UserProfile;
  settings: AppSettings;
  onRefreshBootstrap: () => Promise<void>;
  onNavigateCourses: () => void;
}

const CONSOLIDATION_RIGHT_SPLIT_KEY = 'explainee_arena_right_split_pct_v1';

function readConsolidationRightSplitPct(): number {
  try {
    const raw = window.localStorage.getItem(CONSOLIDATION_RIGHT_SPLIT_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 22 && parsed <= 78) return parsed;
    }
  } catch {
    // ignore
  }
  return 54;
}

export function ConsolidationView({
  profile,
  settings,
  onRefreshBootstrap,
  onNavigateCourses,
}: ConsolidationViewProps) {
  const [queue, setQueue] = useState<ConsolidationQueueView | null>(null);
  const [weakSpots, setWeakSpots] = useState<WeakSpotsReport | null>(null);
  const [hubTab, setHubTab] = useState<'overview' | 'weak_spots'>('overview');
  const [weakCourseFilter, setWeakCourseFilter] = useState<string>('all');
  const [revealedWeakKeys, setRevealedWeakKeys] = useState<Record<string, boolean>>({});
  const [session, setSession] = useState<ConsolidationSessionView | null>(null);
  const [inArena, setInArena] = useState(false);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [startingSprint, setStartingSprint] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingMentor, setSendingMentor] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Optimistic outgoing messages
  const [pendingStudentMsg, setPendingStudentMsg] = useState<PendingStudentMessage | null>(null);
  const [pendingMentorMsg, setPendingMentorMsg] = useState<PendingMentorMessage | null>(null);

  // Dual-Agent Teaching Arena Swap Focus + Whiteboard + Draggable Right Split (1:1 with LessonRunnerView)
  const [swappedFocus, setSwappedFocus] = useState(false);
  const [rightSplitPct, setRightSplitPct] = useState<number>(() =>
    readConsolidationRightSplitPct(),
  );
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const rightColRef = useRef<HTMLDivElement | null>(null);
  const [studentDraft, setStudentDraft] = useState('');
  const [mentorDraft, setMentorDraft] = useState('');
  const [strokes, setStrokes] = useState<WhiteboardStroke[]>([]);
  const [boardNotice, setBoardNotice] = useState<string | null>(null);
  const whiteboardRef = useRef<WhiteboardHandle | null>(null);

  // Flying gem animation
  const [flyingGems, setFlyingGems] = useState<FlyingGemBurst[]>([]);
  const gemOriginRef = useRef<HTMLDivElement | null>(null);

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

  const studentAgent = AGENT_CATALOG[profile.activeStudentAgentId] ?? AGENT_CATALOG.alex;
  const mentorAgent = AGENT_CATALOG[profile.activeMentorAgentId] ?? AGENT_CATALOG.coach_vera;

  useEffect(() => () => stopSpeaking(), []);

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const [q, ws] = await Promise.all([
        getConsolidationQueue(),
        getWeakSpotsReport().catch(() => null),
      ]);
      setQueue(q);
      setWeakSpots(ws);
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
        setInArena(true);
        setSwappedFocus(false);
        setStudentDraft('');
        setMentorDraft('');
        setStrokes([]);
        setPendingStudentMsg(null);
        setPendingMentorMsg(null);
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

  const activeItem = session?.activeItem ?? null;
  const isActiveSprint = Boolean(session && session.status === 'active' && activeItem);
  const showActiveArena = Boolean(isActiveSprint && inArena);
  const showGemTimer = Boolean(showActiveArena && activeItem && !activeItem.firstAttemptDone);

  // Alt+W toggles Whiteboard <-> Student Chat focus inside active Consolidation Arena
  useEffect(() => {
    if (!showActiveArena) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        sfx.play('ui_click');
        setSwappedFocus((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showActiveArena]);

  // Sync timer when switching to a new item index inside an active sprint
  useEffect(() => {
    if (!session || !activeItem) return;
    setTimerStage(activeItem.timerStage);
    setSecondsLeft(activeItem.timerSecondsLeft);
    setStrokes([]);
    setStudentDraft('');
    setMentorDraft('');
    setPendingStudentMsg(null);
    setPendingMentorMsg(null);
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

  // Flush timer to SQLite when unmounting or stepping back to the queue so it never resets
  const flushTimer = useCallback(() => {
    const snap = latestTimerRef.current;
    if (snap.sessionId && !snap.firstAttemptDone) {
      void syncConsolidationTimer({
        sessionId: snap.sessionId,
        itemIndex: snap.itemIndex,
        timerStage: snap.stage,
        timerSecondsLeft: snap.secondsLeft,
      });
    }
  }, []);

  useEffect(() => () => flushTimer(), [flushTimer]);

  // Periodically persist timer every 4s while actively ticking
  useEffect(() => {
    if (!showGemTimer || !session) return;
    const syncId = window.setInterval(() => {
      flushTimer();
    }, 4000);
    return () => window.clearInterval(syncId);
  }, [showGemTimer, session, flushTimer]);

  // Stepped fixed-gem countdown tick (pauses while AI is evaluating)
  useEffect(() => {
    if (!showGemTimer || submitting || timerStage === 'INF') return;
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          const next = TIMER_STAGES[timerStage].nextStage;
          if (next) {
            setTimerStage(next);
            sfx.play('timer_shift');
            if (session) {
              void syncConsolidationTimer({
                sessionId: session.sessionId,
                itemIndex: session.currentItemIndex,
                timerStage: next,
                timerSecondsLeft: TIMER_STAGES[next].durationSec,
              });
            }
            return TIMER_STAGES[next].durationSec;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [showGemTimer, submitting, timerStage, session]);

  const triggerFlyingGemAnimation = useCallback(
    (amount: number) => {
      if (amount <= 0) return;
      const targetEl = document.getElementById('header-gem-counter');
      const originEl = gemOriginRef.current;
      if (!targetEl || !originEl || settings.animationIntensity === 'minimal') {
        sfx.play('gem_clink');
        return;
      }

      const oRect = originEl.getBoundingClientRect();
      const tRect = targetEl.getBoundingClientRect();
      const burstId = Date.now() + Math.floor(Math.random() * 1000);

      setFlyingGems((prev) => [
        ...prev,
        {
          id: burstId,
          amount,
          fromX: oRect.left + 80,
          fromY: oRect.top + 16,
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

  const handleLoadWhiteboardSnapshot = useCallback((msg: SessionMessageDto) => {
    if (!msg.whiteboardStrokesJson) {
      setBoardNotice('Snapshot predates editable stroke history');
      window.setTimeout(() => setBoardNotice(null), 2600);
      return;
    }
    try {
      const parsed = JSON.parse(msg.whiteboardStrokesJson) as WhiteboardStroke[];
      if (Array.isArray(parsed)) {
        sfx.play('ui_click');
        setStrokes(parsed);
        whiteboardRef.current?.resetView();
        setBoardNotice('Loaded snapshot onto whiteboard');
        window.setTimeout(() => setBoardNotice(null), 2400);
      }
    } catch {
      setBoardNotice('Could not restore whiteboard strokes');
      window.setTimeout(() => setBoardNotice(null), 2400);
    }
  }, []);

  const handleSubmitAnswer = async (text: string): Promise<boolean> => {
    if (!session || !activeItem) return false;
    const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
    const strokesJson = whiteboardRef.current?.exportStrokesJson() ?? null;
    if (!text.trim() && !snapshotPng) return false;
    const availableGems = showGemTimer ? TIMER_STAGES[timerStage].gems : 0;

    setPendingStudentMsg({ text, whiteboardPreviewDataUrl: snapshotPng });
    setSubmitting(true);
    setErrorBanner(null);
    sfx.play('ui_click');

    try {
      const updated = await submitConsolidationAnswer({
        sessionId: session.sessionId,
        userText: text,
        whiteboardPngBase64: snapshotPng,
        whiteboardStrokesJson: strokesJson,
        timerGemsAvailable: availableGems,
      });
      setPendingStudentMsg(null);
      setSession(updated);

      const lastUserMsg = [...updated.messages]
        .reverse()
        .find(
          (m) =>
            m.itemIndex === updated.currentItemIndex &&
            (m.channel ?? 'student') === 'student' &&
            m.senderRole === 'user',
        );

      if (lastUserMsg && lastUserMsg.gemsAwarded > 0) {
        triggerFlyingGemAnimation(lastUserMsg.gemsAwarded);
        window.setTimeout(() => {
          void onRefreshBootstrap();
          void loadQueue();
        }, 620);
      } else {
        await onRefreshBootstrap();
        await loadQueue();
      }

      if (lastUserMsg?.chessRating) {
        const rating = lastUserMsg.chessRating as ChessRatingId;
        sfx.playChessRating(
          rating,
          profile.activeStudentAgentId === 'quacksworth' && rating === 'brilliant',
        );
        if (rating === 'brilliant' && settings.animationIntensity === 'full') {
          void confetti({ particleCount: 45, spread: 50, origin: { y: 0.7 } });
        }
      }

      if (updated.activeItem?.mastered && snapshotPng) {
        setStrokes([]);
      }
      return true;
    } catch (err) {
      setPendingStudentMsg(null);
      setErrorBanner(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartSplitDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingSplit(true);
    const onMove = (ev: PointerEvent) => {
      const col = rightColRef.current;
      if (!col) return;
      const rect = col.getBoundingClientRect();
      if (rect.height <= 0) return;
      const pct = Math.max(22, Math.min(78, ((ev.clientY - rect.top) / rect.height) * 100));
      const rounded = Math.round(pct * 10) / 10;
      setRightSplitPct(rounded);
      try {
        window.localStorage.setItem(CONSOLIDATION_RIGHT_SPLIT_KEY, String(rounded));
      } catch {
        // ignore
      }
    };
    const onUp = () => {
      setIsDraggingSplit(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  const handleSendMentorMessage = async (text: string): Promise<boolean> => {
    if (!session || !activeItem) return false;
    const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
    const strokesJson = whiteboardRef.current?.exportStrokesJson() ?? null;
    if (!text.trim() && !snapshotPng) return false;

    setPendingMentorMsg({ text, whiteboardPreviewDataUrl: snapshotPng });
    setSendingMentor(true);
    setErrorBanner(null);
    sfx.play('ui_click');

    try {
      const updated = await sendConsolidationMentorMessage({
        sessionId: session.sessionId,
        userText: text,
        whiteboardPngBase64: snapshotPng,
        whiteboardStrokesJson: strokesJson,
      });
      setPendingMentorMsg(null);
      sfx.play('ui_click');
      setSession(updated);
      return true;
    } catch (err) {
      setPendingMentorMsg(null);
      setErrorBanner(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSendingMentor(false);
    }
  };

  const handleAdvanceItem = async () => {
    if (!session) return;
    stopSpeaking();
    try {
      const updated = await advanceConsolidationItem(session.sessionId);
      setSession(updated);
      await onRefreshBootstrap();
      await loadQueue();
      if (updated.status === 'completed') {
        setInArena(false);
        sfx.play('level_up');
        if (settings.animationIntensity === 'full') {
          void confetti({ particleCount: 70, spread: 60, origin: { y: 0.65 } });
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
    setInArena(false);
    setStrokes([]);
    setStudentDraft('');
    setMentorDraft('');
    setPendingStudentMsg(null);
    setPendingMentorMsg(null);
    await loadQueue();
  };

  // Map current recall item's messages into standard SessionMessageDto arrays for 1:1 component reuse
  const { studentMessages, mentorMessages, fsrsByMsgId } = useMemo(() => {
    if (!session) {
      return {
        studentMessages: [] as SessionMessageDto[],
        mentorMessages: [] as SessionMessageDto[],
        fsrsByMsgId: {} as Record<string, FsrsOutcome>,
      };
    }
    const currentMsgs = session.messages.filter(
      (m) => m.itemIndex === session.currentItemIndex,
    );
    const fsrsMap: Record<string, FsrsOutcome> = {};
    const student: SessionMessageDto[] = [];
    const mentor: SessionMessageDto[] = [];

    for (const m of currentMsgs) {
      const ch = m.channel ?? (m.senderRole === 'mentor' ? 'mentor' : 'student');
      if (m.fsrsOutcome) {
        fsrsMap[m.id] = m.fsrsOutcome;
      }
      const dto: SessionMessageDto = {
        id: m.id,
        sessionId: session.sessionId,
        conceptId: m.conceptId,
        channel: ch,
        senderRole: m.senderRole,
        content: m.content,
        hasWhiteboard: m.hasWhiteboard,
        whiteboardPreviewDataUrl: m.whiteboardPreviewDataUrl,
        whiteboardStrokesJson: m.whiteboardStrokesJson,
        chessRating: m.chessRating,
        marksAwarded: m.marksAwarded,
        marksTotal: m.marksTotal,
        marksLabel: m.marksLabel,
        sourceLabel: m.sourceLabel,
        evaluation: m.evaluation,
        gemsAwarded: m.gemsAwarded,
        createdAt: m.createdAt,
      };
      if (ch === 'mentor') {
        mentor.push(dto);
      } else {
        student.push(dto);
      }
    }
    return { studentMessages: student, mentorMessages: mentor, fsrsByMsgId: fsrsMap };
  }, [session]);

  const isFinalItem = Boolean(
    session && session.currentItemIndex + 1 >= session.totalItems,
  );

  // ============================================================================
  // ACTIVE SPRINT MODE — EXACT FULL-WIDTH DUAL-AGENT TEACHING ARENA (60% / 40%)
  // ============================================================================
  if (showActiveArena && session && activeItem) {
    const teachSnapshot: ActiveTeachSnapshot = {
      conceptId: activeItem.conceptId,
      conceptTitle: activeItem.conceptTitle,
      teachingGoal: activeItem.teachingGoal,
      marksAwarded: activeItem.marksAwarded,
      marksTotal: activeItem.marksTotal,
      firstAttemptDone: activeItem.firstAttemptDone,
      mastered: activeItem.mastered,
      timerStage: activeItem.timerStage,
      timerSecondsLeft: activeItem.timerSecondsLeft,
      criteria: activeItem.criteria,
    };

    const nextCardLabel = isFinalItem ? 'Finish Sprint' : 'Next Card';

    const chatPane = (isPrimary: boolean) => (
      <StudentChatPane
        studentAgentId={profile.activeStudentAgentId}
        settings={settings}
        isPrimary={isPrimary}
        onSwapFocus={() => setSwappedFocus((s) => !s)}
        messages={studentMessages}
        pendingUserMessage={pendingStudentMsg}
        showGemTimer={showGemTimer}
        gemOriginRef={gemOriginRef}
        timerStage={timerStage}
        secondsLeft={secondsLeft}
        sending={submitting}
        boardEdited={strokes.length > 0}
        conceptMastered={activeItem.mastered}
        isFinalStep={isFinalItem}
        canAdvance={activeItem.firstAttemptDone}
        nextStepLabel={nextCardLabel}
        advanceBannerText={
          activeItem.mastered
            ? `All criteria cleared — click ${nextCardLabel} when ready.`
            : `FSRS review recorded — refine any missed points or click ${nextCardLabel}.`
        }
        headerBadge={`Recall ${session.currentItemIndex + 1}/${session.totalItems}`}
        headerExtra={
          <>
            <button
              type="button"
              onClick={() => {
                flushTimer();
                sfx.play('nav_switch');
                setInArena(false);
              }}
              className={`h-7 px-2 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              title="View Spaced-Repetition Queue (sprint stays paused)"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Queue</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCancelSprint()}
              className={`h-7 px-2 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              title="End recall sprint"
            >
              End
            </button>
          </>
        }
        fsrsByMsgId={fsrsByMsgId}
        thinkingLabel={`${mentorAgent.name} is grading · ${studentAgent.name} is replying...`}
        composerPlaceholder={
          activeItem.firstAttemptDone
            ? `Refine your explanation for ${studentAgent.name}, or click ${nextCardLabel}...`
            : `Explain clearly to ${studentAgent.name} from memory...`
        }
        onSendReply={handleSubmitAnswer}
        onAdvanceStep={handleAdvanceItem}
        onLoadWhiteboardSnapshot={handleLoadWhiteboardSnapshot}
        draft={studentDraft}
        onDraftChange={setStudentDraft}
      />
    );

    const whiteboardPane = (isPrimary: boolean) => (
      <WhiteboardPane
        ref={whiteboardRef}
        conceptLabel={`R${session.currentItemIndex + 1}`}
        isPrimary={isPrimary}
        onSwapFocus={() => setSwappedFocus((s) => !s)}
        strokes={strokes}
        setStrokes={setStrokes}
        statusNotice={boardNotice}
      />
    );

    return (
      <div className="relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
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

        <div className={`flex-1 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}>
          <div className="w-[60%] h-full min-w-0 min-h-0 flex flex-col">
            {swappedFocus ? whiteboardPane(true) : chatPane(true)}
          </div>

          <div
            ref={rightColRef}
            className={`w-[40%] h-full min-w-0 min-h-0 flex flex-col bg-[#E2E8F0] ${
              isDraggingSplit ? 'select-none' : ''
            }`}
          >
            <div
              style={{ height: `${rightSplitPct}%` }}
              className="min-h-0 w-full flex flex-col shrink-0"
            >
              {swappedFocus ? chatPane(false) : whiteboardPane(false)}
            </div>

            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize mentor chat height"
              aria-valuenow={Math.round(100 - rightSplitPct)}
              aria-valuemin={22}
              aria-valuemax={78}
              tabIndex={0}
              onPointerDown={handleStartSplitDrag}
              onDoubleClick={() => {
                setRightSplitPct(54);
                try {
                  window.localStorage.setItem(CONSOLIDATION_RIGHT_SPLIT_KEY, '54');
                } catch {
                  // ignore
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setRightSplitPct((p) => Math.max(22, p - 4));
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setRightSplitPct((p) => Math.min(78, p + 4));
                }
              }}
              title="Drag up or down to resize Mentor Chat (double-click to reset)"
              className={`h-2 shrink-0 w-full cursor-row-resize flex items-center justify-center group transition-colors select-none ${
                isDraggingSplit ? 'bg-[#DBEAFE]' : 'bg-[#F1F5F9] hover:bg-[#E2E8F0]'
              }`}
            >
              <div
                className={`w-10 h-1 rounded-full transition-colors ${
                  isDraggingSplit
                    ? 'bg-[#2563EB]'
                    : 'bg-[#CBD5E1] group-hover:bg-[#64748B]'
                }`}
              />
            </div>

            <div className="flex-1 min-h-0 w-full flex flex-col">
              <TeachingMentorPane
                mentorAgentId={profile.activeMentorAgentId}
                snapshot={teachSnapshot}
                messages={mentorMessages}
                pendingUserMessage={pendingMentorMsg}
                settings={settings}
                sending={sendingMentor}
                boardEdited={strokes.length > 0}
                draft={mentorDraft}
                onDraftChange={setMentorDraft}
                onSendMentorMessage={handleSendMentorMessage}
                onLoadWhiteboardSnapshot={handleLoadWhiteboardSnapshot}
              />
            </div>
          </div>
        </div>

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

  // ============================================================================
  // HUB & QUEUE VIEW (Idle, Paused Sprint, or Sprint Completed Summary)
  // ============================================================================
  const allQueueItems: ConsolidationQueueItem[] =
    queue?.groups.flatMap((g) => g.items) ?? [];
  const selectedQueueItem =
    allQueueItems.find((i) => i.conceptId === selectedConceptId) ?? allQueueItems[0] ?? null;

  return (
    <div
      className={`relative flex-1 min-w-0 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}
    >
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

          {isActiveSprint && session ? (
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                setInArena(true);
              }}
              className={`w-full h-8 inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                Resume Active Sprint (Card {session.currentItemIndex + 1} of{' '}
                {session.totalItems})
              </span>
            </button>
          ) : (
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
          )}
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
                  Teach your first concept inside a lesson and Explainee will automatically
                  schedule spaced-repetition recall cards here.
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
                    return (
                      <button
                        key={item.conceptId}
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          setSelectedConceptId(item.conceptId);
                        }}
                        className={`w-full px-4 py-2.5 text-left transition-colors cursor-pointer ${
                          active ? 'bg-[#EFF6FF]/75' : 'hover:bg-[#F8FAFC]'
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
                                item.retrievabilityPct < 65 ? 'bg-[#EAB308]' : 'bg-[#16A34A]'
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

      {/* Right 66%: FSRS Concept Inspector OR Sprint Complete Summary */}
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

        {session && session.status === 'completed' ? (
          <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-8">
            <div className="max-w-lg w-full border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-6 space-y-5">
              <div className="text-center space-y-2">
                <div className="w-11 h-11 rounded-full bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h3 className="text-[16px] font-bold text-[#0F172A]">
                  Consolidation Sprint Complete
                </h3>
                <p className="text-[12px] text-[#475569]">
                  FSRS memory intervals have been updated for all {session.totalItems}{' '}
                  reviewed {session.totalItems === 1 ? 'concept' : 'concepts'}.
                </p>
              </div>

              <div className="grid grid-cols-2 divide-x divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg bg-white py-3 text-center">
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
              </div>

              <div className="border border-[#E2E8F0] rounded-md bg-white divide-y divide-[#E2E8F0]">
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
                      </div>
                    </div>
                    {it.fsrsOutcome && (
                      <div className="text-right shrink-0">
                        <div className="text-[11px] font-semibold text-[#2563EB] font-mono-tabular">
                          FSRS {it.fsrsOutcome.rating}
                        </div>
                        <div className="text-[10px] text-[#64748B] font-mono-tabular">
                          Next: {it.fsrsOutcome.nextIntervalLabel}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleStartSprint()}
                  disabled={startingSprint || (queue?.totalTracked ?? 0) === 0}
                  className={`flex-1 h-9 inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Start Another Sprint</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setSession(null);
                  }}
                  className={`h-9 px-4 text-[12px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <header
              className={`h-11 px-4 flex items-center justify-between gap-3 shrink-0 ${NORDIC.paneHeader}`}
            >
              <div className="flex items-center gap-4 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setHubTab('overview');
                  }}
                  className={`h-11 inline-flex items-center gap-1.5 text-[12.5px] font-semibold border-b-2 transition-colors cursor-pointer ${
                    hubTab === 'overview'
                      ? 'border-[#2563EB] text-[#0F172A]'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <Brain className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span>FSRS Overview</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setHubTab('weak_spots');
                  }}
                  className={`h-11 inline-flex items-center gap-1.5 text-[12.5px] font-semibold border-b-2 transition-colors cursor-pointer ${
                    hubTab === 'weak_spots'
                      ? 'border-[#2563EB] text-[#0F172A]'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 text-[#E6912C] shrink-0" />
                  <span>Weak Spots &amp; Mistakes</span>
                  {weakSpots && weakSpots.totalWeakConcepts > 0 && (
                    <span className="text-[10.5px] font-mono-tabular px-1.5 py-0.25 rounded bg-[#FEF3C7] text-[#B45309]">
                      {weakSpots.totalWeakConcepts}
                    </span>
                  )}
                </button>
              </div>
              <span className="text-[11px] text-[#64748B] font-mono-tabular shrink-0">
                {queue ? `${queue.dueCount} due · ${queue.totalTracked} tracked` : 'Loading...'}
              </span>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto p-6">
              {hubTab === 'weak_spots' ? (() => {
                const allWeakItems = weakSpots?.items ?? [];
                const courseOptions = Array.from(
                  new Map(allWeakItems.map((it) => [it.courseId, it.courseTitle])).entries(),
                );
                const visibleWeak =
                  weakCourseFilter === 'all'
                    ? allWeakItems
                    : allWeakItems.filter((it) => it.courseId === weakCourseFilter);

                return (
                  <div className="max-w-2xl mx-auto space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-[15px] font-bold text-[#0F172A]">
                          Post-Mortem Study Log
                        </h2>
                        <p className="text-[12px] text-[#64748B]">
                          Dropped mark-scheme criteria and FSRS lapses stay spoiler-blurred until you choose to inspect them.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {courseOptions.length > 1 && (
                          <select
                            value={weakCourseFilter}
                            onChange={(e) => setWeakCourseFilter(e.target.value)}
                            className="h-8 px-2.5 text-[12px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#334155]"
                          >
                            <option value="all">All Courses</option>
                            {courseOptions.map(([cid, title]) => (
                              <option key={cid} value={cid}>
                                {title}
                              </option>
                            ))}
                          </select>
                        )}
                        {visibleWeak.length > 0 && !isActiveSprint && (
                          <button
                            type="button"
                            disabled={startingSprint}
                            onClick={() =>
                              void handleStartSprint(
                                visibleWeak.slice(0, 6).map((w) => w.conceptId),
                              )
                            }
                            className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer disabled:opacity-45 ${NORDIC.primaryBtn}`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                            <span>
                              {startingSprint
                                ? 'Crafting...'
                                : `Drill Weak Concepts (${Math.min(6, visibleWeak.length)})`}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Compact Summary Strip */}
                    <div className="grid grid-cols-3 border border-[#E2E8F0] rounded-lg divide-x divide-[#E2E8F0] bg-[#F8FAFC]">
                      <div className="p-3">
                        <div className="text-[11px] text-[#64748B]">Weak Concepts</div>
                        <div className="text-[16px] font-bold text-[#0F172A] font-mono-tabular mt-0.5">
                          {visibleWeak.length}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[11px] text-[#64748B]">Missed Criteria</div>
                        <div className="text-[16px] font-bold text-[#E6912C] font-mono-tabular mt-0.5">
                          {visibleWeak.reduce((acc, i) => acc + i.missedCriteria.length, 0)}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[11px] text-[#64748B]">FSRS Lapses</div>
                        <div className="text-[16px] font-bold text-[#CA3431] font-mono-tabular mt-0.5">
                          {visibleWeak.reduce((acc, i) => acc + i.lapses, 0)}
                        </div>
                      </div>
                    </div>

                    {visibleWeak.length === 0 ? (
                      <div className="p-8 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] text-center space-y-2">
                        <CheckCircle2 className="w-7 h-7 text-[#16A34A] mx-auto" />
                        <div className="text-[13px] font-semibold text-[#0F172A]">
                          No weak spots recorded yet
                        </div>
                        <p className="text-[12px] text-[#64748B] max-w-sm mx-auto">
                          Any missed mark-scheme points, inaccuracies, mistakes, or FSRS lapses from
                          your Teach and Consolidation sessions will automatically appear here.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {visibleWeak.map((item) => {
                          const ratingKey = (item.worstRating ?? item.latestRating) as
                            | ChessRatingId
                            | null;
                          const ratingMeta =
                            ratingKey && ratingKey in CHESS_RATINGS
                              ? CHESS_RATINGS[ratingKey]
                              : null;

                          return (
                            <div
                              key={item.conceptId}
                              className="border border-[#E2E8F0] rounded-lg bg-white overflow-hidden"
                            >
                              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-start justify-between gap-3">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-[11px] text-[#64748B] truncate">
                                    {item.courseTitle}
                                    {item.topicTitle ? ` · ${item.topicTitle}` : ''} ·{' '}
                                    {item.lessonTitle}
                                  </div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-[13.5px] font-bold text-[#0F172A]">
                                      {item.conceptTitle}
                                    </span>
                                    {ratingMeta && ratingKey && (
                                      <span
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border bg-white text-[10.5px] font-semibold"
                                        style={{
                                          borderColor: ratingMeta.hex,
                                          color: ratingMeta.hex,
                                        }}
                                      >
                                        <ChessRatingGlyph
                                          ratingId={ratingKey}
                                          size="sm"
                                        />
                                        <span>{ratingMeta.label}</span>
                                      </span>
                                    )}
                                    {item.lastMarksTotal > 0 && (
                                      <span className="text-[11px] font-mono-tabular font-semibold text-[#475569]">
                                        {item.lastMarksAwarded}/{item.lastMarksTotal} marks
                                      </span>
                                    )}
                                    {item.lapses > 0 && (
                                      <span className="text-[11px] font-mono-tabular text-[#CA3431]">
                                        {item.lapses}{' '}
                                        {item.lapses === 1 ? 'lapse' : 'lapses'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {!isActiveSprint && (
                                  <button
                                    type="button"
                                    disabled={startingSprint}
                                    onClick={() => void handleStartSprint([item.conceptId])}
                                    className={`h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-45 ${NORDIC.secondaryBtn}`}
                                  >
                                    <Zap className="w-3 h-3 text-[#2563EB]" />
                                    <span>Drill</span>
                                  </button>
                                )}
                              </div>

                              <div className="p-4 space-y-2.5">
                                <div className="text-[12px] text-[#334155]">
                                  <span className="font-semibold text-[#0F172A]">Prompt: </span>
                                  {item.questionPrompt}
                                </div>

                                {item.missedCriteria.length > 0 && (
                                  <div className="space-y-1.5">
                                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                                      Dropped Mark-Scheme Points ({item.missedCriteria.length})
                                    </div>
                                    <div className="space-y-1.5">
                                      {item.missedCriteria.map((mc) => {
                                        const key = `${item.conceptId}:${mc.index}`;
                                        const revealed = Boolean(revealedWeakKeys[key]);
                                        return (
                                          <div
                                            key={key}
                                            className="px-3 py-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3"
                                          >
                                            <div className="min-w-0 flex-1 flex items-center gap-2">
                                              <span className="text-[10.5px] font-mono-tabular font-semibold text-[#64748B] shrink-0">
                                                M{mc.index + 1}
                                              </span>
                                              <span
                                                className={`text-[12px] text-[#0F172A] transition-all ${
                                                  revealed
                                                    ? 'select-text'
                                                    : 'blur-[5px] select-none opacity-65'
                                                }`}
                                              >
                                                {mc.text}
                                              </span>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                sfx.play('ui_click');
                                                setRevealedWeakKeys((prev) => ({
                                                  ...prev,
                                                  [key]: !prev[key],
                                                }));
                                              }}
                                              className="h-6 px-2 rounded border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[10.5px] font-medium text-[#334155] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                            >
                                              {revealed ? (
                                                <>
                                                  <EyeOff className="w-3 h-3" />
                                                  <span>Hide</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Eye className="w-3 h-3" />
                                                  <span>Reveal</span>
                                                </>
                                              )}
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })() : selectedQueueItem ? (
                <div className="max-w-xl mx-auto space-y-5">
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[#64748B]">
                      {selectedQueueItem.courseTitle}
                      {selectedQueueItem.topicTitle ? ` · ${selectedQueueItem.topicTitle}` : ''}
                      {' · '}
                      {selectedQueueItem.lessonTitle}
                    </div>
                    <h2 className="text-[18px] font-bold text-[#0F172A]">
                      {selectedQueueItem.conceptTitle}
                    </h2>
                  </div>

                  {/* FSRS Memory Metrics Grid */}
                  <div className="grid grid-cols-4 border border-[#E2E8F0] rounded-lg divide-x divide-[#E2E8F0] bg-[#F8FAFC]">
                    <div className="p-3">
                      <div className="text-[11px] text-[#64748B]">Retrievability</div>
                      <div className="text-[16px] font-bold text-[#0F172A] font-mono-tabular mt-0.5">
                        {selectedQueueItem.retrievabilityPct}%
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#64748B]">Stability</div>
                      <div className="text-[16px] font-bold text-[#0F172A] font-mono-tabular mt-0.5">
                        {selectedQueueItem.stabilityDays}d
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#64748B]">Difficulty</div>
                      <div className="text-[16px] font-bold text-[#0F172A] font-mono-tabular mt-0.5">
                        {selectedQueueItem.difficulty.toFixed(1)}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#64748B]">Reviews</div>
                      <div className="text-[16px] font-bold text-[#0F172A] font-mono-tabular mt-0.5">
                        {selectedQueueItem.reps}
                        {selectedQueueItem.lapses > 0 && (
                          <span className="text-[11px] text-[#E11D48] ml-1">
                            ({selectedQueueItem.lapses}L)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="border border-[#E2E8F0] rounded-lg p-4 bg-white space-y-3">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-[#475569] inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#64748B]" />
                        Next scheduled recall
                      </span>
                      <span
                        className={`font-semibold font-mono-tabular ${
                          selectedQueueItem.isDue ? 'text-[#E11D48]' : 'text-[#0F172A]'
                        }`}
                      >
                        {selectedQueueItem.dueLabel}
                      </span>
                    </div>
                    <p className="text-[12px] text-[#475569] leading-relaxed">
                      Starting a recall sprint opens the full-width Dual-Agent Teaching Arena
                      with {studentAgent.name}, your interactive Whiteboard, and{' '}
                      {mentorAgent.name} grading &amp; coaching via Socratic guidance.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      {isActiveSprint ? (
                        <button
                          type="button"
                          onClick={() => {
                            sfx.play('nav_switch');
                            setInArena(true);
                          }}
                          className={`h-8 px-4 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume Active Sprint</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={startingSprint}
                            onClick={() => void handleStartSprint([selectedQueueItem.conceptId])}
                            className={`h-8 px-4 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                            <span>
                              {startingSprint ? 'Crafting...' : 'Practice This Concept'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={startingSprint}
                            onClick={() => void handleStartSprint()}
                            className={`h-8 px-4 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
                          >
                            <span>Start 5-Min Recall Sprint</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-center max-w-sm mx-auto">
                  <div className="space-y-3">
                    <Brain className="w-8 h-8 text-[#94A3B8] mx-auto" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Ready when you are
                    </h3>
                    <p className="text-[12px] text-[#64748B] leading-relaxed">
                      Complete a Teach step inside any lesson to add concepts into your FSRS
                      spaced-repetition queue.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
