import { useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Award, CheckCircle2, Gem, Sparkles, X } from 'lucide-react';
import { sfx } from '../audio/sfx';
import { stopSpeaking } from '../audio/voice';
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
  advanceLessonStep,
  sendMentorMessage,
  submitTeachingReply,
  syncConceptTimer,
} from '../lib/tauri';
import { ChessRatingId, NORDIC } from '../theme/nordic';
import {
  AppSettings,
  BootstrapState,
  LessonSessionView,
  SessionMessageDto,
  UserProfile,
} from '../types/domain';
import { LessonLearningView } from './LessonLearningView';

interface FlyingGemBurst {
  id: number;
  amount: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

interface LessonRunnerViewProps {
  session: LessonSessionView;
  profile: UserProfile;
  settings: AppSettings;
  onSessionUpdate: (next: LessonSessionView) => void;
  onBootstrapChange: (next: BootstrapState) => void;
  onRefreshBootstrap: () => Promise<void>;
  onExitLesson: () => void;
}

interface ConceptWorkspaceDraft {
  strokes: WhiteboardStroke[];
  studentDraft: string;
  mentorDraft: string;
}

const RIGHT_SPLIT_STORAGE_KEY = 'explainee_arena_right_split_pct_v1';

function readInitialRightSplitPct(): number {
  try {
    const raw = window.localStorage.getItem(RIGHT_SPLIT_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 22 && parsed <= 78) return parsed;
    }
  } catch {
    // ignore
  }
  return 54;
}

