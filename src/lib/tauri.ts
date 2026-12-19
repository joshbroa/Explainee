import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  AssetKind,
  BootstrapState,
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
  ImportArchiveResult,
  LessonRecord,
  TopicRecord,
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
        ttsProvider: 'web_speech',
        ttsVoiceId: 'default',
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

  // Browser preview fallback: download JSON manifest bundle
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

  // Browser preview fallback parses JSON preview exports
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
