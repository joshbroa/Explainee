import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Square,
  Tag,
  Trash2,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import { speakNarration, stopSpeaking } from '../audio/voice';
import { SceneVisualStage } from '../components/learning/SceneVisualStage';
import { getInitialParamValues, normalizeSlideDeck } from '../lib/slideDeck';
import {
  createConcept,
  createLesson,
  deleteConcept,
  generateLessonAutonomously,
  getCourseDetail,
  listConcepts,
  setLessonTags,
  updateConcept,
  updateLesson,
} from '../lib/tauri';
import { NORDIC } from '../theme/nordic';
import {
  AnimatedSlide,
  AppSettings,
  ConceptRecord,
  CourseDetail,
  QuestionBankItem,
} from '../types/domain';

interface LessonStudioViewProps {
  courseId: string;
  initialLessonId: string | null;
  settings: AppSettings;
  onBackToCourse: () => void;
  onLaunchLesson: (lessonId: string, mode: 'learn' | 'teach') => void;
  onDataMutated: () => void;
}

const PIPELINE_STEPS = [
  {
    title: 'Parse Course & Lesson Context Vault',
    detail: 'Reads PDFs, slide decks, notes, and past exam papers',
  },
  {
    title: 'Structure Interleaved Lesson Loop',
    detail: 'Orders concepts for delayed active recall (Learn -> Teach)',
  },
  {
    title: 'Build Interactive Visual Explainer Scenes',
    detail: 'Generates synced video beats, interactive diagrams, parameter labs & micro-checks',
  },
  {
    title: 'Calibrate Student & Spoiler-Free Mentor Prompts',
    detail: 'Builds exam-style marking schemes while keeping Teaching Goals spoiler-free',
  },
];

function parseSlides(raw: string): AnimatedSlide[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as AnimatedSlide[]) : [];
  } catch {
    return [];
  }
}

function parseQuestions(raw: string): QuestionBankItem[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as QuestionBankItem[]) : [];
  } catch {
    return [];
  }
}

