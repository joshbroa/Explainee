export const NORDIC = {
  id: 'nordic',
  label: 'Nordic Native',
  fontFamily: "var(--font-sans)",
  monoFont: "var(--font-mono)",
  shellBg: 'bg-[#F4F6F9]',
  workspaceWrap: 'bg-[#E2E8F0] gap-[1px]',
  navRail: 'bg-[#F4F6F9] border-r border-[#E2E8F0]',
  navItemRadius: 'rounded-md',
  navActive:
    'bg-white text-[#2563EB] shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-[#E2E8F0] font-semibold',
  navIdle: 'text-[#475569] hover:bg-[#E8EEF5] hover:text-[#0F172A]',
  headerBar: 'bg-[#F4F6F9] border-b border-[#E2E8F0]',
  pane: 'bg-white rounded-none',
  paneHeader: 'bg-white border-b border-[#E2E8F0]',
  paneHeadingClass: 'text-[14px] font-semibold text-[#0F172A] tracking-tight',
  rightColGap: 'gap-[1px] bg-[#E2E8F0]',
  bubbleRadiusStudent: 'rounded-lg rounded-tl-[3px]',
  bubbleRadiusUser: 'rounded-lg rounded-tr-[3px]',
  studentBubble: 'bg-[#F4F7FB] text-[#0F172A] border border-[#E2E8F0]',
  userBubbleBg: 'bg-white text-[#0F172A]',
  ratingBadgeShape: 'rounded-full h-6 min-w-[24px] px-1.5',
  composerOuter: 'px-3.5 pt-2.5 pb-3 bg-white border-t border-[#E2E8F0]',
  composerBox:
    'bg-[#F8FAFC] border border-[#CBD5E1] focus-within:border-[#2563EB] rounded-lg',
  timerBarBg: 'bg-[#F1F5F9] border-b border-[#E2E8F0]',
  primaryBtn:
    'bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-md shadow-2xs transition-colors',
  secondaryBtn:
    'bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#0F172A] hover:text-[#2563EB] border border-[#CBD5E1] rounded-md transition-colors',
  ghostBtn:
    'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md transition-colors',
  toolbarSurface: 'bg-[#F8FAFC] border-t border-[#E2E8F0]',
  toolbarActive: 'bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE]',
  equationTag: 'bg-[#F4F6F9] text-[#334155] border border-[#E2E8F0] rounded',
  popoverBg:
    'bg-white border border-[#CBD5E1] shadow-[0_8px_24px_-6px_rgba(15,23,42,0.12)] rounded-lg',
  checklistRow: 'py-1 px-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]/80',
  lockedRow:
    'py-1 px-2 rounded-md bg-[#F8FAFC]/70 border border-dashed border-[#CBD5E1]',
  labelCase: 'uppercase tracking-wider text-[10px]',
} as const;

export type ChessRatingId =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface ChessRatingSpec {
  id: ChessRatingId;
  label: string;
  code: string;
  hex: string;
  trigger: string;
}

/**
 * Official 10 Chess.com Game Review move classifications, zero-emoji Nordic Native edition.
 * User message bubbles keep a neutral #FFFFFF background; rating colour is strictly border-2 + corner badge.
 */
export const CHESS_RATINGS: Record<ChessRatingId, ChessRatingSpec> = {
  brilliant: {
    id: 'brilliant',
    label: 'Brilliant',
    code: '!!',
    hex: '#1BACA6',
    trigger: 'Full marks awarded with high conciseness and zero filler',
  },
  great: {
    id: 'great',
    label: 'Great',
    code: '!',
    hex: '#5C8BB0',
    trigger: 'Crucial conceptual breakthrough or difficult mark-scheme leap',
  },
  best: {
    id: 'best',
    label: 'Best',
    code: '★',
    hex: '#96BC4B',
    trigger: 'Full marks awarded with standard completeness',
  },
  excellent: {
    id: 'excellent',
    label: 'Excellent',
    code: '✓',
    hex: '#81B64C',
    trigger: 'High accuracy requiring only minor terminology polish',
  },
  good: {
    id: 'good',
    label: 'Good',
    code: '○',
    hex: '#95B776',
    trigger: 'Sound intuition with partial marks earned',
  },
  book: {
    id: 'book',
    label: 'Book',
    code: 'Bk',
    hex: '#A88865',
    trigger: 'Direct textbook definition or standard formula recall',
  },
  inaccuracy: {
    id: 'inaccuracy',
    label: 'Inaccuracy',
    code: '?!',
    hex: '#EAB308',
    trigger: 'Vague explanation missing exact mark-scheme conditions',
  },
  mistake: {
    id: 'mistake',
    label: 'Mistake',
    code: '?',
    hex: '#E58F2A',
    trigger: 'Clear conceptual gap or incorrect causal mechanism',
  },
  miss: {
    id: 'miss',
    label: 'Miss',
    code: '✕',
    hex: '#FF7769',
    trigger: 'Missed a direct follow-up cue or unanswered sub-question',
  },
  blunder: {
    id: 'blunder',
    label: 'Blunder',
    code: '??',
    hex: '#CA3431',
    trigger: 'Fundamental misconception contradicting core principles',
  },
};

export const CHESS_RATING_ORDER: ChessRatingId[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];
