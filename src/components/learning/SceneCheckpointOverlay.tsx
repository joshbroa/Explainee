import { ArrowRight, CheckCircle2, HelpCircle, RotateCcw, XCircle } from 'lucide-react';
import { motion } from 'motion/react';
import { sfx } from '../../audio/sfx';
import { MathText } from '../common/MathText';
import { NORDIC } from '../../theme/nordic';
import { SceneCheckpoint } from '../../types/domain';

interface SceneCheckpointCardProps {
  checkpoint: SceneCheckpoint;
  selectedOption: number | null;
  onSelectOption: (optionIdx: number) => void;
  onReset: () => void;
  onContinue?: () => void;
  continueLabel?: string;
  compact?: boolean;
  isMinimalMotion?: boolean;
}

export function SceneCheckpointCard({
  checkpoint,
  selectedOption,
  onSelectOption,
  onReset,
  onContinue,
  continueLabel,
  compact = false,
  isMinimalMotion = false,
}: SceneCheckpointCardProps) {
  const answered = selectedOption !== null;
  const isCorrect = answered && selectedOption === checkpoint.correctIndex;

  return (
    <motion.div
      initial={isMinimalMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={`bg-white border border-[#E2E8F0] rounded-lg ${
        compact ? 'p-3.5 space-y-3' : 'p-5 space-y-4 max-w-2xl w-full shadow-[0_8px_24px_-8px_rgba(15,23,42,0.12)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono-tabular font-semibold uppercase tracking-wider text-[#2563EB]">
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Pause &amp; Predict Check</span>
          </span>
          <h4
            className={`${
              compact ? 'text-[13px]' : 'text-[15px]'
            } font-semibold text-[#0F172A] leading-snug select-text`}
          >
            <MathText text={checkpoint.prompt} />
          </h4>
        </div>
        {answered && !isCorrect && (
          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              onReset();
            }}
            className="text-[11px] text-[#64748B] hover:text-[#2563EB] inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        )}
      </div>

      <div className="space-y-2">
        {checkpoint.options.map((opt, idx) => {
          const picked = selectedOption === idx;
          const correctOpt = idx === checkpoint.correctIndex;

          let stateClasses =
            'bg-[#F8FAFC] border-[#CBD5E1] hover:border-[#2563EB] hover:bg-[#EFF6FF]/40 text-[#0F172A]';
          if (answered) {
            if (correctOpt) {
              stateClasses = 'bg-[#F0FDF4] border-[#16A34A] text-[#14532D] font-medium';
            } else if (picked && !correctOpt) {
              stateClasses = 'bg-[#FEF2F2] border-[#CA3431] text-[#7F1D1D]';
            } else {
              stateClasses = 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B] opacity-70';
            }
          }

          return (
            <button
              key={idx}
              type="button"
              disabled={answered}
              onClick={() => {
                if (idx === checkpoint.correctIndex) {
                  sfx.play('rating_good');
                } else {
                  sfx.play('rating_inaccuracy');
                }
                onSelectOption(idx);
              }}
              className={`w-full px-3 py-2.5 rounded-md border text-left text-[12.5px] leading-snug flex items-center justify-between gap-2.5 transition-colors ${
                answered ? 'cursor-default' : 'cursor-pointer'
              } ${stateClasses}`}
            >
              <span className="flex items-start gap-2.5 min-w-0">
                <span className="font-mono-tabular text-[11px] font-bold opacity-75 shrink-0 mt-0.5">
                  {String.fromCharCode(65 + idx)}
                </span>
                <span className="select-text">
                  <MathText text={opt} />
                </span>
              </span>
              {answered && correctOpt && (
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
              )}
              {answered && picked && !correctOpt && (
                <XCircle className="w-4 h-4 text-[#CA3431] shrink-0" />
              )}
            </button>
          );
        })}
      </div>

      {answered && (
        <div
          className={`p-3 rounded-md border text-[12px] leading-relaxed select-text ${
            isCorrect
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
          }`}
        >
          <span className="font-semibold mr-1.5">
            {isCorrect ? 'Spot on:' : 'Look closely:'}
          </span>
          <MathText text={checkpoint.explanation} />
        </div>
      )}

      {answered && onContinue && (
        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onContinue}
            className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
          >
            <span>{continueLabel || 'Continue'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </motion.div>
  );
}
