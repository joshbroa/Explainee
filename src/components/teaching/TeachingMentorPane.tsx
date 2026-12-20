import { FormEvent, useEffect, useRef, useState } from 'react';
import { Check, Lock, Mic, MicOff, SendHorizontal, Square, Volume2 } from 'lucide-react';
import { sfx } from '../../audio/sfx';
import {
  isWebSpeechRecognitionSupported,
  startWebVoiceCapture,
  subscribeVoicePlayback,
  toggleSpeakNarration,
  VoicePlaybackState,
} from '../../audio/voice';
import { NORDIC } from '../../theme/nordic';
import {
  ActiveTeachSnapshot,
  AppSettings,
  SessionMessageDto,
} from '../../types/domain';
import { AGENT_CATALOG, AgentPortrait } from '../agents/AgentPortrait';

interface TeachingMentorPaneProps {
  mentorAgentId: string;
  snapshot: ActiveTeachSnapshot;
  messages: SessionMessageDto[];
  pendingUserText?: string | null;
  settings: AppSettings;
  sending: boolean;
  onSendMentorMessage: (text: string) => Promise<boolean>;
}

export function TeachingMentorPane({
  mentorAgentId,
  snapshot,
  messages,
  pendingUserText,
  settings,
  sending,
  onSendMentorMessage,
}: TeachingMentorPaneProps) {
  const [draft, setDraft] = useState('');
  const [voiceActive, setVoiceActive] = useState(false);
  const [playback, setPlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
  });
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const mentor = AGENT_CATALOG[mentorAgentId] ?? AGENT_CATALOG.coach_vera;

  useEffect(() => subscribeVoicePlayback(setPlayback), []);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages.length, pendingUserText, sending]);

  useEffect(() => {
    return () => {
      stopVoiceRef.current?.();
    };
  }, []);

  const handleToggleVoice = () => {
    if (voiceActive) {
      stopVoiceRef.current?.();
      stopVoiceRef.current = null;
      setVoiceActive(false);
      return;
    }
    sfx.play('ui_click');
    const stop = startWebVoiceCapture({
      onTranscript: (text) => setDraft(text),
      onError: () => {
        setVoiceActive(false);
        stopVoiceRef.current = null;
      },
      onEnd: () => {
        setVoiceActive(false);
        stopVoiceRef.current = null;
      },
    });
    if (stop) {
      stopVoiceRef.current = stop;
      setVoiceActive(true);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setDraft('');
    const ok = await onSendMentorMessage(trimmed);
    if (!ok) {
      setDraft(trimmed);
    }
  };

  return (
    <section className={`flex flex-col h-full w-full overflow-hidden ${NORDIC.pane}`}>
      {/* Compact Header (ZERO standalone "Get Hint" buttons) */}
      <header
        className={`h-10 px-3.5 flex items-center justify-between shrink-0 select-none ${NORDIC.paneHeader}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <AgentPortrait agentId={mentorAgentId} size={26} />
          <div className="flex items-baseline gap-2 min-w-0">
            <h2 className={`truncate ${NORDIC.paneHeadingClass}`}>{mentor.name}</h2>
            <span className="text-[11px] text-[#64748B] truncate">Mentor</span>
          </div>
        </div>

        <span className="text-[11px] font-medium text-[#475569] font-mono-tabular shrink-0">
          {snapshot.marksAwarded}/{snapshot.marksTotal} marks
        </span>
      </header>

      {/* Compact Spoiler-Free Teaching Goal + 2x2 Blurred/Unlocked Mark Checklist Shelf */}
      <div className="px-3.5 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] shrink-0 space-y-2">
        <p className="text-[12px] text-[#0F172A] leading-snug select-text">
          <span className="font-semibold text-[#475569] mr-1.5">Goal:</span>
          {snapshot.teachingGoal}
        </p>

        <ul className="grid grid-cols-2 gap-1.5">
          {snapshot.criteria.map((item, idx) => (
            <li
              key={item.index}
              className={`flex items-center justify-between gap-1.5 text-[11px] min-w-0 ${
                item.cleared ? NORDIC.checklistRow : NORDIC.lockedRow
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {item.cleared ? (
                  <span className="w-3.5 h-3.5 rounded-full bg-[#16A34A] text-white inline-flex items-center justify-center shrink-0">
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                ) : (
                  <span className="w-3.5 h-3.5 rounded-full bg-slate-200/90 text-[#64748B] inline-flex items-center justify-center shrink-0">
                    <Lock className="w-2 h-2" />
                  </span>
                )}

                {item.cleared ? (
                  <span className="truncate text-[#0F172A] font-medium select-text" title={item.text}>
                    {item.text}
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className="truncate select-none pointer-events-none blur-[5px] opacity-65 text-[#475569] bg-slate-200/80 px-1 rounded-sm"
                  >
                    {item.text}
                  </span>
                )}
              </div>

              {!item.cleared && (
                <span className="text-[10px] text-[#94A3B8] shrink-0 font-mono-tabular select-none">
                  Pt {idx + 1}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* Scrollable Direct Mentor Chat Dialogue (selectable text + optimistic pending + thinking bubble) */}
      <div
        ref={chatScrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5 space-y-2 bg-white select-text"
      >
        {messages.map((m) =>
          m.senderRole === 'mentor' ? (
            <div key={m.id} className="flex justify-start items-end gap-1.5">
              <div className="max-w-[88%] px-3 py-1.5 text-[12px] leading-snug rounded-lg rounded-tl-[3px] bg-[#F4F7FB] text-[#0F172A] border border-[#E2E8F0] select-text">
                {m.content}
              </div>
              {(() => {
                const srcId = `mentor-${m.id}`;
                const isActive =
                  playback.activeSourceId === srcId && playback.status !== 'idle';
                return (
                  <button
                    type="button"
                    onClick={() =>
                      void toggleSpeakNarration(srcId, m.content, settings, {
                        role: 'mentor',
                      })
                    }
                    className={`h-6 w-6 inline-flex items-center justify-center rounded shrink-0 cursor-pointer transition-colors ${
                      isActive
                        ? 'text-[#E11D48] bg-[#FFE4E6] hover:bg-[#FECDD3]'
                        : 'text-[#94A3B8] hover:text-[#2563EB] hover:bg-[#F1F5F9]'
                    }`}
                    title={isActive ? 'Stop narration' : `Listen to ${mentor.name}`}
                    aria-label={isActive ? 'Stop narration' : `Listen to ${mentor.name}`}
                  >
                    {isActive ? (
                      <Square className="w-2.5 h-2.5 fill-current" />
                    ) : (
                      <Volume2 className="w-3 h-3" />
                    )}
                  </button>
                );
              })()}
            </div>
          ) : (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] px-3 py-1.5 text-[12px] leading-snug rounded-lg rounded-tr-[3px] bg-[#EFF6FF] text-[#0F172A] border border-[#BFDBFE] select-text">
                {m.content}
              </div>
            </div>
          ),
        )}

        {/* Optimistic user message while Coach Vera is responding */}
        {pendingUserText && (
          <div className="flex justify-end">
            <div className="max-w-[85%] px-3 py-1.5 text-[12px] leading-snug rounded-lg rounded-tr-[3px] bg-[#EFF6FF] text-[#0F172A] border border-[#BFDBFE] select-text">
              {pendingUserText}
            </div>
          </div>
        )}

        {/* Live AI responding indicator */}
        {sending && (
          <div className="flex justify-start items-center gap-1.5">
            <div className="px-3 py-1.5 text-[12px] rounded-lg rounded-tl-[3px] bg-[#F4F7FB] text-[#64748B] border border-[#E2E8F0] inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:0ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:300ms]" />
              </span>
              <span>{mentor.name} is thinking...</span>
            </div>
          </div>
        )}
      </div>

      {/* Direct Text + Voice Composer (NO "Get Hint" button) */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="px-3 py-2 bg-white border-t border-[#E2E8F0] shrink-0"
      >
        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-[#F8FAFC] border border-[#CBD5E1] focus-within:border-[#2563EB] rounded-lg">
          <button
            type="button"
            onClick={handleToggleVoice}
            disabled={!isWebSpeechRecognitionSupported()}
            className={`h-7 w-7 inline-flex items-center justify-center rounded-md shrink-0 transition-colors cursor-pointer disabled:opacity-35 ${
              voiceActive
                ? 'bg-[#FFE4E6] text-[#E11D48] ring-1 ring-[#FDA4AF]'
                : NORDIC.ghostBtn
            }`}
            title={
              voiceActive ? `Stop talking to ${mentor.name}` : `Talk to ${mentor.name}`
            }
          >
            {voiceActive ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>

          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              voiceActive
                ? 'Listening to your voice...'
                : `Message or talk with ${mentor.name}...`
            }
            className="flex-1 min-w-0 bg-transparent outline-none text-[12px] text-[#0F172A] placeholder:text-[#94A3B8]"
          />

          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className={`h-7 w-7 inline-flex items-center justify-center shrink-0 disabled:opacity-35 cursor-pointer ${NORDIC.primaryBtn}`}
            title={`Send message to ${mentor.name}`}
          >
            <SendHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>
      </form>
    </section>
  );
}
