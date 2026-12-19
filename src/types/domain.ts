export type NavSectionId =
  | 'home'
  | 'courses'
  | 'consolidation'
  | 'shop'
  | 'profile'
  | 'settings';

export type AnimationIntensity = 'full' | 'reduced' | 'minimal';

export type LessonStatus = 'draft' | 'ready' | 'in_progress' | 'completed';

export type AssetKind = 'document' | 'slides' | 'past_paper' | 'image' | 'notes';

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

// ============================================================================
// MILESTONE 2 — COURSES, TOPICS, LESSONS, CONCEPTS & CONTEXT VAULT
// ============================================================================

export interface CourseSummary {
  id: string;
  title: string;
  description: string;
  accentColor: string;
  sortOrder: number;
  topicsCount: number;
  lessonsCount: number;
  completedLessonsCount: number;
  conceptsCount: number;
  assetsCount: number;
  dueCount: number;
  nextLessonTitle: string | null;
  nextLessonMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface TopicRecord {
  id: string;
  courseId: string;
  title: string;
  description: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface LessonRecord {
  id: string;
  courseId: string;
  topicId: string | null;
  title: string;
  description: string;
  estimatedMinutes: number;
  status: LessonStatus;
  sortOrder: number;
  conceptCount: number;
  lessonAssetCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConceptRecord {
  id: string;
  lessonId: string;
  title: string;
  sortOrder: number;
  teachingGoal: string;
  slideDeckJson: string;
  studentPromptContext: string;
  mentorPromptContext: string;
  questionBankJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContextPageExcerpt {
  pageNumber: number;
  label: string;
  text: string;
}

export interface ContextAssetRecord {
  id: string;
  courseId: string;
  lessonId: string | null;
  originalFilename: string;
  relativePath: string;
  mimeType: string;
  fileSizeBytes: number;
  pageCount: number | null;
  assetKind: AssetKind;
  excerptPreview: string;
  createdAt: string;
}

export interface ContextAssetPreview {
  asset: ContextAssetRecord;
  pages: ContextPageExcerpt[];
}

export interface CourseDetail {
  course: CourseSummary;
  topics: TopicRecord[];
  lessons: LessonRecord[];
  assets: ContextAssetRecord[];
}

export interface CreateCourseInput {
  title: string;
  description?: string;
  accentColor?: string;
}

export interface UpdateCourseInput {
  id: string;
  title?: string;
  description?: string;
  accentColor?: string;
}

export interface CreateTopicInput {
  courseId: string;
  title: string;
  description?: string;
}

export interface UpdateTopicInput {
  id: string;
  title?: string;
  description?: string;
}

export interface CreateLessonInput {
  courseId: string;
  topicId?: string | null;
  title: string;
  description?: string;
  estimatedMinutes?: number;
}

export interface UpdateLessonInput {
  id: string;
  topicId?: string | null;
  title?: string;
  description?: string;
  estimatedMinutes?: number;
  status?: LessonStatus;
}

export interface CreateConceptInput {
  lessonId: string;
  title: string;
  teachingGoal?: string;
  slideDeckJson?: string;
  studentPromptContext?: string;
  mentorPromptContext?: string;
  questionBankJson?: string;
}

export interface UpdateConceptInput {
  id: string;
  title?: string;
  teachingGoal?: string;
  slideDeckJson?: string;
  studentPromptContext?: string;
  mentorPromptContext?: string;
  questionBankJson?: string;
}

export interface ImportArchiveResult {
  exportKind: string;
  courseId: string;
  courseTitle: string;
  topicsImported: number;
  lessonsImported: number;
  conceptsImported: number;
  assetsImported: number;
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
