import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ActiveTeachSnapshot,
  AssetKind,
  AvatarConfig,
  BootstrapState,
  ChestHistoryDto,
  CliToolStatus,
  ConceptRecord,
  ConsolidationItemView,
  ConsolidationMessage,
  ConsolidationQueueGroup,
  ConsolidationQueueItem,
  ConsolidationQueueView,
  ConsolidationSessionView,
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
  DesktopAppActionResult,
  DesktopAppIntegration,
  ExternalMcpStatus,
  ExternalMcpToolSummary,
  FsrsOutcome,
  GamificationStateDto,
  GeneratedLessonResult,
  GenerateLessonInput,
  GlobalSearchHit,
  ImportArchiveResult,
  InventoryBoostDto,
  KeySlotStatus,
  LessonRecord,
  LessonSessionView,
  LessonStep,
  LocalModelDiscovery,
  McpServerStatus,
  OpenChestRewardDto,
  PendingChestDto,
  PracticePaperReviewView,
  PracticePaperSessionView,
  PracticePoolFilter,
  PracticePoolSummary,
  ProfileStatsDto,
  ProviderHealth,
  QuestionBankItem,
  RatingEvaluation,
  RedactedCriterion,
  SessionMessageDto,
  ShopItemDto,
  StartPracticePaperInput,
  SubmitPracticePaperInput,
  SynthesizeTtsResult,
  TopicRecord,
  TranscribeSttResult,
  UpdateAiVoiceSettingsInput,
  UpdateConceptInput,
  UpdateCourseInput,
  UpdateExternalMcpConfigInput,
  UpdateLessonInput,
  UpdatePreferencesInput,
  UpdateTopicInput,
  VaultBackupResult,
  VaultRestoreResult,
  WeakSpotsReport,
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
    tags?: string[];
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
    tags: c.tags ?? [],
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
    const demoSlides =
      i === 0
        ? [
            {
              title: `How ${input.lessonTitle} Emerges Step by Step`,
              subtitle: 'Trace the causal chain from coherent input to sharp observable pattern.',
              keyTakeaway: `${input.lessonTitle} emerges when coherent contributions travel distinct paths and combine according to their exact phase alignment.`,
              visual: {
                kind: 'mechanism',
                caption: `Causal mechanism model — ${input.lessonTitle}`,
                nodes: [
                  {
                    id: 'n-source',
                    label: 'Coherent Input',
                    sublabel: 'Stage 01',
                    detail:
                      'Contributions begin with a fixed phase relationship so downstream path shifts stay measurable.',
                    x: 16,
                    y: 50,
                    tone: 'primary',
                  },
                  {
                    id: 'n-geom',
                    label: 'Geometry / Spacing',
                    sublabel: 'Stage 02',
                    detail:
                      'Physical spacing introduces a controlled path difference Δx between neighbouring elements.',
                    x: 40,
                    y: 28,
                    tone: 'accent',
                  },
                  {
                    id: 'n-phase',
                    label: 'Phase Alignment',
                    sublabel: 'Stage 03',
                    detail:
                      'Whole-cycle shifts align peaks constructively; half-cycle shifts cancel destructively.',
                    x: 63,
                    y: 68,
                    tone: 'caution',
                  },
                  {
                    id: 'n-out',
                    label: 'Sharp Maxima',
                    sublabel: 'Stage 04',
                    detail:
                      'Superposition across many elements concentrates intensity into crisp, measurable peaks.',
                    x: 85,
                    y: 46,
                    tone: 'positive',
                  },
                ],
                edges: [
                  { id: 'e1', from: 'n-source', to: 'n-geom', label: 'enters', animated: true },
                  { id: 'e2', from: 'n-geom', to: 'n-phase', label: 'path Δx', animated: true },
                  { id: 'e3', from: 'n-phase', to: 'n-out', label: 'superposes', animated: true },
                ],
              },
              beats: [
                {
                  id: 'b1',
                  label: 'Coherent input',
                  headline: 'Start with a stable coherent reference',
                  explanation:
                    'Every element begins in step so any later phase difference comes purely from geometry.',
                  narration: `Welcome to ${input.lessonTitle}. Notice first how the system begins with a coherent input establishing a stable reference.`,
                  highlightIds: ['n-source', 'e1'],
                  callout: 'Fixed initial phase',
                },
                {
                  id: 'b2',
                  label: 'Path difference',
                  headline: 'Geometry creates a predictable path shift',
                  explanation:
                    'Outgoing rays at angle θ travel slightly different distances depending on element spacing.',
                  narration:
                    'Next, the physical geometry introduces a controlled path difference between neighbouring rays.',
                  highlightIds: ['n-geom', 'e2'],
                  callout: 'Path shift Δx = d sin(θ)',
                },
                {
                  id: 'b3',
                  label: 'Phase condition',
                  headline: 'Whole-cycle alignment reinforces amplitude',
                  explanation:
                    'When Δx matches an exact integer number of wavelengths, waves arrive in phase and amplify.',
                  narration:
                    'When that path shift equals a whole number of wavelengths, contributions align in phase and reinforce strongly.',
                  highlightIds: ['n-phase', 'e3'],
                  callout: 'In phase → Reinforce',
                },
                {
                  id: 'b4',
                  label: 'Sharp output',
                  headline: 'Multi-element superposition sharpens every peak',
                  explanation:
                    'Even slight angular offsets cause rapid cancellation across many slits, leaving narrow bright bands.',
                  narration:
                    'Finally, superposition across the full array sharpens those maxima into crisp, measurable peaks.',
                  highlightIds: ['n-out'],
                  callout: 'Razor-sharp maxima',
                },
              ],
              checkpoint: {
                prompt:
                  'What happens when neighbouring contributions arrive half a wavelength out of phase?',
                options: [
                  'They reinforce into a taller bright maximum',
                  'They cancel destructively, producing a dark minimum',
                  'Their wavelength immediately doubles',
                  'The central peak shifts sideways',
                ],
                correctIndex: 1,
                explanation:
                  'A half-wavelength path difference aligns crests with troughs so their displacements sum to zero.',
              },
              deepDive: {
                intuition:
                  'Picture rows of musicians clapping in unison: exact timing builds a sharp pulse, while tiny offsets quickly wash it out.',
                pitfall:
                  'Never write "waves overlap and make bright spots" without naming the exact phase or path-difference condition.',
                workedExample: 'Δx = 1.0 λ → constructive peak; Δx = 0.5 λ → destructive zero.',
              },
              steps: [
                'Start with a coherent reference input.',
                'Geometry introduces a controlled path difference.',
                'Integer-wavelength path differences reinforce in phase.',
                'Multi-element superposition sharpens every peak.',
              ],
              diagramCaption: `Causal mechanism model — ${input.lessonTitle}`,
              narrationScript: `Let's explore ${input.lessonTitle} step by step from coherent input to sharp maxima.`,
              references: [
                {
                  kind: 'external_url',
                  label: 'OpenStax Reference Guide',
                  url: 'https://openstax.org/subjects/science',
                },
              ],
            },
            {
              title: 'Live Parameter Lab: Explore Fringe & Peak Spacing',
              subtitle: 'Drag the sliders below to observe how spacing d and wavelength λ reshape the pattern live.',
              keyTakeaway:
                'Reducing spacing d or increasing wavelength λ spreads peaks wider; raising sharpness N narrows each peak without moving it.',
              visual: {
                kind: 'interactive_graph',
                caption: 'Real-time intensity & screen fringe simulator',
                xLabel: 'Angle / Screen Coordinate (x)',
                yLabel: 'Normalized Intensity',
                xMin: -3,
                xMax: 3,
                yMin: 0,
                yMax: 1.15,
                showFringeStrip: true,
                params: [
                  { key: 'd', label: 'Spacing', symbol: 'd', unit: 'μm', min: 0.6, max: 2.4, step: 0.1, defaultValue: 1.2 },
                  { key: 'lam', label: 'Wavelength', symbol: 'λ', unit: 'μm', min: 0.4, max: 1.4, step: 0.05, defaultValue: 0.65 },
                  { key: 'sharp', label: 'Sharpness', symbol: 'N', unit: '', min: 1, max: 5, step: 1, defaultValue: 2 },
                ],
                curves: [
                  {
                    id: 'c-int',
                    label: 'Superposed Intensity',
                    expression: 'pow(cos(pi * d * x / lam), 2 * sharp) * exp(-0.14 * x * x)',
                    tone: 'primary',
                  },
                  {
                    id: 'c-env',
                    label: 'Diffraction Envelope',
                    expression: 'exp(-0.14 * x * x)',
                    tone: 'accent',
                    dashed: true,
                  },
                ],
                markers: [
                  { id: 'm0', xExpr: '0', label: 'n = 0 Central' },
                  { id: 'm1', xExpr: 'lam / d', label: 'n = 1 Peak' },
                  { id: 'm2', xExpr: '2 * lam / d', label: 'n = 2 Peak' },
                ],
                readoutLabel: '1st Peak Ratio (λ/d)',
                readoutFormula: 'lam / d',
                readoutUnit: 'rad',
              },
              beats: [
                {
                  id: 'lab-1',
                  label: 'Central maximum',
                  headline: 'The central peak stays locked at x = 0',
                  explanation:
                    'At the centre, path difference is zero for every wavelength and spacing, so n = 0 never shifts.',
                  narration:
                    'In this live lab, notice the bright central peak at zero flanked symmetrically by the first and second order maxima.',
                  highlightIds: ['m0', 'c-int'],
                  paramPreset: { d: 1.2, lam: 0.65, sharp: 2 },
                  callout: 'n = 0 stays fixed at centre',
                },
                {
                  id: 'lab-2',
                  label: 'Smaller spacing d',
                  headline: 'Shrinking d pushes peaks wider apart',
                  explanation:
                    'Watch n = 1 and n = 2 slide outward as d decreases: a steeper angle is required to accumulate one full wavelength.',
                  narration:
                    'Watch the markers slide outward when spacing d drops — finer spacing always spreads the maxima wider.',
                  highlightIds: ['m1', 'm2'],
                  paramPreset: { d: 0.8, lam: 0.65, sharp: 2 },
                  callout: 'Smaller d → wider spread',
                },
                {
                  id: 'lab-3',
                  label: 'Higher sharpness N',
                  headline: 'More slits sharpen peaks without moving them',
                  explanation:
                    'Raising N crushes intermediate intensity while keeping exact peak locations pinned at λ/d.',
                  narration:
                    'Increasing sharpness N narrows every bright fringe dramatically while leaving peak positions untouched. Try dragging the sliders yourself!',
                  highlightIds: ['c-int', 'c-env'],
                  paramPreset: { d: 1.2, lam: 0.9, sharp: 4 },
                  callout: 'Drag sliders to test extremes',
                },
              ],
              checkpoint: {
                prompt:
                  'If you increase wavelength λ while holding spacing d fixed, how do the n = 1 and n = 2 maxima move?',
                options: [
                  'They pull closer to the central maximum',
                  'They spread farther away from the central maximum',
                  'Only the n = 0 central peak shifts sideways',
                  'Peak positions remain completely unchanged',
                ],
                correctIndex: 1,
                explanation:
                  'Peak positions scale with λ / d, so a longer wavelength pushes every non-zero order outward.',
              },
              deepDive: {
                intuition:
                  'Try moving λ and d in opposite directions — both increase the ratio λ/d and widen the fringe spacing.',
                pitfall:
                  'Remember that the central n = 0 maximum never shifts with λ because Δx = 0 at θ = 0.',
              },
              steps: [
                'Central maximum stays fixed at x = 0.',
                'Shrinking spacing d spreads non-zero peaks wider.',
                'Raising N sharpens peaks without moving their positions.',
              ],
              diagramCaption: 'Real-time intensity & screen fringe simulator',
              narrationScript:
                'Explore live how spacing, wavelength, and slit count transform the observed pattern.',
              references: [
                {
                  kind: 'external_url',
                  label: 'OpenStax Wave Optics',
                  url: 'https://openstax.org/subjects/science',
                },
              ],
            },
          ]
        : i === 1
          ? [
              {
                title: 'Formula Anatomy: Every Symbol Has a Physical Role',
                subtitle: 'Click any symbol to inspect its unit, physical meaning, and scaling effect.',
                keyTakeaway:
                  'Reading d·sin(θ) = n·λ as "geometric path difference equals integer wave cycles" makes scaling predictions effortless.',
                visual: {
                  kind: 'equation_walkthrough',
                  caption: 'Interactive formula breakdown',
                  formulaDisplay: 'd · sin(θ) = n · λ',
                  terms: [
                    {
                      id: 't-d',
                      symbol: 'd',
                      name: 'Slit Spacing',
                      unit: 'm',
                      role: 'Distance between adjacent slits (d = 1 / N from lines per metre).',
                      increaseEffect: 'Larger d packs maxima closer together at smaller angles.',
                      tone: 'primary',
                    },
                    {
                      id: 't-th',
                      symbol: 'sin(θ)',
                      name: 'Angular Projection',
                      unit: 'ratio',
                      role: 'Projects spacing d onto the outgoing ray to yield path difference Δx.',
                      increaseEffect: 'Bounded by sin(θ) ≤ 1, capping the maximum observable order.',
                      tone: 'accent',
                    },
                    {
                      id: 't-n',
                      symbol: 'n',
                      name: 'Order Integer',
                      unit: '0, 1, 2…',
                      role: 'Exact whole number of wavelengths separating adjacent rays.',
                      increaseEffect: 'Must be an integer; highest order is floor(d / λ).',
                      tone: 'positive',
                    },
                    {
                      id: 't-lam',
                      symbol: 'λ',
                      name: 'Wavelength',
                      unit: 'm',
                      role: 'Spatial period of one complete oscillation.',
                      increaseEffect: 'Longer λ pushes each non-zero order to wider angles.',
                      tone: 'caution',
                    },
                  ],
                  workedSubstitution: 'd = 2.0×10⁻⁶ m, λ = 5.0×10⁻⁷ m → n_max = floor(d / λ) = 4',
                },
                beats: [
                  {
                    id: 'eq1',
                    label: 'Geometric path',
                    headline: 'd · sin(θ) measures exact path difference',
                    explanation:
                      'The left-hand side captures purely how much farther one ray travels than its neighbour.',
                    narration:
                      'Read the left-hand side as physical geometry: d times sine theta is the extra path length between adjacent rays.',
                    highlightIds: ['t-d', 't-th'],
                    callout: 'LHS = physical path shift',
                  },
                  {
                    id: 'eq2',
                    label: 'Integer cycles',
                    headline: 'n · λ enforces constructive alignment',
                    explanation:
                      'Maxima form only when path difference matches an exact integer multiple of wavelength.',
                    narration:
                      'The right-hand side enforces whole-cycle alignment so every ray reinforces in phase.',
                    highlightIds: ['t-n', 't-lam'],
                    callout: 'RHS = integer wavelengths',
                  },
                  {
                    id: 'eq3',
                    label: 'Order ceiling',
                    headline: 'sin(θ) ≤ 1 gives n_max = floor(d / λ)',
                    explanation:
                      'Never round up: if d / λ = 3.9, n = 4 would require sin(θ) > 1 which is impossible.',
                    narration:
                      'Because sine theta cannot exceed one, dividing d by lambda and rounding down gives the highest possible order.',
                    highlightIds: ['t-th', 't-n'],
                    callout: 'Always round down n_max',
                  },
                ],
                checkpoint: {
                  prompt: 'If d / λ = 3.9, what is the maximum observable order n on one side?',
                  options: ['4', '3', '3.9', '7'],
                  correctIndex: 1,
                  explanation: 'At n = 4, sin(θ) would exceed 1, so you must always round down to n = 3.',
                },
                deepDive: {
                  intuition: 'Equations are physical balance statements — read what each side represents physically.',
                  pitfall: 'Always convert lines/mm into metres via d = 1 / (lines_per_mm × 1000).',
                },
                steps: [
                  'Read d·sin(θ) as geometric path difference.',
                  'Read n·λ as whole-cycle phase alignment.',
                  'Use sin(θ) ≤ 1 and round down for n_max.',
                ],
                diagramCaption: 'Interactive formula breakdown',
                narrationScript: 'Connect each symbol in the equation directly to its physical meaning and scaling effect.',
                references: [
                  {
                    kind: 'external_url',
                    label: 'OpenStax Reference Guide',
                    url: 'https://openstax.org/subjects/science',
                  },
                ],
              },
            ]
          : [
              {
                title: `${title} — Diagnostic Reasoning Sequence`,
                subtitle: 'Apply a crisp 4-step protocol to unfamiliar exam scenarios.',
                keyTakeaway:
                  'Pin conserved quantities first, translate wording accurately into parameter shifts, and verify boundary cases.',
                visual: {
                  kind: 'timeline_sequence',
                  caption: `4-stage diagnostic workflow for ${title}`,
                  stages: [
                    {
                      id: 's1',
                      stepLabel: 'STEP 01',
                      title: 'Pin the Invariant',
                      summary: 'State which variable stays strictly constant in the modified setup.',
                      stateBadge: 'Conserved',
                      tone: 'primary',
                    },
                    {
                      id: 's2',
                      stepLabel: 'STEP 02',
                      title: 'Isolate Change',
                      summary: 'Translate text wording into the exact directional change of the input parameter.',
                      stateBadge: 'Perturbed',
                      tone: 'accent',
                    },
                    {
                      id: 's3',
                      stepLabel: 'STEP 03',
                      title: 'Trace Outcome',
                      summary: 'Link the change through the governing principle to predict the observable shift.',
                      stateBadge: 'Mechanism',
                      tone: 'caution',
                    },
                    {
                      id: 's4',
                      stepLabel: 'STEP 04',
                      title: 'Verify Limit',
                      summary: 'Double-check central order invariance and physical bounds before concluding.',
                      stateBadge: 'Verified',
                      tone: 'positive',
                    },
                  ],
                  conservedNote:
                    'Total wave energy is conserved and redistributed; central n = 0 position stays fixed.',
                },
                beats: [
                  {
                    id: 'ts1',
                    label: 'Lock invariant',
                    headline: 'Identify what stays constant first',
                    explanation: 'Separating conserved quantities from changing variables eliminates confusion.',
                    narration: `To master ${title}, always start by pinning down what stays constant in the scenario.`,
                    highlightIds: ['s1'],
                    callout: 'Constant first',
                  },
                  {
                    id: 'ts2',
                    label: 'Trace change',
                    headline: 'Translate scenario wording into exact parameters',
                    explanation: 'Watch out for inverse phrasing like "more lines per mm" meaning smaller d.',
                    narration: 'Next, translate the scenario wording carefully into the exact parameter change.',
                    highlightIds: ['s2', 's3'],
                    callout: 'Check inverse wording',
                  },
                  {
                    id: 'ts3',
                    label: 'Verify bounds',
                    headline: 'Confirm edge cases and state concisely',
                    explanation: 'Verify limits and deliver a tight, mark-dense explanation with zero filler.',
                    narration: 'Finally, verify boundary limits so your explanation earns full marks cleanly.',
                    highlightIds: ['s4'],
                    callout: 'Ready to teach',
                  },
                ],
                deepDive: {
                  intuition: 'Constant → Changed → Consequence is the fastest path to a full-mark explanation.',
                  pitfall: 'Do not confuse lines per millimetre (N) with slit separation (d = 1/N).',
                },
                steps: [
                  'Pin the conserved quantity first.',
                  'Translate wording into exact parameter shifts.',
                  'Verify boundary limits and explain concisely.',
                ],
                diagramCaption: `4-stage diagnostic workflow for ${title}`,
                narrationScript: `Follow a crisp 4-stage reasoning sequence to handle exam twists in ${title}.`,
                references: [
                  {
                    kind: 'external_url',
                    label: 'OpenStax Reference Guide',
                    url: 'https://openstax.org/subjects/science',
                  },
                ],
              },
            ];

    const c = await createConcept({
      lessonId: lesson.id,
      title,
      teachingGoal:
        'Explain the core mechanism concisely without jargon or relying on memorized formulas.',
      slideDeckJson: JSON.stringify(demoSlides),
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

export async function warmUpNativeTts(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string>('warm_up_native_tts');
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
    store.bootstrap.profile.streakCount += 1;
    store.bootstrap.profile.gems += 20;
    const g = readBrowserGamification();
    g.bestStreak = Math.max(g.bestStreak, store.bootstrap.profile.streakCount);
    if (!g.pendingChests.some((c) => c.chestSource === 'daily_streak')) {
      g.pendingChests.unshift({
        id: makeUuid(),
        chestSource: 'daily_streak',
        label: `Day ${store.bootstrap.profile.streakCount} Daily Chest`,
        milestoneLevel: null,
        createdAt: new Date().toISOString(),
      });
    }
    writeBrowserGamification(g);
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
  if (!input.userText.trim() && !input.whiteboardPngBase64) {
    throw new Error('Message cannot be empty — type a question or share your whiteboard.');
  }
  const store = readBrowserStore();
  const concept = store.concepts.find((c) => c.id === input.conceptId);
  if (!concept) throw new Error('Concept not found');
  const q = parseBrowserQuestion(concept);
  ensureBrowserTeachSeeded(session, concept);

  const prog = session.conceptsProgress[concept.id];
  const isFirst = !prog.firstAttemptDone;
  const wasAlreadyMastered = prog.mastered;
  const hasWhiteboard = Boolean(input.whiteboardPngBase64);
  const words = input.userText.trim().split(/\s+/).filter(Boolean);
  const lower = input.userText.toLowerCase();

  if (words.length === 0 && !hasWhiteboard) {
    throw new Error('Reply cannot be empty — type an explanation or draw on the whiteboard.');
  }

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
  if (newlyCleared.length === 0 && (words.length >= 8 || hasWhiteboard)) {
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
  if (!input.userText.trim() && !input.whiteboardPngBase64) {
    throw new Error('Message cannot be empty — type a question or share your whiteboard.');
  }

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

// ============================================================================
// MILESTONE 5 — CONSOLIDATION (FSRS SPACED REPETITION & ACTIVE RECALL ARENA)
// ============================================================================

interface BrowserFsrsEntry {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: string;
  dueAt: string;
  lastReviewedAt: string | null;
}

interface BrowserConsolidationItem {
  conceptId: string;
  conceptTitle: string;
  courseTitle: string;
  topicTitle: string | null;
  lessonTitle: string;
  teachingGoal: string;
  questionPrompt: string;
  marks: number;
  sourceLabel: string;
  criteria: string[];
  clearedIndices: number[];
  firstAttemptDone: boolean;
  firstAttemptMarks: number;
  mastered: boolean;
  timerStage: 'S1' | 'S2' | 'S3' | 'INF';
  timerSecondsLeft: number | null;
  fsrsOutcome: FsrsOutcome | null;
}

interface BrowserConsolidationSession {
  sessionId: string;
  status: 'active' | 'completed' | 'cancelled';
  currentItemIndex: number;
  items: BrowserConsolidationItem[];
  messages: ConsolidationMessage[];
  totalGemsEarned: number;
  totalXpEarned: number;
}

const BROWSER_FSRS_KEY = 'explainee_browser_fsrs_v1';
const BROWSER_CONSOLIDATION_KEY = 'explainee_browser_consolidation_v1';

function readBrowserFsrs(): Record<string, BrowserFsrsEntry> {
  try {
    const raw = window.localStorage.getItem(BROWSER_FSRS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, BrowserFsrsEntry>) : {};
  } catch {
    return {};
  }
}

function writeBrowserFsrs(map: Record<string, BrowserFsrsEntry>): void {
  try {
    window.localStorage.setItem(BROWSER_FSRS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function readBrowserConsolidation(): BrowserConsolidationSession | null {
  try {
    const raw = window.localStorage.getItem(BROWSER_CONSOLIDATION_KEY);
    return raw ? (JSON.parse(raw) as BrowserConsolidationSession) : null;
  } catch {
    return null;
  }
}

function writeBrowserConsolidation(s: BrowserConsolidationSession | null): void {
  try {
    if (!s) window.localStorage.removeItem(BROWSER_CONSOLIDATION_KEY);
    else window.localStorage.setItem(BROWSER_CONSOLIDATION_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

function toBrowserConsolidationView(
  s: BrowserConsolidationSession,
): ConsolidationSessionView {
  const items: ConsolidationItemView[] = s.items.map((it) => ({
    conceptId: it.conceptId,
    conceptTitle: it.conceptTitle,
    courseTitle: it.courseTitle,
    topicTitle: it.topicTitle,
    lessonTitle: it.lessonTitle,
    teachingGoal: it.teachingGoal,
    marksAwarded: it.firstAttemptMarks,
    marksTotal: it.marks,
    sourceLabel: it.sourceLabel,
    firstAttemptDone: it.firstAttemptDone,
    mastered: it.mastered,
    timerStage: it.timerStage,
    timerSecondsLeft: it.timerSecondsLeft,
    criteria: redactBrowserCriteria(it.criteria, it.clearedIndices),
    fsrsOutcome: it.fsrsOutcome,
  }));
  const safeIdx = Math.min(s.currentItemIndex, Math.max(0, items.length - 1));
  return {
    sessionId: s.sessionId,
    status: s.status,
    currentItemIndex: safeIdx,
    totalItems: items.length,
    items,
    activeItem: items[safeIdx] ?? null,
    messages: s.messages,
    totalGemsEarned: s.totalGemsEarned,
    totalXpEarned: s.totalXpEarned,
  };
}

export async function getConsolidationQueue(): Promise<ConsolidationQueueView> {
  if (isTauriRuntime()) {
    return invoke<ConsolidationQueueView>('get_consolidation_queue');
  }

  const store = readBrowserStore();
  const fsrsMap = readBrowserFsrs();
  const now = Date.now();

  // Seed browser concepts into FSRS map so preview always has rich spaced-repetition items
  let mutated = false;
  store.concepts.forEach((c, idx) => {
    if (!fsrsMap[c.id]) {
      const offsetHours = idx < 2 ? -2 : idx * 3;
      fsrsMap[c.id] = {
        stability: idx < 2 ? 1.8 : 4.5 + idx,
        difficulty: 5.2,
        reps: idx + 1,
        lapses: idx === 1 ? 1 : 0,
        state: 'review',
        dueAt: new Date(now + offsetHours * 3600_000).toISOString(),
        lastReviewedAt: new Date(now - (idx + 1) * 24 * 3600_000).toISOString(),
      };
      mutated = true;
    }
  });
  if (mutated) writeBrowserFsrs(fsrsMap);

  const groupMap = new Map<string, ConsolidationQueueGroup>();
  let dueCount = 0;

  store.concepts.forEach((c) => {
    const entry = fsrsMap[c.id];
    if (!entry) return;
    const lesson = store.lessons.find((l) => l.id === c.lessonId);
    if (!lesson) return;
    const course = store.courses.find((cr) => cr.id === lesson.courseId);
    if (!course) return;
    const topic = lesson.topicId
      ? store.topics.find((t) => t.id === lesson.topicId) ?? null
      : null;

    const dueMs = new Date(entry.dueAt).getTime();
    const isDue = dueMs <= now;
    if (isDue) dueCount += 1;
    const diffHours = Math.max(0, (dueMs - now) / 3600_000);
    const dueLabel = isDue
      ? 'Due now'
      : diffHours < 24
        ? `In ${Math.max(1, Math.round(diffHours))}h`
        : diffHours < 48
          ? 'Tomorrow'
          : `In ${Math.round(diffHours / 24)}d`;

    const elapsedDays = entry.lastReviewedAt
      ? Math.max(0, (now - new Date(entry.lastReviewedAt).getTime()) / 86_400_000)
      : 0;
    const r = Math.pow(1 + (elapsedDays / Math.max(0.2, entry.stability)) * (19 / 81), -0.5);
    const retrievabilityPct = Math.round(Math.max(0, Math.min(1, r)) * 100);

    const groupKey = `${course.id}::${topic?.id ?? lesson.id}`;
    const label = topic ? `${course.title} · ${topic.title}` : `${course.title} · ${lesson.title}`;
    const item: ConsolidationQueueItem = {
      conceptId: c.id,
      conceptTitle: c.title,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      courseId: course.id,
      courseTitle: course.title,
      topicTitle: topic?.title ?? null,
      isDue,
      dueLabel,
      dueAt: entry.dueAt,
      retrievabilityPct,
      stabilityDays: Math.round(entry.stability * 10) / 10,
      difficulty: Math.round(entry.difficulty * 10) / 10,
      reps: entry.reps,
      lapses: entry.lapses,
      state: entry.state,
      lastReviewedAt: entry.lastReviewedAt,
    };

    const grp = groupMap.get(groupKey) ?? {
      groupKey,
      label,
      courseTitle: course.title,
      topicTitle: topic?.title ?? null,
      dueCount: 0,
      items: [],
    };
    if (isDue) grp.dueCount += 1;
    grp.items.push(item);
    groupMap.set(groupKey, grp);
  });

  const groups = Array.from(groupMap.values());
  const totalTracked = groups.reduce((acc, g) => acc + g.items.length, 0);
  const active = readBrowserConsolidation();
  const activeSession =
    active && active.status === 'active' ? toBrowserConsolidationView(active) : null;

  store.bootstrap.counts.dueReviewsCount = dueCount;
  writeBrowserStore(store);

  return {
    dueCount,
    totalTracked,
    potentialSprintGems: Math.max(1, Math.min(5, dueCount || totalTracked)) * 30,
    groups,
    activeSession,
  };
}

export async function startConsolidationSession(input: {
  conceptIds?: string[] | null;
  maxItems?: number;
  includeUpcomingIfNoneDue?: boolean;
}): Promise<ConsolidationSessionView> {
  if (isTauriRuntime()) {
    return invoke<ConsolidationSessionView>('start_consolidation_session', {
      input: {
        conceptIds: input.conceptIds ?? null,
        maxItems: input.maxItems ?? 5,
        includeUpcomingIfNoneDue: input.includeUpcomingIfNoneDue ?? true,
      },
    });
  }

  const queue = await getConsolidationQueue();
  const store = readBrowserStore();
  const all = queue.groups.flatMap((g) => g.items);
  const maxItems = input.maxItems ?? 5;
  const chosen = input.conceptIds?.length
    ? all.filter((i) => input.conceptIds!.includes(i.conceptId)).slice(0, maxItems)
    : (all.filter((i) => i.isDue).length > 0 ? all.filter((i) => i.isDue) : all).slice(
        0,
        maxItems,
      );

  if (chosen.length === 0) {
    throw new Error('No concepts available to consolidate yet.');
  }

  const items: BrowserConsolidationItem[] = chosen.map((meta) => {
    const rec = store.concepts.find((c) => c.id === meta.conceptId);
    const q = rec
      ? parseBrowserQuestion(rec)
      : {
          prompt: `Explain '${meta.conceptTitle}' clearly from memory.`,
          marks: 3,
          sourceLabel: `${meta.conceptTitle} · Recall`,
          criteria: [
            `States the core mechanism of ${meta.conceptTitle}`,
            'Explains the causal relationship cleanly',
            'Gives the exact required condition',
          ],
        };
    return {
      conceptId: meta.conceptId,
      conceptTitle: meta.conceptTitle,
      courseTitle: meta.courseTitle,
      topicTitle: meta.topicTitle,
      lessonTitle: meta.lessonTitle,
      teachingGoal: rec?.teachingGoal || `Recall '${meta.conceptTitle}' concisely.`,
      questionPrompt: frameBrowserStudentQuestion(q.prompt, meta.conceptId),
      marks: Math.max(1, q.marks, q.criteria.length),
      sourceLabel: q.sourceLabel || `${meta.conceptTitle} · Recall`,
      criteria: q.criteria,
      clearedIndices: [],
      firstAttemptDone: false,
      firstAttemptMarks: 0,
      mastered: false,
      timerStage: 'S1',
      timerSecondsLeft: 120,
      fsrsOutcome: null,
    };
  });

  const first = items[0];
  const session: BrowserConsolidationSession = {
    sessionId: makeUuid(),
    status: 'active',
    currentItemIndex: 0,
    items,
    messages: [
      {
        id: makeUuid(),
        itemIndex: 0,
        conceptId: first.conceptId,
        channel: 'student',
        senderRole: 'student',
        content: first.questionPrompt,
        hasWhiteboard: false,
        whiteboardPreviewDataUrl: null,
        whiteboardStrokesJson: null,
        chessRating: null,
        marksAwarded: null,
        marksTotal: first.marks,
        marksLabel: `${first.marks} marks`,
        sourceLabel: first.sourceLabel,
        evaluation: null,
        fsrsOutcome: null,
        gemsAwarded: 0,
        createdAt: new Date().toISOString(),
      },
      {
        id: makeUuid(),
        itemIndex: 0,
        conceptId: first.conceptId,
        channel: 'mentor',
        senderRole: 'mentor',
        content: `Active recall for '${first.conceptTitle}'. Try answering from memory first — message or speak to me anytime if you need a Socratic nudge without spoiling the mark scheme.`,
        hasWhiteboard: false,
        whiteboardPreviewDataUrl: null,
        whiteboardStrokesJson: null,
        chessRating: null,
        marksAwarded: null,
        marksTotal: null,
        marksLabel: null,
        sourceLabel: null,
        evaluation: null,
        fsrsOutcome: null,
        gemsAwarded: 0,
        createdAt: new Date().toISOString(),
      },
    ],
    totalGemsEarned: 0,
    totalXpEarned: 0,
  };
  writeBrowserConsolidation(session);
  return toBrowserConsolidationView(session);
}

export async function submitConsolidationAnswer(input: {
  sessionId: string;
  userText: string;
  whiteboardPngBase64?: string | null;
  whiteboardStrokesJson?: string | null;
  timerGemsAvailable: number;
}): Promise<ConsolidationSessionView> {
  if (isTauriRuntime()) {
    return invoke<ConsolidationSessionView>('submit_consolidation_answer', {
      input: {
        sessionId: input.sessionId,
        userText: input.userText,
        whiteboardPngBase64: input.whiteboardPngBase64 ?? null,
        whiteboardStrokesJson: input.whiteboardStrokesJson ?? null,
        timerGemsAvailable: input.timerGemsAvailable,
      },
    });
  }

  const session = readBrowserConsolidation();
  if (!session || session.sessionId !== input.sessionId) {
    throw new Error('Consolidation session not found');
  }
  if (!input.userText.trim() && !input.whiteboardPngBase64) {
    throw new Error('Message cannot be empty — type a question or share your whiteboard.');
  }
  const item = session.items[session.currentItemIndex];
  const isFirst = !item.firstAttemptDone;
  const wasMastered = item.mastered;
  const hasWhiteboard = Boolean(input.whiteboardPngBase64);
  const words = input.userText.trim().split(/\s+/).filter(Boolean);
  const lower = input.userText.toLowerCase();

  if (words.length === 0 && !hasWhiteboard) {
    throw new Error('Answer cannot be empty — type an explanation or draw on the whiteboard.');
  }

  const newlyCleared: number[] = [];
  item.criteria.forEach((crit, idx) => {
    if (item.clearedIndices.includes(idx)) return;
    const kws = crit
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
    if (kws.some((kw) => lower.includes(kw)) || (words.length >= 16 && idx === item.clearedIndices.length)) {
      newlyCleared.push(idx);
    }
  });
  if (newlyCleared.length === 0 && (words.length >= 8 || hasWhiteboard)) {
    const nextIdx = item.criteria.findIndex((_, i) => !item.clearedIndices.includes(i));
    if (nextIdx >= 0) newlyCleared.push(nextIdx);
  }

  item.clearedIndices = Array.from(new Set([...item.clearedIndices, ...newlyCleared])).sort(
    (a, b) => a - b,
  );
  if (isFirst) {
    item.firstAttemptDone = true;
    item.firstAttemptMarks = Math.min(item.marks, item.clearedIndices.length);
  }
  if (item.clearedIndices.length >= item.criteria.length) {
    item.mastered = true;
  }

  const concise = words.length >= 8 && words.length <= 55;
  const ratio = item.firstAttemptMarks / Math.max(1, item.marks);
  const ratingId = wasMastered
    ? 'good'
    : isFirst
      ? item.firstAttemptMarks >= item.marks
        ? concise
          ? 'brilliant'
          : 'best'
        : ratio >= 0.75
          ? 'excellent'
          : ratio >= 0.5
            ? 'good'
            : item.firstAttemptMarks > 0
              ? 'inaccuracy'
              : 'mistake'
      : newlyCleared.length > 0
        ? 'good'
        : 'inaccuracy';

  const fsrsLabel =
    item.firstAttemptMarks <= 0
      ? 'Again'
      : ratio < 0.5
        ? 'Hard'
        : item.firstAttemptMarks >= item.marks && concise
          ? 'Easy'
          : 'Good';
  const nextDays =
    fsrsLabel === 'Again' ? 0.01 : fsrsLabel === 'Hard' ? 1 : fsrsLabel === 'Good' ? 4 : 9;
  const fsrsOutcome: FsrsOutcome = {
    rating: fsrsLabel,
    nextIntervalDays: nextDays,
    nextIntervalLabel:
      fsrsLabel === 'Again' ? 'In 15m' : nextDays === 1 ? 'Tomorrow' : `In ${nextDays}d`,
    nextDueAt: new Date(Date.now() + nextDays * 86_400_000).toISOString(),
    stability: Math.round((nextDays * 1.1 + 1.2) * 10) / 10,
    difficulty: 4.8,
    retrievabilityPct: 100,
  };
  if (isFirst) {
    item.fsrsOutcome = fsrsOutcome;
    const fsrsMap = readBrowserFsrs();
    const prev = fsrsMap[item.conceptId];
    fsrsMap[item.conceptId] = {
      stability: fsrsOutcome.stability,
      difficulty: fsrsOutcome.difficulty,
      reps: (prev?.reps ?? 0) + 1,
      lapses: (prev?.lapses ?? 0) + (fsrsLabel === 'Again' ? 1 : 0),
      state: fsrsLabel === 'Again' ? 'relearning' : 'review',
      dueAt: fsrsOutcome.nextDueAt,
      lastReviewedAt: new Date().toISOString(),
    };
    writeBrowserFsrs(fsrsMap);
  }

  const gemsAwarded =
    isFirst && item.firstAttemptMarks > 0
      ? Math.round(Math.max(0, input.timerGemsAvailable) * ratio)
      : 0;
  const xpAwarded = item.mastered ? 20 : item.firstAttemptMarks > 0 ? 10 : 0;
  session.totalGemsEarned += gemsAwarded;
  session.totalXpEarned += xpAwarded;
  const store = readBrowserStore();
  store.bootstrap.profile.gems += gemsAwarded;
  store.bootstrap.profile.xp += xpAwarded;
  writeBrowserStore(store);

  const remaining = Math.max(0, item.criteria.length - item.clearedIndices.length);
  const evaluation: RatingEvaluation = {
    ratingId,
    marksAwarded: item.firstAttemptMarks,
    marksTotal: item.marks,
    isFirstAttempt: isFirst,
    isPostMasteryFollowup: wasMastered,
    concise: concise && item.firstAttemptMarks >= item.marks && isFirst,
    rationale:
      remaining === 0
        ? 'All active-recall mark-scheme points explained cleanly.'
        : `${remaining} remaining ${remaining === 1 ? 'criterion stays' : 'criteria stay'} hidden until explained.`,
    criteria: redactBrowserCriteria(item.criteria, item.clearedIndices),
  };

  session.messages.push({
    id: makeUuid(),
    itemIndex: session.currentItemIndex,
    conceptId: item.conceptId,
    channel: 'student',
    senderRole: 'user',
    content: input.userText.trim(),
    hasWhiteboard: Boolean(input.whiteboardPngBase64),
    whiteboardPreviewDataUrl: input.whiteboardPngBase64 ?? null,
    whiteboardStrokesJson: input.whiteboardPngBase64 ? (input.whiteboardStrokesJson ?? null) : null,
    chessRating: ratingId,
    marksAwarded: wasMastered ? null : item.firstAttemptMarks,
    marksTotal: wasMastered ? null : item.marks,
    marksLabel: null,
    sourceLabel: null,
    evaluation,
    fsrsOutcome: isFirst ? fsrsOutcome : null,
    gemsAwarded,
    createdAt: new Date().toISOString(),
  });

  session.messages.push({
    id: makeUuid(),
    itemIndex: session.currentItemIndex,
    conceptId: item.conceptId,
    channel: 'student',
    senderRole: 'student',
    content:
      remaining === 0
        ? `Ooh, that totally clicks now on '${item.conceptTitle}'! Thanks for walking me through it — let me know when you're ready for the next one.`
        : `That helps a bit, though I'm still hazy on ${remaining === 1 ? 'one last step' : 'a couple of steps'} — could you talk me through the link a little more clearly?`,
    hasWhiteboard: false,
    whiteboardPreviewDataUrl: null,
    whiteboardStrokesJson: null,
    chessRating: null,
    marksAwarded: null,
    marksTotal: null,
    marksLabel: null,
    sourceLabel: null,
    evaluation: null,
    fsrsOutcome: null,
    gemsAwarded: 0,
    createdAt: new Date().toISOString(),
  });

  writeBrowserConsolidation(session);
  return toBrowserConsolidationView(session);
}

export async function sendConsolidationMentorMessage(input: {
  sessionId: string;
  userText: string;
  whiteboardPngBase64?: string | null;
  whiteboardStrokesJson?: string | null;
}): Promise<ConsolidationSessionView> {
  if (isTauriRuntime()) {
    return invoke<ConsolidationSessionView>('send_consolidation_mentor_message', {
      input: {
        sessionId: input.sessionId,
        userText: input.userText,
        whiteboardPngBase64: input.whiteboardPngBase64 ?? null,
        whiteboardStrokesJson: input.whiteboardStrokesJson ?? null,
      },
    });
  }

  const session = readBrowserConsolidation();
  if (!session || session.sessionId !== input.sessionId) {
    throw new Error('Consolidation session not found');
  }
  if (!input.userText.trim() && !input.whiteboardPngBase64) {
    throw new Error('Message cannot be empty — type a question or share your whiteboard.');
  }
  const item = session.items[session.currentItemIndex];
  const remaining = Math.max(0, item.criteria.length - item.clearedIndices.length);
  const mentorTurns = session.messages.filter(
    (m) => m.itemIndex === session.currentItemIndex && m.channel === 'mentor' && m.senderRole === 'user',
  ).length;

  session.messages.push({
    id: makeUuid(),
    itemIndex: session.currentItemIndex,
    conceptId: item.conceptId,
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
    fsrsOutcome: null,
    gemsAwarded: 0,
    createdAt: new Date().toISOString(),
  });

  const hints = [
    `Start by listing the key physical quantities in '${item.conceptTitle}' and how they depend on one another — then explain that link concisely to your student.`,
    `Try sketching the setup on the whiteboard and stating what exact condition produces the observed outcome. (${remaining} ${remaining === 1 ? 'point' : 'points'} still left.)`,
    `Check the units and sign convention of the quantities involved in '${item.conceptTitle}', then combine them step by step.`,
  ];

  session.messages.push({
    id: makeUuid(),
    itemIndex: session.currentItemIndex,
    conceptId: item.conceptId,
    channel: 'mentor',
    senderRole: 'mentor',
    content:
      Boolean(input.whiteboardPngBase64) && !input.userText.trim()
        ? `I can see your whiteboard sketch for '${item.conceptTitle}'! Now translate what you drew into one crisp causal statement before sending your answer.`
        : remaining === 0
          ? "You've already covered every core point on this recall card! Click Next Card whenever you're ready."
          : hints[mentorTurns % hints.length],
    hasWhiteboard: false,
    whiteboardPreviewDataUrl: null,
    whiteboardStrokesJson: null,
    chessRating: null,
    marksAwarded: null,
    marksTotal: null,
    marksLabel: null,
    sourceLabel: null,
    evaluation: null,
    fsrsOutcome: null,
    gemsAwarded: 0,
    createdAt: new Date().toISOString(),
  });

  writeBrowserConsolidation(session);
  return toBrowserConsolidationView(session);
}

export async function advanceConsolidationItem(
  sessionId: string,
): Promise<ConsolidationSessionView> {
  if (isTauriRuntime()) {
    return invoke<ConsolidationSessionView>('advance_consolidation_item', { sessionId });
  }
  const session = readBrowserConsolidation();
  if (!session || session.sessionId !== sessionId) {
    throw new Error('Consolidation session not found');
  }
  const nextIdx = session.currentItemIndex + 1;
  if (nextIdx >= session.items.length) {
    session.status = 'completed';
    session.totalXpEarned += 25;
    const store = readBrowserStore();
    store.bootstrap.profile.xp += 25;
    store.bootstrap.profile.streakCount += 1;
    store.bootstrap.profile.gems += 20;
    const g = readBrowserGamification();
    g.bestStreak = Math.max(g.bestStreak, store.bootstrap.profile.streakCount);
    if (!g.pendingChests.some((c) => c.chestSource === 'daily_streak')) {
      g.pendingChests.unshift({
        id: makeUuid(),
        chestSource: 'daily_streak',
        label: `Day ${store.bootstrap.profile.streakCount} Daily Chest`,
        milestoneLevel: null,
        createdAt: new Date().toISOString(),
      });
    }
    writeBrowserGamification(g);
    writeBrowserStore(store);
    writeBrowserConsolidation(session);
    return toBrowserConsolidationView(session);
  }
  session.currentItemIndex = nextIdx;
  const nextItem = session.items[nextIdx];
  if (!session.messages.some((m) => m.itemIndex === nextIdx)) {
    session.messages.push({
      id: makeUuid(),
      itemIndex: nextIdx,
      conceptId: nextItem.conceptId,
      channel: 'student',
      senderRole: 'student',
      content: nextItem.questionPrompt,
      hasWhiteboard: false,
      whiteboardPreviewDataUrl: null,
      whiteboardStrokesJson: null,
      chessRating: null,
      marksAwarded: null,
      marksTotal: nextItem.marks,
      marksLabel: `${nextItem.marks} marks`,
      sourceLabel: nextItem.sourceLabel,
      evaluation: null,
      fsrsOutcome: null,
      gemsAwarded: 0,
      createdAt: new Date().toISOString(),
    });
    session.messages.push({
      id: makeUuid(),
      itemIndex: nextIdx,
      conceptId: nextItem.conceptId,
      channel: 'mentor',
      senderRole: 'mentor',
      content: `Active recall for '${nextItem.conceptTitle}'. Try answering from memory first — message or speak to me anytime if you need a Socratic nudge without spoiling the mark scheme.`,
      hasWhiteboard: false,
      whiteboardPreviewDataUrl: null,
      whiteboardStrokesJson: null,
      chessRating: null,
      marksAwarded: null,
      marksTotal: null,
      marksLabel: null,
      sourceLabel: null,
      evaluation: null,
      fsrsOutcome: null,
      gemsAwarded: 0,
      createdAt: new Date().toISOString(),
    });
  }
  writeBrowserConsolidation(session);
  return toBrowserConsolidationView(session);
}

export async function syncConsolidationTimer(input: {
  sessionId: string;
  itemIndex: number;
  timerStage: 'S1' | 'S2' | 'S3' | 'INF';
  timerSecondsLeft: number | null;
}): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('sync_consolidation_timer', { input });
    return;
  }
  const session = readBrowserConsolidation();
  if (!session || session.sessionId !== input.sessionId) return;
  const item = session.items[input.itemIndex];
  if (item && !item.firstAttemptDone) {
    item.timerStage = input.timerStage;
    item.timerSecondsLeft = input.timerStage === 'INF' ? null : input.timerSecondsLeft;
    writeBrowserConsolidation(session);
  }
}

export async function cancelConsolidationSession(sessionId: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('cancel_consolidation_session', { sessionId });
    return;
  }
  const session = readBrowserConsolidation();
  if (session && session.sessionId === sessionId) {
    session.status = 'cancelled';
    writeBrowserConsolidation(session);
  }
}

// ============================================================================
// MILESTONE 6 — GAMIFICATION, CHESTS, GEM SHOP & 2D CHARACTER CREATOR
// ============================================================================

const BROWSER_GAMIFICATION_KEY = 'explainee_browser_gamification_v1';

interface BrowserGamificationStore {
  pendingChests: PendingChestDto[];
  inventoryBoosts: InventoryBoostDto[];
  unlockedItemIds: string[];
  recentChests: ChestHistoryDto[];
  bestStreak: number;
  streakFreezeNotice: string | null;
}

const BROWSER_SHOP_CATALOG: ShopItemDto[] = [
  {
    id: 'streak_freeze',
    category: 'consumable',
    name: 'Streak Freeze',
    subtitle: 'Auto-protects 1 missed day (max 2 stored)',
    description: 'Automatically prevents your daily streak from resetting if you miss a calendar day.',
    priceGems: 120,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'boost_1_5x_30m',
    category: 'consumable',
    name: '1.5x XP & Gem Boost (30m)',
    subtitle: 'Common Boost · Stored in Inventory',
    description: 'Multiplies all earned XP and Gems by 1.5x for 30 minutes once activated.',
    priceGems: 70,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: 1.5,
    durationMinutes: 30,
  },
  {
    id: 'boost_2x_30m',
    category: 'consumable',
    name: '2x XP & Gem Boost (30m)',
    subtitle: 'Rare Boost · Stored in Inventory',
    description: 'Doubles all earned XP and Gems across Lessons and Consolidation for 30 minutes.',
    priceGems: 110,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: 2.0,
    durationMinutes: 30,
  },
  {
    id: 'boost_3x_30m',
    category: 'consumable',
    name: '3x XP & Gem Surge (30m)',
    subtitle: 'Epic Boost · Stored in Inventory',
    description: 'Triples all earned XP and Gems for 30 minutes of high-intensity revision.',
    priceGems: 190,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: 3.0,
    durationMinutes: 30,
  },
  {
    id: 'alex',
    category: 'student_agent',
    name: 'Alex',
    subtitle: 'Curious Peer',
    description: 'Starter study partner who asks natural, syllabus-aligned conceptual questions.',
    priceGems: 0,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'quacksworth',
    category: 'student_agent',
    name: 'Quacksworth',
    subtitle: 'Photorealistic Rubber Duck',
    description: 'Classic rubber-duck listener for crisp Feynman explanations; subtle squeak on Brilliant moves.',
    priceGems: 150,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'barnaby',
    category: 'student_agent',
    name: 'Barnaby',
    subtitle: 'Sleepy Owl',
    description: "Nocturnal thinker who persistently probes the fundamental 'why' behind every mechanism.",
    priceGems: 220,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'mittens',
    category: 'student_agent',
    name: 'Mittens',
    subtitle: 'Skeptical Cat',
    description: 'Immediately challenges hand-waving, vague wording, and imprecise physical logic.',
    priceGems: 280,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'bit0',
    category: 'student_agent',
    name: 'Bit-0',
    subtitle: 'Literal Tiny Robot',
    description: 'Interprets every statement literally to expose skipped steps and unstated assumptions.',
    priceGems: 340,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'archibald',
    category: 'student_agent',
    name: 'Archibald',
    subtitle: 'Victorian Time-Traveller',
    description: 'Puzzled by modern jargon — forces crystal-clear analogies and plain first principles.',
    priceGems: 420,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'coach_vera',
    category: 'mentor_agent',
    name: 'Coach Vera',
    subtitle: 'Warm Strategist',
    description: 'Starter Socratic mentor focused on calm scaffolding and structured mark-scheme mastery.',
    priceGems: 0,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'magnus_bot',
    category: 'mentor_agent',
    name: 'GM Magnus-Bot',
    subtitle: 'Chess Tactician',
    description: 'Crisp move-by-move analytical framing that spots tactical inaccuracies fast.',
    priceGems: 240,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'socrates_jr',
    category: 'mentor_agent',
    name: 'Socrates Jr.',
    subtitle: 'Philosopher',
    description: 'Pure Socratic questioning that leads you to derive each missing step independently.',
    priceGems: 280,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'dr_spark',
    category: 'mentor_agent',
    name: 'Dr. Spark',
    subtitle: 'Lab Professor',
    description: 'Energetic real-world intuition builders and vivid mental lab experiments.',
    priceGems: 320,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'sterling',
    category: 'mentor_agent',
    name: 'Chief Examiner Sterling',
    subtitle: 'Strict Marker',
    description: 'Laser-focused on exact exam-board command words, units, and tight precision.',
    priceGems: 380,
    cosmeticSlot: null,
    cosmeticValue: null,
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:glasses:cobalt',
    category: 'avatar_cosmetic',
    name: 'Cobalt Rim Glasses',
    subtitle: 'Avatar Glasses',
    description: 'Precision Nordic Cobalt eyewear frames for your 2D vector scholar.',
    priceGems: 65,
    cosmeticSlot: 'glasses',
    cosmeticValue: 'cobalt',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:glasses:aviator',
    category: 'avatar_cosmetic',
    name: 'Studio Aviator Glasses',
    subtitle: 'Avatar Glasses',
    description: 'Tinted slate-rimmed studio aviators for effortless exam composure.',
    priceGems: 80,
    cosmeticSlot: 'glasses',
    cosmeticValue: 'aviator',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:hat:headphones',
    category: 'avatar_cosmetic',
    name: 'Studio Headphones',
    subtitle: 'Avatar Headwear',
    description: 'Over-ear acoustic studio cans with cobalt accent strips.',
    priceGems: 85,
    cosmeticSlot: 'hat',
    cosmeticValue: 'headphones',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:hat:beret',
    category: 'avatar_cosmetic',
    name: 'Scholar Beret',
    subtitle: 'Avatar Headwear',
    description: 'Classic indigo academic beret for effortless Feynman flair.',
    priceGems: 95,
    cosmeticSlot: 'hat',
    cosmeticValue: 'beret',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:hat:gradCap',
    category: 'avatar_cosmetic',
    name: 'Graduation Cap',
    subtitle: 'Avatar Headwear',
    description: 'Academic mortarboard with gold tassel celebrating concept mastery.',
    priceGems: 135,
    cosmeticSlot: 'hat',
    cosmeticValue: 'gradCap',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:outfit:slateBlazer',
    category: 'avatar_cosmetic',
    name: 'Nordic Slate Blazer',
    subtitle: 'Avatar Outfit',
    description: "Tailored slate lapel blazer inspired by Coach Vera's study attire.",
    priceGems: 110,
    cosmeticSlot: 'outfit',
    cosmeticValue: 'slateBlazer',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:outfit:indigoKnit',
    category: 'avatar_cosmetic',
    name: 'Indigo Knit Crew',
    subtitle: 'Avatar Outfit',
    description: 'Crisp deep-indigo studio knit sweater for long study sessions.',
    priceGems: 90,
    cosmeticSlot: 'outfit',
    cosmeticValue: 'indigoKnit',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:outfit:varsity',
    category: 'avatar_cosmetic',
    name: 'Nordic Varsity Jacket',
    subtitle: 'Avatar Outfit',
    description: 'Obsidian-and-frost scholar varsity jacket with cobalt trim.',
    priceGems: 130,
    cosmeticSlot: 'outfit',
    cosmeticValue: 'varsity',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:deskPet:cat',
    category: 'avatar_cosmetic',
    name: 'Grey Desk Cat',
    subtitle: 'Avatar Desk Pet',
    description: 'A watchful Nordic grey cat perched beside your portrait.',
    priceGems: 125,
    cosmeticSlot: 'deskPet',
    cosmeticValue: 'cat',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:deskPet:bot',
    category: 'avatar_cosmetic',
    name: 'Pocket Automaton',
    subtitle: 'Avatar Desk Pet',
    description: 'Mini cyan-eyed Bit-0 desk companion inside your avatar frame.',
    priceGems: 140,
    cosmeticSlot: 'deskPet',
    cosmeticValue: 'bot',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:deskPet:fox',
    category: 'avatar_cosmetic',
    name: 'Tiny Study Fox',
    subtitle: 'Avatar Desk Pet',
    description: 'Clever pocket fox companion keeping watch beside your notes.',
    priceGems: 150,
    cosmeticSlot: 'deskPet',
    cosmeticValue: 'fox',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:hairColor:indigo',
    category: 'avatar_cosmetic',
    name: 'Midnight Blue Hair Dye',
    subtitle: 'Avatar Hair Colour',
    description: 'Deep cobalt-midnight hair tone with bright electric highlights.',
    priceGems: 70,
    cosmeticSlot: 'hairColor',
    cosmeticValue: 'indigo',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:hairColor:teal',
    category: 'avatar_cosmetic',
    name: 'Nordic Teal Hair Dye',
    subtitle: 'Avatar Hair Colour',
    description: 'Glacier-teal hair highlight tone matching Brilliant move ratings.',
    priceGems: 75,
    cosmeticSlot: 'hairColor',
    cosmeticValue: 'teal',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:backdrop:glacierTeal',
    category: 'avatar_cosmetic',
    name: 'Glacier Teal Backdrop',
    subtitle: 'Avatar Backdrop',
    description: 'Cool luminous glacier-teal gradient backdrop with studio rings.',
    priceGems: 75,
    cosmeticSlot: 'backdrop',
    cosmeticValue: 'glacierTeal',
    multiplier: null,
    durationMinutes: null,
  },
  {
    id: 'cosmetic:backdrop:aurora',
    category: 'avatar_cosmetic',
    name: 'Aurora Cobalt Backdrop',
    subtitle: 'Avatar Backdrop',
    description: 'Radiant Nordic sky-and-cobalt gradient backdrop with luminous rings.',
    priceGems: 95,
    cosmeticSlot: 'backdrop',
    cosmeticValue: 'aurora',
    multiplier: null,
    durationMinutes: null,
  },
];

function readBrowserGamification(): BrowserGamificationStore {
  try {
    const raw = localStorage.getItem(BROWSER_GAMIFICATION_KEY);
    if (raw) return JSON.parse(raw) as BrowserGamificationStore;
  } catch {
    // ignore
  }
  const initial: BrowserGamificationStore = {
    pendingChests: [
      {
        id: 'demo-daily-chest-1',
        chestSource: 'daily_streak',
        label: 'Day 1 Daily Chest',
        milestoneLevel: null,
        createdAt: new Date().toISOString(),
      },
    ],
    inventoryBoosts: [
      {
        id: 'demo-boost-1',
        itemType: 'boost_2x_30m',
        label: '2x XP & Gem Boost · 30m',
        multiplier: 2.0,
        durationMinutes: 30,
        rarity: 'rare',
        acquiredAt: new Date().toISOString(),
      },
    ],
    unlockedItemIds: ['alex', 'coach_vera'],
    recentChests: [],
    bestStreak: 3,
    streakFreezeNotice: null,
  };
  localStorage.setItem(BROWSER_GAMIFICATION_KEY, JSON.stringify(initial));
  return initial;
}

function writeBrowserGamification(g: BrowserGamificationStore) {
  localStorage.setItem(BROWSER_GAMIFICATION_KEY, JSON.stringify(g));
}

export async function getGamificationState(): Promise<GamificationStateDto> {
  if (isTauriRuntime()) {
    return invoke<GamificationStateDto>('get_gamification_state');
  }
  const g = readBrowserGamification();
  const store = readBrowserStore();
  const lv = store.bootstrap.profile.level;
  const milestones = [5, 10, 15, 20].map((m) => ({
    level: m,
    label: m % 20 === 0 ? 'Legendary Milestone Chest' : m % 10 === 0 ? 'Epic Milestone Chest' : 'Level Milestone Chest',
    status: lv >= m ? 'claimed' : 'locked',
    pendingChestId: null,
  }));
  return {
    pendingChests: g.pendingChests,
    inventoryBoosts: g.inventoryBoosts,
    unlockedItemIds: g.unlockedItemIds,
    shopCatalog: BROWSER_SHOP_CATALOG,
    milestones,
    recentChests: g.recentChests,
    bestStreak: Math.max(g.bestStreak, store.bootstrap.profile.streakCount),
    streakFreezeNotice: g.streakFreezeNotice,
    weekActivity: [true, true, false, true, false, false, false],
    completedToday: true,
  };
}

export async function openChest(chestId: string): Promise<OpenChestRewardDto> {
  if (isTauriRuntime()) {
    return invoke<OpenChestRewardDto>('open_chest', { chestId });
  }
  const g = readBrowserGamification();
  const chest = g.pendingChests.find((c) => c.id === chestId);
  if (!chest) throw new Error('Chest not found');
  g.pendingChests = g.pendingChests.filter((c) => c.id !== chestId);

  const roll = Math.floor(Math.random() * 100);
  const store = readBrowserStore();
  const now = new Date().toISOString();
  let rarity: 'common' | 'rare' | 'epic' | 'legendary' = 'rare';
  let gemsAwarded = 25;
  let boostItem: InventoryBoostDto | null = null;
  let rewardType = 'boost';
  let headline = '2x XP & Gem Boost · 30m';
  let detail = 'Includes +25 bonus Gems. Activate now or save for your next study block.';
  let streakFreezeGranted = false;
  let conversionNotice: string | null = null;

  if (roll < 55) {
    rarity = 'common';
    gemsAwarded = 60;
    rewardType = 'gems';
    headline = '+60 Bonus Gems';
    detail = 'Added directly to your Gem Vault for unlockable agents & cosmetics.';
  } else if (roll < 88) {
    rarity = 'rare';
    boostItem = {
      id: makeUuid(),
      itemType: 'boost_2x_30m',
      label: '2x XP & Gem Boost · 30m',
      multiplier: 2.0,
      durationMinutes: 30,
      rarity: 'rare',
      acquiredAt: now,
    };
  } else if (roll < 97) {
    rarity = 'epic';
    gemsAwarded = 45;
    boostItem = {
      id: makeUuid(),
      itemType: 'boost_3x_30m',
      label: '3x XP & Gem Boost · 30m',
      multiplier: 3.0,
      durationMinutes: 30,
      rarity: 'epic',
      acquiredAt: now,
    };
    headline = boostItem.label;
    detail = 'Includes +45 bonus Gems. Activate now or save for later.';
  } else {
    rarity = 'legendary';
    gemsAwarded = 100;
    boostItem = {
      id: makeUuid(),
      itemType: 'boost_3x_60m',
      label: '3x XP & Gem Boost · 60m',
      multiplier: 3.0,
      durationMinutes: 60,
      rarity: 'legendary',
      acquiredAt: now,
    };
    headline = boostItem.label;
    detail = 'Includes +100 bonus Gems. Activate now or save for later.';
  }

  if (boostItem) g.inventoryBoosts.unshift(boostItem);
  store.bootstrap.profile.gems += gemsAwarded;
  writeBrowserStore(store);

  g.recentChests.unshift({
    id: makeUuid(),
    chestSource: chest.chestSource,
    rarity,
    rewardType,
    rewardSummary: headline,
    openedAt: now,
  });
  writeBrowserGamification(g);

  return {
    chestId,
    chestSource: chest.chestSource,
    chestLabel: chest.label,
    rarity,
    rewardType,
    gemsAwarded,
    boostItem,
    streakFreezeGranted,
    conversionNotice,
    headline,
    detail,
  };
}

export async function activateInventoryBoost(inventoryItemId: string): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('activate_inventory_boost', { inventoryItemId });
  }
  const g = readBrowserGamification();
  const boost = g.inventoryBoosts.find((b) => b.id === inventoryItemId);
  if (!boost) throw new Error('Boost not found');
  g.inventoryBoosts = g.inventoryBoosts.filter((b) => b.id !== inventoryItemId);
  writeBrowserGamification(g);

  const store = readBrowserStore();
  store.bootstrap.profile.activeBoostMultiplier = Math.max(
    store.bootstrap.profile.activeBoostMultiplier,
    boost.multiplier,
  );
  store.bootstrap.profile.activeBoostExpiresAt = new Date(
    Date.now() + boost.durationMinutes * 60_000,
  ).toISOString();
  writeBrowserStore(store);
  return store.bootstrap;
}

export async function purchaseShopItem(itemId: string): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('purchase_shop_item', { itemId });
  }
  const item = BROWSER_SHOP_CATALOG.find((i) => i.id === itemId);
  if (!item) throw new Error('Unknown shop item');
  const store = readBrowserStore();
  const g = readBrowserGamification();
  if (store.bootstrap.profile.gems < item.priceGems) {
    throw new Error('Not enough Gems');
  }
  if (item.id === 'streak_freeze' && store.bootstrap.profile.streakFreezes >= 2) {
    throw new Error('Streak Freeze slots are already full (2/2)');
  }
  store.bootstrap.profile.gems -= item.priceGems;

  if (item.category === 'consumable') {
    if (item.id === 'streak_freeze') {
      store.bootstrap.profile.streakFreezes += 1;
    } else if (item.multiplier && item.durationMinutes) {
      g.inventoryBoosts.unshift({
        id: makeUuid(),
        itemType: item.id,
        label: item.name,
        multiplier: item.multiplier,
        durationMinutes: item.durationMinutes,
        rarity: item.multiplier >= 3 ? 'epic' : item.multiplier >= 2 ? 'rare' : 'common',
        acquiredAt: new Date().toISOString(),
      });
    }
  } else {
    if (!g.unlockedItemIds.includes(item.id)) {
      g.unlockedItemIds.push(item.id);
    }
    if (item.category === 'student_agent') {
      store.bootstrap.profile.activeStudentAgentId = item.id;
    } else if (item.category === 'mentor_agent') {
      store.bootstrap.profile.activeMentorAgentId = item.id;
    }
  }
  writeBrowserGamification(g);
  writeBrowserStore(store);
  return store.bootstrap;
}

export async function equipAgent(
  role: 'student' | 'mentor',
  agentId: string,
): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('equip_agent', { role, agentId });
  }
  const store = readBrowserStore();
  if (role === 'student') {
    store.bootstrap.profile.activeStudentAgentId = agentId;
  } else {
    store.bootstrap.profile.activeMentorAgentId = agentId;
  }
  writeBrowserStore(store);
  return store.bootstrap;
}

export async function updateAvatarConfig(avatarConfig: AvatarConfig): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('update_avatar_config', { avatarConfig });
  }
  const store = readBrowserStore();
  store.bootstrap.profile.avatarConfig = avatarConfig;
  writeBrowserStore(store);
  return store.bootstrap;
}

