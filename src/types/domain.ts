export type NavSectionId =
  | 'home'
  | 'courses'
  | 'consolidation'
  | 'shop'
  | 'profile'
  | 'settings';

export type AnimationIntensity = 'full' | 'reduced' | 'minimal';

export interface AvatarConfig {
  skin: string;
  face: string;
  eyes: string;
  hairStyle: string;
  hairColor: string;
  glasses: string;
  hat: string;
  outfit: string;
  deskPet: string;
  backdrop: string;
}

export interface UserProfile {
  displayName: string;
  avatarConfig: AvatarConfig;
  xp: number;
  level: number;
  xpForNextLevel: number;
  gems: number;
  streakCount: number;
  lastStreakDate: string | null;
  streakFreezes: number;
  activeBoostMultiplier: number;
  activeBoostExpiresAt: string | null;
  activeStudentAgentId: string;
  activeMentorAgentId: string;
  dailyChestLastClaimedDate: string | null;
}

export interface AppSettings {
  aiTier: string;
  aiProviderId: string;
  aiConfigJson: string;
  mcpEnabled: boolean;
  ttsProvider: string;
  ttsVoiceId: string;
  ttsSpeed: number;
  sttProvider: string;
  sfxMuted: boolean;
  sfxVolume: number;
  animationIntensity: AnimationIntensity;
}

export interface WorkspaceCounts {
  coursesCount: number;
  lessonsCount: number;
  conceptsCount: number;
  dueReviewsCount: number;
}

export interface BootstrapState {
  profile: UserProfile;
  settings: AppSettings;
  counts: WorkspaceCounts;
  dbPath: string;
  appVersion: string;
}

export interface UpdatePreferencesInput {
  displayName?: string;
  sfxMuted?: boolean;
  sfxVolume?: number;
  animationIntensity?: AnimationIntensity;
}

export const DEFAULT_AVATAR_CONFIG: AvatarConfig = {
  skin: 'light',
  face: 'smile',
  eyes: 'slate',
  hairStyle: 'sweep',
  hairColor: 'obsidian',
  glasses: 'rect',
  hat: 'none',
  outfit: 'cobaltHoodie',
  deskPet: 'duck',
  backdrop: 'iceBlue',
};
