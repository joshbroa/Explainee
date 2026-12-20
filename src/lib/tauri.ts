import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ActiveTeachSnapshot,
  AssetKind,
  BootstrapState,
  CliToolStatus,
  ConceptRecord,
  ContextAssetPreview,
  ContextAssetRecord,
  ContextPageExcerpt,
  CourseDetail,
  CourseSummary,
  CreateConceptInput,
  CreateCourseInput,
  CreateLessonInput,
  CreateTopicInput,
  DEFAULT_AVATAR_CONFIG,
  GeneratedLessonResult,
  GenerateLessonInput,
  ImportArchiveResult,
  KeySlotStatus,
  LessonRecord,
  LessonSessionView,
  LessonStep,
  LocalModelDiscovery,
  McpServerStatus,
  ProviderHealth,
  QuestionBankItem,
  RatingEvaluation,
  RedactedCriterion,
  SessionMessageDto,
  SynthesizeTtsResult,
  TopicRecord,
  TranscribeSttResult,
  UpdateAiVoiceSettingsInput,
  UpdateConceptInput,
  UpdateCourseInput,
  UpdateLessonInput,
  UpdatePreferencesInput,
  UpdateTopicInput,
} from '../types/domain';

const BROWSER_STATE_KEY = 'explainee_browser_preview_state_v2';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// ============================================================================
// BROWSER PREVIEW FALLBACK STORE (only active outside native Tauri binary)
// ============================================================================

interface BrowserAssetInternal extends ContextAssetRecord {
  pages: ContextPageExcerpt[];
}

interface BrowserStore {
  bootstrap: BootstrapState;
  courses: Array<{
    id: string;
    title: string;
    description: string;
    accentColor: string;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
  }>;
  topics: TopicRecord[];
  lessons: LessonRecord[];
  concepts: ConceptRecord[];
  assets: BrowserAssetInternal[];
  browserKeyringPreview?: Record<string, string>;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function defaultBrowserStore(): BrowserStore {
  return {
    bootstrap: {
      profile: {
        displayName: 'Learner',
        avatarConfig: { ...DEFAULT_AVATAR_CONFIG },
        xp: 0,
        level: 1,
        xpForNextLevel: 100,
        gems: 150,
        streakCount: 0,
        lastStreakDate: null,
        streakFreezes: 0,
        activeBoostMultiplier: 1.0,
        activeBoostExpiresAt: null,
        activeStudentAgentId: 'alex',
        activeMentorAgentId: 'coach_vera',
        dailyChestLastClaimedDate: null,
      },
      settings: {
        aiTier: 'cli',
        aiProviderId: 'mock_demo',
        aiConfigJson: '{}',
        mcpEnabled: true,
        ttsProvider: 'builtin_kokoro',
        ttsVoiceId: 'af_bella',
        ttsSpeed: 1.0,
        sttProvider: 'web_speech',
        sfxMuted: false,
        sfxVolume: 70,
        animationIntensity: 'full',
      },
      counts: {
        coursesCount: 0,
        lessonsCount: 0,
        conceptsCount: 0,
        dueReviewsCount: 0,
      },
      dbPath: 'Browser Dev Preview (Tauri SQLite active in desktop binary)',
      appVersion: '0.1.0',
    },
    courses: [],
    topics: [],
    lessons: [],
    concepts: [],
    assets: [],
    browserKeyringPreview: {},
  };
}

function readBrowserStore(): BrowserStore {
  try {
    const raw = window.localStorage.getItem(BROWSER_STATE_KEY);
    if (!raw) return defaultBrowserStore();
    return JSON.parse(raw) as BrowserStore;
  } catch {
    return defaultBrowserStore();
  }
}

function writeBrowserStore(store: BrowserStore): void {
  store.bootstrap.counts = {
    coursesCount: store.courses.length,
    lessonsCount: store.lessons.length,
    conceptsCount: store.concepts.length,
    dueReviewsCount: 0,
  };
  try {
    window.localStorage.setItem(BROWSER_STATE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota issues in preview
  }
}

function buildBrowserCourseSummary(
  store: BrowserStore,
  c: BrowserStore['courses'][number],
): CourseSummary {
  const courseTopics = store.topics.filter((t) => t.courseId === c.id);
  const courseLessons = store.lessons
    .filter((l) => l.courseId === c.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const completed = courseLessons.filter((l) => l.status === 'completed').length;
  const lessonIds = new Set(courseLessons.map((l) => l.id));
  const conceptsCount = store.concepts.filter((co) => lessonIds.has(co.lessonId)).length;
  const assetsCount = store.assets.filter((a) => a.courseId === c.id).length;
  const nextLesson =
    courseLessons.find((l) => l.status === 'in_progress') ??
    courseLessons.find((l) => l.status !== 'completed') ??
    null;

  return {
    id: c.id,
    title: c.title,
    description: c.description,
    accentColor: c.accentColor,
    sortOrder: c.sortOrder,
    topicsCount: courseTopics.length,
    lessonsCount: courseLessons.length,
    completedLessonsCount: completed,
    conceptsCount,
    assetsCount,
    dueCount: 0,
    nextLessonTitle: nextLesson?.title ?? null,
    nextLessonMinutes: nextLesson?.estimatedMinutes ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function inferBrowserAssetKind(filename: string): { mimeType: string; kind: AssetKind } {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) {
    if (lower.includes('exam') || lower.includes('paper') || lower.includes('mark')) {
      return { mimeType: 'application/pdf', kind: 'past_paper' };
    }
    if (lower.includes('slide') || lower.includes('deck')) {
      return { mimeType: 'application/pdf', kind: 'slides' };
    }
    return { mimeType: 'application/pdf', kind: 'document' };
  }
  if (lower.endsWith('.pptx')) {
    return {
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      kind: 'slides',
    };
  }
  if (lower.endsWith('.docx')) {
    return {
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      kind: 'document',
    };
  }
  if (lower.endsWith('.md') || lower.endsWith('.txt')) {
    return { mimeType: 'text/markdown', kind: 'notes' };
  }
  if (lower.match(/\.(png|jpg|jpeg|webp|gif)$/)) {
    return { mimeType: 'image/png', kind: 'image' };
  }
  return { mimeType: 'application/octet-stream', kind: 'document' };
}

// ============================================================================
// BOOTSTRAP & PREFERENCES
// ============================================================================

export async function getBootstrapState(): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('get_bootstrap_state');
  }
  const store = readBrowserStore();
  writeBrowserStore(store);
  return store.bootstrap;
}

export async function updateUserPreferences(
  input: UpdatePreferencesInput,
): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('update_user_preferences', { input });
  }
  const store = readBrowserStore();
  store.bootstrap.profile.displayName =
    input.displayName?.trim() || store.bootstrap.profile.displayName;
  if (input.sfxMuted !== undefined) store.bootstrap.settings.sfxMuted = input.sfxMuted;
  if (input.sfxVolume !== undefined) store.bootstrap.settings.sfxVolume = input.sfxVolume;
  if (input.animationIntensity !== undefined) {
    store.bootstrap.settings.animationIntensity = input.animationIntensity;
  }
  writeBrowserStore(store);
  return store.bootstrap;
}