export async function getProfileStats(): Promise<ProfileStatsDto> {
  if (isTauriRuntime()) {
    return invoke<ProfileStatsDto>('get_profile_stats');
  }
  const store = readBrowserStore();
  const g = readBrowserGamification();
  const ratingOrder = [
    'brilliant',
    'great',
    'tricky',
    'best',
    'excellent',
    'good',
    'book',
    'inaccuracy',
    'mistake',
    'blunder',
  ];
  const counts: Record<string, number> = {};
  for (const s of Object.values(readBrowserSessions())) {
    for (const m of s.messages) {
      if (m.senderRole === 'user' && m.chessRating) {
        counts[m.chessRating] = (counts[m.chessRating] ?? 0) + 1;
      }
    }
  }
  const cons = readBrowserConsolidation();
  if (cons) {
    for (const m of cons.messages) {
      if (m.senderRole === 'user' && m.chessRating) {
        counts[m.chessRating] = (counts[m.chessRating] ?? 0) + 1;
      }
    }
  }
  const ratingCounts = ratingOrder.map((ratingId) => ({
    ratingId,
    count: counts[ratingId] ?? 0,
  }));
  const totalExplanationsGraded = ratingCounts.reduce((acc, r) => acc + r.count, 0);
  const calendarDays = Array.from({ length: 70 }, (_, idx) => {
    const d = new Date(Date.now() - (69 - idx) * 86_400_000).toISOString().slice(0, 10);
    const level = idx >= 66 ? 2 : idx % 5 === 0 ? 1 : 0;
    return { date: d, level, frozen: idx === 65, sessions: level };
  });
  return {
    totalExplanationsGraded,
    totalLessonsCompleted: store.lessons.filter((l) => l.status === 'completed').length,
    totalConsolidationsCompleted: 1,
    currentStreak: store.bootstrap.profile.streakCount,
    bestStreak: g.bestStreak,
    ratingCounts,
    calendarDays,
    milestones: [5, 10, 15, 20].map((lv) => ({
      level: lv,
      label: lv % 10 === 0 ? 'Epic Milestone Chest' : 'Level Milestone Chest',
      status: store.bootstrap.profile.level >= lv ? 'claimed' : 'locked',
      pendingChestId: null,
    })),
    unlockedItemIds: g.unlockedItemIds,
  };
}

