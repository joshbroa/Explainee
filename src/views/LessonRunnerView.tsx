import { useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { ArrowLeft, Award, CheckCircle2, Gem, Sparkles, X } from 'lucide-react';
import { sfx } from '../audio/sfx';
import { stopSpeaking } from '../audio/voice';
import {
  StudentChatPane,
  TIMER_STAGES,
  TimerStageId,
} from '../components/teaching/StudentChatPane';
import { TeachingMentorPane } from '../components/teaching/TeachingMentorPane';
import {
  WhiteboardHandle,
  WhiteboardPane,
  WhiteboardStroke,
} from '../components/teaching/WhiteboardPane';
import {
  advanceLessonStep,
  sendMentorMessage,
  submitTeachingReply,
} from '../lib/tauri';
import { ChessRatingId, NORDIC } from '../theme/nordic';
import {
  AppSettings,
  BootstrapState,
  LessonSessionView,
  UserProfile,
} from '../types/domain';
import { LessonLearningView } from './LessonLearningView';

interface LessonRunnerViewProps {
  session: LessonSessionView;
  profile: UserProfile;
  settings: AppSettings;
  onSessionUpdate: (next: LessonSessionView) => void;
  onBootstrapChange: (next: BootstrapState) => void;
  onRefreshBootstrap: () => Promise<void>;
  onExitLesson: () => void;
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
  const [strokes, setStrokes] = useState<WhiteboardStroke[]>([]);
  const [sendingStudent, setSendingStudent] = useState(false);
  const [sendingMentor, setSendingMentor] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);

  // Stepped Fixed-Gem Turn Timer (locked per stage until 00:00, pauses automatically while AI thinks)
  const [timerStage, setTimerStage] = useState<TimerStageId>('S1');
  const [secondsLeft, setSecondsLeft] = useState<number | null>(TIMER_STAGES.S1.durationSec);

  const whiteboardRef = useRef<WhiteboardHandle | null>(null);

  const activeStep = session.steps[session.currentStepIndex];
  const activeConcept = session.concepts.find((c) => c.id === activeStep?.conceptId) ?? null;

  // Reset stepped timer cleanly when entering a new Teach step
  useEffect(() => {
    setTimerStage('S1');
    setSecondsLeft(TIMER_STAGES.S1.durationSec);
    setStrokes([]);
    stopSpeaking();
  }, [activeStep?.id]);

  // Stepped countdown tick — automatically paused whenever AI is evaluating or concept is mastered
  const timerPaused =
    activeStep?.mode !== 'teach' ||
    sendingStudent ||
    session.status === 'completed' ||
    Boolean(session.teachSnapshot?.mastered);

  useEffect(() => {
    if (timerPaused || timerStage === 'INF') return undefined;

    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null) return null;
        if (prev > 1) return prev - 1;

        const nextStage = TIMER_STAGES[timerStage].nextStage;
        if (nextStage) {
          sfx.play('timer_shift');
          setTimerStage(nextStage);
          return TIMER_STAGES[nextStage].durationSec;
        }
        return 0;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timerPaused, timerStage]);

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

  const handleSendStudentReply = async (text: string) => {
    if (!activeConcept) return;
    setSendingStudent(true);
    setProviderError(null);
    try {
      const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
      const availableGems = TIMER_STAGES[timerStage].gems;

      const updated = await submitTeachingReply({
        sessionId: session.sessionId,
        conceptId: activeConcept.id,
        userText: text,
        whiteboardPngBase64: snapshotPng,
        timerGemsAvailable: availableGems,
      });

      onSessionUpdate(updated);
      await onRefreshBootstrap();

      // Play appropriate Chess rating stinger (+ subtle duck squeak if Quacksworth & Brilliant!)
      const lastUserMsg = [...updated.messages]
        .reverse()
        .find((m) => m.channel === 'student' && m.senderRole === 'user');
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

      // Reset stepped timer for any follow-up turn & clear board only if mastered
      if (updated.teachSnapshot?.mastered) {
        setStrokes([]);
      } else {
        setTimerStage('S1');
        setSecondsLeft(TIMER_STAGES.S1.durationSec);
      }
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err));
    } finally {
      setSendingStudent(false);
    }
  };

  const handleSendMentorMessage = async (text: string) => {
    if (!activeConcept) return;
    setSendingMentor(true);
    setProviderError(null);
    try {
      const snapshotPng = whiteboardRef.current?.exportSnapshotPngBase64() ?? null;
      const updated = await sendMentorMessage({
        sessionId: session.sessionId,
        conceptId: activeConcept.id,
        userText: text,
        whiteboardPngBase64: snapshotPng,
      });
      sfx.play('ui_click');
      onSessionUpdate(updated);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err));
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

  // LEARN STEP: Screen 5 — Animated Slide Player + Sources & References
  if (activeStep.mode === 'learn') {
    const nextStep = session.steps[session.currentStepIndex + 1];
    return (
      <LessonLearningView
        concept={activeConcept}
        conceptIndex={activeStep.conceptIndex}
        settings={settings}
        nextStepLabel={nextStep ? nextStep.fullLabel : 'Finish Lesson'}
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
    criteria: [],
  };

  const isFinalStep = session.currentStepIndex + 1 >= session.steps.length;

  const chatPane = (isPrimary: boolean) => (
    <StudentChatPane
      studentAgentId={profile.activeStudentAgentId}
      isPrimary={isPrimary}
      onSwapFocus={() => setSwappedFocus((s) => !s)}
      messages={studentMessages}
      timerStage={timerStage}
      secondsLeft={secondsLeft}
      sending={sendingStudent}
      boardEdited={strokes.length > 0}
      conceptMastered={snapshot.mastered}
      isFinalStep={isFinalStep}
      onSendReply={handleSendStudentReply}
      onAdvanceStep={handleAdvanceStep}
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
    />
  );

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      {providerError && (
        <div className="px-4 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[#CA3431] text-[12px] flex items-center justify-between gap-3 shrink-0">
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

        <div className={`w-[40%] h-full min-w-0 min-h-0 flex flex-col ${NORDIC.rightColGap}`}>
          <div className="h-[56%] min-h-0 w-full flex flex-col">
            {swappedFocus ? chatPane(false) : whiteboardPane(false)}
          </div>
          <div className="h-[44%] min-h-0 w-full flex flex-col">
            <TeachingMentorPane
              mentorAgentId={profile.activeMentorAgentId}
              snapshot={snapshot}
              messages={mentorMessages}
              settings={settings}
              sending={sendingMentor}
              onSendMentorMessage={handleSendMentorMessage}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

// Keep Award icon referenced for future milestone badge extensions
export const _MilestoneAwardIcon = Award;