export async function updateAiVoiceSettings(
  input: UpdateAiVoiceSettingsInput,
): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('update_ai_voice_settings', { input });
  }
  const store = readBrowserStore();
  const s = store.bootstrap.settings;
  if (input.aiTier !== undefined) s.aiTier = input.aiTier;
  if (input.aiProviderId !== undefined) s.aiProviderId = input.aiProviderId;
  if (input.aiConfigJson !== undefined) s.aiConfigJson = input.aiConfigJson;
  if (input.mcpEnabled !== undefined) s.mcpEnabled = input.mcpEnabled;
  if (input.ttsProvider !== undefined) s.ttsProvider = input.ttsProvider;
  if (input.ttsVoiceId !== undefined) s.ttsVoiceId = input.ttsVoiceId;
  if (input.ttsSpeed !== undefined) s.ttsSpeed = input.ttsSpeed;
  if (input.sttProvider !== undefined) s.sttProvider = input.sttProvider;
  writeBrowserStore(store);
  return store.bootstrap;
}

// ============================================================================
// AI PROVIDERS, OS KEYRING, LOCAL DISCOVERY, MCP & AUTONOMOUS LESSON BUILDER
// ============================================================================

export async function detectCliProviders(): Promise<CliToolStatus[]> {
  if (isTauriRuntime()) {
    return invoke<CliToolStatus[]>('detect_cli_providers');
  }
  return [
    {
      id: 'claude_cli',
      name: 'Claude Code CLI',
      commandDisplay: 'claude -p --output-format json',
      installed: false,
      resolvedPath: null,
      version: null,
      installHint: 'npm install -g @anthropic-ai/claude-code && claude login',
    },
    {
      id: 'codex_cli',
      name: 'OpenAI Codex CLI',
      commandDisplay: 'codex exec --json',
      installed: false,
      resolvedPath: null,
      version: null,
      installHint: 'npm install -g @openai/codex && codex login',
    },
    {
      id: 'custom_cli',
      name: 'Custom CLI Bridge',
      commandDisplay: 'Not configured',
      installed: false,
      resolvedPath: null,
      version: null,
      installHint: 'Configure executable path + {prompt_file} argument template',
    },
  ];
}

export async function testAiProviderConnection(
  providerId?: string,
): Promise<ProviderHealth> {
  if (isTauriRuntime()) {
    return invoke<ProviderHealth>('test_ai_provider_connection', { providerId });
  }
  const id = providerId ?? 'mock_demo';
  return {
    ok: id === 'mock_demo',
    providerId: id,
    latencyMs: 2,
    summary: id === 'mock_demo' ? 'Ready (Offline Demo)' : 'Native Tauri runtime required for CLI/Keyring',
    detail:
      id === 'mock_demo'
        ? 'Offline Demo Provider active in browser preview.'
        : 'Launch via npm run tauri dev to execute subprocess CLI bridges and local sockets.',
  };
}

export async function discoverLocalRuntimeModels(
  baseUrl: string,
): Promise<LocalModelDiscovery> {
  if (isTauriRuntime()) {
    return invoke<LocalModelDiscovery>('discover_local_runtime_models', { baseUrl });
  }
  return {
    reachable: false,
    baseUrl,
    models: [],
    error: 'Run the native Tauri desktop app to probe local Ollama / LM Studio ports.',
  };
}

const KEY_SLOTS = [
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'custom_openai',
  'tts_openai',
  'stt_openai',
];

function browserKeyStatuses(store: BrowserStore): KeySlotStatus[] {
  const map = store.browserKeyringPreview ?? {};
  return KEY_SLOTS.map((slot) => {
    const val = map[slot];
    return {
      slot,
      configured: Boolean(val),
      maskedPreview: val ? `${val.slice(0, 4)}••••••••${val.slice(-3)}` : null,
    };
  });
}

export async function listApiKeyStatuses(): Promise<KeySlotStatus[]> {
  if (isTauriRuntime()) {
    return invoke<KeySlotStatus[]>('list_api_key_statuses');
  }
  return browserKeyStatuses(readBrowserStore());
}

export async function saveApiKeySecret(
  slot: string,
  secret: string,
): Promise<KeySlotStatus[]> {
  if (isTauriRuntime()) {
    return invoke<KeySlotStatus[]>('save_api_key_secret', { slot, secret });
  }
  const store = readBrowserStore();
  store.browserKeyringPreview = store.browserKeyringPreview ?? {};
  if (secret.trim()) {
    store.browserKeyringPreview[slot] = secret.trim();
  } else {
    delete store.browserKeyringPreview[slot];
  }
  writeBrowserStore(store);
  return browserKeyStatuses(store);
}

export async function removeApiKeySecret(slot: string): Promise<KeySlotStatus[]> {
  if (isTauriRuntime()) {
    return invoke<KeySlotStatus[]>('remove_api_key_secret', { slot });
  }
  const store = readBrowserStore();
  if (store.browserKeyringPreview) {
    delete store.browserKeyringPreview[slot];
  }
  writeBrowserStore(store);
  return browserKeyStatuses(store);
}

export async function getMcpServerStatus(): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>('get_mcp_server_status');
  }
  const store = readBrowserStore();
  return {
    running: store.bootstrap.settings.mcpEnabled,
    endpointUrl: store.bootstrap.settings.mcpEnabled
      ? 'http://127.0.0.1:4190/mcp (preview)'
      : null,
    tools: [
      'list_course_context',
      'read_context_excerpt',
      'list_course_lessons',
      'save_lesson_concepts',
      'save_animated_slide_deck',
      'save_agent_prompts',
    ],
  };
}

export async function toggleMcpServer(enabled: boolean): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>('toggle_mcp_server', { enabled });
  }
  await updateAiVoiceSettings({ mcpEnabled: enabled });
  return getMcpServerStatus();
}

export async function generateLessonAutonomously(
  input: GenerateLessonInput,
): Promise<GeneratedLessonResult> {
  if (isTauriRuntime()) {
    return invoke<GeneratedLessonResult>('generate_lesson_autonomously', { input });
  }

  // Browser preview demo generator mirroring the Rust MockDemoProvider
  let lesson: LessonRecord;
  if (input.lessonId) {
    lesson = await updateLesson({
      id: input.lessonId,
      title: input.lessonTitle,
      topicId: input.topicId ?? null,
      status: 'ready',
    });
    const old = await listConcepts(lesson.id);
    for (const c of old) await deleteConcept(c.id);
  } else {
    lesson = await createLesson({
      courseId: input.courseId,
      topicId: input.topicId ?? null,
      title: input.lessonTitle,
      description: input.customPrompt.slice(0, 140),
      estimatedMinutes: (input.conceptCount ?? 3) * 6,
    });
    lesson = await updateLesson({ id: lesson.id, status: 'ready' });
  }

  const target = Math.max(1, Math.min(6, input.conceptCount ?? 3));
  const titles = [
    `Foundations of ${input.lessonTitle}`,
    `Quantitative Conditions in ${input.lessonTitle}`,
    `Exam Applications & Misconceptions`,
    `Edge Cases & Synthesis`,
    `Experimental Evidence`,
    `Rapid Mark-Scheme Drills`,
  ].slice(0, target);

  const concepts: ConceptRecord[] = [];
  for (let i = 0; i < titles.length; i++) {
    const title = titles[i];
    const c = await createConcept({
      lessonId: lesson.id,
      title,
      teachingGoal:
        'Explain the core mechanism concisely without jargon or relying on memorized formulas.',
      slideDeckJson: JSON.stringify([
        {
          title: `${title} — Visual Breakdown`,
          steps: [
            'Identify the interacting variables and physical setup.',
            'Trace the cause-and-effect chain step by step.',
            'Verify the boundary case where the effect peaks or vanishes.',
          ],
          diagramCaption: `Interactive step diagram for ${title}`,
          narrationScript: `Let's walk through ${title}. Focus on why each step follows directly from the physical geometry before looking at any equations.`,
          references: [
            {
              kind: 'external_url',
              label: 'OpenStax Reference Guide',
              url: 'https://openstax.org/subjects/science',
            },
          ],
        },
      ]),
      studentPromptContext: `Challenge vague statements about ${title} and ask why the observed effect occurs.`,
      mentorPromptContext:
        'Guide the learner Socratically without ever revealing mark-scheme equations or unexplained criteria.',
      questionBankJson: JSON.stringify([
        {
          prompt: `Explain clearly why ${title.toLowerCase()} works and state the key condition required.`,
          marks: 3,
          sourceLabel: input.examCalibration || 'Practice Bank Q1',
          criteria: [
            'Identifies the interacting physical quantities',
            'States the exact causal mechanism',
            'Specifies the boundary condition accurately',
          ],
        },
      ]),
    });
    concepts.push(c);
  }

  return {
    lesson,
    concepts,
    providerId: 'mock_demo',
    usedMcp: false,
    summary: `Generated ${concepts.length} structured concepts for "${lesson.title}".`,
    contextAssetsUsed: input.selectedAssetIds?.length ?? 0,
  };
}