export async function dismissStreakFreezeNotice(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('dismiss_streak_freeze_notice');
    return;
  }
  const g = readBrowserGamification();
  g.streakFreezeNotice = null;
  writeBrowserGamification(g);
}

// ============================================================================
// MILESTONE 8 — DEDICATED EXTERNAL AUTHORING MCP SERVER & DESKTOP APP CONNECTORS
// ============================================================================

const BROWSER_EXT_MCP_KEY = 'explainee_browser_ext_mcp_v1';

interface BrowserExternalMcpState {
  enabled: boolean;
  port: number;
  bearerToken: string;
  requireAuth: boolean;
  connectedApps: string[];
}

const PREVIEW_EXTERNAL_MCP_TOOLS: ExternalMcpToolSummary[] = [
  { name: 'get_authoring_guide', category: 'Guide', description: 'Read Explainee slide visual engines, KaTeX math rules, and Feynman mark-scheme schema.' },
  { name: 'list_courses', category: 'Courses', description: 'List all courses with IDs, descriptions, tags, and counts.' },
  { name: 'get_course_detail', category: 'Courses', description: 'Inspect course metadata, tags, topics, lessons, and Context Vault assets.' },
  { name: 'create_course', category: 'Courses', description: 'Create a new course with description, accentColor, and tags.' },
  { name: 'update_course', category: 'Courses', description: 'Update a course title, description, accentColor, or tags.' },
  { name: 'delete_course', category: 'Courses', description: 'Delete a course and its contents.' },
  { name: 'create_topic', category: 'Topics & Tags', description: 'Create an optional syllabus topic/unit inside a course.' },
  { name: 'update_topic', category: 'Topics & Tags', description: 'Update a topic title or description.' },
  { name: 'delete_topic', category: 'Topics & Tags', description: 'Delete a topic while preserving its lessons.' },
  { name: 'set_tags', category: 'Topics & Tags', description: 'Set searchable tags on a course or lesson.' },
  { name: 'list_context_assets', category: 'Context Vault', description: 'List Context Vault files for a course or lesson.' },
  { name: 'read_context_asset', category: 'Context Vault', description: 'Read extracted page/slide excerpts from a Context Vault asset.' },
  { name: 'add_context_note', category: 'Context Vault', description: 'Save Markdown/text notes, specs, or mark schemes directly into Context Vault.' },
  { name: 'add_context_file', category: 'Context Vault', description: 'Ingest a local PDF, PPTX, DOCX, MD, TXT, or image file from disk.' },
  { name: 'delete_context_asset', category: 'Context Vault', description: 'Delete a Context Vault asset.' },
  { name: 'create_lesson', category: 'Lessons', description: 'Create a draft or ready lesson with optional topicId and tags.' },
  { name: 'update_lesson', category: 'Lessons', description: 'Update lesson metadata, topic assignment, tags, or status.' },
  { name: 'delete_lesson', category: 'Lessons', description: 'Delete a lesson and its concepts.' },
  { name: 'reorder_lessons', category: 'Lessons', description: 'Set exact lesson display order inside a course.' },
  { name: 'author_complete_lesson', category: 'Lessons', description: 'Create a complete ready-to-play lesson + all concepts, animated slides, prompts & mark schemes in one call.' },
  { name: 'list_lesson_concepts', category: 'Concepts & Slides', description: 'Read all ordered concepts, parsed slides, prompts & question banks.' },
  { name: 'create_concept', category: 'Concepts & Slides', description: 'Add a concept with teachingGoal, slides, prompts & questionBank.' },
  { name: 'update_concept', category: 'Concepts & Slides', description: 'Update title, teachingGoal, slides, prompts, or questionBank.' },
  { name: 'delete_concept', category: 'Concepts & Slides', description: 'Delete a concept from a lesson.' },
];

