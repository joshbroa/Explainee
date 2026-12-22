import { Flame, Gem, Sparkles, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { sfx } from '../../audio/sfx';
import { NORDIC } from '../../theme/nordic';
import { ChestArtwork } from './ChestArtwork';

interface StreakChestPopupProps {
  open: boolean;
  streakCount: number;
  chestLabel: string;
  onOpenChestVault: () => void;
  onDismiss: () => void;
}

/**
 * Celebratory popup triggered automatically when the learner increments their
 * daily streak, clearly notifying them that a Daily Chest is ready to open.
 */
export function StreakChestPopup({
  open,
  streakCount,
  chestLabel,
  onOpenChestVault,
  onDismiss,
}: StreakChestPopupProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-6"
          onClick={onDismiss}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-2xl overflow-hidden"
          >
            {/* Header Strip */}
            <div className="px-5 py-3 bg-[#FFFBEB] border-b border-[#FDE68A] flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#B45309] text-[12px] font-bold">
                <Flame className="w-4 h-4 text-[#E11D48] fill-[#F43F5E]/25" />
                <span className="font-mono-tabular">
                  {streakCount}-Day Streak Extended!
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  onDismiss();
                }}
                className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="Close daily chest popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-5 flex flex-col items-center text-center space-y-4">
              <motion.div
                animate={{ y: [0, -5, 0] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
              >
                <ChestArtwork variant="daily" state="charging" size={142} />
              </motion.div>

              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-semibold">
                  <Sparkles className="w-3 h-3" />
                  <span>Daily Reward Ready</span>
                </span>
                <h2 className="text-[17px] font-bold text-[#0F172A] pt-1">
                  You unlocked {chestLabel}!
                </h2>
                <p className="text-[12px] text-[#475569] leading-relaxed max-w-sm">
                  Your daily streak grew to{' '}
                  <strong className="text-[#0F172A] font-mono-tabular">
                    {streakCount} {streakCount === 1 ? 'day' : 'days'}
                  </strong>
                  . You earned{' '}
                  <span className="inline-flex items-center gap-0.5 font-semibold text-[#0284C7] font-mono-tabular">
                    <Gem className="w-3 h-3 inline" />
                    +20 Gems
                  </span>{' '}
                  and a new Daily Chest waiting in your Chest Vault!
                </p>
              </div>

              <div className="w-full flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    onDismiss();
                  }}
                  className={`flex-1 h-9 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn} border border-[#CBD5E1]`}
                >
                  Later
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('nav_switch');
                    onOpenChestVault();
                  }}
                  className={`flex-[1.6] h-9 inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Open Chest Vault</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