export async function synthesizeTtsAudio(input: {
  text: string;
  voiceId?: string;
  speed?: number;
  provider?: string;
}): Promise<SynthesizeTtsResult> {
  if (isTauriRuntime()) {
    return invoke<SynthesizeTtsResult>('synthesize_tts_audio', { input });
  }
  return {
    useWebSpeech: true,
    audioBase64: null,
    mimeType: 'audio/mpeg',
    cachedRelativePath: null,
  };
}

export async function transcribeSttAudio(input: {
  audioBase64: string;
  mimeType: string;
  provider?: string;
}): Promise<TranscribeSttResult> {
  if (isTauriRuntime()) {
    return invoke<TranscribeSttResult>('transcribe_stt_audio', { input });
  }
  throw new Error('Local Whisper STT requires the native Tauri desktop runtime.');
}

// ============================================================================
// COURSES, TOPICS, LESSONS & CONCEPTS CRUD
// ============================================================================

export async function listCourses(): Promise<CourseSummary[]> {
  if (isTauriRuntime()) {
    return invoke<CourseSummary[]>('list_courses');
  }
  const store = readBrowserStore();
  return store.courses
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => buildBrowserCourseSummary(store, c));
}

export async function getCourseDetail(courseId: string): Promise<CourseDetail> {
  if (isTauriRuntime()) {
    return invoke<CourseDetail>('get_course_detail', { courseId });
  }
  const store = readBrowserStore();
  const c = store.courses.find((item) => item.id === courseId);
  if (!c) throw new Error(`Course '${courseId}' not found`);

  const lessons = store.lessons
    .filter((l) => l.courseId === courseId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((l) => ({
      ...l,
      conceptCount: store.concepts.filter((co) => co.lessonId === l.id).length,
      lessonAssetCount: store.assets.filter((a) => a.lessonId === l.id).length,
    }));

  return {
    course: buildBrowserCourseSummary(store, c),
    topics: store.topics
      .filter((t) => t.courseId === courseId)
      .sort((a, b) => a.sortOrder - b.sortOrder),
    lessons,
    assets: store.assets
      .filter((a) => a.courseId === courseId)
      .map(({ pages: _pages, ...rest }) => rest),
  };
}

export async function createCourse(input: CreateCourseInput): Promise<CourseSummary> {
  if (isTauriRuntime()) {
    return invoke<CourseSummary>('create_course', { input });
  }
  const store = readBrowserStore();
  const now = new Date().toISOString();
  const created = {
    id: makeUuid(),
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    accentColor: input.accentColor ?? '#2563EB',
    sortOrder: store.courses.length,
    createdAt: now,
    updatedAt: now,
  };
  store.courses.push(created);
  writeBrowserStore(store);
  return buildBrowserCourseSummary(store, created);
}

export async function updateCourse(input: UpdateCourseInput): Promise<CourseSummary> {
  if (isTauriRuntime()) {
    return invoke<CourseSummary>('update_course', { input });
  }
  const store = readBrowserStore();
  const course = store.courses.find((c) => c.id === input.id);
  if (!course) throw new Error('Course not found');
  if (input.title !== undefined) course.title = input.title.trim();
  if (input.description !== undefined) course.description = input.description.trim();
  if (input.accentColor !== undefined) course.accentColor = input.accentColor;
  course.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  return buildBrowserCourseSummary(store, course);
}

export async function deleteCourse(courseId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>('delete_course', { courseId });
  }
  const store = readBrowserStore();
  const lessonIds = new Set(
    store.lessons.filter((l) => l.courseId === courseId).map((l) => l.id),
  );
  store.courses = store.courses.filter((c) => c.id !== courseId);
  store.topics = store.topics.filter((t) => t.courseId !== courseId);
  store.lessons = store.lessons.filter((l) => l.courseId !== courseId);
  store.concepts = store.concepts.filter((co) => !lessonIds.has(co.lessonId));
  store.assets = store.assets.filter((a) => a.courseId !== courseId);
  writeBrowserStore(store);
}

export async function createTopic(input: CreateTopicInput): Promise<TopicRecord> {
  if (isTauriRuntime()) {
    return invoke<TopicRecord>('create_topic', { input });
  }
  const store = readBrowserStore();
  const now = new Date().toISOString();
  const topic: TopicRecord = {
    id: makeUuid(),
    courseId: input.courseId,
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    sortOrder: store.topics.filter((t) => t.courseId === input.courseId).length,
    createdAt: now,
    updatedAt: now,
  };
  store.topics.push(topic);
  writeBrowserStore(store);
  return topic;
}

export async function updateTopic(input: UpdateTopicInput): Promise<TopicRecord> {
  if (isTauriRuntime()) {
    return invoke<TopicRecord>('update_topic', { input });
  }
  const store = readBrowserStore();
  const topic = store.topics.find((t) => t.id === input.id);
  if (!topic) throw new Error('Topic not found');
  if (input.title !== undefined) topic.title = input.title.trim();
  if (input.description !== undefined) topic.description = input.description.trim();
  topic.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  return topic;
}

export async function deleteTopic(topicId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>('delete_topic', { topicId });
  }
  const store = readBrowserStore();
  store.topics = store.topics.filter((t) => t.id !== topicId);
  store.lessons.forEach((l) => {
    if (l.topicId === topicId) l.topicId = null;
  });
  writeBrowserStore(store);
}

export async function createLesson(input: CreateLessonInput): Promise<LessonRecord> {
  if (isTauriRuntime()) {
    return invoke<LessonRecord>('create_lesson', { input });
  }
  const store = readBrowserStore();
  const now = new Date().toISOString();
  const lesson: LessonRecord = {
    id: makeUuid(),
    courseId: input.courseId,
    topicId: input.topicId ?? null,
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    estimatedMinutes: input.estimatedMinutes ?? 15,
    status: 'draft',
    sortOrder: store.lessons.filter((l) => l.courseId === input.courseId).length,
    conceptCount: 0,
    lessonAssetCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  store.lessons.push(lesson);
  writeBrowserStore(store);
  return lesson;
}

export async function updateLesson(input: UpdateLessonInput): Promise<LessonRecord> {
  if (isTauriRuntime()) {
    return invoke<LessonRecord>('update_lesson', { input });
  }
  const store = readBrowserStore();
  const lesson = store.lessons.find((l) => l.id === input.id);
  if (!lesson) throw new Error('Lesson not found');
  if (input.topicId !== undefined) lesson.topicId = input.topicId;
  if (input.title !== undefined) lesson.title = input.title.trim();
  if (input.description !== undefined) lesson.description = input.description.trim();
  if (input.estimatedMinutes !== undefined) {
    lesson.estimatedMinutes = Math.max(1, Math.min(300, input.estimatedMinutes));
  }
  if (input.status !== undefined) lesson.status = input.status;
  lesson.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  return {
    ...lesson,
    conceptCount: store.concepts.filter((c) => c.lessonId === lesson.id).length,
    lessonAssetCount: store.assets.filter((a) => a.lessonId === lesson.id).length,
  };
}

export async function deleteLesson(lessonId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>('delete_lesson', { lessonId });
  }
  const store = readBrowserStore();
  store.lessons = store.lessons.filter((l) => l.id !== lessonId);
  store.concepts = store.concepts.filter((c) => c.lessonId !== lessonId);
  store.assets = store.assets.filter((a) => a.lessonId !== lessonId);
  writeBrowserStore(store);
}