function readBrowserExtMcp(): BrowserExternalMcpState {
  try {
    const raw = window.localStorage.getItem(BROWSER_EXT_MCP_KEY);
    if (raw) return JSON.parse(raw) as BrowserExternalMcpState;
  } catch {
    // ignore
  }
  const seeded: BrowserExternalMcpState = {
    enabled: true,
    port: 14280,
    bearerToken: `exp_${makeUuid().replace(/-/g, '')}${makeUuid().replace(/-/g, '').slice(0, 16)}`,
    requireAuth: true,
    connectedApps: [],
  };
  writeBrowserExtMcp(seeded);
  return seeded;
}

function writeBrowserExtMcp(state: BrowserExternalMcpState): void {
  try {
    window.localStorage.setItem(BROWSER_EXT_MCP_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function buildBrowserExternalMcpStatus(s: BrowserExternalMcpState): ExternalMcpStatus {
  return {
    enabled: s.enabled,
    running: s.enabled,
    port: s.port,
    endpointUrl: `http://127.0.0.1:${s.port}/mcp`,
    bearerToken: s.bearerToken,
    requireAuth: s.requireAuth,
    stdioCommand: 'C:\\Program Files\\Explainee\\explainee-mcp.exe',
    stdioBinaryExists: true,
    dataDir: 'C:\\Users\\Learner\\AppData\\Roaming\\org.explainee.desktop',
    requestsHandled: 0,
    lastActivityAt: null,
    bindError: null,
    tools: PREVIEW_EXTERNAL_MCP_TOOLS,
  };
}

export async function getExternalMcpStatus(): Promise<ExternalMcpStatus> {
  if (isTauriRuntime()) {
    return invoke<ExternalMcpStatus>('get_external_mcp_status');
  }
  return buildBrowserExternalMcpStatus(readBrowserExtMcp());
}

export async function updateExternalMcpConfig(
  input: UpdateExternalMcpConfigInput,
): Promise<ExternalMcpStatus> {
  if (isTauriRuntime()) {
    return invoke<ExternalMcpStatus>('update_external_mcp_config', { input });
  }
  const s = readBrowserExtMcp();
  if (input.enabled !== undefined) s.enabled = input.enabled;
  if (input.port !== undefined) s.port = Math.max(1024, Math.min(65535, Math.round(input.port)));
  if (input.requireAuth !== undefined) s.requireAuth = input.requireAuth;
  writeBrowserExtMcp(s);
  return buildBrowserExternalMcpStatus(s);
}

export async function rotateExternalMcpToken(): Promise<ExternalMcpStatus> {
  if (isTauriRuntime()) {
    return invoke<ExternalMcpStatus>('rotate_external_mcp_token');
  }
  const s = readBrowserExtMcp();
  s.bearerToken = `exp_${makeUuid().replace(/-/g, '')}${makeUuid().replace(/-/g, '').slice(0, 16)}`;
  writeBrowserExtMcp(s);
  return buildBrowserExternalMcpStatus(s);
}

export async function listDesktopMcpIntegrations(
  customPaths?: Record<string, string>,
): Promise<DesktopAppIntegration[]> {
  if (isTauriRuntime()) {
    return invoke<DesktopAppIntegration[]>('list_desktop_mcp_integrations', {
      customPaths: customPaths ?? null,
    });
  }
  const s = readBrowserExtMcp();
  const st = buildBrowserExternalMcpStatus(s);
  const pathOr = (id: string, fallback: string) => customPaths?.[id]?.trim() || fallback;
  const stdioSnippet = JSON.stringify(
    {
      mcpServers: {
        'explainee-authoring': {
          command: st.stdioCommand,
          args: ['--data-dir', st.dataDir],
        },
      },
    },
    null,
    2,
  );
  const vscodeSnippet = JSON.stringify(
    {
      servers: {
        'explainee-authoring': {
          type: 'stdio',
          command: st.stdioCommand,
          args: ['--data-dir', st.dataDir],
        },
      },
    },
    null,
    2,
  );
  const codexSnippet = `[mcp_servers."explainee-authoring"]\ncommand = "${st.stdioCommand.replace(/\\/g, '\\\\')}"\nargs = ["--data-dir", "${st.dataDir.replace(/\\/g, '\\\\')}"]\n`;
  const chatgptSnippet = st.requireAuth
    ? `MCP Server URL:\n${st.endpointUrl}\n\nAuthentication Header:\nAuthorization: Bearer ${st.bearerToken}`
    : `MCP Server URL:\n${st.endpointUrl}\n\nAuthentication: None (localhost auth disabled)`;

  const isConn = (id: string) => s.connectedApps.includes(id);

  return [
    {
      id: 'claude_desktop',
      name: 'Claude Desktop',
      subtitle: 'Anthropic Desktop App · Works with Claude Projects',
      transport: 'stdio',
      supportsOneClick: true,
      detected: true,
      connected: isConn('claude_desktop'),
      configPath: pathOr(
        'claude_desktop',
        'C:\\Users\\Learner\\AppData\\Local\\Claude-Data\\claude_pzs8sxrjxfjjc\\claude_desktop_config.json',
      ),
      configSnippet: stdioSnippet,
      setupInstructions:
        "Click 'Add to Claude Desktop', then restart Claude Desktop. Explainee's authoring tools will appear automatically in every chat and Claude Project — even when Explainee is closed.",
    },
    {
      id: 'chatgpt_desktop',
      name: 'ChatGPT Desktop',
      subtitle: 'OpenAI Desktop App · Streamable HTTP MCP Connector',
      transport: 'http',
      supportsOneClick: false,
      detected: true,
      connected: false,
      configPath: null,
      configSnippet: chatgptSnippet,
      setupInstructions:
        'In ChatGPT Desktop, open Settings -> Apps & Connectors -> Developer Mode -> Create MCP Connector, paste the Local HTTP Endpoint URL above (with Bearer token if auth is enabled), and keep Explainee running.',
    },
    {
      id: 'claude_code',
      name: 'Claude Code',
      subtitle: 'Anthropic CLI & IDE Agent · Local Stdio MCP',
      transport: 'stdio',
      supportsOneClick: true,
      detected: true,
      connected: isConn('claude_code'),
      configPath: pathOr('claude_code', 'C:\\Users\\Learner\\.claude.json'),
      configSnippet: stdioSnippet,
      setupInstructions:
        "Click 'Add to Claude Code' to register explainee-authoring in ~/.claude.json, then start a new Claude Code session.",
    },
    {
      id: 'codex',
      name: 'Codex Desktop / CLI',
      subtitle: 'OpenAI Codex · Local Stdio MCP via config.toml',
      transport: 'stdio',
      supportsOneClick: true,
      detected: true,
      connected: isConn('codex'),
      configPath: pathOr('codex', 'C:\\Users\\Learner\\.codex\\config.toml'),
      configSnippet: codexSnippet,
      setupInstructions:
        'Click \'Add to Codex\' to append [mcp_servers."explainee-authoring"] safely to ~/.codex/config.toml, then restart Codex.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      subtitle: 'AI Code Editor · Global MCP Config',
      transport: 'stdio',
      supportsOneClick: true,
      detected: false,
      connected: isConn('cursor'),
      configPath: pathOr('cursor', 'C:\\Users\\Learner\\.cursor\\mcp.json'),
      configSnippet: stdioSnippet,
      setupInstructions:
        "Click 'Add to Cursor' to register explainee-authoring in ~/.cursor/mcp.json, then reload Cursor MCP tools.",
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      subtitle: 'Codeium Windsurf IDE · Cascade MCP',
      transport: 'stdio',
      supportsOneClick: true,
      detected: false,
      connected: isConn('windsurf'),
      configPath: pathOr('windsurf', 'C:\\Users\\Learner\\.codeium\\windsurf\\mcp_config.json'),
      configSnippet: stdioSnippet,
      setupInstructions:
        "Click 'Add to Windsurf' to register explainee-authoring in ~/.codeium/windsurf/mcp_config.json, then refresh Cascade MCP.",
    },
    {
      id: 'vscode',
      name: 'VS Code (Copilot)',
      subtitle: 'Visual Studio Code · User MCP Servers',
      transport: 'stdio',
      supportsOneClick: true,
      detected: true,
      connected: isConn('vscode'),
      configPath: pathOr('vscode', 'C:\\Users\\Learner\\AppData\\Roaming\\Code\\User\\mcp.json'),
      configSnippet: vscodeSnippet,
      setupInstructions:
        "Click 'Add to VS Code' to add explainee-authoring into VS Code's User mcp.json, then start the server from Copilot Agent mode.",
    },
  ];
}

export async function installDesktopMcpIntegration(
  appId: string,
  customConfigPath?: string | null,
): Promise<DesktopAppActionResult> {
  if (isTauriRuntime()) {
    return invoke<DesktopAppActionResult>('install_desktop_mcp_integration', {
      appId,
      customConfigPath: customConfigPath?.trim() || null,
    });
  }
  const s = readBrowserExtMcp();
  if (!s.connectedApps.includes(appId)) {
    s.connectedApps.push(appId);
    writeBrowserExtMcp(s);
  }
  return {
    appId,
    connected: true,
    configPath: customConfigPath?.trim() || '(browser preview simulated config)',
    message: `Connected Explainee Authoring MCP to ${appId}.`,
    restartHint: 'Restart the desktop app to activate Explainee authoring tools.',
  };
}

export async function uninstallDesktopMcpIntegration(
  appId: string,
  customConfigPath?: string | null,
): Promise<DesktopAppActionResult> {
  if (isTauriRuntime()) {
    return invoke<DesktopAppActionResult>('uninstall_desktop_mcp_integration', {
      appId,
      customConfigPath: customConfigPath?.trim() || null,
    });
  }
  const s = readBrowserExtMcp();
  s.connectedApps = s.connectedApps.filter((id) => id !== appId);
  writeBrowserExtMcp(s);
  return {
    appId,
    connected: false,
    configPath: customConfigPath?.trim() || '(browser preview simulated config)',
    message: `Disconnected Explainee Authoring MCP from ${appId}.`,
    restartHint: 'Restart the desktop app for the removal to take effect.',
  };
}

export async function pickCustomMcpConfigFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    multiple: false,
    directory: false,
    filters: [{ name: 'MCP Config Files', extensions: ['json', 'toml'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

// ============================================================================
// MILESTONE 9: TAGS, GLOBAL SEARCH (Ctrl+K), FULL VAULT BACKUP, WEAK SPOTS
// ============================================================================

function normalizeTagsBrowser(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim().slice(0, 40);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export async function setCourseTags(
  courseId: string,
  tags: string[],
): Promise<CourseSummary> {
  if (isTauriRuntime()) {
    return invoke<CourseSummary>('set_course_tags', { courseId, tags });
  }
  const store = readBrowserStore();
  const c = store.courses.find((item) => item.id === courseId);
  if (!c) throw new Error('Course not found');
  c.tags = normalizeTagsBrowser(tags);
  c.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  const all = await listCourses();
  const updated = all.find((x) => x.id === courseId);
  if (!updated) throw new Error('Course not found');
  return updated;
}

export async function setLessonTags(
  lessonId: string,
  tags: string[],
): Promise<LessonRecord> {
  if (isTauriRuntime()) {
    return invoke<LessonRecord>('set_lesson_tags', { lessonId, tags });
  }
  const store = readBrowserStore();
  const lesson = store.lessons.find((l) => l.id === lessonId);
  if (!lesson) throw new Error('Lesson not found');
  lesson.tags = normalizeTagsBrowser(tags);
  lesson.updatedAt = new Date().toISOString();
  writeBrowserStore(store);
  return { ...lesson };
}

export async function globalSearch(
  query: string,
  limit = 28,
): Promise<GlobalSearchHit[]> {
  if (isTauriRuntime()) {
    return invoke<GlobalSearchHit[]>('global_search', { query, limit });
  }
  const store = readBrowserStore();
  const q = query.trim().toLowerCase();
  const hits: GlobalSearchHit[] = [];

  for (const c of store.courses) {
    const tags = c.tags ?? [];
    if (
      !q ||
      c.title.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      tags.some((t) => t.toLowerCase().includes(q))
    ) {
      hits.push({
        kind: 'course',
        id: c.id,
        title: c.title,
        subtitle: c.description || 'Course',
        courseId: c.id,
        courseTitle: c.title,
        lessonId: null,
        tags,
        snippet: null,
      });
    }
  }

  for (const l of store.lessons) {
    const c = store.courses.find((x) => x.id === l.courseId);
    const t = store.topics.find((x) => x.id === l.topicId);
    const tags = l.tags ?? [];
    if (
      !q ||
      l.title.toLowerCase().includes(q) ||
      l.description.toLowerCase().includes(q) ||
      tags.some((tag) => tag.toLowerCase().includes(q))
    ) {
      hits.push({
        kind: 'lesson',
        id: l.id,
        title: l.title,
        subtitle: `${c?.title ?? 'Course'}${t ? ` / ${t.title}` : ''} · ${l.status}`,
        courseId: l.courseId,
        courseTitle: c?.title ?? 'Course',
        lessonId: l.id,
        tags,
        snippet: l.description || null,
      });
    }
  }

  if (q) {
    for (const k of store.concepts) {
      const l = store.lessons.find((x) => x.id === k.lessonId);
      const c = store.courses.find((x) => x.id === l?.courseId);
      if (
        k.title.toLowerCase().includes(q) ||
        k.teachingGoal.toLowerCase().includes(q)
      ) {
        hits.push({
          kind: 'concept',
          id: k.id,
          title: k.title,
          subtitle: `${c?.title ?? 'Course'} · ${l?.title ?? 'Lesson'}`,
          courseId: l?.courseId ?? '',
          courseTitle: c?.title ?? 'Course',
          lessonId: k.lessonId,
          tags: [],
          snippet: k.teachingGoal || null,
        });
      }
    }

    for (const a of store.assets) {
      const c = store.courses.find((x) => x.id === a.courseId);
      const pageHit = a.pages.find((p) => p.text.toLowerCase().includes(q));
      if (a.originalFilename.toLowerCase().includes(q) || pageHit) {
        hits.push({
          kind: 'asset',
          id: a.id,
          title: a.originalFilename,
          subtitle: `${c?.title ?? 'Course'} · Vault (${a.assetKind.replace('_', ' ')})`,
          courseId: a.courseId,
          courseTitle: c?.title ?? 'Course',
          lessonId: a.lessonId,
          tags: [],
          snippet: pageHit ? `p.${pageHit.pageNumber}: ${pageHit.text.slice(0, 120)}` : null,
        });
      }
    }
  }

  return hits.slice(0, limit);
}

export async function exportFullVaultBackupWithDialog(): Promise<VaultBackupResult | null> {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const defaultFile = `explainee-vault-backup-${dateStamp}.zip`;

  if (isTauriRuntime()) {
    const targetPath = await saveDialog({
      title: 'Export Full Explainee Vault Backup',
      defaultPath: defaultFile,
      filters: [{ name: 'Explainee Vault Backup (.zip)', extensions: ['zip'] }],
    });
    if (!targetPath) return null;
    return invoke<VaultBackupResult>('export_full_vault_backup', { targetPath });
  }

  // Browser preview fallback: download JSON backup snapshot
  const store = readBrowserStore();
  const payload = JSON.stringify(
    {
      backupKind: 'full_vault_browser_preview',
      exportedAt: new Date().toISOString(),
      store,
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `explainee-vault-preview-${dateStamp}.json`;
  a.click();
  URL.revokeObjectURL(url);
  return {
    exportedPath: a.download,
    sizeBytes: blob.size,
    coursesCount: store.courses.length,
    lessonsCount: store.lessons.length,
    conceptsCount: store.concepts.length,
    assetsCount: store.assets.length,
  };
}

export async function restoreFullVaultBackupWithDialog(): Promise<VaultRestoreResult | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    title: 'Restore Full Explainee Vault Backup',
    multiple: false,
    directory: false,
    filters: [{ name: 'Explainee Vault Backup (.zip)', extensions: ['zip'] }],
  });
  if (typeof selected !== 'string' || !selected) return null;
  return invoke<VaultRestoreResult>('restore_full_vault_backup_path', {
    backupPath: selected,
  });
}

export async function restoreFullVaultBackupFromFile(
  file: File,
): Promise<VaultRestoreResult> {
  if (isTauriRuntime()) {
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    return invoke<VaultRestoreResult>('restore_full_vault_backup_bytes', { bytes });
  }
  const text = await file.text();
  const parsed = JSON.parse(text) as { store?: BrowserStore };
  if (!parsed?.store) {
    throw new Error('Invalid browser preview backup file.');
  }
  writeBrowserStore(parsed.store);
  const bootstrap = await getBootstrapState();
  return {
    restoredCourses: parsed.store.courses.length,
    restoredLessons: parsed.store.lessons.length,
    restoredConcepts: parsed.store.concepts.length,
    restoredAssets: parsed.store.assets.length,
    bootstrap,
  };
}

export async function getWeakSpotsReport(): Promise<WeakSpotsReport> {
  if (isTauriRuntime()) {
    return invoke<WeakSpotsReport>('get_weak_spots_report');
  }
  const store = readBrowserStore();
  const items = store.concepts.slice(0, 2).map((k, idx) => {
    const l = store.lessons.find((x) => x.id === k.lessonId);
    const c = store.courses.find((x) => x.id === l?.courseId);
    const t = store.topics.find((x) => x.id === l?.topicId);
    let prompt = `Explain ${k.title} clearly from memory.`;
    let criteria: string[] = [
      'State the governing physical law or definition accurately',
      'Explain the causal mechanism linking cause to outcome',
    ];
    try {
      const qb = JSON.parse(k.questionBankJson) as QuestionBankItem[];
      if (qb[0]?.prompt) prompt = qb[0].prompt;
      if (qb[0]?.criteria?.length) criteria = qb[0].criteria;
    } catch {
      // use defaults
    }
    return {
      conceptId: k.id,
      conceptTitle: k.title,
      lessonId: k.lessonId,
      lessonTitle: l?.title ?? 'Lesson',
      courseId: l?.courseId ?? '',
      courseTitle: c?.title ?? 'Course',
      topicTitle: t?.title ?? null,
      latestRating: idx === 0 ? 'mistake' : 'inaccuracy',
      worstRating: idx === 0 ? 'miss' : 'inaccuracy',
      lastMarksAwarded: idx === 0 ? 1 : 2,
      lastMarksTotal: Math.max(2, criteria.length),
      lapses: idx === 0 ? 2 : 1,
      difficulty: idx === 0 ? 7.4 : 6.2,
      retrievabilityPct: idx === 0 ? 64 : 78,
      lastReviewedAt: new Date(Date.now() - 86400_000 * (idx + 1)).toISOString(),
      questionPrompt: prompt,
      missedCriteria: criteria.slice(idx === 0 ? 0 : 1).map((text, ci) => ({
        index: ci + (idx === 0 ? 0 : 1),
        text,
        clearedLater: false,
      })),
      weaknessScore: idx === 0 ? 84 : 48,
    };
  });

  return {
    totalWeakConcepts: items.length,
    totalMissedCriteria: items.reduce((acc, i) => acc + i.missedCriteria.length, 0),
    totalLapses: items.reduce((acc, i) => acc + i.lapses, 0),
    items,
  };
}

// ============================================================================
// MILESTONE 9.1 (v0.9.1): PRACTICE MODE CLIENT + BROWSER PREVIEW FALLBACK
// ============================================================================

interface BrowserPracticePaperStored {
  paperId: string;
  title: string;
  targetTotalSeconds: number;
  questions: Array<{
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
  }>;
  review?: PracticePaperReviewView;
  createdAt: string;
}

const BROWSER_PRACTICE_KEY = 'explainee_browser_practice_papers_v1';

function readBrowserPracticePapers(): BrowserPracticePaperStored[] {
  try {
    const raw = window.localStorage.getItem(BROWSER_PRACTICE_KEY);
    return raw ? (JSON.parse(raw) as BrowserPracticePaperStored[]) : [];
  } catch {
    return [];
  }
}

function writeBrowserPracticePapers(list: BrowserPracticePaperStored[]) {
  try {
    window.localStorage.setItem(BROWSER_PRACTICE_KEY, JSON.stringify(list));
  } catch {
    // ignore quota
  }
}

function scoreBrowserBlindAnswer(
  answerText: string,
  hasBoard: boolean,
  marks: number,
  criteria: string[],
  isCutoff: boolean,
) {
  const trimmed = answerText.trim();
  if (!trimmed && !hasBoard) {
    return {
      marksAwarded: 0,
      marksTotal: marks,
      chessRating: 'blunder',
      clearedIndices: [] as number[],
      rationale: isCutoff
        ? 'Not yet started when the target timer reached 0:00.'
        : 'No answer submitted for this question.',
    };
  }
  const lower = trimmed.toLowerCase();
  const cleared: number[] = [];
  criteria.forEach((crit, idx) => {
    const words = crit
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
    const hits = words.filter((w) => lower.includes(w)).length;
    if (hits >= Math.max(1, Math.min(2, Math.ceil(words.length * 0.25)))) {
      cleared.push(idx);
    }
  });
  if (cleared.length === 0 && (trimmed.length >= 25 || hasBoard)) {
    cleared.push(0);
  }
  if (hasBoard && cleared.length < criteria.length && trimmed.length >= 10) {
    for (let i = 0; i < criteria.length; i++) {
      if (!cleared.includes(i)) {
        cleared.push(i);
        break;
      }
    }
  }
  const awarded = Math.min(
    marks,
    Math.round((cleared.length / Math.max(1, criteria.length)) * marks),
  );
  const ratio = awarded / Math.max(1, marks);
  const chessRating =
    ratio >= 1
      ? 'best'
      : ratio >= 0.75
        ? 'good'
        : ratio >= 0.5
          ? 'inaccuracy'
          : ratio > 0
            ? 'mistake'
            : 'blunder';
  return {
    marksAwarded: awarded,
    marksTotal: marks,
    chessRating,
    clearedIndices: cleared,
    rationale:
      awarded >= marks
        ? 'All mark-scheme criteria clearly demonstrated.'
        : isCutoff
          ? `Awarded ${awarded}/${marks} partial marks from work completed by 0:00.`
          : `Awarded ${awarded}/${marks} marks; ${criteria.length - cleared.length} criterion(s) still missing.`,
  };
}

export async function getPracticePoolSummary(
  filter?: PracticePoolFilter,
): Promise<PracticePoolSummary> {
  if (isTauriRuntime()) {
    return invoke<PracticePoolSummary>('get_practice_pool_summary', {
      filter: filter ?? null,
    });
  }
  const store = readBrowserStore();
  const availableTagsSet = new Set<string>();
  const courses = store.courses.map((c) => {
    (c.tags ?? []).forEach((t) => availableTagsSet.add(t));
    const cLessons = store.lessons.filter((l) => l.courseId === c.id);
    cLessons.forEach((l) => (l.tags ?? []).forEach((t) => availableTagsSet.add(t)));
    const cLessonIds = new Set(cLessons.map((l) => l.id));
    const eligibleCount = store.concepts.filter((k) => cLessonIds.has(k.lessonId)).length;
    const topics = store.topics
      .filter((t) => t.courseId === c.id)
      .map((t) => {
        const tLessonIds = new Set(
          cLessons.filter((l) => l.topicId === t.id).map((l) => l.id),
        );
        return {
          id: t.id,
          title: t.title,
          eligibleCount: store.concepts.filter((k) => tLessonIds.has(k.lessonId)).length,
        };
      });
    return {
      id: c.id,
      title: c.title,
      tags: c.tags ?? [],
      eligibleCount,
      topics,
    };
  });

  const matchingConcepts = store.concepts.filter((k) => {
    const l = store.lessons.find((x) => x.id === k.lessonId);
    const c = store.courses.find((x) => x.id === l?.courseId);
    if (!l || !c) return false;
    if (filter?.courseId && c.id !== filter.courseId) return false;
    if (filter?.topicId && l.topicId !== filter.topicId) return false;
    if (filter?.tag) {
      const tq = filter.tag.toLowerCase();
      const ok =
        (c.tags ?? []).some((t) => t.toLowerCase() === tq) ||
        (l.tags ?? []).some((t) => t.toLowerCase() === tq);
      if (!ok) return false;
    }
    return true;
  });

  const recentPapers = readBrowserPracticePapers()
    .filter((p) => Boolean(p.review))
    .map((p) => ({
      paperId: p.paperId,
      title: p.title,
      status: 'completed',
      questionCount: p.questions.length,
      targetTotalSeconds: p.targetTotalSeconds,
      totalElapsedSeconds: p.review!.totalElapsedSeconds,
      reachedOvertime: p.review!.reachedOvertime,
      inTimeMarks: p.review!.inTimeMarks,
      finalMarks: p.review!.finalMarks,
      totalMarks: p.review!.totalMarks,
      createdAt: p.createdAt,
      completedAt: p.review!.completedAt,
    }));

  return {
    totalEligible: matchingConcepts.length,
    courses,
    availableTags: Array.from(availableTagsSet).sort((a, b) => a.localeCompare(b)),
    recentPapers,
  };
}

export async function startPracticePaper(
  input: StartPracticePaperInput,
): Promise<PracticePaperSessionView> {
  if (isTauriRuntime()) {
    return invoke<PracticePaperSessionView>('start_practice_paper', { input });
  }
  const store = readBrowserStore();
  const matching = store.concepts.filter((k) => {
    const l = store.lessons.find((x) => x.id === k.lessonId);
    const c = store.courses.find((x) => x.id === l?.courseId);
    if (!l || !c) return false;
    if (input.courseId && c.id !== input.courseId) return false;
    if (input.topicId && l.topicId !== input.topicId) return false;
    if (input.tag) {
      const tq = input.tag.toLowerCase();
      const ok =
        (c.tags ?? []).some((t) => t.toLowerCase() === tq) ||
        (l.tags ?? []).some((t) => t.toLowerCase() === tq);
      if (!ok) return false;
    }
    return true;
  });

  if (matching.length === 0) {
    throw new Error('No concepts match the selected filter.');
  }

  const chosen = matching.slice(0, Math.min(input.questionCount, matching.length));
  const questions = chosen.map((k, idx) => {
    const l = store.lessons.find((x) => x.id === k.lessonId)!;
    const c = store.courses.find((x) => x.id === l.courseId)!;
    const t = store.topics.find((x) => x.id === l.topicId);
    let prompt = `Explain ${k.title} clearly, stating the core mechanism and governing condition.`;
    let marks = 3;
    let sourceLabel = `${l.title} · 3 marks`;
    let criteria = [
      `Accurately defines ${k.title}`,
      'Explains the underlying causal mechanism',
      'States the key condition or mathematical relationship',
    ];
    try {
      const qb = JSON.parse(k.questionBankJson) as QuestionBankItem[];
      if (qb[0]?.prompt) {
        prompt = qb[0].prompt;
        marks = qb[0].marks || qb[0].criteria?.length || 3;
        sourceLabel = qb[0].sourceLabel ?? `${l.title} · ${marks} marks`;
        if (qb[0].criteria?.length) criteria = qb[0].criteria;
      }
    } catch {
      // keep defaults
    }
    return {
      index: idx,
      conceptId: k.id,
      conceptTitle: k.title,
      courseTitle: c.title,
      topicTitle: t?.title ?? null,
      lessonTitle: l.title,
      prompt,
      marks,
      sourceLabel,
      criteria,
      estimatedSeconds: Math.min(600, Math.max(45, marks * 65)),
    };
  });

  const paperId = makeUuid();
  const title = `Practice Paper (${questions.length} Q)`;
  const targetTotalSeconds = questions.reduce((acc, q) => acc + q.estimatedSeconds, 0);
  const stored: BrowserPracticePaperStored = {
    paperId,
    title,
    targetTotalSeconds,
    questions,
    createdAt: new Date().toISOString(),
  };
  writeBrowserPracticePapers([stored, ...readBrowserPracticePapers()].slice(0, 15));

  return {
    paperId,
    title,
    status: 'in_progress',
    targetTotalSeconds,
    totalMarks: questions.reduce((acc, q) => acc + q.marks, 0),
    questions: questions.map(({ criteria: _hidden, ...pub }) => pub),
  };
}

export async function submitPracticePaper(
  input: SubmitPracticePaperInput,
): Promise<PracticePaperReviewView> {
  if (isTauriRuntime()) {
    return invoke<PracticePaperReviewView>('submit_practice_paper', { input });
  }
  const papers = readBrowserPracticePapers();
  const paper = papers.find((p) => p.paperId === input.paperId);
  if (!paper) throw new Error('Practice paper not found');

  const reviewed = paper.questions.map((q) => {
    const sub = input.answers.find((a) => a.questionIndex === q.index);
    const snapText = sub?.snapshotText ?? '';
    const finalText = sub?.finalText ?? '';
    const snapBoard = sub?.snapshotWhiteboardPngBase64
      ? `data:image/png;base64,${sub.snapshotWhiteboardPngBase64}`
      : null;
    const finalBoard = sub?.finalWhiteboardPngBase64
      ? `data:image/png;base64,${sub.finalWhiteboardPngBase64}`
      : null;
    const edited =
      input.reachedOvertime &&
      (snapText.trim() !== finalText.trim() ||
        (sub?.snapshotWhiteboardStrokesJson ?? '') !==
          (sub?.finalWhiteboardStrokesJson ?? ''));
    const snapBlank = !snapText.trim() && !snapBoard;
    const finalGrade = scoreBrowserBlindAnswer(
      finalText,
      Boolean(finalBoard),
      q.marks,
      q.criteria,
      false,
    );
    const inTimeGrade = !input.reachedOvertime || !edited
      ? finalGrade
      : scoreBrowserBlindAnswer(snapText, Boolean(snapBoard), q.marks, q.criteria, true);

    return {
      index: q.index,
      conceptId: q.conceptId,
      conceptTitle: q.conceptTitle,
      courseTitle: q.courseTitle,
      topicTitle: q.topicTitle,
      lessonTitle: q.lessonTitle,
      prompt: q.prompt,
      marks: q.marks,
      sourceLabel: q.sourceLabel,
      criteria: q.criteria,
      estimatedSeconds: q.estimatedSeconds,
      actualSeconds: sub?.elapsedSeconds ?? 0,
      snapshotText: input.reachedOvertime ? snapText : finalText,
      snapshotWhiteboardDataUrl: input.reachedOvertime && edited ? snapBoard : finalBoard,
      finalText,
      finalWhiteboardDataUrl: finalBoard,
      editedInOvertime: edited,
      gradedBlindTwice: Boolean(input.reachedOvertime && edited && !snapBlank),
      inTimeGrade,
      finalGrade,
    };
  });

  const inTimeMarks = reviewed.reduce((acc, r) => acc + r.inTimeGrade.marksAwarded, 0);
  const finalMarks = reviewed.reduce((acc, r) => acc + r.finalGrade.marksAwarded, 0);
  const totalMarks = reviewed.reduce((acc, r) => acc + r.marks, 0);
  const gain = Math.max(0, finalMarks - inTimeMarks);

  const review: PracticePaperReviewView = {
    paperId: paper.paperId,
    title: paper.title,
    completedAt: new Date().toISOString(),
    targetTotalSeconds: paper.targetTotalSeconds,
    totalElapsedSeconds: input.totalElapsedSeconds,
    reachedOvertime: input.reachedOvertime,
    inTimeMarks,
    finalMarks,
    totalMarks,
    questions: reviewed,
    synthesis: {
      headline:
        input.reachedOvertime && gain > 0
          ? `In-time score ${inTimeMarks}/${totalMarks} -> Final score ${finalMarks}/${totalMarks} (+${gain} marks earned in overtime).`
          : `Completed paper: ${finalMarks}/${totalMarks} marks (${Math.round((finalMarks / Math.max(1, totalMarks)) * 100)}%).`,
      pacingDiagnosis:
        'Check per-question elapsed time below to pinpoint where your time budget went.',
      knowledgeGaps: reviewed
        .filter((r) => r.finalGrade.marksAwarded < r.marks)
        .map(
          (r) =>
            `Q${r.index + 1} ${r.conceptTitle} (${r.finalGrade.marksAwarded}/${r.marks} final)`,
        ),
      strengths: reviewed
        .filter((r) => r.inTimeGrade.marksAwarded >= r.marks)
        .map((r) => `Q${r.index + 1} ${r.conceptTitle} — full marks within target time.`),
      nextSteps:
        'Review any missed mark-scheme criteria below and drill weak concepts in Consolidation.',
    },
  };

  paper.review = review;
  writeBrowserPracticePapers(papers);
  return review;
}

export async function getPracticePaperReview(
  paperId: string,
): Promise<PracticePaperReviewView> {
  if (isTauriRuntime()) {
    return invoke<PracticePaperReviewView>('get_practice_paper_review', { paperId });
  }
  const found = readBrowserPracticePapers().find((p) => p.paperId === paperId)?.review;
  if (!found) throw new Error('Practice review not found');
  return found;
}

export async function cancelPracticePaper(paperId: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('cancel_practice_paper', { paperId });
    return;
  }
  writeBrowserPracticePapers(
    readBrowserPracticePapers().filter((p) => p.paperId !== paperId),
  );
}

