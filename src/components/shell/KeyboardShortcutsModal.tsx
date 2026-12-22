import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { NORDIC } from '../../theme/nordic';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; label: string }>;
}> = [
  {
    title: 'Navigation',
    items: [
      { keys: ['Ctrl', 'K'], label: 'Open global workspace search (Courses, Lessons, Tags, Vault)' },
      { keys: ['Ctrl', 'B'], label: 'Expand or collapse left navigation rail' },
      { keys: ['Alt', '1'], label: 'Go to Home Dashboard' },
      { keys: ['Alt', '2'], label: 'Go to Courses & Context Vault' },
      { keys: ['Alt', '3'], label: 'Go to Consolidation Hub (FSRS)' },
      { keys: ['Alt', '4'], label: 'Go to Practice Paper Studio' },
      { keys: ['Alt', '5'], label: 'Go to Gem Shop & Chest Vault' },
      { keys: ['Alt', '6'], label: 'Go to Character Studio & Profile' },
      { keys: ['Ctrl', ','], label: 'Open Settings & AI Provider Hub' },
    ],
  },
  {
    title: 'Animated Explainer Player (Learn Mode)',
    items: [
      { keys: ['Space'], label: 'Play or pause the animated explainer video' },
      { keys: ['←'], label: 'Step back to the previous segment' },
      { keys: ['→'], label: 'Advance to the next segment' },
      { keys: ['T'], label: 'Toggle Theater Mode (hide / show Transcript)' },
    ],
  },
  {
    title: 'Teaching Arena & Whiteboard',
    items: [
      { keys: ['Alt', 'W'], label: 'Expand / swap Whiteboard and Student Chat' },
      { keys: ['Space', 'Drag'], label: 'Pan across the interactive Whiteboard' },
      { keys: ['Enter'], label: 'Send message to Student or Mentor' },
      { keys: ['Shift', 'Enter'], label: 'Insert new line in message composer' },
    ],
  },
  {
    title: 'General',
    items: [
      { keys: ['?'], label: 'Toggle this Keyboard Shortcuts reference' },
      { keys: ['Esc'], label: 'Close open dialogs or stop active modal' },
    ],
  },
];

export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/30 backdrop-blur-[1px] flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white border border-[#CBD5E1] rounded-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="h-11 px-5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#2563EB]" />
            <h2 id="shortcuts-modal-title" className={NORDIC.paneHeadingClass}>
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              onClose();
            }}
            className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
            aria-label="Close keyboard shortcuts"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-4 space-y-3.5 max-h-[80vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                {group.title}
              </h3>
              <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="px-3.5 py-1.5 flex items-center justify-between gap-4 text-[12px]"
                  >
                    <span className="text-[#334155]">{item.label}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k, idx) => (
                        <span key={`${k}-${idx}`} className="inline-flex items-center gap-1">
                          {idx > 0 && <span className="text-[10px] text-[#94A3B8]">+</span>}
                          <kbd className="px-1.5 py-0.5 rounded border border-[#CBD5E1] bg-[#F8FAFC] text-[11px] font-semibold text-[#0F172A] font-mono-tabular shadow-2xs">
                            {k}
                          </kbd>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <footer className="px-5 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between text-[11px] text-[#64748B]">
          <span>Shortcuts pause automatically while typing in text fields.</span>
          <span className="font-mono-tabular">Esc to close</span>
        </footer>
      </div>
    </div>
  );
}
