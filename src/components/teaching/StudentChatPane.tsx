import { FormEvent, ReactNode, RefObject, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Gem,
  Lock,
  PenTool,
  SendHorizontal,
  Sigma,
  Square,
  Timer,
  Volume2,
  X,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import {
  subscribeVoicePlayback,
  toggleSpeakNarration,
  VoicePlaybackState,
} from '../../audio/voice';
import { CHESS_RATINGS, ChessRatingId, NORDIC } from '../../theme/nordic';
import { AppSettings, FsrsOutcome, SessionMessageDto } from '../../types/domain';
import { AGENT_CATALOG, AgentPortrait } from '../agents/AgentPortrait';
import { ChessRatingGlyph } from './ChessRatingGlyph';

export type TimerStageId = 'S1' | 'S2' | 'S3' | 'INF';

export interface TimerStageSpec {
  id: TimerStageId;
  tierIndex: number;
  durationSec: number | null;
  gems: number;
  gemsLabel: string;
  nextStage: TimerStageId | null;
  barColor: string;
  textColor: string;
  gemColor: string;
  subnote: string;
}

export const TIMER_STAGES: Record<TimerStageId, TimerStageSpec> = {
  S1: {
    id: 'S1',
    tierIndex: 0,
    durationSec: 120,
    gems: 30,
    gemsLabel: '+30',
    nextStage: 'S2',
    barColor: 'bg-[#2563EB]',
    textColor: 'text-[#0F172A]',
    gemColor: 'text-[#0284C7]',
    subnote: 'Timer 1 of 3',
  },
  S2: {
    id: 'S2',
    tierIndex: 1,
    durationSec: 60,
    gems: 15,
    gemsLabel: '+15',
    nextStage: 'S3',
    barColor: 'bg-[#EAB308]',
    textColor: 'text-[#A16207]',
    gemColor: 'text-[#0284C7]',
    subnote: 'Timer 2 of 3',
  },
  S3: {
    id: 'S3',
    tierIndex: 2,
    durationSec: 30,
    gems: 5,
    gemsLabel: '+5',
    nextStage: 'INF',
    barColor: 'bg-[#F43F5E]',
    textColor: 'text-[#BE123C]',
    gemColor: 'text-[#0284C7]',
    subnote: 'Final gem timer',
  },
  INF: {
    id: 'INF',
    tierIndex: 3,
    durationSec: null,
    gems: 0,
    gemsLabel: '0',
    nextStage: null,
    barColor: 'bg-[#94A3B8]',
    textColor: 'text-[#475569]',
    gemColor: 'text-[#64748B]',
    subnote: 'Infinite time · Rating unaffected',
  },
};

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

export interface PendingStudentMessage {
  text: string;
  whiteboardPreviewDataUrl: string | null;
}

interface StudentChatPaneProps {
  studentAgentId: string;
  settings: AppSettings;
  isPrimary: boolean;
  onSwapFocus: () => void;
  messages: SessionMessageDto[];
  pendingUserMessage: PendingStudentMessage | null;
  showGemTimer: boolean;
  gemOriginRef: RefObject<HTMLDivElement | null>;
  timerStage: TimerStageId;
  secondsLeft: number | null;
  sending: boolean;
  boardEdited: boolean;
  conceptMastered: boolean;
  isFinalStep: boolean;
  onSendReply: (text: string) => Promise<boolean>;
  onAdvanceStep: () => Promise<void>;
  onLoadWhiteboardSnapshot: (msg: SessionMessageDto) => void;
  draft?: string;
  onDraftChange?: (next: string) => void;
  headerBadge?: string;
  headerExtra?: ReactNode;
  canAdvance?: boolean;
  nextStepLabel?: string;
  advanceBannerText?: string;
  fsrsByMsgId?: Record<string, FsrsOutcome>;
  thinkingLabel?: string;
  composerPlaceholder?: string;
}

export function StudentChatPane({
  studentAgentId,
  settings,
  isPrimary,
  onSwapFocus,
  messages,
  pendingUserMessage,
  showGemTimer,
  gemOriginRef,
  timerStage,
  secondsLeft,
  sending,
  boardEdited,
  conceptMastered,
  isFinalStep,
  onSendReply,
  onAdvanceStep,
  onLoadWhiteboardSnapshot,
  draft: controlledDraft,
  onDraftChange,
  headerBadge,
  headerExtra,
  canAdvance,
  nextStepLabel,
  advanceBannerText,
  fsrsByMsgId,
  thinkingLabel,
  composerPlaceholder,
}: StudentChatPaneProps) {
  const showAdvance = canAdvance ?? conceptMastered;
  const resolvedNextLabel = nextStepLabel ?? (isFinalStep ? 'Complete Lesson' : 'Next Step');
  const [localDraft, setLocalDraft] = useState('');
  const draft = controlledDraft !== undefined ? controlledDraft : localDraft;
  const setDraft = (updater: string | ((prev: string) => string)) => {
    const nextValue = typeof updater === 'function' ? updater(draft) : updater;
    if (onDraftChange) {
      onDraftChange(nextValue);
    } else {
      setLocalDraft(nextValue);
    }
  };
  const [inspectedMsgId, setInspectedMsgId] = useState<string | null>(null);
  const [playback, setPlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
  });
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const agent = AGENT_CATALOG[studentAgentId] ?? AGENT_CATALOG.alex;
  const stage = TIMER_STAGES[timerStage];

  useEffect(() => subscribeVoicePlayback(setPlayback), []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, pendingUserMessage, sending]);

  const progressPct =
    stage.durationSec && secondsLeft !== null
      ? Math.max(0, Math.min(100, (secondsLeft / stage.durationSec) * 100))
      : 100;

  const canSubmit = (draft.trim().length > 0 || boardEdited) && !sending;

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if ((!trimmed && !boardEdited) || sending) return;
    const previousDraft = draft;
    setDraft('');
    const ok = await onSendReply(trimmed);
    if (!ok) {
      setDraft(previousDraft);
    }
  };

  return (
    <section className={`flex flex-col h-full w-full overflow-hidden ${NORDIC.pane}`}>
      {/* Compact Header: Student Portrait + Name + Swap Focus */}
      <header
        className={`h-11 px-3.5 flex items-center justify-between shrink-0 select-none ${NORDIC.paneHeader}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative">
            <AgentPortrait agentId={studentAgentId} size={28} />
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${
                sending ? 'bg-[#2563EB] animate-pulse' : 'bg-[#10B981]'
              }`}
              title={sending ? 'Responding...' : 'Listening'}
            />
          </div>
          <h2 className={`shrink-0 ${NORDIC.paneHeadingClass}`}>{agent.name}</h2>
          {headerBadge && (
            <span className="text-[11px] text-[#64748B] font-mono-tabular truncate min-w-0">
              {headerBadge}
            </span>
          )}
          {sending && (
            <span className="text-[11px] text-[#2563EB] font-medium truncate">
              Responding...
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {showAdvance && (
            <button
              type="button"
              onClick={() => void onAdvanceStep()}
              className={`h-7 px-2.5 inline-flex items-center gap-1 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <span>{resolvedNextLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {headerExtra}
          {!isPrimary && (
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                onSwapFocus();
              }}
              className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              title="Expand Chat to primary focus"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Expand Chat</span>
            </button>
          )}
        </div>
      </header>

      {/* Scrollable Conversation Thread (selectable text throughout!) */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3.5 select-text"
      >
        {messages.map((msg) => {
          if (msg.senderRole !== 'user') {
            return (
              <div key={msg.id} className="flex flex-col items-start max-w-[88%]">
                {(msg.marksLabel || msg.sourceLabel) && (
                  <div className="flex items-center gap-2.5 mb-1 pl-0.5">
                    {msg.marksLabel && (
                      <span className="text-[11px] font-semibold text-[#475569] font-mono-tabular">
                        {msg.marksLabel}
                      </span>
                    )}
                    {msg.sourceLabel && (
                      <span className="text-[11px] text-[#64748B]">{msg.sourceLabel}</span>
                    )}
                  </div>
                )}
                <div className="flex items-end gap-1.5 max-w-full">
                  <div
                    className={`px-3.5 py-2.5 text-[13px] leading-[1.5] select-text ${NORDIC.bubbleRadiusStudent} ${NORDIC.studentBubble}`}
                  >
                    {msg.content}
                  </div>
                  {(() => {
                    const srcId = `student-${msg.id}`;
                    const isActive =
                      playback.activeSourceId === srcId && playback.status !== 'idle';
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          void toggleSpeakNarration(srcId, msg.content, settings, {
                            role: 'student',
                          })
                        }
                        className={`h-6 w-6 inline-flex items-center justify-center rounded shrink-0 cursor-pointer select-none transition-colors ${
                          isActive
                            ? 'text-[#E11D48] bg-[#FFE4E6] hover:bg-[#FECDD3]'
                            : 'text-[#94A3B8] hover:text-[#2563EB] hover:bg-[#F1F5F9]'
                        }`}
                        title={isActive ? 'Stop narration' : `Listen to ${agent.name}`}
                        aria-label={isActive ? 'Stop narration' : `Listen to ${agent.name}`}
                      >
                        {isActive ? (
                          <Square className="w-2.5 h-2.5 fill-current" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    );
                  })()}
                </div>
              </div>
            );
          }

          // User message: neutral #FFFFFF fill, ONLY border-2 colour-coded to official Chess.com rating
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
                  {msg.content.trim().length > 0 && (
                    <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                  )}

                  {/* Clickable Whiteboard Snapshot Thumbnail (loads strokes back onto whiteboard!) */}
                  {msg.hasWhiteboard && msg.whiteboardPreviewDataUrl ? (
                    <button
                      type="button"
                      onClick={() => onLoadWhiteboardSnapshot(msg)}
                      className={`${msg.content.trim().length > 0 ? 'mt-2 ' : ''}block group text-left rounded-md overflow-hidden border border-[#CBD5E1] hover:border-[#2563EB] transition-colors bg-white cursor-pointer select-none`}
                      title="Click to load this drawing back onto your Whiteboard"
                    >
                      <img
                        src={msg.whiteboardPreviewDataUrl}
                        alt="Whiteboard snapshot"
                        className="max-h-36 w-auto max-w-[260px] object-contain bg-white block"
                      />
                      <div className="px-2 py-1 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-[10px] font-medium text-[#475569] group-hover:text-[#2563EB]">
                        <span className="inline-flex items-center gap-1">
                          <PenTool className="w-2.5 h-2.5" />
                          Whiteboard snapshot
                        </span>
                        <span>Click to load</span>
                      </div>
                    </button>
                  ) : msg.hasWhiteboard ? (
                    <div className={`${msg.content.trim().length > 0 ? 'mt-1.5 ' : ''}flex items-center gap-1 text-[10px] font-medium text-[#2563EB]`}>
                      <PenTool className="w-3 h-3" />
                      <span>Whiteboard snapshot included</span>
                    </div>
                  ) : null}
                </div>

                {/* Anchored top-right Chess rating badge */}
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setInspectedMsgId(isOpen ? null : msg.id);
                  }}
                  style={{ backgroundColor: ratingSpec.hex }}
                  className={`absolute -top-2.5 -right-2.5 text-[11px] font-bold text-white font-mono-tabular flex items-center justify-center shadow-sm ring-2 ring-white hover:scale-105 active:scale-95 transition-transform cursor-pointer select-none ${NORDIC.ratingBadgeShape}`}
                  title={`Inspect ${ratingSpec.label} rationale`}
                  aria-expanded={isOpen}
                >
                  <ChessRatingGlyph ratingId={ratingKey} size="sm" />
                </button>
              </div>

              {/* Subtle metadata row */}
              <div className="flex items-center gap-3 mt-1 pr-1 select-none">
                {isPostMastery ? (
                  <span className="text-[11px] font-medium text-[#64748B]">Follow-up</span>
                ) : msg.marksTotal !== null ? (
                  <span className="text-[11px] font-medium text-[#475569] font-mono-tabular">
                    {msg.marksAwarded ?? 0}/{msg.marksTotal} marks
                  </span>
                ) : null}
                {msg.evaluation?.concise && (
                  <span className="text-[11px] font-medium text-[#0F766E]">Concise</span>
                )}
                {msg.gemsAwarded > 0 && (
                  <span className="text-[11px] font-semibold text-[#0284C7] font-mono-tabular inline-flex items-center gap-0.5">
                    <Gem className="w-3 h-3" />+{msg.gemsAwarded}
                  </span>
                )}
                {fsrsByMsgId?.[msg.id] && (
                  <span className="text-[11px] font-medium text-[#2563EB] font-mono-tabular">
                    FSRS {fsrsByMsgId[msg.id].rating} · {fsrsByMsgId[msg.id].nextIntervalLabel}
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

              {/* Spoiler-safe inline rating inspection popover (selectable + listenable!) */}
              {isOpen && msg.evaluation && (
                <div
                  className={`mt-2 w-full max-w-[88%] p-3 text-left select-text ${NORDIC.popoverBg}`}
                >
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
                    <div className="flex items-center gap-1 shrink-0 select-none">
                      {(() => {
                        const reviewSrcId = `review-${msg.id}`;
                        const isReviewActive =
                          playback.activeSourceId === reviewSrcId &&
                          playback.status !== 'idle';
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              const spokenText = isPostMastery
                                ? `${ratingSpec.label}. ${msg.evaluation?.rationale ?? ''}`
                                : `${ratingSpec.label}, ${msg.evaluation?.marksAwarded ?? 0} out of ${msg.evaluation?.marksTotal ?? 0} marks. ${msg.evaluation?.rationale ?? ''}`;
                              void toggleSpeakNarration(reviewSrcId, spokenText, settings, {
                                role: 'review',
                              });
                            }}
                            className={`h-6 w-6 inline-flex items-center justify-center rounded cursor-pointer transition-colors ${
                              isReviewActive
                                ? 'text-[#E11D48] bg-[#FFE4E6] hover:bg-[#FECDD3]'
                                : 'text-[#64748B] hover:text-[#2563EB] hover:bg-[#F1F5F9]'
                            }`}
                            title={
                              isReviewActive
                                ? 'Stop review narration'
                                : 'Listen to marking review'
                            }
                            aria-label={
                              isReviewActive
                                ? 'Stop review narration'
                                : 'Listen to marking review'
                            }
                          >
                            {isReviewActive ? (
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

                  <p className="text-[12px] text-[#334155] leading-snug mb-2 select-text">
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
                          <span className="text-[#0F172A] select-text">{c.text}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}

        {/* Optimistic outgoing user message shown immediately before AI finishes */}
        {pendingUserMessage && (
          <div className="flex flex-col items-end">
            <div className="max-w-[84%] px-3.5 py-2.5 border-2 border-[#CBD5E1] text-[13px] leading-[1.5] bg-white text-[#0F172A] rounded-[12px] rounded-tr-[4px] select-text">
              {pendingUserMessage.text.trim().length > 0 && (
                <div className="whitespace-pre-wrap break-words">{pendingUserMessage.text}</div>
              )}
              {pendingUserMessage.whiteboardPreviewDataUrl && (
                <div className={`${pendingUserMessage.text.trim().length > 0 ? 'mt-2 ' : ''}rounded-md overflow-hidden border border-[#E2E8F0] bg-white`}>
                  <img
                    src={pendingUserMessage.whiteboardPreviewDataUrl}
                    alt="Attached whiteboard"
                    className="max-h-32 w-auto max-w-[240px] object-contain bg-white block"
                  />
                </div>
              )}
            </div>
            <span className="text-[10px] text-[#94A3B8] mt-1 pr-1 select-none">
              Evaluating explanation...
            </span>
          </div>
        )}

        {/* Live AI responding indicator bubble */}
        {sending && (
          <div className="flex flex-col items-start max-w-[86%]">
            <div
              className={`px-3.5 py-2.5 text-[12px] text-[#64748B] inline-flex items-center gap-2.5 ${NORDIC.bubbleRadiusStudent} ${NORDIC.studentBubble}`}
            >
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:0ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:300ms]" />
              </span>
              <span>
                {thinkingLabel ?? `Coach Vera is grading · ${agent.name} is replying...`}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Composer Dock with Stepped Fixed-Gem Turn Timer (hidden cleanly once gems are earned!) */}
      <form onSubmit={(e) => void handleSubmit(e)} className={`shrink-0 ${NORDIC.composerOuter}`}>
        {showAdvance && (
          <div className="mb-2 px-3 py-1.5 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] flex items-center justify-between gap-3 text-[12px]">
            <span className="text-[#166534] font-medium">
              {advanceBannerText ??
                `Concept mastered — click ${resolvedNextLabel} when ready.`}
            </span>
            <button
              type="button"
              onClick={() => void onAdvanceStep()}
              className="text-[#16A34A] hover:text-[#15803D] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <span>{resolvedNextLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div
          ref={gemOriginRef}
          className={`overflow-hidden transition-colors ${NORDIC.composerBox}`}
        >
          {/* Stepped Timer & Fixed Gem Bar — ONLY visible while first-attempt gems are still active */}
          {showGemTimer && (
            <div
              className={`relative h-8 px-3 flex items-center justify-between gap-3 select-none ${NORDIC.timerBarBg}`}
            >
              <div className="flex items-center gap-3 shrink-0">
                <div
                  className={`flex items-center gap-1.5 text-[12px] font-semibold font-mono-tabular ${stage.textColor}`}
                >
                  <Timer className="w-3.5 h-3.5 shrink-0" />
                  <span>{sending ? 'Paused' : formatClock(secondsLeft)}</span>
                </div>

                <div
                  className={`flex items-center gap-1 text-[11px] font-semibold font-mono-tabular ${stage.gemColor}`}
                  title="Fixed gem reward locked while this stage timer is active"
                >
                  <Gem className="w-3 h-3 shrink-0" />
                  <span>{stage.gemsLabel}</span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="hidden sm:flex items-center gap-1 font-mono-tabular"
                  title="Gems stay locked until 00:00, then step down to a shorter timer"
                >
                  {TIER_PIPS.map((pip) => {
                    const isCurrent = stage.tierIndex === pip.index;
                    const isSpent = stage.tierIndex > pip.index;
                    return (
                      <span
                        key={pip.id}
                        className={`px-1.5 py-0.5 rounded text-[10px] leading-none transition-colors ${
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

              {/* 2px Progress Hairline */}
              <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#E2E8F0]">
                <div
                  className={`h-full transition-[width] duration-700 ease-linear ${stage.barColor}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Passive automatic whiteboard notice (ZERO manual attach/detach buttons) */}
          {boardEdited && (
            <div className="px-3 pt-1.5 flex items-center gap-1.5 text-[11px] text-[#2563EB] select-none">
              <PenTool className="w-3 h-3" />
              <span>
                {draft.trim()
                  ? 'Whiteboard edits automatically attached'
                  : 'Whiteboard ready — submit directly or add text below'}
              </span>
            </div>
          )}

          {/* Input Row */}
          <div className="px-3 py-2 flex items-end gap-2 bg-white">
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                composerPlaceholder ??
                (showAdvance
                  ? `Ready to advance — click ${resolvedNextLabel}, or ask ${agent.name} anything else...`
                  : `Explain clearly to ${agent.name}...`)
              }
              className="flex-1 min-w-0 resize-none bg-transparent outline-none text-[13px] leading-snug text-[#0F172A] placeholder:text-[#94A3B8]"
            />

            <div className="flex items-center gap-1.5 shrink-0 pb-0.5">
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setDraft((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}λ = `);
                }}
                className={`h-8 w-8 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                title="Insert physics/math symbol"
              >
                <Sigma className="w-4 h-4" />
              </button>

              <button
                type="submit"
                disabled={!canSubmit}
                title={!draft.trim() && boardEdited ? 'Submit whiteboard drawing' : 'Send explanation'}
                className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold disabled:opacity-40 cursor-pointer ${NORDIC.primaryBtn}`}
              >
                <span>{!draft.trim() && boardEdited ? 'Send Board' : 'Send'}</span>
                <SendHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
