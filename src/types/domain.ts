export type NavSectionId =
  | 'home'
  | 'courses'
  | 'studio'
  | 'lesson'
  | 'consolidation'
  | 'practice'
  | 'shop'
  | 'profile'
  | 'settings';

export type AnimationIntensity = 'full' | 'reduced' | 'minimal';

export type LessonStatus = 'draft' | 'ready' | 'in_progress' | 'completed';

export type AssetKind = 'document' | 'slides' | 'past_paper' | 'image' | 'notes';

export type AiTier = 'cli' | 'byok' | 'local' | 'mock';
export type TtsProviderId = 'builtin_kokoro' | 'web_speech' | 'local_kokoro' | 'openai_tts';
export type SttProviderId = 'web_speech' | 'local_whisper' | 'openai_stt';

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
  aiTier: AiTier;
  aiProviderId: string;
  aiConfigJson: string;
  mcpEnabled: boolean;
  ttsProvider: TtsProviderId;
  ttsVoiceId: string;
  ttsSpeed: number;
  sttProvider: SttProviderId;
  sfxMuted: boolean;
  sfxVolume: number;
  animationIntensity: AnimationIntensity;
}

export interface AiProviderConfig {
  claudeCliPath: string;
  codexCliPath: string;
  customCliPath: string;
  customCliArgsTemplate: string;
  byokVendor: 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'custom_openai';
  byokModel: string;
  byokBaseUrl: string;
  localRuntime: 'ollama' | 'lm_studio' | 'custom';
  localBaseUrl: string;
  localModel: string;
  localTtsUrl: string;
  localSttUrl: string;
  studentTtsVoiceId: string;
  mentorTtsVoiceId: string;
  reviewTtsVoiceId: string;
}

export const DEFAULT_AI_PROVIDER_CONFIG: AiProviderConfig = {
  claudeCliPath: 'claude',
  codexCliPath: 'codex',
  customCliPath: '',
  customCliArgsTemplate: '--prompt-file {prompt_file} --schema-file {schema_file}',
  byokVendor: 'openai',
  byokModel: 'gpt-4.1-mini',
  byokBaseUrl: '',
  localRuntime: 'ollama',
  localBaseUrl: 'http://localhost:11434/v1',
  localModel: 'qwen2.5:14b',
  localTtsUrl: 'http://127.0.0.1:8880/v1/audio/speech',
  localSttUrl: 'http://127.0.0.1:8080/v1/audio/transcriptions',
  studentTtsVoiceId: 'am_michael',
  mentorTtsVoiceId: 'bf_emma',
  reviewTtsVoiceId: 'bf_isabella',
};