function readPersistedLessonWork(sessionId: string): Record<string, ConceptWorkspaceDraft> {
  try {
    const raw = window.sessionStorage.getItem(`explainee_lesson_work_${sessionId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ConceptWorkspaceDraft>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePersistedLessonWork(
  sessionId: string,
  map: Record<string, ConceptWorkspaceDraft>,
): void {
  try {
    window.sessionStorage.setItem(`explainee_lesson_work_${sessionId}`, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function LessonRunnerView({
  session,
  profile,
  settings,
  onSessionUpdate,
  onBootstrapChange,
  onRefreshBootstrap,
  onExitLesson,
}: LessonRunnerViewProps) {
  const [swappedFocus, setSwappedFocus] = useState(false);
  const [rightSplitPct, setRightSplitPct] = useState<number>(() => readInitialRightSplitPct());
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const rightColRef = useRef<HTMLDivElement | null>(null);

  const [workByConcept, setWorkByConcept] = useState<Record<string, ConceptWorkspaceDraft>>(() =>
    readPersistedLessonWork(session.sessionId),
  );
  const [boardNotice, setBoardNotice] = useState<string | null>(null);
  const [sendingStudent, setSendingStudent] = useState(false);
  const [sendingMentor, setSendingMentor] = useState(false);
  const [pendingStudentMsg, setPendingStudentMsg] = useState<PendingStudentMessage | null>(null);
  const [pendingMentorMsg, setPendingMentorMsg] = useState<PendingMentorMessage | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [flyingGems, setFlyingGems] = useState<FlyingGemBurst[]>([]);

  // Stepped Fixed-Gem Turn Timer (persisted per concept in SQLite + ref cache so switching
  // steps or screens NEVER resets the timer back to S1!)
  const timerCacheRef = useRef<
    Record<string, { stage: TimerStageId; secondsLeft: number | null }>
  >({});
  const [timerStage, setTimerStage] = useState<TimerStageId>(
    session.teachSnapshot?.timerStage ?? 'S1',
  );
  const [secondsLeft, setSecondsLeft] = useState<number | null>(
    session.teachSnapshot?.timerSecondsLeft !== undefined
      ? session.teachSnapshot.timerSecondsLeft
      : TIMER_STAGES.S1.durationSec,
  );
  const latestTimerRef = useRef<{
    conceptId: string | null;
    stage: TimerStageId;
    secondsLeft: number | null;
    firstAttemptDone: boolean;
  }>({
    conceptId: null,
    stage: 'S1',
    secondsLeft: TIMER_STAGES.S1.durationSec,
    firstAttemptDone: false,
  });

  const whiteboardRef = useRef<WhiteboardHandle | null>(null);
  const gemOriginRef = useRef<HTMLDivElement | null>(null);

  const activeStep = session.steps[session.currentStepIndex];
  const activeConcept = session.concepts.find((c) => c.id === activeStep?.conceptId) ?? null;
  const activeConceptId = activeConcept?.id ?? '__none__';

  // Reload per-session work cache if switching to a different lesson session
  useEffect(() => {
    setWorkByConcept(readPersistedLessonWork(session.sessionId));
  }, [session.sessionId]);

  // Persist per-concept drafts & whiteboard strokes cleanly across Learn <-> Teach switches and navigation
  useEffect(() => {
    writePersistedLessonWork(session.sessionId, workByConcept);
  }, [session.sessionId, workByConcept]);

  const currentWork: ConceptWorkspaceDraft = workByConcept[activeConceptId] ?? {
    strokes: [],
    studentDraft: '',
    mentorDraft: '',
  };
  const strokes = currentWork.strokes;
  const studentDraft = currentWork.studentDraft;
  const mentorDraft = currentWork.mentorDraft;

  const setStrokes = useCallback(
    (updater: WhiteboardStroke[] | ((prev: WhiteboardStroke[]) => WhiteboardStroke[])) => {
      setWorkByConcept((prevMap) => {
        const cur = prevMap[activeConceptId] ?? {
          strokes: [],
          studentDraft: '',
          mentorDraft: '',
        };
        const nextStrokes = typeof updater === 'function' ? updater(cur.strokes) : updater;
        return {
          ...prevMap,
          [activeConceptId]: { ...cur, strokes: nextStrokes },
        };
      });
    },
    [activeConceptId],
  );

  const setStudentDraft = useCallback(
    (next: string) => {
      setWorkByConcept((prevMap) => {
        const cur = prevMap[activeConceptId] ?? {
          strokes: [],
          studentDraft: '',
          mentorDraft: '',
        };
        return {
          ...prevMap,
          [activeConceptId]: { ...cur, studentDraft: next },
        };
      });
    },
    [activeConceptId],
  );

  const setMentorDraft = useCallback(
    (next: string) => {
      setWorkByConcept((prevMap) => {
        const cur = prevMap[activeConceptId] ?? {
          strokes: [],
          studentDraft: '',
          mentorDraft: '',
        };
        return {
          ...prevMap,
          [activeConceptId]: { ...cur, mentorDraft: next },
        };
      });
    },
    [activeConceptId],
  );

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
        window.localStorage.setItem(RIGHT_SPLIT_STORAGE_KEY, String(rounded));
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

  // Alt+W toggles Whiteboard <-> Student Chat focus in Teach steps
  useEffect(() => {
    if (activeStep?.mode !== 'teach') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        sfx.play('ui_click');
        setSwappedFocus((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeStep?.mode]);

  const flushTimerToStorage = useCallback(
    (conceptId: string, stage: TimerStageId, secs: number | null) => {
      timerCacheRef.current[conceptId] = { stage, secondsLeft: secs };
      void syncConceptTimer({
        sessionId: session.sessionId,
        conceptId,
        timerStage: stage,
        timerSecondsLeft: secs,
      }).catch(() => {
        // Silent background sync
      });
    },
    [session.sessionId],
  );

  // Restore persisted timer when entering a Teach step (and flush previous concept's timer on leave!)
  useEffect(() => {
    const prev = latestTimerRef.current;
    if (prev.conceptId && !prev.firstAttemptDone && prev.conceptId !== activeConcept?.id) {
      flushTimerToStorage(prev.conceptId, prev.stage, prev.secondsLeft);
    }

    if (activeStep?.mode === 'teach' && activeConcept) {
      const cached = timerCacheRef.current[activeConcept.id];
      const serverStage = (session.teachSnapshot?.timerStage ?? 'S1') as TimerStageId;
      const serverSecs =
        session.teachSnapshot?.timerSecondsLeft !== undefined
          ? session.teachSnapshot.timerSecondsLeft
          : TIMER_STAGES[serverStage].durationSec;

      // Never allow returning to a step to reset to a MORE generous stage/time than already elapsed
      const pick = (() => {
        if (!cached) return { stage: serverStage, secondsLeft: serverSecs };
        const cachedTier = TIMER_STAGES[cached.stage].tierIndex;
        const serverTier = TIMER_STAGES[serverStage].tierIndex;
        if (cachedTier > serverTier) return cached;
        if (serverTier > cachedTier) return { stage: serverStage, secondsLeft: serverSecs };
        if (cached.secondsLeft === null || serverSecs === null) {
          return { stage: cached.stage, secondsLeft: null };
        }
        return {
          stage: cached.stage,
          secondsLeft: Math.min(cached.secondsLeft, serverSecs),
        };
      })();

      setTimerStage(pick.stage);
      setSecondsLeft(pick.secondsLeft);
      timerCacheRef.current[activeConcept.id] = pick;
    }

    setPendingStudentMsg(null);
    setPendingMentorMsg(null);
    setBoardNotice(null);
    // NOTE: Do NOT wipe strokes / studentDraft / mentorDraft when switching steps!
    // Learners often jump back to a Learn step mid-answer and return expecting their draft & board intact.
    // Only stop speech when entering non-Learn steps! Parent useEffect runs AFTER
    // child LessonLearningView's mount useEffect, so calling stopSpeaking() on a
    // 'learn' step would immediately cancel LessonLearningView's autoplay narration.
    if (activeStep?.mode !== 'learn') {
      stopSpeaking();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStep?.id]);

  // Flush active timer when unmounting LessonRunnerView (e.g. clicking Home/Courses and returning!)
  useEffect(() => {
    return () => {
      const cur = latestTimerRef.current;
      if (cur.conceptId && !cur.firstAttemptDone) {
        flushTimerToStorage(cur.conceptId, cur.stage, cur.secondsLeft);
      }
    };
  }, [flushTimerToStorage]);

  // Show the stepped gem timer ONLY until first-attempt gems are awarded/resolved
  const firstAttemptDone = Boolean(session.teachSnapshot?.firstAttemptDone);
  const showGemTimer = !firstAttemptDone && session.status !== 'completed';

  // Keep latest timer ref synchronized for unmount & step-leave flushes
  useEffect(() => {
    latestTimerRef.current = {
      conceptId: activeStep?.mode === 'teach' ? (activeConcept?.id ?? null) : null,
      stage: timerStage,
      secondsLeft,
      firstAttemptDone,
    };
    if (activeStep?.mode === 'teach' && activeConcept && !firstAttemptDone) {
      timerCacheRef.current[activeConcept.id] = { stage: timerStage, secondsLeft };
    }
  }, [activeStep?.mode, activeConcept, timerStage, secondsLeft, firstAttemptDone]);

  // Stepped countdown tick — automatically paused whenever AI is evaluating or gems are already earned
  const timerPaused =
    activeStep?.mode !== 'teach' ||
    sendingStudent ||
    !showGemTimer ||
    Boolean(session.teachSnapshot?.mastered);

  useEffect(() => {
    if (timerPaused || timerStage === 'INF') return undefined;

    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null) return null;
        if (prev > 1) {
          const next = prev - 1;
          if (activeConcept && next % 5 === 0) {
            flushTimerToStorage(activeConcept.id, timerStage, next);
          }
          return next;
        }

        const nextStage = TIMER_STAGES[timerStage].nextStage;
        if (nextStage) {
          sfx.play('timer_shift');
          const nextSecs = TIMER_STAGES[nextStage].durationSec;
          setTimerStage(nextStage);
          if (activeConcept) {
            flushTimerToStorage(activeConcept.id, nextStage, nextSecs);
          }
          return nextSecs;
        }
        return 0;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timerPaused, timerStage, activeConcept, flushTimerToStorage]);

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
  }, [setStrokes]);

  const handleAdvanceStep = useCallback(async () => {
    stopSpeaking();
    const updated = await advanceLessonStep(session.sessionId);
    onSessionUpdate(updated);
    await onRefreshBootstrap();

    if (updated.status === 'completed') {
      sfx.play('level_up');
      if (settings.animationIntensity === 'full') {
        void confetti({
          particleCount: 70,
          spread: 60,
          origin: { y: 0.65 },
        });
      }
    } else {
      sfx.play('nav_switch');
    }
  }, [session.sessionId, onSessionUpdate, onRefreshBootstrap, settings.animationIntensity]);

  const handleSendStudentReply = async (text: string): Promise<boolean> => {
    if (!activeConcept) return false;
    const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
    const strokesJson = whiteboardRef.current?.exportStrokesJson() ?? null;
    if (!text.trim() && !snapshotPng) return false;
    const availableGems = showGemTimer ? TIMER_STAGES[timerStage].gems : 0;

    // Immediately show optimistic user message + AI thinking indicator
    setPendingStudentMsg({ text, whiteboardPreviewDataUrl: snapshotPng });
    setSendingStudent(true);
    setProviderError(null);
    sfx.play('ui_click');

    try {
      const updated = await submitTeachingReply({
        sessionId: session.sessionId,
        conceptId: activeConcept.id,
        userText: text,
        whiteboardPngBase64: snapshotPng,
        whiteboardStrokesJson: strokesJson,
        timerGemsAvailable: availableGems,
      });

      setPendingStudentMsg(null);
      onSessionUpdate(updated);

      // Play appropriate Chess rating stinger + flying gem animation to top-right counter
      const lastUserMsg = [...updated.messages]
        .reverse()
        .find((m) => m.channel === 'student' && m.senderRole === 'user');

      if (lastUserMsg && lastUserMsg.gemsAwarded > 0) {
        triggerFlyingGemAnimation(lastUserMsg.gemsAwarded);
        // Refresh bootstrap right as gems land so total pops cleanly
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
          void confetti({ particleCount: 45, spread: 50, origin: { y: 0.7 } });
        }
      }

      // Clear board only when moving to mastered state (user can always reload from chat thumbnail!)
      if (updated.teachSnapshot?.mastered && snapshotPng) {
        setStrokes([]);
      }
      return true;
    } catch (err) {
      setPendingStudentMsg(null);
      setProviderError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSendingStudent(false);
    }
  };

  const handleSendMentorMessage = async (text: string): Promise<boolean> => {
    if (!activeConcept) return false;
    const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
    const strokesJson = whiteboardRef.current?.exportStrokesJson() ?? null;
    if (!text.trim() && !snapshotPng) return false;

    setPendingMentorMsg({ text, whiteboardPreviewDataUrl: snapshotPng });
    setSendingMentor(true);
    setProviderError(null);
    sfx.play('ui_click');

    try {
      const updated = await sendMentorMessage({
        sessionId: session.sessionId,
        conceptId: activeConcept.id,
        userText: text,
        whiteboardPngBase64: snapshotPng,
        whiteboardStrokesJson: strokesJson,
      });
      setPendingMentorMsg(null);
      sfx.play('ui_click');
      onSessionUpdate(updated);
      return true;
    } catch (err) {
      setPendingMentorMsg(null);
      setProviderError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSendingMentor(false);
    }
  };

  // Lesson Completed Celebration View
  if (session.status === 'completed') {
    return (
      <section className="flex-1 min-w-0 h-full bg-white flex items-center justify-center p-8">
        <div className="max-w-md w-full border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-6 text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-[16px] font-bold text-[#0F172A]">Lesson Complete</h2>
            <p className="text-[12px] text-[#475569]">{session.lesson.title}</p>
          </div>
          <div className="grid grid-cols-2 divide-x divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg bg-white py-3">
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
          <button
            type="button"
            onClick={() => {
              sfx.play('nav_switch');
              onExitLesson();
            }}
            className={`w-full h-9 inline-flex items-center justify-center gap-2 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Return to Course Syllabus</span>
          </button>
        </div>
      </section>
    );
  }

  if (!activeStep || !activeConcept) {
    return (
      <section className="flex-1 bg-white flex items-center justify-center p-6 text-[12px] text-[#64748B]">
        No active lesson step found.
      </section>
    );
  }

  // LEARN STEP: Screen 5 — Interactive Visual Explainer Player + Companion Rail
  if (activeStep.mode === 'learn') {
    const nextStep = session.steps[session.currentStepIndex + 1];
    const compactNextLabel = nextStep
      ? nextStep.mode === 'teach'
        ? `Teach C${nextStep.conceptIndex}`
        : `Learn C${nextStep.conceptIndex}`
      : 'Finish Lesson';
    return (
      <LessonLearningView
        key={activeConcept.id}
        concept={activeConcept}
        conceptIndex={activeStep.conceptIndex}
        settings={settings}
        nextStepLabel={compactNextLabel}
        nextStepTooltip={nextStep ? nextStep.fullLabel : 'Complete Lesson'}
        onBootstrapChange={onBootstrapChange}
        onCompleteLearnStep={handleAdvanceStep}
      />
    );
  }

  // TEACH STEP: Screen 1 — Dual-Agent Teaching Arena (Strict Edge-to-Edge Split + Swap Focus)
  const studentMessages = session.messages.filter((m) => m.channel === 'student');
  const mentorMessages = session.messages.filter((m) => m.channel === 'mentor');
  const snapshot = session.teachSnapshot ?? {
    conceptId: activeConcept.id,
    conceptTitle: activeConcept.title,
    teachingGoal: activeConcept.teachingGoal || activeConcept.title,
    marksAwarded: 0,
    marksTotal: 3,
    firstAttemptDone: false,
    mastered: false,
    timerStage: 'S1' as const,
    timerSecondsLeft: 120,
    criteria: [],
  };

  const isFinalStep = session.currentStepIndex + 1 >= session.steps.length;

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
      sending={sendingStudent}
      boardEdited={strokes.length > 0}
      conceptMastered={snapshot.mastered}
      isFinalStep={isFinalStep}
      onSendReply={handleSendStudentReply}
      onAdvanceStep={handleAdvanceStep}
      onLoadWhiteboardSnapshot={handleLoadWhiteboardSnapshot}
      draft={studentDraft}
      onDraftChange={setStudentDraft}
    />
  );

  const whiteboardPane = (isPrimary: boolean) => (
    <WhiteboardPane
      ref={whiteboardRef}
      conceptLabel={`C${activeStep.conceptIndex}`}
      isPrimary={isPrimary}
      onSwapFocus={() => setSwappedFocus((s) => !s)}
      strokes={strokes}
      setStrokes={setStrokes}
      statusNotice={boardNotice}
    />
  );

  return (
    <div className="relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      {providerError && (
        <div className="px-4 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[#CA3431] text-[12px] flex items-center justify-between gap-3 shrink-0 select-text">
          <span className="truncate font-mono-tabular">{providerError}</span>
          <button
            type="button"
            onClick={() => setProviderError(null)}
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

          {/* Draggable horizontal split handle between top-right pane and Mentor Chat */}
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
                window.localStorage.setItem(RIGHT_SPLIT_STORAGE_KEY, '54');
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
              snapshot={snapshot}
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

      {/* Flying Gem Animation Layer (launches from composer straight into #header-gem-counter) */}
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

// Keep Award icon referenced for future milestone badge extensions
export const _MilestoneAwardIcon = Award;