export async function listConcepts(lessonId: string): Promise<ConceptRecord[]> {
  if (isTauriRuntime()) {
    return invoke<ConceptRecord[]>('list_concepts', { lessonId });
  }
  const store = readBrowserStore();
  return store.concepts
    .filter((c) => c.lessonId === lessonId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function createConcept(input: CreateConceptInput): Promise<ConceptRecord> {
  if (isTauriRuntime()) {
    return invoke<ConceptRecord>('create_concept', { input });
  }
  const store = readBrowserStore();
  const now = new Date().toISOString();
  const concept: ConceptRecord = {
    id: makeUuid(),
    lessonId: input.lessonId,
    title: input.title.trim(),
    sortOrder: store.concepts.filter((c) => c.lessonId === input.lessonId).length,
    teachingGoal: input.teachingGoal?.trim() ?? '',
    slideDeckJson: input.slideDeckJson ?? '[]',
    studentPromptContext: input.studentPromptContext ?? '',
    mentorPromptContext: input.mentorPromptContext ?? '',
    questionBankJson: input.questionBankJson ?? '[]',
    createdAt: now,
    updatedAt: now,
  };
  store.concepts.push(concept);
  const lesson = store.lessons.find((l) => l.id === input.lessonId);
  if (lesson) {
    const count = store.concepts.filter((c) => c.lessonId === input.lessonId).length;
    lesson.estimatedMinutes = Math.max(5, count * 5);
  }
  writeBrowserStore(store);
  return concept;
}

export async function updateConcept(input: UpdateConceptInput): Promise<ConceptRecord> {
  if (isTauriRuntime()) {
    return invoke<ConceptRecord>('update_concept', { input });
  }
  const store = readBrowserStore();
  const concept = store.concepts.find((c) => c.id === input.id);
  if (!concept) throw new Error('Concept not found');
  if (input.title !== undefined) concept.title = input.title.trim();
  if (input.teachingGoal !== undefined) concept.teachingGoal = input.teachingGoal.trim();
  if (input.slideDeckJson !== undefined) concept.slideDeckJson = input.slideDeckJson;
  if (input.studentPromptContext !== undefined) {
    concept.studentPromptContext = input.studentPromptContext;
  }
  if (input.mentorPromptContext !== undefined) {
    concept.mentorPromptContext = input.mentorPromptContext;
  }
  if (input.questionBankJson !== undefined) concept.questionBankJson = input.questionBankJson;
  concept.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  return concept;
}

export async function deleteConcept(conceptId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>('delete_concept', { conceptId });
  }
  const store = readBrowserStore();
  store.concepts = store.concepts.filter((c) => c.id !== conceptId);
  writeBrowserStore(store);
}

// ============================================================================
// CONTEXT VAULT
// ============================================================================

export async function addContextAssetFromFile(
  courseId: string,
  lessonId: string | null,
  file: File,
  assetKind?: AssetKind,
): Promise<ContextAssetRecord> {
  const buf = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buf));

  if (isTauriRuntime()) {
    return invoke<ContextAssetRecord>('add_context_asset_bytes', {
      input: {
        courseId,
        lessonId,
        filename: file.name,
        bytes,
        assetKind,
      },
    });
  }

  const store = readBrowserStore();
  const inferred = inferBrowserAssetKind(file.name);
  const kind = assetKind ?? inferred.kind;
  const pages: ContextPageExcerpt[] = [];
  if (inferred.mimeType.startsWith('text/')) {
    const text = new TextDecoder().decode(buf).trim();
    if (text) {
      pages.push({ pageNumber: 1, label: 'Document', text });
    }
  }
  const preview =
    pages[0]?.text.slice(0, 140) ||
    (inferred.mimeType.startsWith('image/')
      ? 'Image asset ready for multimodal vision context'
      : 'Indexed locally (full PDF/PPTX/DOCX text extraction runs in native Rust engine)');

  const record: BrowserAssetInternal = {
    id: makeUuid(),
    courseId,
    lessonId,
    originalFilename: file.name,
    relativePath: `assets/${courseId}/${file.name}`,
    mimeType: inferred.mimeType,
    fileSizeBytes: bytes.length,
    pageCount: 1,
    assetKind: kind,
    excerptPreview: preview,
    createdAt: new Date().toISOString(),
    pages,
  };
  store.assets.unshift(record);
  writeBrowserStore(store);
  const { pages: _p, ...publicRecord } = record;
  return publicRecord;
}

export async function pickAndAddContextAssetsNative(
  courseId: string,
  lessonId: string | null,
): Promise<ContextAssetRecord[]> {
  if (!isTauriRuntime()) return [];
  const selected = await openDialog({
    multiple: true,
    title: lessonId ? 'Add Lesson Context Files' : 'Add Course Context Files',
    filters: [
      {
        name: 'Context Documents & Media',
        extensions: ['pdf', 'pptx', 'docx', 'md', 'txt', 'png', 'jpg', 'jpeg', 'webp'],
      },
    ],
  });
  if (!selected) return [];
  const paths = Array.isArray(selected) ? selected : [selected];
  const added: ContextAssetRecord[] = [];
  for (const filePath of paths) {
    const record = await invoke<ContextAssetRecord>('add_context_asset_path', {
      input: { courseId, lessonId, filePath },
    });
    added.push(record);
  }
  return added;
}

export async function getContextAssetPreview(
  assetId: string,
): Promise<ContextAssetPreview> {
  if (isTauriRuntime()) {
    return invoke<ContextAssetPreview>('get_context_asset_preview', { assetId });
  }
  const store = readBrowserStore();
  const found = store.assets.find((a) => a.id === assetId);
  if (!found) throw new Error('Asset not found');
  const { pages, ...asset } = found;
  return { asset, pages };
}

export async function updateContextAssetKind(
  id: string,
  assetKind: AssetKind,
): Promise<ContextAssetRecord> {
  if (isTauriRuntime()) {
    return invoke<ContextAssetRecord>('update_context_asset_kind', {
      input: { id, assetKind },
    });
  }
  const store = readBrowserStore();
  const found = store.assets.find((a) => a.id === id);
  if (!found) throw new Error('Asset not found');
  found.assetKind = assetKind;
  writeBrowserStore(store);
  const { pages: _p, ...asset } = found;
  return asset;
}

export async function deleteContextAsset(assetId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>('delete_context_asset', { assetId });
  }
  const store = readBrowserStore();
  store.assets = store.assets.filter((a) => a.id !== assetId);
  writeBrowserStore(store);
}

// ============================================================================
// .EXPLAINEE PORTABLE ARCHIVES
// ============================================================================

