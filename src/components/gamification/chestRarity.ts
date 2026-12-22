export type ChestRarityId = 'common' | 'rare' | 'epic' | 'legendary';

export interface RarityStyleSpec {
  id: ChestRarityId;
  label: string;
  oddsLabel: string;
  /** Primary saturated accent color */
  accent: string;
  /** Deeper ink color for text on light tint */
  text: string;
  /** Soft light background tint */
  bg: string;
  /** Crisp border color */
  border: string;
  /** Stronger border / ring color for active/winning cards */
  ring: string;
  /** Radial glow color */
  glow: string;
  /** Confetti hex palette */
  confettiColors: string[];
}

export const CHEST_RARITIES: Record<ChestRarityId, RarityStyleSpec> = {
  common: {
    id: 'common',
    label: 'Common',
    oddsLabel: '55%',
    accent: '#10B981',
    text: '#047857',
    bg: '#ECFDF5',
    border: '#A7F3D0',
    ring: '#10B981',
    glow: 'rgba(16, 185, 129, 0.28)',
    confettiColors: ['#10B981', '#34D399', '#A7F3D0', '#059669'],
  },
  rare: {
    id: 'rare',
    label: 'Rare',
    oddsLabel: '33%',
    accent: '#2563EB',
    text: '#1D4ED8',
    bg: '#EFF6FF',
    border: '#93C5FD',
    ring: '#2563EB',
    glow: 'rgba(37, 99, 235, 0.30)',
    confettiColors: ['#2563EB', '#60A5FA', '#93C5FD', '#0284C7'],
  },
  epic: {
    id: 'epic',
    label: 'Epic',
    oddsLabel: '9%',
    accent: '#7C3AED',
    text: '#6D28D9',
    bg: '#F5F3FF',
    border: '#C4B5FD',
    ring: '#7C3AED',
    glow: 'rgba(124, 58, 237, 0.34)',
    confettiColors: ['#7C3AED', '#A78BFA', '#C4B5FD', '#EC4899'],
  },
  legendary: {
    id: 'legendary',
    label: 'Legendary',
    oddsLabel: '3%',
    accent: '#D97706',
    text: '#B45309',
    bg: '#FFFBEB',
    border: '#FCD34D',
    ring: '#F59E0B',
    glow: 'rgba(245, 158, 11, 0.40)',
    confettiColors: ['#F59E0B', '#FBBF24', '#FDE68A', '#EA580C', '#FFFFFF'],
  },
};

export const CHEST_RARITY_ORDER: ChestRarityId[] = ['common', 'rare', 'epic', 'legendary'];

export function getRarityStyle(rarity: string | null | undefined): RarityStyleSpec {
  const key = (rarity ?? 'common').toLowerCase() as ChestRarityId;
  return CHEST_RARITIES[key] ?? CHEST_RARITIES.common;
}

export interface LootShowcaseItem {
  id: string;
  rarity: ChestRarityId;
  icon: 'gems' | 'boost' | 'freeze';
  title: string;
  subtitle: string;
  weight: number;
}

/**
 * Exact visual showcase matching the Rust weighted drop table in `src-tauri/src/gamification.rs`.
 */
export const CHEST_LOOT_TABLE: LootShowcaseItem[] = [
  {
    id: 'common_gems',
    rarity: 'common',
    icon: 'gems',
    title: '+55–70 Gems',
    subtitle: 'Instant Gem Vault payout',
    weight: 18,
  },
  {
    id: 'common_boost_30',
    rarity: 'common',
    icon: 'boost',
    title: '1.5x Boost · 30m',
    subtitle: '+15 bonus Gems',
    weight: 19,
  },
  {
    id: 'common_boost_60',
    rarity: 'common',
    icon: 'boost',
    title: '1.5x Boost · 60m',
    subtitle: '+20 bonus Gems',
    weight: 18,
  },
  {
    id: 'rare_boost_30',
    rarity: 'rare',
    icon: 'boost',
    title: '2x Boost · 30m',
    subtitle: '+25 bonus Gems',
    weight: 11,
  },
  {
    id: 'rare_boost_60',
    rarity: 'rare',
    icon: 'boost',
    title: '2x Boost · 60m',
    subtitle: '+30 bonus Gems',
    weight: 11,
  },
  {
    id: 'rare_freeze',
    rarity: 'rare',
    icon: 'freeze',
    title: 'Streak Freeze',
    subtitle: 'Or +120 Gems if 2/2 full',
    weight: 11,
  },
  {
    id: 'epic_boost_30',
    rarity: 'epic',
    icon: 'boost',
    title: '3x Surge · 30m',
    subtitle: '+45 bonus Gems',
    weight: 9,
  },
  {
    id: 'legendary_boost_60',
    rarity: 'legendary',
    icon: 'boost',
    title: '3x Surge · 60m',
    subtitle: '+100 bonus Gems',
    weight: 3,
  },
];
