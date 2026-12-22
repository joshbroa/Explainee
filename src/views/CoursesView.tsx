import { DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FileText,
  FileUp,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import {
  addContextAssetFromFile,
  cancelLessonSession,
  createConcept,
  createCourse,
  createLesson,
  createTopic,
  deleteConcept,
  deleteContextAsset,
  deleteCourse,
  deleteLesson,
  deleteTopic,
  exportCourseWithDialog,
  exportLessonWithDialog,
  getContextAssetPreview,
  getCourseDetail,
  importArchiveFromFile,
  importArchiveWithDialog,
  isTauriRuntime,
  listConcepts,
  listCourses,
  pickAndAddContextAssetsNative,
  setCourseTags,
  updateConcept,
  updateContextAssetKind,
  updateCourse,
  updateLesson,
  updateTopic,
} from '../lib/tauri';
import { NORDIC } from '../theme/nordic';
import {
  AssetKind,
  ConceptRecord,
  ContextAssetPreview,
  CourseDetail,
  CourseSummary,
  LessonRecord,
  LessonStatus,
} from '../types/domain';

interface CoursesViewProps {
  initialCourseId: string | null;
  onActiveCourseChange: (courseTitle: string | null) => void;
  onOpenStudio: (courseId: string, lessonId: string | null) => void;
  onLaunchLesson: (lessonId: string, mode: 'learn' | 'teach') => void;
  onDataMutated: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  past_paper: 'Past Paper',
  slides: 'Slides',
  notes: 'Notes',
  document: 'Document',
  image: 'Image',
};

export function CoursesView({
  initialCourseId,
  onActiveCourseChange,
  onOpenStudio,
  onLaunchLesson,
  onDataMutated,
}: CoursesViewProps) {
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(initialCourseId);
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Accordions & filters
  const [openTopics, setOpenTopics] = useState<Record<string, boolean>>({});
  const [vaultFilter, setVaultFilter] = useState<'all' | AssetKind>('all');
  const [isDraggingVault, setIsDraggingVault] = useState(false);
  const [courseSearch, setCourseSearch] = useState('');
  const [activeCourseTagFilter, setActiveCourseTagFilter] = useState<string | null>(null);
  const [activeLessonTagFilter, setActiveLessonTagFilter] = useState<string | null>(null);
  const [addingCourseTag, setAddingCourseTag] = useState(false);
  const [newCourseTagDraft, setNewCourseTagDraft] = useState('');

  // Creation / inline editing states
  const [creatingCourse, setCreatingCourse] = useState(false);
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseDesc, setNewCourseDesc] = useState('');

  const [editingCourseTitle, setEditingCourseTitle] = useState(false);
  const [courseTitleDraft, setCourseTitleDraft] = useState('');

  const [creatingTopic, setCreatingTopic] = useState(false);
  const [newTopicTitle, setNewTopicTitle] = useState('');

  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [topicTitleDraft, setTopicTitleDraft] = useState('');

  const [creatingLessonForTopic, setCreatingLessonForTopic] = useState<string | 'none' | null>(null);
  const [newLessonTitle, setNewLessonTitle] = useState('');
  const [newLessonMinutes, setNewLessonMinutes] = useState(15);

  // Selected Lesson Inspector (Concepts + Lesson-level Vault)
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [concepts, setConcepts] = useState<ConceptRecord[]>([]);
  const [newConceptTitle, setNewConceptTitle] = useState('');
  const [newConceptGoal, setNewConceptGoal] = useState('');
  const [editingConceptId, setEditingConceptId] = useState<string | null>(null);
  const [conceptTitleDraft, setConceptTitleDraft] = useState('');
  const [conceptGoalDraft, setConceptGoalDraft] = useState('');

  // Asset Preview Modal
  const [assetPreview, setAssetPreview] = useState<ContextAssetPreview | null>(null);
  const [cancelLessonTarget, setCancelLessonTarget] = useState<LessonRecord | null>(null);
  const [cancellingLesson, setCancellingLesson] = useState(false);

  // Hidden file inputs for browser upload / archive import
  const vaultFileInputRef = useRef<HTMLInputElement | null>(null);
  const lessonVaultFileInputRef = useRef<HTMLInputElement | null>(null);
  const archiveImportInputRef = useRef<HTMLInputElement | null>(null);

  const flashNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);

  const loadCoursesAndDetail = useCallback(
    async (preferredCourseId?: string | null) => {
      try {
        const list = await listCourses();
        setCourses(list);

        const targetId =
          preferredCourseId !== undefined
            ? preferredCourseId
            : selectedCourseId && list.some((c) => c.id === selectedCourseId)
              ? selectedCourseId
              : list[0]?.id ?? null;

        setSelectedCourseId(targetId);

        if (targetId) {
          const courseDetail = await getCourseDetail(targetId);
          setDetail(courseDetail);
          onActiveCourseChange(courseDetail.course.title);
          setOpenTopics((prev) => {
            const next = { ...prev };
            for (const t of courseDetail.topics) {
              if (next[t.id] === undefined) next[t.id] = true;
            }
            return next;
          });
        } else {
          setDetail(null);
          onActiveCourseChange(null);
        }
      } catch (err) {
        flashNotice('err', err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [selectedCourseId, onActiveCourseChange, flashNotice],
  );

  useEffect(() => {
    void loadCoursesAndDetail(initialCourseId ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCourseId]);

  const loadConceptsForLesson = useCallback(async (lessonId: string | null) => {
    if (!lessonId) {
      setConcepts([]);
      return;
    }
    try {
      const list = await listConcepts(lessonId);
      setConcepts(list);
    } catch {
      setConcepts([]);
    }
  }, []);

  useEffect(() => {
    void loadConceptsForLesson(selectedLessonId);
  }, [selectedLessonId, loadConceptsForLesson]);

  // Auto-refresh courses & active lesson when external desktop AI apps write via External MCP
  useEffect(() => {
    const refreshLive = () => {
      void loadCoursesAndDetail();
      if (selectedLessonId) {
        void loadConceptsForLesson(selectedLessonId);
      }
    };
    window.addEventListener('focus', refreshLive);
    let unlisten: (() => void) | null = null;
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/event')
        .then(({ listen }) => listen('external-mcp-data-changed', refreshLive))
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {
          // ignore
        });
    }
    return () => {
      window.removeEventListener('focus', refreshLive);
      unlisten?.();
    };
  }, [loadCoursesAndDetail, loadConceptsForLesson, selectedLessonId]);

  const refreshAll = async (targetCourseId?: string | null) => {
    await loadCoursesAndDetail(targetCourseId);
    if (selectedLessonId) {
      await loadConceptsForLesson(selectedLessonId);
    }
    onDataMutated();
  };

  // --- Handlers: Courses ---
  const handleCreateCourse = async () => {
    const title = newCourseTitle.trim();
    if (!title) return;
    try {
      const created = await createCourse({
        title,
        description: newCourseDesc.trim(),
      });
      sfx.play('ui_click');
      setNewCourseTitle('');
      setNewCourseDesc('');
      setCreatingCourse(false);
      setSelectedLessonId(null);
      await refreshAll(created.id);
      flashNotice('ok', `Created course "${created.title}"`);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRenameCourse = async () => {
    if (!detail || !courseTitleDraft.trim()) return;
    try {
      await updateCourse({ id: detail.course.id, title: courseTitleDraft.trim() });
      sfx.play('ui_click');
      setEditingCourseTitle(false);
      await refreshAll(detail.course.id);
      flashNotice('ok', 'Course updated');
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteCourse = async (courseId: string, title: string) => {
    try {
      await deleteCourse(courseId);
      sfx.play('ui_click');
      if (selectedCourseId === courseId) {
        setSelectedLessonId(null);
      }
      await refreshAll(null);
      flashNotice('ok', `Deleted course "${title}"`);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  // --- Handlers: Topics ---
  const handleCreateTopic = async () => {
    if (!detail || !newTopicTitle.trim()) return;
    try {
      const created = await createTopic({
        courseId: detail.course.id,
        title: newTopicTitle.trim(),
      });
      sfx.play('ui_click');
      setNewTopicTitle('');
      setCreatingTopic(false);
      setOpenTopics((p) => ({ ...p, [created.id]: true }));
      await refreshAll(detail.course.id);
      flashNotice('ok', `Added topic "${created.title}"`);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveTopicTitle = async (topicId: string) => {
    if (!detail || !topicTitleDraft.trim()) return;
    try {
      await updateTopic({ id: topicId, title: topicTitleDraft.trim() });
      sfx.play('ui_click');
      setEditingTopicId(null);
      await refreshAll(detail.course.id);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteTopic = async (topicId: string) => {
    if (!detail) return;
    try {
      await deleteTopic(topicId);
      sfx.play('ui_click');
      await refreshAll(detail.course.id);
      flashNotice('ok', 'Topic removed (lessons moved to Ungrouped)');
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  // --- Handlers: Lessons ---
  const handleCreateLesson = async () => {
    if (!detail || !newLessonTitle.trim() || creatingLessonForTopic === null) return;
    try {
      const topicId = creatingLessonForTopic === 'none' ? null : creatingLessonForTopic;
      const created = await createLesson({
        courseId: detail.course.id,
        topicId,
        title: newLessonTitle.trim(),
        estimatedMinutes: newLessonMinutes,
      });
      sfx.play('ui_click');
      setNewLessonTitle('');
      setNewLessonMinutes(15);
      setCreatingLessonForTopic(null);
      setSelectedLessonId(created.id);
      await refreshAll(detail.course.id);
      flashNotice('ok', `Created lesson "${created.title}"`);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateLessonField = async (
    lesson: LessonRecord,
    patch: {
      title?: string;
      topicId?: string | null;
      estimatedMinutes?: number;
      status?: LessonStatus;
    },
  ) => {
    if (!detail) return;
    try {
      await updateLesson({ id: lesson.id, ...patch });
      sfx.play('ui_click');
      await refreshAll(detail.course.id);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteLesson = async (lessonId: string) => {
    if (!detail) return;
    try {
      await deleteLesson(lessonId);
      sfx.play('ui_click');
      if (selectedLessonId === lessonId) setSelectedLessonId(null);
      await refreshAll(detail.course.id);
      flashNotice('ok', 'Lesson deleted');
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  // --- Handlers: Concepts ---
  const handleCreateConcept = async () => {
    if (!detail || !selectedLessonId || !newConceptTitle.trim()) return;
    try {
      await createConcept({
        lessonId: selectedLessonId,
        title: newConceptTitle.trim(),
        teachingGoal: newConceptGoal.trim(),
      });
      sfx.play('ui_click');
      setNewConceptTitle('');
      setNewConceptGoal('');
      await refreshAll(detail.course.id);
      await loadConceptsForLesson(selectedLessonId);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveConcept = async (conceptId: string) => {
    if (!detail || !selectedLessonId || !conceptTitleDraft.trim()) return;
    try {
      await updateConcept({
        id: conceptId,
        title: conceptTitleDraft.trim(),
        teachingGoal: conceptGoalDraft.trim(),
      });
      sfx.play('ui_click');
      setEditingConceptId(null);
      await loadConceptsForLesson(selectedLessonId);
      await refreshAll(detail.course.id);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteConcept = async (conceptId: string) => {
    if (!detail || !selectedLessonId) return;
    try {
      await deleteConcept(conceptId);
      sfx.play('ui_click');
      await loadConceptsForLesson(selectedLessonId);
      await refreshAll(detail.course.id);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  // --- Handlers: Context Vault ---
  const handleAddFiles = async (files: FileList | null, lessonId: string | null) => {
    if (!detail || !files || files.length === 0) return;
    try {
      let count = 0;
      for (const file of Array.from(files)) {
        await addContextAssetFromFile(detail.course.id, lessonId, file);
        count += 1;
      }
      sfx.play('ui_click');
      await refreshAll(detail.course.id);
      flashNotice(
        'ok',
        `Indexed ${count} ${count === 1 ? 'file' : 'files'} into ${
          lessonId ? 'Lesson' : 'Course'
        } Context Vault`,
      );
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleBrowseVaultFiles = async (lessonId: string | null) => {
    if (!detail) return;
    if (isTauriRuntime()) {
      try {
        const added = await pickAndAddContextAssetsNative(detail.course.id, lessonId);
        if (added.length > 0) {
          sfx.play('ui_click');
          await refreshAll(detail.course.id);
          flashNotice(
            'ok',
            `Indexed ${added.length} ${added.length === 1 ? 'file' : 'files'} locally`,
          );
        }
      } catch (err) {
        flashNotice('err', err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (lessonId) {
      lessonVaultFileInputRef.current?.click();
    } else {
      vaultFileInputRef.current?.click();
    }
  };

  const handleVaultDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingVault(false);
    await handleAddFiles(e.dataTransfer.files, null);
  };

  const handleInspectAsset = async (assetId: string) => {
    try {
      const preview = await getContextAssetPreview(assetId);
      sfx.play('ui_click');
      setAssetPreview(preview);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    if (!detail) return;
    try {
      await deleteContextAsset(assetId);
      sfx.play('ui_click');
      if (assetPreview?.asset.id === assetId) setAssetPreview(null);
      await refreshAll(detail.course.id);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  // --- Handlers: .explainee Export / Import ---
  const handleExportCourse = async () => {
    if (!detail) return;
    try {
      const saved = await exportCourseWithDialog(detail.course.id, detail.course.title);
      if (saved) {
        sfx.play('gem_clink');
        flashNotice('ok', `Exported course archive: ${saved}`);
      }
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportLesson = async (lesson: LessonRecord) => {
    try {
      const saved = await exportLessonWithDialog(lesson.id, lesson.title);
      if (saved) {
        sfx.play('gem_clink');
        flashNotice('ok', `Exported lesson archive (topic preserved): ${saved}`);
      }
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportTrigger = async () => {
    if (isTauriRuntime()) {
      try {
        const res = await importArchiveWithDialog(selectedCourseId);
        if (res) {
          sfx.play('gem_clink');
          await refreshAll(res.courseId);
          flashNotice(
            'ok',
            `Imported ${res.exportKind} "${res.courseTitle}" (${res.lessonsImported} lesson, ${res.conceptsImported} concepts, ${res.assetsImported} files)`,
          );
        }
      } catch (err) {
        flashNotice('err', err instanceof Error ? err.message : String(err));
      }
      return;
    }
    archiveImportInputRef.current?.click();
  };

  const handleImportFileChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const res = await importArchiveFromFile(file, selectedCourseId);
      sfx.play('gem_clink');
      await refreshAll(res.courseId);
      flashNotice(
        'ok',
        `Imported ${res.exportKind} "${res.courseTitle}" (${res.lessonsImported} lessons, ${res.conceptsImported} concepts)`,
      );
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    } finally {
      if (archiveImportInputRef.current) archiveImportInputRef.current.value = '';
    }
  };

  const handleSaveCourseTags = async (nextTags: string[]) => {
    if (!detail) return;
    try {
      await setCourseTags(detail.course.id, nextTags);
      sfx.play('ui_click');
      await refreshAll(detail.course.id);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : String(err));
    }
  };

  // Derived data
  const allCourseTags = Array.from(
    new Set(courses.flatMap((c) => c.tags ?? [])),
  ).sort((a, b) => a.localeCompare(b));

  const filteredCourses = courses.filter((c) => {
    if (
      activeCourseTagFilter &&
      !(c.tags ?? []).some((t) => t.toLowerCase() === activeCourseTagFilter.toLowerCase())
    ) {
      return false;
    }
    const q = courseSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      (c.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const allLessonTagsInCourse = Array.from(
    new Set((detail?.lessons ?? []).flatMap((l) => l.tags ?? [])),
  ).sort((a, b) => a.localeCompare(b));

  const matchesLessonTag = (lesson: LessonRecord) => {
    if (!activeLessonTagFilter) return true;
    return (lesson.tags ?? []).some(
      (t) => t.toLowerCase() === activeLessonTagFilter.toLowerCase(),
    );
  };

  const selectedLesson =
    detail?.lessons.find((l) => l.id === selectedLessonId) ?? null;

  const filteredVaultAssets =
    detail?.assets.filter((a) =>
      vaultFilter === 'all' ? true : a.assetKind === vaultFilter,
    ) ?? [];

  const totalVaultBytes =
    detail?.assets.reduce((acc, a) => acc + a.fileSizeBytes, 0) ?? 0;

  const lessonNameById = new Map(
    detail?.lessons.map((l) => [l.id, l.title]) ?? [],
  );

  const ungroupedLessons =
    detail?.lessons.filter((l) => !l.topicId && matchesLessonTag(l)) ?? [];

  const renderLessonRow = (lesson: LessonRecord) => {
    const isSelected = selectedLessonId === lesson.id;
    return (
      <div
        key={lesson.id}
        className={`px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
          isSelected ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {lesson.status === 'completed' ? (
            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
          ) : lesson.status === 'in_progress' ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                sfx.play('ui_click');
                setCancelLessonTarget(lesson);
              }}
              className="group w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 hover:bg-[#FEF2F2] transition-colors cursor-pointer"
              title="Cancel in-progress lesson"
              aria-label={`Cancel in-progress lesson ${lesson.title}`}
            >
              <span className="w-4 h-4 rounded-full border-2 border-[#2563EB] group-hover:border-[#CA3431] flex items-center justify-center transition-colors">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] group-hover:hidden" />
                <X className="w-2.5 h-2.5 text-[#CA3431] hidden group-hover:block stroke-[3]" />
              </span>
            </button>
          ) : (
            <span className="w-4 h-4 rounded-full border border-[#CBD5E1] shrink-0" />
          )}

          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              setSelectedLessonId(isSelected ? null : lesson.id);
            }}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            <div
              className={`text-[13px] truncate ${
                isSelected || lesson.status === 'in_progress'
                  ? 'font-semibold text-[#0F172A]'
                  : 'text-[#334155]'
              }`}
            >
              {lesson.title}
            </div>
            <div className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular">
              <span>
                {lesson.conceptCount} {lesson.conceptCount === 1 ? 'concept' : 'concepts'}
              </span>
              {lesson.lessonAssetCount > 0 && (
                <span>· {lesson.lessonAssetCount} files</span>
              )}
              {lesson.status === 'in_progress' && (
                <span className="text-[#2563EB]">· In progress</span>
              )}
              {(lesson.tags ?? []).slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-[#F1F5F9] text-[10px] font-sans font-medium text-[#475569]"
                >
                  #{tag}
                </span>
              ))}
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] text-[#64748B] font-mono-tabular inline-flex items-center gap-1 mr-1">
            <Clock className="w-3 h-3" />
            <span>{lesson.estimatedMinutes}m</span>
          </span>
          {lesson.conceptCount > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  sfx.play('nav_switch');
                  onLaunchLesson(lesson.id, 'learn');
                }}
                className={`h-7 px-2 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              >
                Learn
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.play('nav_switch');
                  onLaunchLesson(lesson.id, 'teach');
                }}
                className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${
                  lesson.status === 'in_progress'
                    ? NORDIC.primaryBtn
                    : NORDIC.secondaryBtn
                }`}
              >
                Teach
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              sfx.play('nav_switch');
              onOpenStudio(lesson.courseId, lesson.id);
            }}
            className={`h-7 px-2 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
            title="Open lesson in Lesson Studio (AI Builder & Manual Editor)"
          >
            Studio
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              setSelectedLessonId(isSelected ? null : lesson.id);
            }}
            className={`h-7 px-2 text-[11px] font-medium cursor-pointer ${
              isSelected ? NORDIC.primaryBtn : NORDIC.secondaryBtn
            }`}
          >
            {isSelected ? 'Close' : 'Concepts'}
          </button>
          <button
            type="button"
            onClick={() => void handleExportLesson(lesson)}
            className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
            title="Export Lesson (.explainee, preserves topic)"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDeleteLesson(lesson.id)}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
            title="Delete lesson"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Hidden browser inputs for non-Tauri preview */}
      <input
        ref={vaultFileInputRef}
        type="file"
        multiple
        accept=".pdf,.pptx,.docx,.md,.txt,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          void handleAddFiles(e.target.files, null);
          e.target.value = '';
        }}
      />
      <input
        ref={lessonVaultFileInputRef}
        type="file"
        multiple
        accept=".pdf,.pptx,.docx,.md,.txt,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          void handleAddFiles(e.target.files, selectedLessonId);
          e.target.value = '';
        }}
      />
      <input
        ref={archiveImportInputRef}
        type="file"
        accept=".explainee,.zip,.json"
        className="hidden"
        onChange={(e) => void handleImportFileChange(e.target.files)}
      />

      {/* LEFT RAIL (196px): Course Library Selector */}
      <aside className="w-[196px] h-full bg-white shrink-0 flex flex-col overflow-hidden">
        <header className="h-11 px-3.5 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
          <h1 className={NORDIC.paneHeadingClass}>Courses</h1>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleImportTrigger()}
              className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
              title="Import .explainee archive"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setCreatingCourse((v) => !v);
              }}
              className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.primaryBtn}`}
              title="New Course"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {creatingCourse && (
          <div className="p-3 bg-[#F8FAFC] border-b border-[#E2E8F0] space-y-2 shrink-0">
            <input
              type="text"
              placeholder="Course title (e.g. A-Level Physics)"
              value={newCourseTitle}
              onChange={(e) => setNewCourseTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreateCourse()}
              autoFocus
              className="w-full h-8 px-2.5 text-[12px] bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
            />
            <input
              type="text"
              placeholder="Short description (optional)"
              value={newCourseDesc}
              onChange={(e) => setNewCourseDesc(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreateCourse()}
              className="w-full h-8 px-2.5 text-[12px] bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreatingCourse(false)}
                className={`h-7 px-2 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCreateCourse()}
                disabled={!newCourseTitle.trim()}
                className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
              >
                Create
              </button>
            </div>
          </div>
        )}

        {/* Quick Course Search & Tag Filter */}
        {courses.length > 0 && (
          <div className="px-2.5 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC]/70 space-y-1.5 shrink-0">
            <div className="relative">
              <Search className="w-3 h-3 text-[#94A3B8] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={courseSearch}
                onChange={(e) => setCourseSearch(e.target.value)}
                placeholder="Filter courses..."
                className="w-full h-7 pl-6.5 pr-6 text-[11.5px] bg-white border border-[#CBD5E1] rounded focus:outline-none focus:border-[#2563EB]"
              />
              {courseSearch && (
                <button
                  type="button"
                  onClick={() => setCourseSearch('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] cursor-pointer"
                  aria-label="Clear course filter"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            {allCourseTags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {allCourseTags.map((tag) => {
                  const selected = activeCourseTagFilter === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setActiveCourseTagFilter(selected ? null : tag);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#2563EB] border-[#2563EB] text-white'
                          : 'bg-white border-[#CBD5E1] text-[#475569] hover:border-[#94A3B8]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
          {!loading && courses.length === 0 && (
            <div className="px-2.5 py-6 text-center space-y-2">
              <BookOpen className="w-5 h-5 text-[#94A3B8] mx-auto" />
              <p className="text-[12px] text-[#64748B]">No courses yet.</p>
            </div>
          )}

          {!loading && courses.length > 0 && filteredCourses.length === 0 && (
            <div className="px-2.5 py-5 text-center space-y-1.5">
              <p className="text-[11.5px] text-[#64748B]">No courses match filter.</p>
              <button
                type="button"
                onClick={() => {
                  setCourseSearch('');
                  setActiveCourseTagFilter(null);
                }}
                className="text-[11px] font-medium text-[#2563EB] hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          )}

          {filteredCourses.map((course) => {
            const active = course.id === selectedCourseId;
            return (
              <div
                key={course.id}
                className={`group rounded-md px-2.5 py-2 flex items-start justify-between gap-2 transition-colors ${
                  active ? NORDIC.navActive : NORDIC.navIdle
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('nav_switch');
                    setSelectedLessonId(null);
                    setEditingCourseTitle(false);
                    setActiveLessonTagFilter(null);
                    void loadCoursesAndDetail(course.id);
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="text-[13px] truncate">{course.title}</div>
                  <div className="text-[11px] text-[#64748B] font-mono-tabular mt-0.5">
                    {course.lessonsCount} {course.lessonsCount === 1 ? 'lesson' : 'lessons'} ·{' '}
                    {course.assetsCount} files
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteCourse(course.id, course.title)}
                  className="opacity-0 group-hover:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] transition-opacity cursor-pointer shrink-0"
                  title={`Delete ${course.title}`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* CENTER & RIGHT SPLIT: Course Syllabus (flex-1) + Course Context Vault (38%) */}
      {!detail ? (
        <section className="flex-1 min-w-0 h-full bg-white flex flex-col items-center justify-center p-8 text-center">
          <div className="max-w-md space-y-4">
            <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#2563EB] flex items-center justify-center mx-auto">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-[14px] font-semibold text-[#0F172A]">
                Start your local Course Vault
              </h2>
              <p className="text-[12px] text-[#64748B] leading-relaxed">
                Create a course to organize optional topics, ordered lessons, concepts, and uploaded PDFs, slide decks, or past exam papers — or import an existing <code className="font-mono-tabular">.explainee</code> archive.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setCreatingCourse(true)}
                className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Course</span>
              </button>
              <button
                type="button"
                onClick={() => void handleImportTrigger()}
                className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import .explainee</span>
              </button>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* CENTER PANE: Course Syllabus + Inline Lesson Concept Inspector */}
          <section className="flex-1 min-w-0 h-full bg-white flex flex-col overflow-hidden">
            <header className="h-11 px-4 flex items-center justify-between gap-2 border-b border-[#E2E8F0] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {editingCourseTitle ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={courseTitleDraft}
                      onChange={(e) => setCourseTitleDraft(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleRenameCourse()}
                      autoFocus
                      className="h-7 px-2 text-[13px] font-semibold bg-[#F8FAFC] border border-[#2563EB] rounded focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRenameCourse()}
                      className={`h-7 px-2 text-[11px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCourseTitle(false)}
                      className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <h2 className={`${NORDIC.paneHeadingClass} truncate`}>
                      {detail.course.title}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setCourseTitleDraft(detail.course.title);
                        setEditingCourseTitle(true);
                      }}
                      className={`h-6 w-6 inline-flex items-center justify-center shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
                      title="Rename course"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <span className="text-[11px] text-[#64748B] font-mono-tabular shrink-0 hidden xl:inline">
                      {detail.course.completedLessonsCount}/{detail.course.lessonsCount}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleImportTrigger()}
                  className={`h-7 px-2 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
                  title="Import .explainee course or lesson"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportCourse()}
                  className={`h-7 px-2 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
                  title="Export full course as .explainee"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setCreatingTopic((v) => !v);
                  }}
                  className={`h-7 px-2 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Topic</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('nav_switch');
                    onOpenStudio(detail.course.id, null);
                  }}
                  className={`h-7 px-2.5 inline-flex items-center gap-1 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                  title="Open AI Lesson Studio"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Studio</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setCreatingLessonForTopic('none');
                  }}
                  className={`h-7 px-2 inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Lesson</span>
                </button>
              </div>
            </header>

            {/* Course Tags Bar + Lesson Tag Filter Strip */}
            <div className="px-4 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag className="w-3 h-3 text-[#64748B] shrink-0" />
                {(detail.course.tags ?? []).map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[10.5px] font-medium text-[#334155]"
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleSaveCourseTags(
                          (detail.course.tags ?? []).filter((t) => t !== tag),
                        )
                      }
                      className="text-[#94A3B8] hover:text-[#CA3431] cursor-pointer"
                      aria-label={`Remove course tag ${tag}`}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
                {addingCourseTag ? (
                  <div className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={newCourseTagDraft}
                      onChange={(e) => setNewCourseTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newCourseTagDraft.trim()) {
                          e.preventDefault();
                          const next = [...(detail.course.tags ?? []), newCourseTagDraft.trim()];
                          setNewCourseTagDraft('');
                          setAddingCourseTag(false);
                          void handleSaveCourseTags(next);
                        } else if (e.key === 'Escape') {
                          setAddingCourseTag(false);
                          setNewCourseTagDraft('');
                        }
                      }}
                      autoFocus
                      placeholder="Tag name..."
                      className="h-6 w-28 px-2 bg-white border border-[#2563EB] rounded text-[11px] text-[#0F172A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (newCourseTagDraft.trim()) {
                          const next = [...(detail.course.tags ?? []), newCourseTagDraft.trim()];
                          setNewCourseTagDraft('');
                          setAddingCourseTag(false);
                          void handleSaveCourseTags(next);
                        } else {
                          setAddingCourseTag(false);
                        }
                      }}
                      className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.play('ui_click');
                      setAddingCourseTag(true);
                    }}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#64748B] hover:text-[#2563EB] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Tag</span>
                  </button>
                )}
              </div>

              {allLessonTagsInCourse.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10.5px] text-[#64748B] mr-0.5">Filter lessons:</span>
                  {activeLessonTagFilter && (
                    <button
                      type="button"
                      onClick={() => setActiveLessonTagFilter(null)}
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      All
                    </button>
                  )}
                  {allLessonTagsInCourse.map((tag) => {
                    const active = activeLessonTagFilter === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          setActiveLessonTagFilter(active ? null : tag);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2563EB] border-[#2563EB] text-white'
                            : 'bg-white border-[#CBD5E1] text-[#475569] hover:border-[#94A3B8]'
                        }`}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {notice && (
              <div
                className={`px-4 py-1.5 text-[11px] font-medium border-b flex items-center justify-between shrink-0 ${
                  notice.kind === 'ok'
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#CA3431]'
                }`}
              >
                <span className="truncate">{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="cursor-pointer ml-2"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Inline Create Topic Form */}
            {creatingTopic && (
              <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  placeholder="Optional topic title (e.g. Topic 1: Waves & Superposition)"
                  value={newTopicTitle}
                  onChange={(e) => setNewTopicTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateTopic()}
                  autoFocus
                  className="flex-1 h-8 px-2.5 text-[12px] bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateTopic()}
                  disabled={!newTopicTitle.trim()}
                  className={`h-8 px-3 text-[12px] font-semibold cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
                >
                  Add Topic
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingTopic(false)}
                  className={`h-8 px-2 text-[12px] cursor-pointer ${NORDIC.ghostBtn}`}
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Inline Create Lesson Form */}
            {creatingLessonForTopic !== null && (
              <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center gap-2 shrink-0">
                <input
                  type="text"
                  placeholder="Lesson title (e.g. Lesson 3: Interference & Path Difference)"
                  value={newLessonTitle}
                  onChange={(e) => setNewLessonTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateLesson()}
                  autoFocus
                  className="flex-1 min-w-[200px] h-8 px-2.5 text-[12px] bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
                />
                <select
                  value={creatingLessonForTopic}
                  onChange={(e) => setCreatingLessonForTopic(e.target.value)}
                  className="h-8 px-2 text-[12px] bg-white border border-[#CBD5E1] rounded-md text-[#334155]"
                >
                  <option value="none">No Topic (Ungrouped)</option>
                  {detail.topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1 text-[11px] text-[#475569] font-mono-tabular">
                  <Clock className="w-3 h-3" />
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={newLessonMinutes}
                    onChange={(e) => setNewLessonMinutes(Number(e.target.value) || 15)}
                    className="w-14 h-8 px-2 text-[12px] bg-white border border-[#CBD5E1] rounded-md font-mono-tabular"
                  />
                  <span>min</span>
                </label>
                <button
                  type="button"
                  onClick={() => void handleCreateLesson()}
                  disabled={!newLessonTitle.trim()}
                  className={`h-8 px-3 text-[12px] font-semibold cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
                >
                  Add Lesson
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingLessonForTopic(null)}
                  className={`h-8 px-2 text-[12px] cursor-pointer ${NORDIC.ghostBtn}`}
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Syllabus Scroll Region */}
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
              {detail.topics.length === 0 && detail.lessons.length === 0 && (
                <div className="px-6 py-10 text-center space-y-2">
                  <p className="text-[13px] font-medium text-[#334155]">
                    No topics or lessons in this course yet.
                  </p>
                  <p className="text-[12px] text-[#64748B]">
                    Topics are optional — add a Topic accordion or create a standalone Lesson directly.
                  </p>
                </div>
              )}

              {/* Topic Accordions */}
              {detail.topics.map((topic) => {
                const expanded = openTopics[topic.id] !== false;
                const topicLessons = detail.lessons.filter(
                  (l) => l.topicId === topic.id && matchesLessonTag(l),
                );
                if (activeLessonTagFilter && topicLessons.length === 0) {
                  return null;
                }
                return (
                  <div key={topic.id}>
                    <div className="px-4 py-2 bg-[#F8FAFC] hover:bg-[#F1F5F9] flex items-center justify-between gap-2 transition-colors">
                      {editingTopicId === topic.id ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="text"
                            value={topicTitleDraft}
                            onChange={(e) => setTopicTitleDraft(e.target.value)}
                            onKeyDown={(e) =>
                              e.key === 'Enter' && void handleSaveTopicTitle(topic.id)
                            }
                            autoFocus
                            className="flex-1 h-7 px-2 text-[12px] font-semibold bg-white border border-[#2563EB] rounded"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveTopicTitle(topic.id)}
                            className={`h-7 px-2 text-[11px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTopicId(null)}
                            className={`h-7 px-2 text-[11px] cursor-pointer ${NORDIC.ghostBtn}`}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenTopics((p) => ({ ...p, [topic.id]: !expanded }))
                            }
                            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {expanded ? (
                              <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0" />
                            )}
                            <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                              {topic.title}
                            </span>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[11px] text-[#64748B] font-mono-tabular mr-1.5">
                              {topicLessons.length}{' '}
                              {topicLessons.length === 1 ? 'lesson' : 'lessons'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setCreatingLessonForTopic(topic.id)}
                              className={`h-6 px-1.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
                              title="Add lesson to topic"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTopicId(topic.id);
                                setTopicTitleDraft(topic.title);
                              }}
                              className={`h-6 w-6 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                              title="Rename topic"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTopic(topic.id)}
                              className="h-6 w-6 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] cursor-pointer"
                              title="Remove topic (keeps lessons)"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {expanded && (
                      <div className="divide-y divide-[#E2E8F0]/70">
                        {topicLessons.length === 0 ? (
                          <div className="px-10 py-2.5 text-[12px] text-[#94A3B8]">
                            No lessons in this topic yet.
                          </div>
                        ) : (
                          topicLessons.map(renderLessonRow)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Optional Ungrouped Lessons */}
              {ungroupedLessons.length > 0 && (
                <div>
                  <div className="px-4 py-2 bg-[#F8FAFC] flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[#475569]">
                      Standalone Lessons (No Topic)
                    </span>
                    <span className="text-[11px] text-[#64748B] font-mono-tabular">
                      {ungroupedLessons.length}{' '}
                      {ungroupedLessons.length === 1 ? 'lesson' : 'lessons'}
                    </span>
                  </div>
                  <div className="divide-y divide-[#E2E8F0]/70">
                    {ungroupedLessons.map(renderLessonRow)}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Docked Lesson Inspector (Concepts + Manual Time + Lesson Context Vault) */}
            {selectedLesson && (
              <div className="h-[46%] min-h-[220px] border-t border-[#CBD5E1] bg-[#F8FAFC] flex flex-col overflow-hidden shrink-0">
                <header className="h-10 px-4 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                    <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                      {selectedLesson.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={selectedLesson.topicId ?? ''}
                      onChange={(e) =>
                        void handleUpdateLessonField(selectedLesson, {
                          topicId: e.target.value || null,
                        })
                      }
                      className="h-7 max-w-[140px] px-2 text-[11px] bg-[#F8FAFC] border border-[#CBD5E1] rounded text-[#334155] truncate"
                      title="Assign optional topic"
                    >
                      <option value="">No Topic</option>
                      {detail.topics.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1 text-[11px] text-[#475569] font-mono-tabular">
                      <Clock className="w-3 h-3" />
                      <input
                        type="number"
                        min={1}
                        max={300}
                        value={selectedLesson.estimatedMinutes}
                        onChange={(e) =>
                          void handleUpdateLessonField(selectedLesson, {
                            estimatedMinutes: Number(e.target.value) || 5,
                          })
                        }
                        className="w-12 h-7 px-1.5 text-[11px] bg-[#F8FAFC] border border-[#CBD5E1] rounded font-mono-tabular"
                        title="Estimated completion minutes"
                      />
                      <span>m</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleBrowseVaultFiles(selectedLesson.id)}
                      className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                      title="Attach files scoped specifically to this lesson"
                    >
                      <FileUp className="w-3 h-3" />
                      <span>Lesson File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedLessonId(null)}
                      className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                      title="Close inspector"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </header>

                <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
                  {/* Add concept bar */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="New concept title"
                      value={newConceptTitle}
                      onChange={(e) => setNewConceptTitle(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleCreateConcept()}
                      className="min-w-0 flex-1 h-8 px-2.5 text-[12px] bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
                    />
                    <input
                      type="text"
                      placeholder="Spoiler-free teaching goal (optional)"
                      value={newConceptGoal}
                      onChange={(e) => setNewConceptGoal(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleCreateConcept()}
                      className="min-w-0 flex-1 h-8 px-2.5 text-[12px] bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCreateConcept()}
                      disabled={!newConceptTitle.trim()}
                      className={`h-8 px-3 text-[12px] font-semibold shrink-0 whitespace-nowrap cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
                    >
                      Add Concept
                    </button>
                  </div>

                  {concepts.length === 0 ? (
                    <div className="text-[12px] text-[#64748B] py-4 text-center border border-dashed border-[#CBD5E1] rounded-md bg-white">
                      No concepts yet. Add ordered concepts here (or generate them autonomously in Milestone 3).
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {concepts.map((concept, idx) => (
                        <div
                          key={concept.id}
                          className="px-3 py-2 bg-white border border-[#E2E8F0] rounded-md flex items-center justify-between gap-2"
                        >
                          {editingConceptId === concept.id ? (
                            <div className="flex items-center gap-2 flex-1">
                              <input
                                type="text"
                                value={conceptTitleDraft}
                                onChange={(e) => setConceptTitleDraft(e.target.value)}
                                className="flex-1 h-7 px-2 text-[12px] bg-[#F8FAFC] border border-[#2563EB] rounded"
                              />
                              <input
                                type="text"
                                value={conceptGoalDraft}
                                onChange={(e) => setConceptGoalDraft(e.target.value)}
                                placeholder="Teaching goal"
                                className="flex-1 h-7 px-2 text-[12px] bg-[#F8FAFC] border border-[#CBD5E1] rounded"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveConcept(concept.id)}
                                className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingConceptId(null)}
                                className={`h-7 px-2 text-[11px] cursor-pointer ${NORDIC.ghostBtn}`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-[11px] font-semibold text-[#2563EB] font-mono-tabular shrink-0">
                                  C{idx + 1}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-[12px] font-medium text-[#0F172A] truncate">
                                    {concept.title}
                                  </div>
                                  {concept.teachingGoal && (
                                    <div className="text-[11px] text-[#64748B] truncate">
                                      {concept.teachingGoal}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingConceptId(concept.id);
                                    setConceptTitleDraft(concept.title);
                                    setConceptGoalDraft(concept.teachingGoal);
                                  }}
                                  className={`h-6 w-6 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                                  title="Edit concept"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteConcept(concept.id)}
                                  className="h-6 w-6 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] cursor-pointer"
                                  title="Delete concept"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* RIGHT PANE (34%): Course & Lesson Context Vault */}
          <section className="w-[34%] max-w-[400px] min-w-[290px] h-full bg-white flex flex-col overflow-hidden shrink-0">
            <header className="h-11 px-4 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
              <h2 className={NORDIC.paneHeadingClass}>Course Context Vault</h2>
              <button
                type="button"
                onClick={() => void handleBrowseVaultFiles(null)}
                className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>Add Files</span>
              </button>
            </header>

            {/* Filter Bar */}
            <div className="px-4 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'all', label: `All (${detail.assets.length})` },
                    { id: 'past_paper', label: 'Exams' },
                    { id: 'slides', label: 'Slides' },
                    { id: 'notes', label: 'Notes' },
                    { id: 'image', label: 'Images' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setVaultFilter(tab.id)}
                    className={`h-6 px-2 rounded text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      vaultFilter === tab.id
                        ? 'bg-white text-[#2563EB] ring-1 ring-[#CBD5E1]'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-[#64748B] font-mono-tabular shrink-0">
                {formatBytes(totalVaultBytes)}
              </span>
            </div>

            {/* Asset List */}
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
              {filteredVaultAssets.length === 0 ? (
                <div className="px-5 py-10 text-center space-y-1.5">
                  <FileText className="w-5 h-5 text-[#94A3B8] mx-auto" />
                  <p className="text-[12px] font-medium text-[#475569]">
                    No context files in this filter
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Upload PDFs, PPTX slide decks, DOCX notes, Markdown, or slide screenshots.
                  </p>
                </div>
              ) : (
                filteredVaultAssets.map((asset) => {
                  const scopeLabel = asset.lessonId
                    ? `Lesson: ${lessonNameById.get(asset.lessonId) ?? 'Scoped'}`
                    : 'Course-wide';
                  return (
                    <div
                      key={asset.id}
                      className="px-4 py-3 flex items-start justify-between gap-2.5 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <div className="w-8 h-8 rounded-md bg-[#F4F6F9] border border-[#E2E8F0] flex items-center justify-center shrink-0 text-[#475569] mt-0.5">
                          {asset.assetKind === 'past_paper' ? (
                            <BookMarked className="w-4 h-4 text-[#2563EB]" />
                          ) : asset.assetKind === 'image' ? (
                            <ImageIcon className="w-4 h-4 text-[#0284C7]" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] font-medium text-[#0F172A] truncate">
                            {asset.originalFilename}
                          </div>
                          <div className="text-[11px] text-[#64748B] flex items-center gap-1.5 flex-wrap">
                            {asset.pageCount && (
                              <span className="font-mono-tabular">
                                {asset.pageCount}{' '}
                                {asset.assetKind === 'slides' ? 'slides' : 'pg'}
                              </span>
                            )}
                            <span>· {scopeLabel}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5">
                            <select
                              value={asset.assetKind}
                              onChange={async (e) => {
                                await updateContextAssetKind(
                                  asset.id,
                                  e.target.value as AssetKind,
                                );
                                await refreshAll(detail.course.id);
                              }}
                              className="h-5 px-1.5 text-[10px] bg-white border border-[#E2E8F0] rounded text-[#475569]"
                            >
                              {(Object.keys(ASSET_KIND_LABELS) as AssetKind[]).map((k) => (
                                <option key={k} value={k}>
                                  {ASSET_KIND_LABELS[k]}
                                </option>
                              ))}
                            </select>
                            <span className="text-[10px] text-[#94A3B8] font-mono-tabular">
                              {formatBytes(asset.fileSizeBytes)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleInspectAsset(asset.id)}
                          className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                          title="Inspect extracted text & pages"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAsset(asset.id)}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] cursor-pointer"
                          title="Delete context file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Drag-and-Drop Upload Footer */}
            <div className="px-4 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] shrink-0">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingVault(true);
                }}
                onDragLeave={() => setIsDraggingVault(false)}
                onDrop={(e) => void handleVaultDrop(e)}
                onClick={() => void handleBrowseVaultFiles(null)}
                className={`border border-dashed rounded-lg px-3 py-2.5 flex items-center justify-between text-[12px] transition-colors cursor-pointer ${
                  isDraggingVault
                    ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#CBD5E1] bg-white text-[#64748B] hover:border-[#2563EB]'
                }`}
              >
                <span className="truncate">
                  Drop PDFs, slides, past papers, or images here
                </span>
                <span className="text-[#2563EB] font-medium shrink-0 ml-2">Browse</span>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Extracted Context Preview Modal */}
      {assetPreview && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/35 flex items-center justify-center p-6">
          <div className="w-full max-w-2xl max-h-[80vh] bg-white border border-[#CBD5E1] rounded-lg shadow-[0_8px_24px_-6px_rgba(15,23,42,0.18)] flex flex-col overflow-hidden">
            <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[#0F172A] truncate">
                  {assetPreview.asset.originalFilename}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAssetPreview(null)}
                className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {assetPreview.pages.length === 0 ? (
                <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md text-[12px] text-[#475569]">
                  {assetPreview.asset.excerptPreview}
                </div>
              ) : (
                assetPreview.pages.map((page) => (
                  <div
                    key={page.pageNumber}
                    className="border border-[#E2E8F0] rounded-md overflow-hidden"
                  >
                    <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569] font-mono-tabular">
                      {page.label}
                    </div>
                    <pre className="p-3 text-[12px] text-[#0F172A] whitespace-pre-wrap font-sans leading-relaxed max-h-64 overflow-y-auto">
                      {page.text}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Cancel In-Progress Lesson Confirmation Modal */}
      {cancelLessonTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/35 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded-lg shadow-[0_8px_24px_-6px_rgba(15,23,42,0.18)] overflow-hidden">
            <header className="h-11 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <h3 className="text-[13px] font-semibold text-[#0F172A]">
                Cancel In-Progress Lesson
              </h3>
              <button
                type="button"
                onClick={() => setCancelLessonTarget(null)}
                className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="p-4 space-y-4">
              <p className="text-[12px] text-[#334155] leading-relaxed">
                Are you sure you want to cancel your active session for{' '}
                <span className="font-semibold text-[#0F172A]">
                  {cancelLessonTarget.title}
                </span>
                ? This will reset your current step progress and clear the in-progress conversation for this lesson so you can start fresh.
              </p>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={cancellingLesson}
                  onClick={() => setCancelLessonTarget(null)}
                  className={`h-8 px-3 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                >
                  Keep Progress
                </button>
                <button
                  type="button"
                  disabled={cancellingLesson}
                  onClick={async () => {
                    if (!cancelLessonTarget || !detail) return;
                    setCancellingLesson(true);
                    try {
                      await cancelLessonSession(cancelLessonTarget.id);
                      sfx.play('ui_click');
                      const title = cancelLessonTarget.title;
                      setCancelLessonTarget(null);
                      await refreshAll(detail.course.id);
                      flashNotice('ok', `Cancelled active session for "${title}"`);
                    } catch (err) {
                      flashNotice(
                        'err',
                        err instanceof Error ? err.message : String(err),
                      );
                    } finally {
                      setCancellingLesson(false);
                    }
                  }}
                  className="h-8 px-3.5 text-[12px] font-semibold rounded-md bg-[#CA3431] hover:bg-[#B42318] text-white transition-colors cursor-pointer disabled:opacity-50"
                >
                  {cancellingLesson ? 'Cancelling...' : 'Cancel Lesson'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