export async function exportCourseWithDialog(
  courseId: string,
  suggestedTitle: string,
): Promise<string | null> {
  const safeName = `${suggestedTitle.replace(/[^a-zA-Z0-9_-]+/g, '_')}.explainee`;
  if (isTauriRuntime()) {
    const destPath = await saveDialog({
      title: 'Export Course (.explainee)',
      defaultPath: safeName,
      filters: [{ name: 'Explainee Archive', extensions: ['explainee'] }],
    });
    if (!destPath) return null;
    return invoke<string>('export_course_archive', { courseId, destPath });
  }

  const detail = await getCourseDetail(courseId);
  const concepts: ConceptRecord[] = [];
  for (const lesson of detail.lessons) {
    concepts.push(...(await listConcepts(lesson.id)));
  }
  const payload = JSON.stringify(
    {
      schemaVersion: 1,
      exportKind: 'course',
      exportedAt: new Date().toISOString(),
      course: detail.course,
      topics: detail.topics,
      lessons: detail.lessons,
      concepts,
      contextAssets: detail.assets,
    },
    null,
    2,
  );
  triggerBrowserDownload(payload, safeName);
  return safeName;
}

export async function exportLessonWithDialog(
  lessonId: string,
  suggestedTitle: string,
): Promise<string | null> {
  const safeName = `${suggestedTitle.replace(/[^a-zA-Z0-9_-]+/g, '_')}.explainee`;
  if (isTauriRuntime()) {
    const destPath = await saveDialog({
      title: 'Export Lesson (.explainee)',
      defaultPath: safeName,
      filters: [{ name: 'Explainee Archive', extensions: ['explainee'] }],
    });
    if (!destPath) return null;
    return invoke<string>('export_lesson_archive', { lessonId, destPath });
  }

  const store = readBrowserStore();
  const lesson = store.lessons.find((l) => l.id === lessonId);
  if (!lesson) throw new Error('Lesson not found');
  const course = store.courses.find((c) => c.id === lesson.courseId);
  const topic = lesson.topicId
    ? store.topics.find((t) => t.id === lesson.topicId)
    : null;
  const concepts = store.concepts.filter((c) => c.lessonId === lessonId);
  const payload = JSON.stringify(
    {
      schemaVersion: 1,
      exportKind: 'lesson',
      exportedAt: new Date().toISOString(),
      course,
      topics: topic ? [topic] : [],
      lessons: [lesson],
      concepts,
      contextAssets: [],
    },
    null,
    2,
  );
  triggerBrowserDownload(payload, safeName);
  return safeName;
}

export async function importArchiveWithDialog(
  targetCourseId: string | null,
): Promise<ImportArchiveResult | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    multiple: false,
    title: 'Import .explainee Course or Lesson Archive',
    filters: [{ name: 'Explainee Archive', extensions: ['explainee', 'zip'] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  return invoke<ImportArchiveResult>('import_explainee_archive_path', {
    archivePath: selected,
    targetCourseId,
  });
}

export async function importArchiveFromFile(
  file: File,
  targetCourseId: string | null,
): Promise<ImportArchiveResult> {
  const buf = await file.arrayBuffer();
  if (isTauriRuntime()) {
    return invoke<ImportArchiveResult>('import_explainee_archive_bytes', {
      bytes: Array.from(new Uint8Array(buf)),
      targetCourseId,
    });
  }

  const parsed = JSON.parse(new TextDecoder().decode(buf)) as {
    exportKind?: string;
    course?: { title?: string; description?: string; accentColor?: string };
    topics?: Array<{ id: string; title: string; description?: string }>;
    lessons?: Array<{
      id: string;
      topicId?: string | null;
      title: string;
      description?: string;
      estimatedMinutes?: number;
    }>;
    concepts?: Array<{ lessonId: string; title: string; teachingGoal?: string }>;
  };

  const exportKind = parsed.exportKind === 'lesson' ? 'lesson' : 'course';
  let courseId = targetCourseId;
  let courseTitle = parsed.course?.title ?? 'Imported Course';

  if (exportKind === 'course' || !courseId) {
    const created = await createCourse({
      title: courseTitle,
      description: parsed.course?.description,
      accentColor: parsed.course?.accentColor,
    });
    courseId = created.id;
    courseTitle = created.title;
  }

  const topicMap = new Map<string, string>();
  let topicsImported = 0;
  for (const t of parsed.topics ?? []) {
    const created = await createTopic({
      courseId,
      title: t.title,
      description: t.description,
    });
    topicMap.set(t.id, created.id);
    topicsImported += 1;
  }

  const lessonMap = new Map<string, string>();
  let lessonsImported = 0;
  for (const l of parsed.lessons ?? []) {
    const created = await createLesson({
      courseId,
      topicId: l.topicId ? (topicMap.get(l.topicId) ?? null) : null,
      title: l.title,
      description: l.description,
      estimatedMinutes: l.estimatedMinutes,
    });
    lessonMap.set(l.id, created.id);
    lessonsImported += 1;
  }

  let conceptsImported = 0;
  for (const c of parsed.concepts ?? []) {
    const mappedLesson = lessonMap.get(c.lessonId);
    if (!mappedLesson) continue;
    await createConcept({
      lessonId: mappedLesson,
      title: c.title,
      teachingGoal: c.teachingGoal,
    });
    conceptsImported += 1;
  }

  return {
    exportKind,
    courseId,
    courseTitle,
    topicsImported,
    lessonsImported,
    conceptsImported,
    assetsImported: 0,
  };
}

function triggerBrowserDownload(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

// ============================================================================
// MILESTONE 4 — INTERLEAVED LESSON ENGINE & DUAL-AGENT TEACHING ARENA
// ============================================================================

interface BrowserSessionState {
  sessionId: string;
  lessonId: string;
  steps: LessonStep[];
  currentStepIndex: number;
  status: string;
  totalGemsEarned: number;
  totalXpEarned: number;
  conceptsProgress: Record<
    string,
    {
      firstAttemptDone: boolean;
      firstAttemptMarks: number;
      totalMarks: number;
      clearedIndices: number[];
      mastered: boolean;
      timerStage?: 'S1' | 'S2' | 'S3' | 'INF';
      timerSecondsLeft?: number | null;
    }
  >;
  messages: SessionMessageDto[];
}

const BROWSER_SESSIONS_KEY = 'explainee_browser_sessions_v1';

function frameBrowserStudentQuestion(raw: string, conceptId: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'Could we walk through how this concept works together? I want to make sure I actually understand the reasoning behind it.';
  }
  const lower = trimmed.toLowerCase();
  const looksConversational =
    trimmed.endsWith('?') &&
    ["i'm ", 'i ', ' i ', 'hey', 'hi ', 'wait', 'so ', 'can you', 'could you', 'why ', 'how ', 'what ', 'if ', 'help me', 'walk me'].some(
      (p) => (p === ' i ' || p === 'help me' || p === 'walk me' ? lower.includes(p) : lower.startsWith(p)),
    );
  if (looksConversational) return trimmed;

  let hash = 0;
  const seed = `${conceptId}:${trimmed}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const variants = [
    `Hey, I've been trying to work through this one and keep second-guessing myself: ${trimmed} How would you tackle it?`,
    `Could you talk me through how to approach this? ${trimmed} I'm not totally sure which step comes first.`,
    `I came across this question while revising and my attempt felt shaky: ${trimmed} Mind showing me the cleanest way to reason through it?`,
    `Wait — looking at this scenario: ${trimmed} Where should I start so I don't miss any key detail?`,
    `Quick sanity check on this one before I move on: ${trimmed} Can you break down your reasoning for me?`,
    `This part tripped me up earlier: ${trimmed} Could you explain how the pieces fit together here?`,
  ];
  return variants[hash % variants.length];
}