export function LessonStudioView({
  courseId,
  initialLessonId,
  settings,
  onBackToCourse,
  onLaunchLesson,
  onDataMutated,
}: LessonStudioViewProps) {
  const [studioMode, setStudioMode] = useState<'ai' | 'manual'>(
    initialLessonId ? 'manual' : 'ai',
  );
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [activeLessonId, setActiveLessonId] = useState<string | null>(initialLessonId);
  const [concepts, setConcepts] = useState<ConceptRecord[]>([]);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [editorTab, setEditorTab] = useState<'slide' | 'script' | 'prompts' | 'marks'>('slide');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // AI Builder form state
  const [lessonTitleDraft, setLessonTitleDraft] = useState('');
  const [topicIdDraft, setTopicIdDraft] = useState<string>('');
  const [lessonTagsDraft, setLessonTagsDraft] = useState<string[]>([]);
  const [newLessonTagInput, setNewLessonTagInput] = useState('');
  const [previewSceneIdx, setPreviewSceneIdx] = useState<number | null>(null);
  const [previewBeatIdx, setPreviewBeatIdx] = useState(0);
  const [previewParams, setPreviewParams] = useState<Record<string, number>>({});
  const [promptText, setPromptText] = useState(
    'Build a clear, exam-calibrated lesson emphasizing physical intuition first, step-by-step diagrams, and strict mark-scheme questions with spoiler-free mentor goals.',
  );
  const [examCalibration, setExamCalibration] = useState('AQA A-Level (Strict Marks)');
  const [conceptCount, setConceptCount] = useState(3);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [pipelineStep, setPipelineStep] = useState(0);

  // Manual Editor draft state for currently selected concept
  const [conceptTitle, setConceptTitle] = useState('');
  const [teachingGoal, setTeachingGoal] = useState('');
  const [studentPrompt, setStudentPrompt] = useState('');
  const [mentorPrompt, setMentorPrompt] = useState('');
  const [slides, setSlides] = useState<AnimatedSlide[]>([]);
  const [questions, setQuestions] = useState<QuestionBankItem[]>([]);
  const [savingConcept, setSavingConcept] = useState(false);
  const [speakingSlideIdx, setSpeakingSlideIdx] = useState<number | null>(null);

  const flashNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);

  const loadCourseAndConcepts = useCallback(
    async (lessonIdOverride?: string | null) => {
      const courseDetail = await getCourseDetail(courseId);
      setDetail(courseDetail);
      setSelectedAssetIds((prev) =>
        prev.length > 0 ? prev : courseDetail.assets.map((a) => a.id),
      );

      const lid =
        lessonIdOverride !== undefined ? lessonIdOverride : activeLessonId;
      if (lid) {
        const foundLesson = courseDetail.lessons.find((l) => l.id === lid);
        if (foundLesson) {
          setLessonTitleDraft(foundLesson.title);
          setTopicIdDraft(foundLesson.topicId ?? '');
          setLessonTagsDraft(foundLesson.tags ?? []);
        }
        const list = await listConcepts(lid);
        setConcepts(list);
        setSelectedConceptId((prev) =>
          prev && list.some((c) => c.id === prev) ? prev : list[0]?.id ?? null,
        );
      } else {
        setConcepts([]);
        setSelectedConceptId(null);
      }
    },
    [courseId, activeLessonId],
  );

  useEffect(() => {
    void loadCourseAndConcepts(initialLessonId);
    return () => stopSpeaking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, initialLessonId]);

  // Sync manual editor drafts when selected concept changes
  const activeConcept = concepts.find((c) => c.id === selectedConceptId) ?? null;

  const normalizedPreviewScenes = useMemo(() => {
    if (!activeConcept || slides.length === 0) return [];
    return normalizeSlideDeck({
      ...activeConcept,
      title: conceptTitle || activeConcept.title,
      slideDeckJson: JSON.stringify(slides),
    });
  }, [activeConcept, conceptTitle, slides]);

  useEffect(() => {
    setPreviewSceneIdx(null);
    setPreviewBeatIdx(0);
    setPreviewParams({});
  }, [selectedConceptId]);

  const handleSaveLessonTags = async (nextTags: string[]) => {
    if (!activeLessonId) return;
    try {
      const updated = await setLessonTags(activeLessonId, nextTags);
      setLessonTagsDraft(updated.tags ?? []);
      onDataMutated();
      sfx.play('ui_click');
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    stopSpeaking();
    setSpeakingSlideIdx(null);
    if (!activeConcept) {
      setConceptTitle('');
      setTeachingGoal('');
      setStudentPrompt('');
      setMentorPrompt('');
      setSlides([]);
      setQuestions([]);
      return;
    }
    setConceptTitle(activeConcept.title);
    setTeachingGoal(activeConcept.teachingGoal);
    setStudentPrompt(activeConcept.studentPromptContext);
    setMentorPrompt(activeConcept.mentorPromptContext);
    const parsedSlides = parseSlides(activeConcept.slideDeckJson);
    setSlides(
      parsedSlides.length > 0
        ? parsedSlides
        : [
            {
              title: activeConcept.title,
              steps: ['Key intuition point 1'],
              diagramCaption: '',
              narrationScript: '',
              references: [],
            },
          ],
    );
    setQuestions(parseQuestions(activeConcept.questionBankJson));
  }, [activeConcept]);

  const handleToggleAsset = (id: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleGenerateLesson = async () => {
    const title = lessonTitleDraft.trim();
    if (!title) {
      flashNotice('err', 'Enter a lesson title before running the AI Builder.');
      return;
    }

    setGenerating(true);
    setPipelineStep(1);
    const stepTimer1 = window.setTimeout(() => setPipelineStep(2), 350);
    const stepTimer2 = window.setTimeout(() => setPipelineStep(3), 750);

    try {
      const result = await generateLessonAutonomously({
        courseId,
        topicId: topicIdDraft || null,
        lessonId: activeLessonId,
        lessonTitle: title,
        customPrompt: promptText,
        examCalibration,
        conceptCount,
        selectedAssetIds,
      });

      window.clearTimeout(stepTimer1);
      window.clearTimeout(stepTimer2);
      setPipelineStep(4);
      setActiveLessonId(result.lesson.id);
      await loadCourseAndConcepts(result.lesson.id);
      onDataMutated();
      sfx.play('level_up');
      flashNotice(
        'ok',
        `${result.summary} (${result.concepts.length} concepts via ${result.providerId}${
          result.usedMcp ? ' + MCP' : ''
        })`,
      );
      setStudioMode('manual');
    } catch (err) {
      window.clearTimeout(stepTimer1);
      window.clearTimeout(stepTimer2);
      setPipelineStep(0);
      flashNotice('err', err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleAddManualConcept = async () => {
    try {
      let targetLessonId = activeLessonId;
      // Automatically create a draft lesson when adding a concept manually from scratch
      if (!targetLessonId) {
        const createdLesson = await createLesson({
          courseId,
          topicId: topicIdDraft || null,
          title: lessonTitleDraft.trim() || 'Untitled Lesson',
          estimatedMinutes: 15,
        });
        targetLessonId = createdLesson.id;
        setActiveLessonId(createdLesson.id);
        if (!lessonTitleDraft.trim()) {
          setLessonTitleDraft(createdLesson.title);
        }
      }

      const created = await createConcept({
        lessonId: targetLessonId,
        title: `Concept ${concepts.length + 1}`,
        teachingGoal: 'Explain this concept clearly without spoilers.',
        slideDeckJson: JSON.stringify([
          {
            title: `Concept ${concepts.length + 1} Overview`,
            steps: ['Step 1: Introduce the core physical mechanism'],
            diagramCaption: '',
            narrationScript: '',
            references: [],
          },
        ]),
      });
      sfx.play('ui_click');
      await loadCourseAndConcepts(targetLessonId);
      setSelectedConceptId(created.id);
      onDataMutated();
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteManualConcept = async (conceptId: string) => {
    if (!activeLessonId) return;
    try {
      await deleteConcept(conceptId);
      sfx.play('ui_click');
      await loadCourseAndConcepts(activeLessonId);
      onDataMutated();
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveManualConcept = async () => {
    if (!activeConcept) return;
    setSavingConcept(true);
    try {
      await updateConcept({
        id: activeConcept.id,
        title: conceptTitle.trim() || activeConcept.title,
        teachingGoal: teachingGoal.trim(),
        slideDeckJson: JSON.stringify(slides),
        studentPromptContext: studentPrompt,
        mentorPromptContext: mentorPrompt,
        questionBankJson: JSON.stringify(questions),
      });
      sfx.play('ui_click');
      await loadCourseAndConcepts(activeLessonId);
      onDataMutated();
      flashNotice('ok', `Saved "${conceptTitle.trim() || activeConcept.title}" to SQLite`);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    } finally {
      setSavingConcept(false);
    }
  };

  const handlePublishLesson = async () => {
    if (!activeLessonId) return;
    try {
      await updateLesson({ id: activeLessonId, status: 'ready' });
      sfx.play('gem_clink');
      onDataMutated();
      flashNotice('ok', 'Lesson marked ready in course syllabus');
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handlePreviewSlideVoice = async (slideIdx: number, script: string) => {
    if (speakingSlideIdx === slideIdx) {
      stopSpeaking();
      setSpeakingSlideIdx(null);
      return;
    }
    setSpeakingSlideIdx(slideIdx);
    await speakNarration(script, settings, () => setSpeakingSlideIdx(null));
  };

  const activeLesson = detail?.lessons.find((l) => l.id === activeLessonId) ?? null;

  return (
    <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-white">
      {/* Studio Mode Switcher Bar */}
      <header className="h-11 px-4 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              sfx.play('nav_switch');
              onBackToCourse();
            }}
            className={`h-7 px-2 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer shrink-0 ${NORDIC.ghostBtn}`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Syllabus</span>
          </button>

          <div className="inline-flex bg-[#F1F5F9] p-0.5 rounded-md border border-[#E2E8F0] shrink-0">
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setStudioMode('ai');
              }}
              className={`h-7 px-3 rounded text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                studioMode === 'ai'
                  ? 'bg-white text-[#2563EB] shadow-2xs ring-1 ring-[#E2E8F0]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>AI Agent Builder</span>
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setStudioMode('manual');
              }}
              className={`h-7 px-3 rounded text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                studioMode === 'manual'
                  ? 'bg-white text-[#2563EB] shadow-2xs ring-1 ring-[#E2E8F0]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Manual Editor</span>
            </button>
          </div>

          <span className="text-[12px] text-[#64748B] truncate">
            {activeLesson ? activeLesson.title : 'New Lesson Draft'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeLesson && concepts.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  sfx.play('nav_switch');
                  onLaunchLesson(activeLesson.id, 'learn');
                }}
                className={`h-7 px-2.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              >
                Preview Slides
              </button>
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  sfx.play('nav_switch');
                  onLaunchLesson(activeLesson.id, 'teach');
                }}
                className={`h-7 px-3 text-[12px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
              >
                Start Teaching
              </button>
            </>
          )}
          {activeLesson && (
            <button
              type="button"
              onClick={() => void handlePublishLesson()}
              className={`h-7 px-3 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
            >
              Mark Ready
            </button>
          )}
        </div>
      </header>

      {notice && (
        <div
          className={`px-4 py-1.5 text-[11px] font-medium border-b flex items-center justify-between shrink-0 ${
            notice.kind === 'ok'
              ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#CA3431]'
          }`}
        >
          <span className="truncate">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer ml-2">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {studioMode === 'ai' ? (
        <div className={`flex-1 min-h-0 flex overflow-hidden ${NORDIC.workspaceWrap}`}>
          {/* Left 58%: Prompt & Context Vault Selection */}
          <section className="w-[58%] h-full bg-white p-5 overflow-y-auto space-y-4">
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-7 space-y-1.5">
                <label className="text-[12px] font-semibold text-[#0F172A] block">
                  Lesson Title
                </label>
                <input
                  type="text"
                  placeholder="e.g. Lesson 4: Diffraction Gratings"
                  value={lessonTitleDraft}
                  onChange={(e) => setLessonTitleDraft(e.target.value)}
                  className="w-full h-9 px-3 bg-[#F8FAFC] border border-[#CBD5E1] focus:border-[#2563EB] outline-none rounded-md text-[13px] text-[#0F172A]"
                />
              </div>

              <div className="col-span-5 space-y-1.5">
                <label className="text-[12px] font-semibold text-[#0F172A] block">
                  Optional Topic
                </label>
                <select
                  value={topicIdDraft}
                  onChange={(e) => setTopicIdDraft(e.target.value)}
                  className="w-full h-9 px-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[12px] text-[#334155]"
                >
                  <option value="">Standalone (No Topic)</option>
                  {detail?.topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[12px] font-semibold text-[#0F172A] block">
                Custom Tailoring Prompt
              </label>
              <textarea
                rows={4}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                className="w-full p-3 bg-[#F8FAFC] border border-[#CBD5E1] focus:border-[#2563EB] outline-none rounded-lg text-[13px] leading-relaxed text-[#0F172A] resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-1.5">
                <label className="text-[11px] font-semibold text-[#475569] block">
                  Exam Board / Rubric Calibration
                </label>
                <input
                  type="text"
                  value={examCalibration}
                  onChange={(e) => setExamCalibration(e.target.value)}
                  className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A]"
                />
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-1.5">
                <label className="text-[11px] font-semibold text-[#475569] block">
                  Target Concepts (Interleaved Loop)
                </label>
                <select
                  value={conceptCount}
                  onChange={(e) => setConceptCount(Number(e.target.value))}
                  className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A] font-mono-tabular"
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'Concept' : 'Concepts'} · {n} Teach Turns
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Course & Lesson Context Vault Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#0F172A]">
                  Context Vault Sources ({selectedAssetIds.length} selected)
                </span>
                <span className="text-[11px] text-[#64748B]">
                  Course & lesson files automatically attached
                </span>
              </div>
              {detail && detail.assets.length > 0 ? (
                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] max-h-44 overflow-y-auto">
                  {detail.assets.map((asset) => {
                    const checked = selectedAssetIds.includes(asset.id);
                    return (
                      <label
                        key={asset.id}
                        className="px-3 py-2 flex items-center justify-between gap-2.5 hover:bg-[#F8FAFC] cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleAsset(asset.id)}
                            className="accent-[#2563EB]"
                          />
                          <FileText className="w-3.5 h-3.5 text-[#475569] shrink-0" />
                          <span className="text-[12px] text-[#0F172A] truncate">
                            {asset.originalFilename}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#64748B] font-mono-tabular shrink-0">
                          {asset.assetKind}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <div className="border border-dashed border-[#CBD5E1] rounded-lg p-3.5 bg-[#F8FAFC] text-[12px] text-[#64748B]">
                  No files in Course Context Vault yet. You can still generate a lesson from your prompt or return to Syllabus to upload PDFs/slides.
                </div>
              )}
            </div>
          </section>

          {/* Right 42%: Agent Generation Pipeline */}
          <section className="w-[42%] h-full bg-white p-5 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className={NORDIC.paneHeadingClass}>Generation Pipeline</h3>
                <span className="text-[11px] text-[#2563EB] font-semibold font-mono-tabular">
                  Step {Math.min(pipelineStep, 4)} / 4
                </span>
              </div>

              <div className="space-y-2.5">
                {PIPELINE_STEPS.map((step, idx) => {
                  const done = pipelineStep > idx;
                  const active = generating && pipelineStep === idx;
                  return (
                    <div
                      key={step.title}
                      className={`p-3 rounded-lg border transition-colors ${
                        active
                          ? 'bg-[#EFF6FF]/60 border-[#BFDBFE]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {done ? (
                            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                          ) : active ? (
                            <RefreshCw className="w-4 h-4 text-[#2563EB] animate-spin shrink-0" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border border-[#CBD5E1] shrink-0" />
                          )}
                          <span className="text-[12px] font-semibold text-[#0F172A]">
                            {step.title}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#64748B]">
                          {done ? 'Done' : active ? 'Running' : 'Ready'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-1 pl-6">{step.detail}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
              <div className="text-[11px] text-[#64748B] min-w-0 truncate font-mono-tabular">
                Provider: {settings.aiProviderId}
                {settings.mcpEnabled && settings.aiTier === 'cli' ? ' · MCP On' : ''}
              </div>
              <button
                type="button"
                disabled={generating || !lessonTitleDraft.trim()}
                onClick={() => void handleGenerateLesson()}
                className={`h-8 px-4 inline-flex items-center gap-1.5 text-[12px] font-semibold shrink-0 cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>{generating ? 'Building...' : 'Build Lesson'}</span>
              </button>
            </div>
          </section>
        </div>
      ) : (
        <div className={`flex-1 min-h-0 flex overflow-hidden ${NORDIC.workspaceWrap}`}>
          {/* Left 30%: Lesson Metadata + Concept Outline */}
          <aside className="w-[30%] h-full bg-white flex flex-col overflow-hidden">
            {/* Inline Manual Lesson Title & Topic Bar */}
            <div className="p-3 bg-[#F8FAFC] border-b border-[#E2E8F0] space-y-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Manual lesson title..."
                  value={lessonTitleDraft}
                  onChange={(e) => setLessonTitleDraft(e.target.value)}
                  onBlur={() => {
                    if (activeLessonId && lessonTitleDraft.trim()) {
                      void updateLesson({
                        id: activeLessonId,
                        title: lessonTitleDraft.trim(),
                      }).then(() => onDataMutated());
                    }
                  }}
                  className="flex-1 min-w-0 h-8 px-2.5 bg-white border border-[#CBD5E1] focus:border-[#2563EB] outline-none rounded text-[12px] font-semibold text-[#0F172A]"
                />
              </div>
              <select
                value={topicIdDraft}
                onChange={(e) => {
                  const nextTopic = e.target.value;
                  setTopicIdDraft(nextTopic);
                  if (activeLessonId) {
                    void updateLesson({
                      id: activeLessonId,
                      topicId: nextTopic || null,
                    }).then(() => onDataMutated());
                  }
                }}
                className="w-full h-7 px-2 bg-white border border-[#CBD5E1] rounded text-[11px] text-[#334155]"
              >
                <option value="">Standalone (No Topic)</option>
                {detail?.topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>

              {/* Lesson Tags Editor */}
              {activeLessonId && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1">
                    {lessonTagsDraft.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[10.5px] font-medium text-[#334155]"
                      >
                        <Tag className="w-2.5 h-2.5 text-[#64748B]" />
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleSaveLessonTags(
                              lessonTagsDraft.filter((t) => t !== tag),
                            )
                          }
                          className="text-[#94A3B8] hover:text-[#CA3431] cursor-pointer"
                          aria-label={`Remove tag ${tag}`}
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newLessonTagInput}
                      onChange={(e) => setNewLessonTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newLessonTagInput.trim()) {
                          e.preventDefault();
                          const next = [...lessonTagsDraft, newLessonTagInput.trim()];
                          setNewLessonTagInput('');
                          void handleSaveLessonTags(next);
                        }
                      }}
                      placeholder="Add lesson tag + Enter..."
                      className="flex-1 min-w-0 h-6 px-2 bg-white border border-[#CBD5E1] rounded text-[11px] text-[#334155] focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="button"
                      disabled={!newLessonTagInput.trim()}
                      onClick={() => {
                        if (!newLessonTagInput.trim()) return;
                        const next = [...lessonTagsDraft, newLessonTagInput.trim()];
                        setNewLessonTagInput('');
                        void handleSaveLessonTags(next);
                      }}
                      className={`h-6 px-2 text-[10.5px] font-medium cursor-pointer disabled:opacity-40 ${NORDIC.secondaryBtn}`}
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}
            </div>

            <header className="h-10 px-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
              <span className="text-[12px] font-semibold text-[#0F172A]">
                Concepts ({concepts.length})
              </span>
              <button
                type="button"
                onClick={() => void handleAddManualConcept()}
                className={`h-6 px-2 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${NORDIC.ghostBtn}`}
              >
                <Plus className="w-3 h-3" />
                <span>Add</span>
              </button>
            </header>
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
              {concepts.length === 0 ? (
                <div className="p-4 text-[12px] text-[#64748B]">
                  No concepts yet. Build with the AI Agent or click Add.
                </div>
              ) : (
                concepts.map((c, idx) => {
                  const selected = c.id === selectedConceptId;
                  return (
                    <div
                      key={c.id}
                      className={`px-4 py-3 flex items-center justify-between gap-2 transition-colors ${
                        selected ? 'bg-[#EFF6FF]/70' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          setSelectedConceptId(c.id);
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span
                          className={`text-[11px] font-semibold font-mono-tabular shrink-0 ${
                            selected ? 'text-[#2563EB]' : 'text-[#64748B]'
                          }`}
                        >
                          C{idx + 1}
                        </span>
                        <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                          {c.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteManualConcept(c.id)}
                        className="h-6 w-6 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] cursor-pointer shrink-0"
                        title="Delete concept"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right 70%: Slide / Script / Agent Prompts / Marking Scheme Editor */}
          <section className="w-[70%] h-full bg-white flex flex-col overflow-hidden">
            {!activeConcept ? (
              <div className="flex-1 flex items-center justify-center p-6 text-[12px] text-[#64748B]">
                Select a concept on the left to edit slides, narration scripts, agent prompts, and marking schemes.
              </div>
            ) : (
              <>
                <header className="h-10 px-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-4">
                    {(
                      [
                        { id: 'slide', label: 'Slide Content' },
                        { id: 'script', label: 'Narration Script' },
                        { id: 'prompts', label: 'Agent Prompts' },
                        { id: 'marks', label: 'Marking Scheme' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          setEditorTab(t.id);
                        }}
                        className={`h-10 text-[12px] font-medium border-b-2 transition-colors cursor-pointer ${
                          editorTab === t.id
                            ? 'border-[#2563EB] text-[#2563EB]'
                            : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={savingConcept}
                    onClick={() => void handleSaveManualConcept()}
                    className={`h-7 px-3 inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
                  >
                    <Save className="w-3 h-3" />
                    <span>{savingConcept ? 'Saving...' : 'Save Concept'}</span>
                  </button>
                </header>

                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                  {/* Concept Title shared across tabs */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-[#475569] block">
                      Concept Title
                    </label>
                    <input
                      type="text"
                      value={conceptTitle}
                      onChange={(e) => setConceptTitle(e.target.value)}
                      className="w-full h-9 px-3 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[13px] font-medium text-[#0F172A]"
                    />
                  </div>

                  {editorTab === 'slide' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#0F172A]">
                          Interactive Explainer Scenes ({slides.length})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSlides((prev) => [
                              ...prev,
                              {
                                title: `Scene ${prev.length + 1}`,
                                keyTakeaway: '',
                                visual: {
                                  kind: 'timeline_sequence',
                                  caption: `Scene ${prev.length + 1} — Process Breakdown`,
                                  stages: [
                                    {
                                      id: 'st-1',
                                      stepLabel: 'STEP 01',
                                      title: 'Key Mechanism',
                                      summary: 'Introduce the core causal relationship clearly.',
                                      stateBadge: 'Setup',
                                      tone: 'primary',
                                    },
                                  ],
                                },
                                beats: [
                                  {
                                    id: `beat-${prev.length + 1}-1`,
                                    label: 'Core idea',
                                    headline: 'Introduce the core mechanism',
                                    explanation: 'Explain what physically happens before showing formulas.',
                                    narration: 'Let us walk through the core mechanism step by step.',
                                    highlightIds: ['st-1'],
                                  },
                                ],
                                steps: ['Explain what physically happens before showing formulas.'],
                                diagramCaption: '',
                                narrationScript: 'Let us walk through the core mechanism step by step.',
                                references: [],
                              },
                            ])
                          }
                          className={`h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Scene</span>
                        </button>
                      </div>

                      {slides.map((slide, sIdx) => {
                        const visualKind = slide.visual?.kind ?? 'timeline_sequence';
                        const hasBeats = Array.isArray(slide.beats) && slide.beats.length > 0;

                        return (
                          <div
                            key={sIdx}
                            className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-semibold text-[#2563EB] font-mono-tabular">
                                  Scene 0{sIdx + 1}
                                </span>
                                <span className="text-[10.5px] font-mono-tabular px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#475569]">
                                  {visualKind.replace(/_/g, ' ')}
                                </span>
                                {slide.checkpoint && (
                                  <span className="text-[10.5px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8]">
                                    Pause &amp; Predict
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    sfx.play('ui_click');
                                    if (previewSceneIdx === sIdx) {
                                      setPreviewSceneIdx(null);
                                    } else {
                                      const scene = normalizedPreviewScenes[sIdx];
                                      setPreviewSceneIdx(sIdx);
                                      setPreviewBeatIdx(0);
                                      setPreviewParams(
                                        scene ? getInitialParamValues(scene.visual) : {},
                                      );
                                    }
                                  }}
                                  className={`h-6 px-2 inline-flex items-center gap-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                                    previewSceneIdx === sIdx
                                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                                      : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#F1F5F9]'
                                  }`}
                                  title="Toggle live interactive stage preview"
                                >
                                  {previewSceneIdx === sIdx ? (
                                    <>
                                      <EyeOff className="w-3 h-3" />
                                      <span>Hide Preview</span>
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="w-3 h-3" />
                                      <span>Live Preview</span>
                                    </>
                                  )}
                                </button>
                                {slides.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (previewSceneIdx === sIdx) setPreviewSceneIdx(null);
                                      setSlides((prev) => prev.filter((_, i) => i !== sIdx));
                                    }}
                                    className="text-[#64748B] hover:text-[#CA3431] cursor-pointer"
                                    title="Delete scene"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Live Interactive Scene Preview (renders exact SceneVisualStage engine) */}
                            {previewSceneIdx === sIdx &&
                              normalizedPreviewScenes[sIdx] && (() => {
                                const scene = normalizedPreviewScenes[sIdx];
                                const clampedBeatIdx = Math.min(
                                  previewBeatIdx,
                                  Math.max(0, scene.beats.length - 1),
                                );
                                const activeBeat = scene.beats[clampedBeatIdx] ?? scene.beats[0];
                                return (
                                  <div className="rounded-lg border border-[#CBD5E1] bg-white overflow-hidden space-y-0">
                                    <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2 flex-wrap">
                                      <span className="text-[11px] font-semibold text-[#0F172A]">
                                        Live Stage Preview
                                      </span>
                                      <div className="flex items-center gap-1 flex-wrap">
                                        {scene.beats.map((b, bi) => (
                                          <button
                                            key={b.id || bi}
                                            type="button"
                                            onClick={() => {
                                              sfx.play('ui_click');
                                              setPreviewBeatIdx(bi);
                                              if (b.paramPreset) {
                                                setPreviewParams((prev) => ({
                                                  ...prev,
                                                  ...b.paramPreset,
                                                }));
                                              }
                                            }}
                                            className={`h-6 px-2 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                                              bi === clampedBeatIdx
                                                ? 'bg-[#2563EB] text-white'
                                                : 'bg-white border border-[#CBD5E1] text-[#475569] hover:text-[#0F172A]'
                                            }`}
                                          >
                                            Beat {bi + 1}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                    <div className="h-[360px] w-full flex flex-col overflow-hidden">
                                      <SceneVisualStage
                                        sceneTitle={scene.title}
                                        sceneNumber={sIdx + 1}
                                        visual={scene.visual}
                                        beats={scene.beats}
                                        activeBeat={activeBeat}
                                        beatIndex={clampedBeatIdx}
                                        beatProgress={1}
                                        params={previewParams}
                                        onParamChange={(k, v) =>
                                          setPreviewParams((prev) => ({ ...prev, [k]: v }))
                                        }
                                        onResetParams={() =>
                                          setPreviewParams(getInitialParamValues(scene.visual))
                                        }
                                        isMinimalMotion={settings.animationIntensity === 'minimal'}
                                        isPlaying={false}
                                      />
                                    </div>
                                  </div>
                                );
                              })()}

                            <input
                              type="text"
                              placeholder="Scene Headline"
                              value={slide.title}
                              onChange={(e) =>
                                setSlides((prev) =>
                                  prev.map((s, i) =>
                                    i === sIdx ? { ...s, title: e.target.value } : s,
                                  ),
                                )
                              }
                              className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] font-medium text-[#0F172A]"
                            />

                            <input
                              type="text"
                              placeholder="Key Takeaway (shown in Companion Rail)"
                              value={slide.keyTakeaway ?? ''}
                              onChange={(e) =>
                                setSlides((prev) =>
                                  prev.map((s, i) =>
                                    i === sIdx ? { ...s, keyTakeaway: e.target.value } : s,
                                  ),
                                )
                              }
                              className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#334155]"
                            />

                            {hasBeats ? (
                              <div className="space-y-2 pt-1">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-[#475569]">
                                    Synchronized Video Beats ({slide.beats!.length})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSlides((prev) =>
                                        prev.map((s, i) => {
                                          if (i !== sIdx) return s;
                                          const nextBeats = [
                                            ...(s.beats ?? []),
                                            {
                                              id: `beat-${sIdx + 1}-${(s.beats?.length ?? 0) + 1}`,
                                              label: `Beat ${(s.beats?.length ?? 0) + 1}`,
                                              headline: 'New explanation beat',
                                              explanation: 'Describe this visual step clearly.',
                                              narration: 'Describe this visual step clearly.',
                                            },
                                          ];
                                          return {
                                            ...s,
                                            beats: nextBeats,
                                            steps: nextBeats.map((b) => b.explanation),
                                          };
                                        }),
                                      )
                                    }
                                    className="text-[11px] font-medium text-[#2563EB] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Add Beat</span>
                                  </button>
                                </div>

                                {slide.beats!.map((beat, bIdx) => (
                                  <div
                                    key={beat.id || bIdx}
                                    className="p-2.5 bg-white border border-[#E2E8F0] rounded-md space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[10.5px] font-mono-tabular font-semibold text-[#64748B]">
                                        Beat 0{bIdx + 1}
                                      </span>
                                      {slide.beats!.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSlides((prev) =>
                                              prev.map((s, i) => {
                                                if (i !== sIdx) return s;
                                                const nextBeats = (s.beats ?? []).filter(
                                                  (_, bi) => bi !== bIdx,
                                                );
                                                return {
                                                  ...s,
                                                  beats: nextBeats,
                                                  steps: nextBeats.map((b) => b.explanation),
                                                };
                                              }),
                                            )
                                          }
                                          className="text-[#94A3B8] hover:text-[#CA3431] cursor-pointer"
                                          title="Remove beat"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                    <input
                                      type="text"
                                      placeholder="Beat headline"
                                      value={beat.headline}
                                      onChange={(e) =>
                                        setSlides((prev) =>
                                          prev.map((s, i) => {
                                            if (i !== sIdx) return s;
                                            const nextBeats = (s.beats ?? []).map((b, bi) =>
                                              bi === bIdx
                                                ? { ...b, headline: e.target.value, label: e.target.value.slice(0, 24) }
                                                : b,
                                            );
                                            return { ...s, beats: nextBeats };
                                          }),
                                        )
                                      }
                                      className="w-full h-7 px-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded text-[11.5px] font-medium text-[#0F172A]"
                                    />
                                    <textarea
                                      rows={2}
                                      placeholder="Beat explanation shown on stage & in notes"
                                      value={beat.explanation}
                                      onChange={(e) =>
                                        setSlides((prev) =>
                                          prev.map((s, i) => {
                                            if (i !== sIdx) return s;
                                            const nextBeats = (s.beats ?? []).map((b, bi) =>
                                              bi === bIdx
                                                ? { ...b, explanation: e.target.value }
                                                : b,
                                            );
                                            return {
                                              ...s,
                                              beats: nextBeats,
                                              steps: nextBeats.map((b) => b.explanation),
                                            };
                                          }),
                                        )
                                      }
                                      className="w-full p-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded text-[11.5px] text-[#334155] resize-none"
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <textarea
                                rows={3}
                                placeholder="Step-reveal bullet points (one step per line)"
                                value={slide.steps.join('\n')}
                                onChange={(e) =>
                                  setSlides((prev) =>
                                    prev.map((s, i) =>
                                      i === sIdx
                                        ? {
                                            ...s,
                                            steps: e.target.value
                                              .split('\n')
                                              .filter((l) => l.length > 0),
                                          }
                                        : s,
                                    ),
                                  )
                                }
                                className="w-full p-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A] resize-none"
                              />
                            )}

                            <input
                              type="text"
                              placeholder="Visual stage caption (optional)"
                              value={slide.visual?.caption ?? slide.diagramCaption ?? ''}
                              onChange={(e) =>
                                setSlides((prev) =>
                                  prev.map((s, i) =>
                                    i === sIdx
                                      ? {
                                          ...s,
                                          diagramCaption: e.target.value,
                                          visual: s.visual
                                            ? { ...s.visual, caption: e.target.value }
                                            : s.visual,
                                        }
                                      : s,
                                  ),
                                )
                              }
                              className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#334155]"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {editorTab === 'script' && (
                    <div className="space-y-3">
                      {slides.map((slide, sIdx) => {
                        const hasBeats = Array.isArray(slide.beats) && slide.beats.length > 0;
                        const combinedScript = hasBeats
                          ? slide.beats!.map((b) => b.narration).join(' ')
                          : slide.narrationScript;

                        return (
                          <div
                            key={sIdx}
                            className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[12px] font-semibold text-[#0F172A]">
                                Scene 0{sIdx + 1}: {slide.title}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void handlePreviewSlideVoice(sIdx, combinedScript)
                                }
                                className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                              >
                                {speakingSlideIdx === sIdx ? (
                                  <>
                                    <Square className="w-3 h-3 text-[#E11D48]" />
                                    <span>Stop</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="w-3 h-3 text-[#2563EB]" />
                                    <span>Preview TTS</span>
                                  </>
                                )}
                              </button>
                            </div>

                            {hasBeats ? (
                              <div className="space-y-2">
                                {slide.beats!.map((beat, bIdx) => (
                                  <div key={beat.id || bIdx} className="space-y-1">
                                    <label className="text-[11px] font-medium text-[#475569] block">
                                      Beat 0{bIdx + 1} · {beat.headline}
                                    </label>
                                    <textarea
                                      rows={2}
                                      placeholder="Spoken voiceover for this beat..."
                                      value={beat.narration}
                                      onChange={(e) =>
                                        setSlides((prev) =>
                                          prev.map((s, i) => {
                                            if (i !== sIdx) return s;
                                            const nextBeats = (s.beats ?? []).map((b, bi) =>
                                              bi === bIdx
                                                ? { ...b, narration: e.target.value }
                                                : b,
                                            );
                                            return {
                                              ...s,
                                              beats: nextBeats,
                                              narrationScript: nextBeats
                                                .map((b) => b.narration)
                                                .join(' '),
                                            };
                                          }),
                                        )
                                      }
                                      className="w-full p-2 bg-white border border-[#CBD5E1] rounded text-[12px] leading-relaxed text-[#0F172A] resize-none"
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <textarea
                                rows={4}
                                placeholder="Synced narration voiceover script for this scene..."
                                value={slide.narrationScript}
                                onChange={(e) =>
                                  setSlides((prev) =>
                                    prev.map((s, i) =>
                                      i === sIdx
                                        ? { ...s, narrationScript: e.target.value }
                                        : s,
                                    ),
                                  )
                                }
                                className="w-full p-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] leading-relaxed text-[#0F172A] resize-none"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {editorTab === 'prompts' && (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-semibold text-[#475569] block">
                          Spoiler-Free Teaching Goal (Shown to learner — NEVER put exact answers or formulas here)
                        </label>
                        <textarea
                          rows={2}
                          value={teachingGoal}
                          onChange={(e) => setTeachingGoal(e.target.value)}
                          className="w-full p-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[12px] text-[#0F172A] resize-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[11px] font-semibold text-[#475569] block">
                          Student Agent Prompt Context
                        </label>
                        <textarea
                          rows={3}
                          value={studentPrompt}
                          onChange={(e) => setStudentPrompt(e.target.value)}
                          className="w-full p-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[12px] text-[#0F172A] resize-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[11px] font-semibold text-[#475569] block">
                          Teaching Mentor Guardrail Context
                        </label>
                        <textarea
                          rows={3}
                          value={mentorPrompt}
                          onChange={(e) => setMentorPrompt(e.target.value)}
                          className="w-full p-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[12px] text-[#0F172A] resize-none"
                        />
                      </div>
                    </div>
                  )}

                  {editorTab === 'marks' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#0F172A]">
                          Exam-Style Question Bank & Mark Schemes ({questions.length})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setQuestions((prev) => [
                              ...prev,
                              {
                                prompt: '',
                                marks: 3,
                                sourceLabel: 'Custom Question',
                                criteria: ['Criterion 1', 'Criterion 2', 'Criterion 3'],
                              },
                            ])
                          }
                          className={`h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Question</span>
                        </button>
                      </div>

                      {questions.length === 0 ? (
                        <div className="p-4 border border-dashed border-[#CBD5E1] rounded-md text-[12px] text-[#64748B]">
                          No exam questions configured for this concept yet.
                        </div>
                      ) : (
                        questions.map((q, qIdx) => (
                          <div
                            key={qIdx}
                            className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-[#0F172A] font-mono-tabular">
                                Q{qIdx + 1} · {q.marks} marks
                              </span>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  placeholder="Past Paper source"
                                  value={q.sourceLabel ?? ''}
                                  onChange={(e) =>
                                    setQuestions((prev) =>
                                      prev.map((item, i) =>
                                        i === qIdx
                                          ? { ...item, sourceLabel: e.target.value }
                                          : item,
                                      ),
                                    )
                                  }
                                  className="h-6 px-2 text-[11px] bg-white border border-[#CBD5E1] rounded"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={12}
                                  value={q.marks}
                                  onChange={(e) =>
                                    setQuestions((prev) =>
                                      prev.map((item, i) =>
                                        i === qIdx
                                          ? { ...item, marks: Number(e.target.value) || 1 }
                                          : item,
                                      ),
                                    )
                                  }
                                  className="w-12 h-6 px-1.5 text-[11px] bg-white border border-[#CBD5E1] rounded font-mono-tabular"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQuestions((prev) => prev.filter((_, i) => i !== qIdx))
                                  }
                                  className="text-[#64748B] hover:text-[#CA3431] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <textarea
                              rows={2}
                              placeholder="Student question prompt..."
                              value={q.prompt}
                              onChange={(e) =>
                                setQuestions((prev) =>
                                  prev.map((item, i) =>
                                    i === qIdx ? { ...item, prompt: e.target.value } : item,
                                  ),
                                )
                              }
                              className="w-full p-2 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A] resize-none"
                            />
                            <div className="space-y-1">
                              <div className="text-[11px] font-medium text-[#475569] flex items-center gap-1">
                                <Check className="w-3 h-3 text-[#16A34A]" />
                                <span>Mark-Scheme Criteria (one per line; kept blurred until earned)</span>
                              </div>
                              <textarea
                                rows={3}
                                value={q.criteria.join('\n')}
                                onChange={(e) =>
                                  setQuestions((prev) =>
                                    prev.map((item, i) =>
                                      i === qIdx
                                        ? {
                                            ...item,
                                            criteria: e.target.value
                                              .split('\n')
                                              .filter((l) => l.length > 0),
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                className="w-full p-2 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A] resize-none"
                              />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