export function parseAiProviderConfig(raw: string): AiProviderConfig {
  try {
    const parsed = JSON.parse(raw) as Partial<AiProviderConfig>;
    return { ...DEFAULT_AI_PROVIDER_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_AI_PROVIDER_CONFIG };
  }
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

export interface UpdateAiVoiceSettingsInput {
  aiTier?: AiTier;
  aiProviderId?: string;
  aiConfigJson?: string;
  mcpEnabled?: boolean;
  ttsProvider?: TtsProviderId;
  ttsVoiceId?: string;
  ttsSpeed?: number;
  sttProvider?: SttProviderId;
}

// ============================================================================
// MILESTONE 2 — COURSES, TOPICS, LESSONS, CONCEPTS & CONTEXT VAULT
// ============================================================================

export interface CourseSummary {
  id: string;
  title: string;
  description: string;
  accentColor: string;
  tags?: string[];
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
  tags?: string[];
  sortOrder: number;
  conceptCount: number;
  lessonAssetCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SlideReference {
  kind: 'vault_asset' | 'external_url';
  label: string;
  assetId?: string;
  pageNumber?: number;
  url?: string;
}

export type SceneVisualKind =
  | 'mechanism'
  | 'interactive_graph'
  | 'equation_walkthrough'
  | 'compare_matrix'
  | 'timeline_sequence'
  | 'layered_anatomy';

export type SceneVisualTone = 'primary' | 'accent' | 'positive' | 'caution' | 'danger' | 'neutral';

export interface SceneNode {
  id: string;
  label: string;
  sublabel?: string;
  detail?: string;
  x?: number;
  y?: number;
  tone?: SceneVisualTone;
}

export interface SceneEdge {
  id?: string;
  from: string;
  to: string;
  label?: string;
  animated?: boolean;
  dashed?: boolean;
}

export interface SceneSliderParam {
  key: string;
  label: string;
  symbol?: string;
  unit?: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
}

export interface SceneGraphCurve {
  id: string;
  label: string;
  expression: string;
  tone?: 'primary' | 'accent' | 'positive' | 'caution';
  dashed?: boolean;
}

export interface SceneGraphMarker {
  id: string;
  xExpr: string;
  label: string;
  detail?: string;
}

export interface SceneEquationTerm {
  id: string;
  symbol: string;
  name: string;
  unit?: string;
  role: string;
  increaseEffect?: string;
  tone?: SceneVisualTone;
}

export interface SceneCompareMetric {
  label: string;
  value: number;
  display: string;
}

export interface SceneCompareItem {
  id: string;
  title: string;
  tag?: string;
  summary: string;
  metrics?: SceneCompareMetric[];
  bullets: string[];
  tone?: 'primary' | 'positive' | 'caution' | 'danger';
}

export interface SceneTimelineStage {
  id: string;
  stepLabel: string;
  title: string;
  summary: string;
  stateBadge?: string;
  tone?: 'primary' | 'accent' | 'positive' | 'caution';
}

export interface SceneLayer {
  id: string;
  label: string;
  summary: string;
  detail: string;
  metric?: string;
  tone?: SceneVisualTone;
}

export interface SceneVisualSpec {
  kind: SceneVisualKind;
  caption?: string;
  // mechanism
  nodes?: SceneNode[];
  edges?: SceneEdge[];
  // interactive_graph
  xLabel?: string;
  yLabel?: string;
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
  showFringeStrip?: boolean;
  params?: SceneSliderParam[];
  curves?: SceneGraphCurve[];
  markers?: SceneGraphMarker[];
  readoutFormula?: string;
  readoutLabel?: string;
  readoutUnit?: string;
  // equation_walkthrough
  formulaDisplay?: string;
  terms?: SceneEquationTerm[];
  workedSubstitution?: string;
  // compare_matrix
  columns?: SceneCompareItem[];
  // timeline_sequence
  stages?: SceneTimelineStage[];
  conservedNote?: string;
  // layered_anatomy
  layers?: SceneLayer[];
  layerStyle?: 'stacked' | 'concentric';
}

export interface SceneBeat {
  id: string;
  label: string;
  headline: string;
  explanation: string;
  narration: string;
  highlightIds?: string[];
  paramPreset?: Record<string, number>;
  callout?: string;
  durationSec?: number;
}

export interface SceneCheckpoint {
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface SceneDeepDive {
  intuition?: string;
  pitfall?: string;
  workedExample?: string;
}

export interface AnimatedSlide {
  title: string;
  subtitle?: string;
  keyTakeaway?: string;
  visual?: SceneVisualSpec;
  beats?: SceneBeat[];
  checkpoint?: SceneCheckpoint;
  deepDive?: SceneDeepDive;
  steps: string[];
  diagramCaption?: string;
  narrationScript: string;
  references?: SlideReference[];
}

export interface QuestionBankItem {
  prompt: string;
  marks: number;
  sourceLabel?: string;
  criteria: string[];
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

// ============================================================================
// MILESTONE 3 — AI PROVIDERS, MCP, LESSON BUILDER & VOICE
// ============================================================================

export interface CliToolStatus {
  id: string;
  name: string;
  commandDisplay: string;
  installed: boolean;
  resolvedPath: string | null;
  version: string | null;
  installHint: string;
}

export interface ProviderHealth {
  ok: boolean;
  providerId: string;
  latencyMs: number;
  summary: string;
  detail: string | null;
}

export interface LocalModelDiscovery {
  reachable: boolean;
  baseUrl: string;
  models: string[];
  error: string | null;
}

export interface KeySlotStatus {
  slot: string;
  configured: boolean;
  maskedPreview: string | null;
}

export interface McpServerStatus {
  running: boolean;
  endpointUrl: string | null;
  tools: string[];
}

export interface GenerateLessonInput {
  courseId: string;
  topicId?: string | null;
  lessonId?: string | null;
  lessonTitle: string;
  customPrompt: string;
  examCalibration?: string;
  conceptCount?: number;
  selectedAssetIds?: string[];
}

export interface GeneratedLessonResult {
  lesson: LessonRecord;
  concepts: ConceptRecord[];
  providerId: string;
  usedMcp: boolean;
  summary: string;
  contextAssetsUsed: number;
}

export interface SynthesizeTtsResult {
  useWebSpeech: boolean;
  audioBase64: string | null;
  mimeType: string;
  cachedRelativePath: string | null;
}

export interface TranscribeSttResult {
  transcript: string;
  provider: string;
}

// ============================================================================
// MILESTONE 4 — INTERLEAVED LESSON ENGINE & DUAL-AGENT TEACHING ARENA
// ============================================================================

export interface LessonStep {
  id: string;
  mode: 'learn' | 'teach';
  conceptId: string;
  conceptIndex: number;
  shortLabel: string;
  fullLabel: string;
}

export interface RedactedCriterion {
  index: number;
  cleared: boolean;
  obscured: boolean;
  text: string;
}

export interface RatingEvaluation {
  ratingId: string;
  marksAwarded: number;
  marksTotal: number;
  isFirstAttempt: boolean;
  isPostMasteryFollowup?: boolean;
  concise: boolean;
  rationale: string;
  criteria: RedactedCriterion[];
}

export interface SessionMessageDto {
  id: string;
  sessionId: string;
  conceptId: string | null;
  channel: 'student' | 'mentor';
  senderRole: 'student' | 'mentor' | 'user' | 'system';
  content: string;
  hasWhiteboard: boolean;
  whiteboardPreviewDataUrl: string | null;
  whiteboardStrokesJson: string | null;
  chessRating: string | null;
  marksAwarded: number | null;
  marksTotal: number | null;
  marksLabel: string | null;
  sourceLabel: string | null;
  evaluation: RatingEvaluation | null;
  gemsAwarded: number;
  createdAt: string;
}

export interface ActiveTeachSnapshot {
  conceptId: string;
  conceptTitle: string;
  teachingGoal: string;
  marksAwarded: number;
  marksTotal: number;
  firstAttemptDone: boolean;
  mastered: boolean;
  timerStage: 'S1' | 'S2' | 'S3' | 'INF';
  timerSecondsLeft: number | null;
  criteria: RedactedCriterion[];
}

export interface LessonSessionView {
  sessionId: string;
  lesson: LessonRecord;
  concepts: ConceptRecord[];
  steps: LessonStep[];
  currentStepIndex: number;
  status: string;
  messages: SessionMessageDto[];
  teachSnapshot: ActiveTeachSnapshot | null;
  totalGemsEarned: number;
  totalXpEarned: number;
}

// ============================================================================
// MILESTONE 5 — CONSOLIDATION (FSRS SPACED REPETITION & ACTIVE RECALL ARENA)
// ============================================================================

export interface FsrsOutcome {
  rating: 'Again' | 'Hard' | 'Good' | 'Easy' | string;
  nextIntervalDays: number;
  nextIntervalLabel: string;
  nextDueAt: string;
  stability: number;
  difficulty: number;
  retrievabilityPct: number;
}

export interface ConsolidationQueueItem {
  conceptId: string;
  conceptTitle: string;
  lessonId: string;
  lessonTitle: string;
  courseId: string;
  courseTitle: string;
  topicTitle: string | null;
  isDue: boolean;
  dueLabel: string;
  dueAt: string;
  retrievabilityPct: number;
  stabilityDays: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: string;
  lastReviewedAt: string | null;
}

export interface ConsolidationQueueGroup {
  groupKey: string;
  label: string;
  courseTitle: string;
  topicTitle: string | null;
  dueCount: number;
  items: ConsolidationQueueItem[];
}

export interface ConsolidationItemView {
  conceptId: string;
  conceptTitle: string;
  courseTitle: string;
  topicTitle: string | null;
  lessonTitle: string;
  teachingGoal: string;
  marksAwarded: number;
  marksTotal: number;
  sourceLabel: string;
  firstAttemptDone: boolean;
  mastered: boolean;
  timerStage: 'S1' | 'S2' | 'S3' | 'INF';
  timerSecondsLeft: number | null;
  criteria: RedactedCriterion[];
  fsrsOutcome: FsrsOutcome | null;
}

export interface ConsolidationMessage {
  id: string;
  itemIndex: number;
  conceptId: string;
  channel?: 'student' | 'mentor';
  senderRole: 'student' | 'mentor' | 'user';
  content: string;
  hasWhiteboard: boolean;
  whiteboardPreviewDataUrl: string | null;
  whiteboardStrokesJson: string | null;
  chessRating: string | null;
  marksAwarded: number | null;
  marksTotal: number | null;
  marksLabel: string | null;
  sourceLabel: string | null;
  evaluation: RatingEvaluation | null;
  fsrsOutcome: FsrsOutcome | null;
  gemsAwarded: number;
  createdAt: string;
}

export interface ConsolidationSessionView {
  sessionId: string;
  status: 'active' | 'completed' | 'cancelled' | string;
  currentItemIndex: number;
  totalItems: number;
  items: ConsolidationItemView[];
  activeItem: ConsolidationItemView | null;
  messages: ConsolidationMessage[];
  totalGemsEarned: number;
  totalXpEarned: number;
}

export interface ConsolidationQueueView {
  dueCount: number;
  totalTracked: number;
  potentialSprintGems: number;
  groups: ConsolidationQueueGroup[];
  activeSession: ConsolidationSessionView | null;
}

// ============================================================================
// MILESTONE 6 — GAMIFICATION, CHESTS, GEM SHOP & 2D CHARACTER CREATOR
// ============================================================================

export interface ShopItemDto {
  id: string;
  category: 'consumable' | 'student_agent' | 'mentor_agent' | 'avatar_cosmetic';
  name: string;
  subtitle: string;
  description: string;
  priceGems: number;
  cosmeticSlot: string | null;
  cosmeticValue: string | null;
  multiplier: number | null;
  durationMinutes: number | null;
}

export interface PendingChestDto {
  id: string;
  chestSource: 'daily_streak' | 'level_milestone' | string;
  label: string;
  milestoneLevel: number | null;
  createdAt: string;
}

export interface InventoryBoostDto {
  id: string;
  itemType: string;
  label: string;
  multiplier: number;
  durationMinutes: number;
  rarity: 'common' | 'rare' | 'epic' | 'legendary' | string;
  acquiredAt: string;
}

export interface ChestHistoryDto {
  id: string;
  chestSource: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary' | string;
  rewardType: string;
  rewardSummary: string;
  openedAt: string;
}

export interface LevelMilestoneDto {
  level: number;
  label: string;
  status: 'claimed' | 'ready' | 'locked' | string;
  pendingChestId: string | null;
}

export interface GamificationStateDto {
  pendingChests: PendingChestDto[];
  inventoryBoosts: InventoryBoostDto[];
  unlockedItemIds: string[];
  shopCatalog: ShopItemDto[];
  milestones: LevelMilestoneDto[];
  recentChests: ChestHistoryDto[];
  bestStreak: number;
  streakFreezeNotice: string | null;
  weekActivity: boolean[];
  completedToday: boolean;
}

export interface OpenChestRewardDto {
  chestId: string;
  chestSource: string;
  chestLabel: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary' | string;
  rewardType: string;
  gemsAwarded: number;
  boostItem: InventoryBoostDto | null;
  streakFreezeGranted: boolean;
  conversionNotice: string | null;
  headline: string;
  detail: string;
}

export interface RatingCountDto {
  ratingId: string;
  count: number;
}

export interface StreakCalendarDayDto {
  date: string;
  level: number;
  frozen: boolean;
  sessions: number;
}

export interface ProfileStatsDto {
  totalExplanationsGraded: number;
  totalLessonsCompleted: number;
  totalConsolidationsCompleted: number;
  currentStreak: number;
  bestStreak: number;
  ratingCounts: RatingCountDto[];
  calendarDays: StreakCalendarDayDto[];
  milestones: LevelMilestoneDto[];
  unlockedItemIds: string[];
}

export interface ExternalMcpToolSummary {
  name: string;
  category: string;
  description: string;
}

export interface ExternalMcpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpointUrl: string;
  bearerToken: string;
  requireAuth: boolean;
  stdioCommand: string;
  stdioBinaryExists: boolean;
  dataDir: string;
  requestsHandled: number;
  lastActivityAt: string | null;
  bindError: string | null;
  tools: ExternalMcpToolSummary[];
}

export interface UpdateExternalMcpConfigInput {
  enabled?: boolean;
  port?: number;
  requireAuth?: boolean;
}

export interface DesktopAppIntegration {
  id: string;
  name: string;
  subtitle: string;
  transport: 'stdio' | 'http' | string;
  supportsOneClick: boolean;
  detected: boolean;
  connected: boolean;
  configPath: string | null;
  configSnippet: string;
  setupInstructions: string;
}

export interface DesktopAppActionResult {
  appId: string;
  connected: boolean;
  configPath: string | null;
  message: string;
  restartHint: string;
}

export interface GlobalSearchHit {
  kind: 'course' | 'topic' | 'lesson' | 'concept' | 'asset' | string;
  id: string;
  title: string;
  subtitle: string;
  courseId: string;
  courseTitle: string;
  lessonId: string | null;
  tags: string[];
  snippet: string | null;
}

export interface VaultBackupResult {
  exportedPath: string;
  sizeBytes: number;
  coursesCount: number;
  lessonsCount: number;
  conceptsCount: number;
  assetsCount: number;
}

export interface VaultRestoreResult {
  restoredCourses: number;
  restoredLessons: number;
  restoredConcepts: number;
  restoredAssets: number;
  bootstrap: BootstrapState;
}

export interface WeakCriterionItem {
  index: number;
  text: string;
  clearedLater: boolean;
}

export interface WeakSpotItem {
  conceptId: string;
  conceptTitle: string;
  lessonId: string;
  lessonTitle: string;
  courseId: string;
  courseTitle: string;
  topicTitle: string | null;
  latestRating: string | null;
  worstRating: string | null;
  lastMarksAwarded: number;
  lastMarksTotal: number;
  lapses: number;
  difficulty: number;
  retrievabilityPct: number;
  lastReviewedAt: string | null;
  questionPrompt: string;
  missedCriteria: WeakCriterionItem[];
  weaknessScore: number;
}

export interface WeakSpotsReport {
  totalWeakConcepts: number;
  totalMissedCriteria: number;
  totalLapses: number;
  items: WeakSpotItem[];
}

// ============================================================================
// PRACTICE MODE (v0.9.1) — FILTERED EXAM PAPER + 0:00 SNAPSHOT + BLIND GRADING
// ============================================================================

export interface PracticeFilterTopic {
  id: string;
  title: string;
  eligibleCount: number;
}

export interface PracticeFilterCourse {
  id: string;
  title: string;
  tags: string[];
  eligibleCount: number;
  topics: PracticeFilterTopic[];
}

export interface PracticePaperSummary {
  paperId: string;
  title: string;
  status: string;
  questionCount: number;
  targetTotalSeconds: number;
  totalElapsedSeconds: number;
  reachedOvertime: boolean;
  inTimeMarks: number;
  finalMarks: number;
  totalMarks: number;
  createdAt: string;
  completedAt: string | null;
}

export interface PracticePoolSummary {
  totalEligible: number;
  courses: PracticeFilterCourse[];
  availableTags: string[];
  recentPapers: PracticePaperSummary[];
}

export interface PracticePoolFilter {
  courseId?: string | null;
  topicId?: string | null;
  tag?: string | null;
}

export interface StartPracticePaperInput {
  courseId?: string | null;
  topicId?: string | null;
  tag?: string | null;
  questionCount: number;
}

export interface PracticeQuestionPublic {
  index: number;
  conceptId: string;
  conceptTitle: string;
  courseTitle: string;
  topicTitle: string | null;
  lessonTitle: string;
  prompt: string;
  marks: number;
  sourceLabel: string;
  estimatedSeconds: number;
}

export interface PracticePaperSessionView {
  paperId: string;
  title: string;
  status: string;
  targetTotalSeconds: number;
  totalMarks: number;
  questions: PracticeQuestionPublic[];
}

export interface PracticeAnswerSubmission {
  questionIndex: number;
  elapsedSeconds: number;
  snapshotText: string;
  snapshotWhiteboardPngBase64: string | null;
  snapshotWhiteboardStrokesJson: string | null;
  finalText: string;
  finalWhiteboardPngBase64: string | null;
  finalWhiteboardStrokesJson: string | null;
}

export interface SubmitPracticePaperInput {
  paperId: string;
  totalElapsedSeconds: number;
  reachedOvertime: boolean;
  answers: PracticeAnswerSubmission[];
}

export interface BlindGradeOutcome {
  marksAwarded: number;
  marksTotal: number;
  chessRating: string;
  clearedIndices: number[];
  rationale: string;
}

export interface PracticeQuestionReview {
  index: number;
  conceptId: string;
  conceptTitle: string;
  courseTitle: string;
  topicTitle: string | null;
  lessonTitle: string;
  prompt: string;
  marks: number;
  sourceLabel: string;
  criteria: string[];
  estimatedSeconds: number;
  actualSeconds: number;
  snapshotText: string;
  snapshotWhiteboardDataUrl: string | null;
  finalText: string;
  finalWhiteboardDataUrl: string | null;
  editedInOvertime: boolean;
  gradedBlindTwice: boolean;
  inTimeGrade: BlindGradeOutcome;
  finalGrade: BlindGradeOutcome;
}

export interface PracticeReviewSynthesis {
  headline: string;
  pacingDiagnosis: string;
  knowledgeGaps: string[];
  strengths: string[];
  nextSteps: string;
}

export interface PracticePaperReviewView {
  paperId: string;
  title: string;
  completedAt: string;
  targetTotalSeconds: number;
  totalElapsedSeconds: number;
  reachedOvertime: boolean;
  inTimeMarks: number;
  finalMarks: number;
  totalMarks: number;
  questions: PracticeQuestionReview[];
  synthesis: PracticeReviewSynthesis;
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