export async function ensureKokoroProxy(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<string>('ensure_kokoro_proxy');
  } catch (err) {
    console.warn('Kokoro local proxy unavailable:', err);
    return null;
  }
}

export async function syncConceptTimer(input: {
  sessionId: string;
  conceptId: string;
  timerStage: 'S1' | 'S2' | 'S3' | 'INF';
  timerSecondsLeft: number | null;
}): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('sync_concept_timer', { input });
    return;
  }
  const sessions = readBrowserSessions();
  const s = sessions[input.sessionId];
  if (!s) return;
  const prog = s.conceptsProgress[input.conceptId];
  if (prog && !prog.firstAttemptDone) {
    prog.timerStage = input.timerStage;
    prog.timerSecondsLeft = input.timerStage === 'INF' ? null : input.timerSecondsLeft;
    writeBrowserSessions(sessions);
  }
}

export async function cancelLessonSession(lessonId: string): Promise<LessonRecord> {
  if (isTauriRuntime()) {
    return invoke<LessonRecord>('cancel_lesson_session', { lessonId });
  }
  const sessions = readBrowserSessions();
  let hadCompletedBefore = false;
  Object.keys(sessions).forEach((sid) => {
    if (sessions[sid].lessonId === lessonId && sessions[sid].status === 'completed') {
      hadCompletedBefore = true;
    }
    if (sessions[sid].lessonId === lessonId && sessions[sid].status === 'active') {
      delete sessions[sid];
    }
  });
  writeBrowserSessions(sessions);

  const store = readBrowserStore();
  const lesson = store.lessons.find((l) => l.id === lessonId);
  if (!lesson) throw new Error('Lesson not found');
  const conceptCount = store.concepts.filter((c) => c.lessonId === lessonId).length;
  lesson.status = hadCompletedBefore ? 'completed' : conceptCount === 0 ? 'draft' : 'ready';
  lesson.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  return { ...lesson, conceptCount };
}

function readBrowserSessions(): Record<string, BrowserSessionState> {
  try {
    const raw = window.localStorage.getItem(BROWSER_SESSIONS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, BrowserSessionState>) : {};
  } catch {
    return {};
  }
}

