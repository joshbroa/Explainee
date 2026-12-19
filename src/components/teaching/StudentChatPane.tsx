import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Gem,
  Lock,
  PenTool,
  SendHorizontal,
  Sigma,
  Timer,
  X,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { CHESS_RATINGS, ChessRatingId, NORDIC } from '../../theme/nordic';
import { SessionMessageDto } from '../../types/domain';
import { AGENT_CATALOG, AgentPortrait } from '../agents/AgentPortrait';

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

interface StudentChatPaneProps {
  studentAgentId: string;
  isPrimary: boolean;
  onSwapFocus: () => void;
  messages: SessionMessageDto[];
  timerStage: TimerStageId;
  secondsLeft: number | null;
  sending: boolean;
  boardEdited: boolean;
  conceptMastered: boolean;
  isFinalStep: boolean;
  onSendReply: (text: string) => Promise<void>;
  onAdvanceStep: () => Promise<void>;
}

export function StudentChatPane({
  studentAgentId,
  isPrimary,
  onSwapFocus,
  messages,
  timerStage,
  secondsLeft,
  sending,
  boardEdited,
  conceptMastered,
  isFinalStep,
  onSendReply,
  onAdvanceStep,
}: StudentChatPaneProps) {
  const [draft, setDraft] = useState('');
  const [inspectedMsgId, setInspectedMsgId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const agent = AGENT_CATALOG[studentAgentId] ?? AGENT_CATALOG.alex;
  const stage = TIMER_STAGES[timerStage];

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const progressPct =
    stage.durationSec && secondsLeft !== null
      ? Math.max(0, Math.min(100, (secondsLeft / stage.durationSec) * 100))
      : 100;

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setDraft('');
    await onSendReply(trimmed);
  };

  return (
    <section className={`flex flex-col h-full w-full overflow-hidden ${NORDIC.pane}`}>
      {/* Compact Header: Student Portrait + Name + Swap Focus */}
      <header
        className={`h-11 px-3.5 flex items-center justify-between shrink-0 ${NORDIC.paneHeader}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative">
            <AgentPortrait agentId={studentAgentId} size={28} />
            <span
              className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#10B981] ring-2 ring-white"
              title={sending ? 'Thinking...' : 'Listening'}
            />
          </div>
          <h2 className={`truncate ${NORDIC.paneHeadingClass}`}>{agent.name}</h2>
          {sending && (
            <span className="text-[11px] text-[#2563EB] font-medium">Evaluating...</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {conceptMastered && (
            <button
              type="button"
              onClick={() => void onAdvanceStep()}
              className={`h-7 px-2.5 inline-flex items-center gap-1 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <span>{isFinalStep ? 'Complete Lesson' : 'Next Step'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              onSwapFocus();
            }}
            className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
            title={isPrimary ? 'Swap Chat with Whiteboard' : 'Expand Chat to primary focus'}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{isPrimary ? 'Swap Focus' : 'Expand Chat'}</span>
          </button>
        </div>
      </header>

      {/* Scrollable Conversation Thread */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3.5"
      >
        {messages.map((msg) => {
          if (msg.senderRole !== 'user') {
            return (
              <div key={msg.id} className="flex flex-col items-start max-w-[86%]">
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
                <div
                  className={`px-3.5 py-2.5 text-[13px] leading-[1.5] ${NORDIC.bubbleRadiusStudent} ${NORDIC.studentBubble}`}
                >
                  {msg.content}
                </div>
              </div>
            );
          }

          // User message: neutral #FFFFFF fill, ONLY border-2 colour-coded to official Chess.com rating
          const ratingKey = (msg.chessRating ?? 'good') as ChessRatingId;
          const ratingSpec = CHESS_RATINGS[ratingKey] ?? CHESS_RATINGS.good;
          const isOpen = inspectedMsgId === msg.id;

          return (
            <div key={msg.id} className="flex flex-col items-end">
              <div className="relative max-w-[84%]">
                <div
                  style={{ borderColor: ratingSpec.hex }}
                  className={`px-3.5 py-2.5 border-2 text-[13px] leading-[1.5] ${NORDIC.bubbleRadiusUser} ${NORDIC.userBubbleBg}`}
                >
                  {msg.content}
                  {msg.hasWhiteboard && (
                    <div className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-[#2563EB]">
                      <PenTool className="w-3 h-3" />
                      <span>Whiteboard snapshot included</span>
                    </div>
                  )}
                </div>

                {/* Anchored top-right Chess rating badge */}
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setInspectedMsgId(isOpen ? null : msg.id);
                  }}
                  style={{ backgroundColor: ratingSpec.hex }}
                  className={`absolute -top-2.5 -right-2.5 text-[11px] font-bold text-white font-mono-tabular flex items-center justify-center shadow-sm ring-2 ring-white hover:scale-105 active:scale-95 transition-transform cursor-pointer ${NORDIC.ratingBadgeShape}`}
                  title={`Inspect ${ratingSpec.label} rationale`}
                  aria-expanded={isOpen}
                >
                  {ratingSpec.code}
                </button>
              </div>

              {/* Subtle metadata row */}
              <div className="flex items-center gap-3 mt-1 pr-1">
                {msg.marksTotal !== null && (
                  <span className="text-[11px] font-medium text-[#475569] font-mono-tabular">
                    {msg.marksAwarded ?? 0}/{msg.marksTotal} marks
                  </span>
                )}
                {msg.evaluation?.concise && (
                  <span className="text-[11px] font-medium text-[#0F766E]">Concise</span>
                )}
                {msg.gemsAwarded > 0 && (
                  <span className="text-[11px] font-semibold text-[#0284C7] font-mono-tabular inline-flex items-center gap-0.5">
                    <Gem className="w-3 h-3" />+{msg.gemsAwarded}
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

              {/* Spoiler-safe inline rating inspection popover */}
              {isOpen && msg.evaluation && (
                <div className={`mt-2 w-full max-w-[88%] p-3 text-left ${NORDIC.popoverBg}`}>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        style={{ backgroundColor: ratingSpec.hex }}
                        className="px-1.5 py-0.5 rounded text-[11px] font-bold text-white font-mono-tabular leading-none"
                      >
                        {ratingSpec.code}
                      </span>
                      <span className="text-[12px] font-semibold text-[#0F172A]">
                        {ratingSpec.label}
                      </span>
                      <span className="text-[11px] text-[#64748B] font-mono-tabular">
                        {msg.evaluation.marksAwarded}/{msg.evaluation.marksTotal} marks
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectedMsgId(null)}
                      className="p-0.5 text-[#64748B] hover:text-[#0F172A] rounded cursor-pointer"
                      aria-label="Close rationale"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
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
                            <span className="text-[10px] text-[#64748B] shrink-0">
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
      </div>

      {/* Composer Dock with Attached Stepped Fixed-Gem Turn Timer */}
      <form onSubmit={(e) => void handleSubmit(e)} className={`shrink-0 ${NORDIC.composerOuter}`}>
        <div className={`overflow-hidden transition-colors ${NORDIC.composerBox}`}>
          {/* Stepped Timer & Fixed Gem Bar (Paused automatically while agents think) */}
          <div
            className={`relative h-8 px-3 flex items-center justify-between gap-3 ${NORDIC.timerBarBg}`}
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

            <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-slate-200/90">
              <div
                className={`h-full transition-all duration-300 ${stage.barColor}`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Automatic Whiteboard Attachment Notice (Read-only, ZERO manual attach buttons) */}
          {boardEdited && (
            <div className="px-3 pt-2 flex items-center gap-1.5 text-[11px] font-medium text-[#2563EB]">
              <PenTool className="w-3 h-3 shrink-0" />
              <span>Whiteboard edits automatically attached</span>
            </div>
          )}

          {/* Input + Actions */}
          <div className="px-3 py-2 flex items-end gap-2">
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
              placeholder={`Explain clearly to ${agent.name}...`}
              className="flex-1 bg-transparent resize-none outline-none text-[13px] leading-snug text-[#0F172A] placeholder:text-[#94A3B8] max-h-24"
            />
            <div className="flex items-center gap-1.5 shrink-0 pb-0.5">
              <button
                type="button"
                onClick={() => setDraft((prev) => `${prev}${prev ? ' ' : ''}λ`)}
                className={`h-8 w-8 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                title="Insert symbol (λ)"
              >
                <Sigma className="w-4 h-4" />
              </button>
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
              >
                <span>{sending ? 'Grading...' : 'Send'}</span>
                <SendHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
