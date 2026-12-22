import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CornerDownLeft,
  FileText,
  FolderOpen,
  GraduationCap,
  Layers,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { globalSearch } from '../../lib/tauri';
import { GlobalSearchHit } from '../../types/domain';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  onOpenCourse: (courseId: string) => void;
  onOpenStudio: (courseId: string, lessonId: string) => void;
  onLaunchLesson: (lessonId: string) => void;
}

type CategoryFilter = 'all' | 'course' | 'lesson' | 'concept' | 'asset';

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'course', label: 'Courses' },
  { id: 'lesson', label: 'Lessons' },
  { id: 'concept', label: 'Concepts' },
  { id: 'asset', label: 'Context Vault' },
];

function KindIcon({ kind }: { kind: string }) {
  switch (kind) {
    case 'course':
      return <BookOpen className="w-4 h-4 text-[#2563EB] shrink-0" />;
    case 'topic':
      return <FolderOpen className="w-4 h-4 text-[#0284C7] shrink-0" />;
    case 'lesson':
      return <GraduationCap className="w-4 h-4 text-[#0F766E] shrink-0" />;
    case 'concept':
      return <Layers className="w-4 h-4 text-[#6366F1] shrink-0" />;
    case 'asset':
      return <FileText className="w-4 h-4 text-[#64748B] shrink-0" />;
    default:
      return <Search className="w-4 h-4 text-[#64748B] shrink-0" />;
  }
}

export function CommandPaletteModal({
  open,
  onClose,
  onOpenCourse,
  onOpenStudio,
  onLaunchLesson,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [hits, setHits] = useState<GlobalSearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('all');
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void globalSearch(query, 40)
        .then((res) => {
          if (!cancelled) {
            setHits(res);
            setActiveIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, query ? 90 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const filteredHits = useMemo(() => {
    if (category === 'all') return hits;
    if (category === 'course') {
      return hits.filter((h) => h.kind === 'course' || h.kind === 'topic');
    }
    return hits.filter((h) => h.kind === category);
  }, [hits, category]);

  useEffect(() => {
    setActiveIndex(0);
  }, [category]);

  const selectHit = (hit: GlobalSearchHit, openInStudio = false) => {
    sfx.play('nav_switch');
    onClose();
    if (hit.kind === 'lesson' && hit.lessonId) {
      if (openInStudio) {
        onOpenStudio(hit.courseId, hit.lessonId);
      } else {
        onLaunchLesson(hit.lessonId);
      }
      return;
    }
    if (hit.kind === 'concept' && hit.lessonId) {
      onOpenStudio(hit.courseId, hit.lessonId);
      return;
    }
    onOpenCourse(hit.courseId);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredHits.length === 0 ? 0 : (prev + 1) % filteredHits.length,
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredHits.length === 0
            ? 0
            : (prev - 1 + filteredHits.length) % filteredHits.length,
        );
        return;
      }
      if (e.key === 'Enter' && filteredHits[activeIndex]) {
        e.preventDefault();
        selectHit(filteredHits[activeIndex], e.shiftKey);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/30 backdrop-blur-[1px] flex items-start justify-center pt-[10vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Global workspace search"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white border border-[#CBD5E1] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[72vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="h-12 px-4 border-b border-[#E2E8F0] flex items-center gap-3 bg-white shrink-0">
          <Search className="w-4 h-4 text-[#64748B] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search courses, lessons, tags, concepts, or Context Vault notes..."
            className="flex-1 bg-transparent text-[13.5px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#94A3B8] hover:text-[#475569] cursor-pointer"
              aria-label="Clear search query"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="px-1.5 py-0.5 rounded border border-[#CBD5E1] bg-[#F8FAFC] text-[10px] font-mono-tabular text-[#64748B]">
            Esc
          </kbd>
        </div>

        {/* Category Filter Strip */}
        <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center gap-1 shrink-0">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setCategory(tab.id);
              }}
              className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                category === tab.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#475569] hover:bg-[#E2E8F0]/70 hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
          <span className="ml-auto text-[11px] font-mono-tabular text-[#64748B]">
            {loading ? 'Searching…' : `${filteredHits.length} results`}
          </span>
        </div>

        {/* Results List */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]/80">
          {filteredHits.length === 0 ? (
            <div className="px-6 py-10 text-center space-y-1">
              <div className="text-[13px] font-semibold text-[#0F172A]">
                {query ? `No matches for "${query}"` : 'No workspace items yet'}
              </div>
              <p className="text-[12px] text-[#64748B]">
                Try searching by course name, tag, concept title, or a keyword inside an uploaded PDF/note.
              </p>
            </div>
          ) : (
            filteredHits.map((hit, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <div
                  key={`${hit.kind}-${hit.id}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit, false)}
                  className={`px-4 py-2.5 flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#EFF6FF]' : 'bg-white hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="mt-0.5">
                      <KindIcon kind={hit.kind} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                          {hit.title}
                        </span>
                        <span className="text-[10px] font-mono-tabular uppercase px-1.5 py-0.25 rounded bg-[#F1F5F9] text-[#475569] shrink-0">
                          {hit.kind}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#64748B] truncate">
                        {hit.subtitle}
                      </div>
                      {hit.snippet && (
                        <div className="text-[11px] text-[#475569] line-clamp-1">
                          {hit.snippet}
                        </div>
                      )}
                      {hit.tags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {hit.tags.slice(0, 5).map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[10px] font-medium text-[#334155]"
                            >
                              <Tag className="w-2.5 h-2.5 text-[#64748B]" />
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-center">
                    {hit.kind === 'lesson' && hit.lessonId && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectHit(hit, true);
                        }}
                        className="h-6 px-2 rounded border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-[#334155] cursor-pointer"
                        title="Open in Lesson Studio (Shift+Enter)"
                      >
                        Studio
                      </button>
                    )}
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-[#2563EB] font-medium">
                        <CornerDownLeft className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <footer className="px-4 py-2 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between text-[11px] text-[#64748B] shrink-0">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>Enter Open</span>
            <span>Shift+Enter Lesson Studio</span>
          </div>
          <span className="font-mono-tabular">Ctrl+K</span>
        </footer>
      </div>
    </div>
  );
}