function writeBrowserSessions(map: Record<string, BrowserSessionState>): void {
  try {
    window.localStorage.setItem(BROWSER_SESSIONS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function buildBrowserInterleavedPlan(concepts: ConceptRecord[]): LessonStep[] {
  const n = concepts.length;
  if (n === 0) return [];
  const make = (mode: 'learn' | 'teach', idx: number): LessonStep => {
    const c = concepts[idx];
    const num = idx + 1;
    return {
      id: `${mode}-${num}-${c.id}`,
      mode,
      conceptId: c.id,
      conceptIndex: num,
      shortLabel: mode === 'learn' ? `C${num}` : `T${num}`,
      fullLabel: `${mode === 'learn' ? 'Learn' : 'Teach'} C${num}: ${c.title}`,
    };
  };
  if (n === 1) return [make('learn', 0), make('teach', 0)];
  const plan: LessonStep[] = [make('learn', 0)];
  for (let i = 1; i < n; i++) {
    plan.push(make('learn', i));
    plan.push(make('teach', i - 1));
  }
  plan.push(make('teach', n - 1));
  return plan;
}

function parseBrowserQuestion(c: ConceptRecord): QuestionBankItem {
  try {
    const arr = JSON.parse(c.questionBankJson) as QuestionBankItem[];
    if (Array.isArray(arr) && arr[0]?.prompt && arr[0]?.criteria?.length) {
      return arr[0];
    }
  } catch {
    // fallback
  }
  return {
    prompt: `Explain '${c.title}' clearly in your own words. What is the key mechanism and what exact condition must hold?`,
    marks: 3,
    sourceLabel: 'Concept Mastery Check',
    criteria: [
      `Accurately defines the core mechanism of ${c.title}`,
      'Explains the causal relationship clearly without vague phrasing',
      'States the exact physical or logical condition required',
    ],
  };
}

function redactBrowserCriteria(criteria: string[], cleared: number[]): RedactedCriterion[] {
  const set = new Set(cleared);
  return criteria.map((text, index) =>
    set.has(index)
      ? { index, cleared: true, obscured: false, text }
      : {
          index,
          cleared: false,
          obscured: true,
          text: `Unexplained criterion ${index + 1} — explain independently to unlock`,
        },
  );
}

function ensureBrowserTeachSeeded(s: BrowserSessionState, concept: ConceptRecord): void {
  const q = parseBrowserQuestion(concept);
  const totalMarks = Math.max(1, q.marks, q.criteria.length);
  if (!s.conceptsProgress[concept.id]) {
    s.conceptsProgress[concept.id] = {
      firstAttemptDone: false,
      firstAttemptMarks: 0,
      totalMarks,
      clearedIndices: [],
      mastered: false,
      timerStage: 'S1',
      timerSecondsLeft: 120,
    };
  }
  if (!s.messages.some((m) => m.conceptId === concept.id && m.channel === 'student')) {
    s.messages.push({
      id: makeUuid(),
      sessionId: s.sessionId,
      conceptId: concept.id,
      channel: 'student',
      senderRole: 'student',
      content: frameBrowserStudentQuestion(q.prompt, concept.id),
      hasWhiteboard: false,
      whiteboardPreviewDataUrl: null,
      whiteboardStrokesJson: null,
      chessRating: null,
      marksAwarded: null,
      marksTotal: totalMarks,
      marksLabel: `${totalMarks} marks`,
      sourceLabel: q.sourceLabel ?? null,
      evaluation: null,
      gemsAwarded: 0,
      createdAt: new Date().toISOString(),
    });
  }
  if (!s.messages.some((m) => m.conceptId === concept.id && m.channel === 'mentor')) {
    s.messages.push({
      id: makeUuid(),
      sessionId: s.sessionId,
      conceptId: concept.id,
      channel: 'mentor',
      senderRole: 'mentor',
      content: `Ready to teach '${concept.title}'? Explain the core mechanism clearly in your own words. Message or speak to me anytime for spoiler-free Socratic guidance.`,
      hasWhiteboard: false,
      whiteboardPreviewDataUrl: null,
      whiteboardStrokesJson: null,
      chessRating: null,
      marksAwarded: null,
      marksTotal: null,
      marksLabel: null,
      sourceLabel: null,
      evaluation: null,
      gemsAwarded: 0,
      createdAt: new Date().toISOString(),
    });
  }
}

function toBrowserSessionView(s: BrowserSessionState): LessonSessionView {
  const store = readBrowserStore();
  const lesson = store.lessons.find((l) => l.id === s.lessonId);
  if (!lesson) throw new Error('Lesson not found');
  const concepts = store.concepts
    .filter((c) => c.lessonId === s.lessonId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeStep = s.steps[Math.min(s.currentStepIndex, s.steps.length - 1)];
  let teachSnapshot: ActiveTeachSnapshot | null = null;
  if (activeStep?.mode === 'teach') {
    const concept = concepts.find((c) => c.id === activeStep.conceptId);
    if (concept) {
      const q = parseBrowserQuestion(concept);
      const prog = s.conceptsProgress[concept.id] ?? {
        firstAttemptDone: false,
        firstAttemptMarks: 0,
        totalMarks: Math.max(1, q.marks, q.criteria.length),
        clearedIndices: [],
        mastered: false,
      };
      teachSnapshot = {
        conceptId: concept.id,
        conceptTitle: concept.title,
        teachingGoal:
          concept.teachingGoal ||
          `Explain the core mechanism behind '${concept.title}' concisely in your own words.`,
        marksAwarded: prog.firstAttemptMarks,
        marksTotal: prog.totalMarks,
        firstAttemptDone: prog.firstAttemptDone,
        mastered: prog.mastered,
        timerStage: prog.timerStage ?? 'S1',
        timerSecondsLeft: prog.timerSecondsLeft !== undefined ? prog.timerSecondsLeft : 120,
        criteria: redactBrowserCriteria(q.criteria, prog.clearedIndices),
      };
    }
  }
  return {
    sessionId: s.sessionId,
    lesson,
    concepts,
    steps: s.steps,
    currentStepIndex: s.currentStepIndex,
    status: s.status,
    messages: activeStep
      ? s.messages.filter((m) => m.conceptId === activeStep.conceptId)
      : s.messages,
    teachSnapshot,
    totalGemsEarned: s.totalGemsEarned,
    totalXpEarned: s.totalXpEarned,
  };
}

export async function startOrResumeLessonSession(
  lessonId: string,
  preferredMode?: 'learn' | 'teach',
): Promise<LessonSessionView> {
  if (isTauriRuntime()) {
    return invoke<LessonSessionView>('start_or_resume_lesson_session', {
      lessonId,
      preferredMode: preferredMode ?? null,
    });
  }

  const store = readBrowserStore();
  const concepts = store.concepts
    .filter((c) => c.lessonId === lessonId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (concepts.length === 0) {
    throw new Error('This lesson has no concepts yet. Add concepts in Lesson Studio first.');
  }

  const sessions = readBrowserSessions();
  let session = Object.values(sessions).find(
    (s) => s.lessonId === lessonId && s.status === 'active',
  );
  if (!session) {
    const steps = buildBrowserInterleavedPlan(concepts);
    const startIdx =
      preferredMode === 'teach'
        ? Math.max(0, steps.findIndex((st) => st.mode === 'teach'))
        : 0;
    session = {
      sessionId: makeUuid(),
      lessonId,
      steps,
      currentStepIndex: startIdx,
      status: 'active',
      totalGemsEarned: 0,
      totalXpEarned: 0,
      conceptsProgress: {},
      messages: [],
    };
  } else if (preferredMode) {
    const idx = session.steps.findIndex((st) => st.mode === preferredMode);
    if (idx >= 0 && session.steps[session.currentStepIndex]?.mode !== preferredMode) {
      session.currentStepIndex = idx;
    }
  }

  const activeStep = session.steps[session.currentStepIndex];
  if (activeStep?.mode === 'teach') {
    const c = concepts.find((item) => item.id === activeStep.conceptId);
    if (c) ensureBrowserTeachSeeded(session, c);
  }
  const lessonObj = store.lessons.find((l) => l.id === lessonId);
  if (lessonObj && lessonObj.status !== 'completed') {
    lessonObj.status = 'in_progress';
    lessonObj.updatedAt = new Date().toISOString();
    writeBrowserStore(store);
  }
  sessions[session.sessionId] = session;
  writeBrowserSessions(sessions);
  return toBrowserSessionView(session);
}

export async function advanceLessonStep(
  sessionId: string,
  targetStepIndex?: number,
): Promise<LessonSessionView> {
  if (isTauriRuntime()) {
    return invoke<LessonSessionView>('advance_lesson_step', {
      sessionId,
      targetStepIndex: targetStepIndex ?? null,
    });
  }

  const sessions = readBrowserSessions();
  const session = sessions[sessionId];
  if (!session) throw new Error('Session not found');
  const store = readBrowserStore();
  const concepts = store.concepts.filter((c) => c.lessonId === session.lessonId);

  if (targetStepIndex !== undefined) {
    session.currentStepIndex = Math.max(
      0,
      Math.min(session.steps.length - 1, targetStepIndex),
    );
  } else if (session.currentStepIndex + 1 >= session.steps.length) {
    session.status = 'completed';
    session.totalXpEarned += 60;
    store.bootstrap.profile.xp += 60;
    const lesson = store.lessons.find((l) => l.id === session.lessonId);
    if (lesson) lesson.status = 'completed';
    writeBrowserStore(store);
  } else {
    session.currentStepIndex += 1;
  }

  const activeStep = session.steps[session.currentStepIndex];
  if (activeStep?.mode === 'teach') {
    const c = concepts.find((item) => item.id === activeStep.conceptId);
    if (c) ensureBrowserTeachSeeded(session, c);
  }
  sessions[sessionId] = session;
  writeBrowserSessions(sessions);
  return toBrowserSessionView(session);
}

export async function submitTeachingReply(input: {
  sessionId: string;
  conceptId: string;
  userText: string;
  whiteboardPngBase64?: string | null;
  whiteboardStrokesJson?: string | null;
  timerGemsAvailable: number;
}): Promise<LessonSessionView> {
  if (isTauriRuntime()) {
    return invoke<LessonSessionView>('submit_teaching_reply', {
      input: {
        sessionId: input.sessionId,
        conceptId: input.conceptId,
        userText: input.userText,
        whiteboardPngBase64: input.whiteboardPngBase64 ?? null,
        whiteboardStrokesJson: input.whiteboardStrokesJson ?? null,
        timerGemsAvailable: input.timerGemsAvailable,
      },
    });
  }

  const sessions = readBrowserSessions();
  const session = sessions[input.sessionId];
  if (!session) throw new Error('Session not found');
  const store = readBrowserStore();
  const concept = store.concepts.find((c) => c.id === input.conceptId);
  if (!concept) throw new Error('Concept not found');
  const q = parseBrowserQuestion(concept);
  ensureBrowserTeachSeeded(session, concept);

  const prog = session.conceptsProgress[concept.id];
  const isFirst = !prog.firstAttemptDone;
  const wasAlreadyMastered = prog.mastered;
  const words = input.userText.trim().split(/\s+/).filter(Boolean);
  const lower = input.userText.toLowerCase();

  const newlyCleared: number[] = [];
  q.criteria.forEach((crit, idx) => {
    if (prog.clearedIndices.includes(idx)) return;
    const kws = crit
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
    const hits = kws.filter((kw) => lower.includes(kw)).length;
    if (hits >= 1 || (words.length >= 16 && idx === prog.clearedIndices.length)) {
      newlyCleared.push(idx);
    }
  });
  if (newlyCleared.length === 0 && words.length >= 8) {
    const nextIdx = q.criteria.findIndex((_, i) => !prog.clearedIndices.includes(i));
    if (nextIdx >= 0) newlyCleared.push(nextIdx);
  }

  prog.clearedIndices = Array.from(new Set([...prog.clearedIndices, ...newlyCleared])).sort(
    (a, b) => a - b,
  );
  if (isFirst) {
    prog.firstAttemptDone = true;
    prog.firstAttemptMarks = Math.min(prog.totalMarks, prog.clearedIndices.length);
  }
  if (prog.clearedIndices.length >= q.criteria.length) {
    prog.mastered = true;
  }

  const concise = words.length >= 8 && words.length <= 55;
  const ratio = prog.firstAttemptMarks / Math.max(1, prog.totalMarks);
  const ratingId = wasAlreadyMastered
    ? 'good'
    : isFirst
      ? prog.firstAttemptMarks >= prog.totalMarks
        ? concise
          ? 'brilliant'
          : 'best'
        : ratio >= 0.75
          ? 'excellent'
          : ratio >= 0.5
            ? 'good'
            : prog.firstAttemptMarks > 0
              ? 'inaccuracy'
              : 'mistake'
      : newlyCleared.length >= 2
        ? 'great'
        : newlyCleared.length === 1
          ? 'good'
          : 'inaccuracy';

  const remaining = Math.max(0, q.criteria.length - prog.clearedIndices.length);
  const markRatio =
    prog.totalMarks > 0 && prog.firstAttemptMarks > 0
      ? Math.min(1, prog.firstAttemptMarks / prog.totalMarks)
      : 0;
  const gemsAwarded =
    isFirst && prog.firstAttemptMarks > 0
      ? Math.round(Math.max(0, input.timerGemsAvailable) * markRatio)
      : 0;
  session.totalGemsEarned += gemsAwarded;
  session.totalXpEarned += prog.mastered ? 25 : 10;
  store.bootstrap.profile.gems += gemsAwarded;
  store.bootstrap.profile.xp += prog.mastered ? 25 : 10;
  writeBrowserStore(store);

  const evaluation: RatingEvaluation = {
    ratingId,
    marksAwarded: prog.firstAttemptMarks,
    marksTotal: prog.totalMarks,
    isFirstAttempt: isFirst,
    isPostMasteryFollowup: wasAlreadyMastered,
    concise: concise && prog.firstAttemptMarks >= prog.totalMarks && isFirst,
    rationale:
      remaining === 0
        ? 'All mark-scheme criteria explained clearly.'
        : `${remaining} remaining ${remaining === 1 ? 'criterion stays' : 'criteria stay'} hidden below until you explain them independently.`,
    criteria: redactBrowserCriteria(q.criteria, prog.clearedIndices),
  };

  session.messages.push({
    id: makeUuid(),
    sessionId: session.sessionId,
    conceptId: concept.id,
    channel: 'student',
    senderRole: 'user',
    content: input.userText.trim(),
    hasWhiteboard: Boolean(input.whiteboardPngBase64),
    whiteboardPreviewDataUrl: input.whiteboardPngBase64 ?? null,
    whiteboardStrokesJson: input.whiteboardPngBase64 ? (input.whiteboardStrokesJson ?? null) : null,
    chessRating: ratingId,
    marksAwarded: wasAlreadyMastered ? null : prog.firstAttemptMarks,
    marksTotal: wasAlreadyMastered ? null : prog.totalMarks,
    marksLabel: null,
    sourceLabel: null,
    evaluation,
    gemsAwarded,
    createdAt: new Date().toISOString(),
  });

  session.messages.push({
    id: makeUuid(),
    sessionId: session.sessionId,
    conceptId: concept.id,
    channel: 'student',
    senderRole: 'student',
    content:
      remaining === 0
        ? 'That clicks completely! Thanks for walking me through that — I am ready for the next step whenever you are.'
        : `That makes sense so far! I'm still missing ${remaining} key ${remaining === 1 ? 'piece' : 'pieces'} — what exact condition or causal link completes it?`,
    hasWhiteboard: false,
    whiteboardPreviewDataUrl: null,
    whiteboardStrokesJson: null,
    chessRating: null,
    marksAwarded: null,
    marksTotal: null,
    marksLabel: null,
    sourceLabel: null,
    evaluation: null,
    gemsAwarded: 0,
    createdAt: new Date().toISOString(),
  });

  sessions[session.sessionId] = session;
  writeBrowserSessions(sessions);
  return toBrowserSessionView(session);
}

export async function sendMentorMessage(input: {
  sessionId: string;
  conceptId: string;
  userText: string;
  whiteboardPngBase64?: string | null;
  whiteboardStrokesJson?: string | null;
}): Promise<LessonSessionView> {
  if (isTauriRuntime()) {
    return invoke<LessonSessionView>('send_mentor_message', {
      input: {
        sessionId: input.sessionId,
        conceptId: input.conceptId,
        userText: input.userText,
        whiteboardPngBase64: input.whiteboardPngBase64 ?? null,
        whiteboardStrokesJson: input.whiteboardStrokesJson ?? null,
      },
    });
  }

  const sessions = readBrowserSessions();
  const session = sessions[input.sessionId];
  if (!session) throw new Error('Session not found');

  session.messages.push({
    id: makeUuid(),
    sessionId: session.sessionId,
    conceptId: input.conceptId,
    channel: 'mentor',
    senderRole: 'user',
    content: input.userText.trim(),
    hasWhiteboard: Boolean(input.whiteboardPngBase64),
    whiteboardPreviewDataUrl: input.whiteboardPngBase64 ?? null,
    whiteboardStrokesJson: input.whiteboardPngBase64 ? (input.whiteboardStrokesJson ?? null) : null,
    chessRating: null,
    marksAwarded: null,
    marksTotal: null,
    marksLabel: null,
    sourceLabel: null,
    evaluation: null,
    gemsAwarded: 0,
    createdAt: new Date().toISOString(),
  });

  const priorMentorCount = session.messages.filter(
    (m) => m.conceptId === input.conceptId && m.channel === 'mentor' && m.senderRole === 'mentor',
  ).length;
  const lower = input.userText.toLowerCase();
  const prog = session.conceptsProgress[input.conceptId];
  const remainingCount = prog
    ? Math.max(1, prog.totalMarks - prog.clearedIndices.length)
    : 1;

  let mentorReply: string;
  if (lower.includes('whiteboard') || Boolean(input.whiteboardPngBase64)) {
    mentorReply =
      'I can see your board sketch. Now translate what you drew into one crisp causal statement: what condition links those elements together?';
  } else if (lower.includes('phase') || lower.includes('formula') || lower.includes('equation')) {
    mentorReply =
      'Think about the relationship between the two waves at the meeting point — when do they reinforce versus cancel? Put that exact relationship in your own words.';
  } else if (lower.includes('mark') || lower.includes('miss') || lower.includes('hint')) {
    mentorReply =
      priorMentorCount % 2 === 0
        ? `You still have ${remainingCount} unexplained checkpoint${remainingCount === 1 ? '' : 's'}. Ask yourself: what happens first, and what exact physical condition must be met for the outcome to hold?`
        : `Focus on the missing link between cause and effect (${remainingCount} checkpoint${remainingCount === 1 ? '' : 's'} left). Try walking through a concrete example step by step to Alex.`;
  } else {
    const rotatingHints = [
      'Try sketching the interacting parts on the whiteboard and trace what changes first — then state that exact condition in one clear sentence.',
      'Break it into two beats: first name the underlying mechanism, then specify the exact condition under which it occurs.',
      'Imagine Alex asks "why does that happen instead of the opposite?" — answering that contrast usually unlocks the missing checkpoint.',
    ];
    mentorReply = rotatingHints[priorMentorCount % rotatingHints.length];
  }

  session.messages.push({
    id: makeUuid(),
    sessionId: session.sessionId,
    conceptId: input.conceptId,
    channel: 'mentor',
    senderRole: 'mentor',
    content: mentorReply,
    hasWhiteboard: false,
    whiteboardPreviewDataUrl: null,
    whiteboardStrokesJson: null,
    chessRating: null,
    marksAwarded: null,
    marksTotal: null,
    marksLabel: null,
    sourceLabel: null,
    evaluation: null,
    gemsAwarded: 0,
    createdAt: new Date().toISOString(),
  });

  sessions[session.sessionId] = session;
  writeBrowserSessions(sessions);
  return toBrowserSessionView(session);
}

