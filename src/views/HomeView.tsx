import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Database,
  Flame,
  Gem,
  Layers,
  Plus,
  Shield,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import { ChestArtwork } from '../components/gamification/ChestArtwork';
import { ChessRatingGlyph } from '../components/teaching/ChessRatingGlyph';
import {
  dismissStreakFreezeNotice,
  getConsolidationQueue,
  getGamificationState,
  listCourses,
} from '../lib/tauri';
import { CHESS_RATING_ORDER, CHESS_RATINGS, NORDIC } from '../theme/nordic';
import {
  BootstrapState,
  ConsolidationQueueView,
  CourseSummary,
  GamificationStateDto,
  NavSectionId,
} from '../types/domain';

interface HomeViewProps {
  bootstrap: BootstrapState;
  onNavigate: (section: NavSectionId) => void;
  onOpenCourse: (courseId: string | null) => void;
  onOpenChestVault: () => void;
}

const WEEK_DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function HomeView({
  bootstrap,
  onNavigate,
  onOpenCourse,
  onOpenChestVault,
}: HomeViewProps) {
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [recallQueue, setRecallQueue] = useState<ConsolidationQueueView | null>(null);
  const [gamification, setGamification] = useState<GamificationStateDto | null>(null);
  const [freezeNotice, setFreezeNotice] = useState<string | null>(null);
  const [setupBannerDismissed, setSetupBannerDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('explainee_setup_banner_dismissed_v1') === '1';
    } catch {
      return false;
    }
  });
  const { profile, counts, settings } = bootstrap;

  useEffect(() => {
    let mounted = true;
    listCourses()
      .then((list) => {
        if (mounted) setCourses(list);
      })
      .catch(() => {
        if (mounted) setCourses([]);
      });
    getConsolidationQueue()
      .then((q) => {
        if (mounted) setRecallQueue(q);
      })
      .catch(() => {
        if (mounted) setRecallQueue(null);
      });
    getGamificationState()
      .then((g) => {
        if (mounted) {
          setGamification(g);
          setFreezeNotice(g.streakFreezeNotice);
        }
      })
      .catch(() => {
        if (mounted) setGamification(null);
      });
    return () => {
      mounted = false;
    };
  }, [
    bootstrap.counts.coursesCount,
    bootstrap.counts.lessonsCount,
    bootstrap.counts.dueReviewsCount,
    bootstrap.profile.gems,
    bootstrap.profile.streakCount,
  ]);

  const xpPct = Math.min(
    100,
    Math.round((profile.xp / Math.max(1, profile.xpForNextLevel)) * 100),
  );
  const todayIndex = (new Date().getDay() + 6) % 7;

  return (
    <>
      {/* Left 62%: Daily Streak + XP Bar + Active Courses */}
      <div className="w-[62%] h-full min-w-0 min-h-0 flex flex-col gap-[1px] bg-[#E2E8F0]">
        <section className="bg-white px-5 py-4 shrink-0 space-y-3.5">
          {!setupBannerDismissed && settings.aiProviderId === 'mock_demo' && (
            <div className="px-3.5 py-2.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-between gap-3 text-[12px]">
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold text-[#0F172A]">
                  Running in Offline Demo AI Mode
                </div>
                <p className="text-[11.5px] text-[#475569]">
                  Connect a CLI subscription, API key, local Ollama model, or author full courses from Claude Desktop via MCP.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('nav_switch');
                    onNavigate('settings');
                  }}
                  className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                >
                  Set Up AI / MCP
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSetupBannerDismissed(true);
                    try {
                      window.localStorage.setItem('explainee_setup_banner_dismissed_v1', '1');
                    } catch {
                      // ignore
                    }
                  }}
                  className="h-7 w-7 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 cursor-pointer"
                  aria-label="Dismiss setup notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {freezeNotice && (
            <div className="px-3.5 py-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] flex items-center justify-between gap-2 text-[12px] text-[#1E3A8A]">
              <div className="flex items-center gap-2 min-w-0">
                <Shield className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span className="truncate font-medium">{freezeNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFreezeNotice(null);
                  void dismissStreakFreezeNotice();
                }}
                className="text-[#475569] hover:text-[#0F172A] cursor-pointer shrink-0"
                aria-label="Dismiss streak freeze notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-[14px] font-semibold text-[#0F172A] truncate">
                Welcome back, {profile.displayName}
              </h1>
              <p className="text-[12px] text-[#64748B]">
                {courses.length === 0
                  ? 'Create your first course or import a .explainee archive to get started.'
                  : `${counts.lessonsCount} lessons and ${counts.conceptsCount} concepts across ${courses.length} ${courses.length === 1 ? 'course' : 'courses'}.`}
              </p>
            </div>

            {gamification && gamification.pendingChests.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  sfx.play('nav_switch');
                  onOpenChestVault();
                }}
                className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
              >
                <ChestArtwork variant="daily" size={20} className="shrink-0" />
                <span>
                  Claim Chest
                  {gamification.pendingChests.length > 1
                    ? ` (${gamification.pendingChests.length})`
                    : ''}
                </span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-12 gap-4 pt-1 border-t border-[#E2E8F0]">
            {/* 7-day Streak Strip */}
            <div className="col-span-6 flex items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0F172A]">
                <Flame className="w-4 h-4 text-[#E11D48] fill-[#F43F5E]/15" />
                <span className="font-mono-tabular">{profile.streakCount}d streak</span>
              </div>
              <div className="flex items-center gap-1.5">
                {WEEK_DAYS.map((day, idx) => {
                  const isToday = idx === todayIndex;
                  const completed = gamification?.weekActivity?.[idx] ?? false;
                  return (
                    <span
                      key={`${day}-${idx}`}
                      className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-semibold ${
                        completed
                          ? 'bg-[#16A34A] text-white'
                          : isToday
                            ? 'bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#2563EB]'
                            : 'bg-[#F1F5F9] text-[#94A3B8]'
                      }`}
                    >
                      {completed ? <Check className="w-3 h-3 stroke-[3]" /> : day}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Level / XP Progress */}
            <div className="col-span-6 pt-2 pl-4 border-l border-[#E2E8F0] flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#0F172A]">
                  Level {profile.level} Scholar
                </span>
                <span className="text-[#475569] font-mono-tabular">
                  {profile.xp} / {profile.xpForNextLevel} XP
                </span>
              </div>
              <div className="h-2 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] rounded-full transition-[width] duration-300"
                  style={{ width: `${xpPct}%` }}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Active Courses Pane */}
        <section className="flex-1 min-h-0 bg-white flex flex-col overflow-hidden">
          <header className="h-10 px-5 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
            <h2 className={NORDIC.paneHeadingClass}>Active Courses</h2>
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                onOpenCourse(null);
              }}
              className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Manage Courses</span>
            </button>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col justify-between">
            {courses.length === 0 ? (
              <div className="p-5">
                <div className="border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]">
                    <BookOpen className="w-4 h-4 text-[#2563EB]" />
                    <span>No courses in your local vault yet</span>
                  </div>
                  <p className="text-[12px] text-[#475569] leading-relaxed">
                    Create your first course, attach PDFs, slides, or past exam papers to its Context Vault, or import a portable <code className="font-mono-tabular text-[11px] text-[#0F172A]">.explainee</code> archive.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.play('nav_switch');
                      onOpenCourse(null);
                    }}
                    className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Open Course Vault</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {courses.map((course, idx) => {
                  const pct =
                    course.lessonsCount > 0
                      ? Math.round(
                          (course.completedLessonsCount / course.lessonsCount) * 100,
                        )
                      : 0;
                  return (
                    <div
                      key={course.id}
                      className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              sfx.play('nav_switch');
                              onOpenCourse(course.id);
                            }}
                            className="text-[13px] font-semibold text-[#0F172A] hover:text-[#2563EB] truncate cursor-pointer text-left"
                          >
                            {course.title}
                          </button>
                          {course.dueCount > 0 && (
                            <span className="text-[11px] font-medium text-[#0284C7] font-mono-tabular">
                              {course.dueCount} due
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[12px] text-[#64748B]">
                          <span className="truncate">
                            {course.nextLessonTitle ??
                              `${course.lessonsCount} lessons · ${course.assetsCount} vault files`}
                          </span>
                          {course.nextLessonMinutes && (
                            <span className="text-[11px] text-[#94A3B8] font-mono-tabular shrink-0">
                              ~{course.nextLessonMinutes}m
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 max-w-xs">
                          <div className="h-1.5 flex-1 bg-[#F1F5F9] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#2563EB] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-[#475569] font-mono-tabular w-8">
                            {pct}%
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            sfx.play('nav_switch');
                            onOpenCourse(course.id);
                          }}
                          className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${
                            idx === 0 ? NORDIC.primaryBtn : NORDIC.secondaryBtn
                          }`}
                        >
                          <span>Open</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* System Diagnostics Footer Strip */}
            <div className="border-t border-[#E2E8F0] px-5 py-3 grid grid-cols-2 gap-3 text-[11px] text-[#64748B] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Database className="w-3.5 h-3.5 text-[#475569] shrink-0" />
                <span className="truncate font-mono-tabular" title={bootstrap.dbPath}>
                  {bootstrap.dbPath}
                </span>
              </div>
              <div className="flex items-center justify-end gap-3 font-mono-tabular">
                <span className="inline-flex items-center gap-1">
                  <Shield className="w-3 h-3 text-[#0284C7]" />
                  {profile.streakFreezes}/2 freezes
                </span>
                <span className="inline-flex items-center gap-1">
                  <Volume2 className="w-3 h-3 text-[#475569]" />
                  {settings.sfxMuted ? 'Muted' : `${settings.sfxVolume}%`}
                </span>
                <span>v{bootstrap.appVersion}</span>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Right 38%: Quick Consolidation + Official 10 Chess.com Rating Palette */}
      <div className="w-[38%] h-full min-w-0 min-h-0 flex flex-col gap-[1px] bg-[#E2E8F0]">
        <section className="bg-white p-5 shrink-0 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className={NORDIC.paneHeadingClass}>5-Min Quick Consolidation</h2>
            <span className="text-[11px] font-semibold text-[#0284C7] inline-flex items-center gap-1 font-mono-tabular">
              <Gem className="w-3 h-3" />
              <span>FSRS</span>
            </span>
          </div>

          <p className="text-[12px] text-[#475569] leading-relaxed">
            Spaced-repetition recall pulls concepts from your forgetting curve for timed, spoiler-free mock-exam explanations.
          </p>

          <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] py-2.5 text-center">
            <div>
              <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                {recallQueue ? recallQueue.dueCount : counts.dueReviewsCount}
              </div>
              <div className="text-[11px] text-[#64748B]">Due today</div>
            </div>
            <div>
              <div className="text-[14px] font-bold text-[#16A34A] font-mono-tabular">
                {(() => {
                  const items = recallQueue?.groups.flatMap((g) => g.items) ?? [];
                  if (items.length === 0) return '--';
                  const avg = Math.round(
                    items.reduce((acc, i) => acc + i.retrievabilityPct, 0) / items.length,
                  );
                  return `${avg}%`;
                })()}
              </div>
              <div className="text-[11px] text-[#64748B]">Retention</div>
            </div>
            <div>
              <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">5m</div>
              <div className="text-[11px] text-[#64748B]">Est. sprint</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              sfx.play('nav_switch');
              onNavigate('consolidation');
            }}
            className={`w-full h-9 inline-flex items-center justify-center gap-2 text-[12px] font-semibold cursor-pointer ${
              (recallQueue?.dueCount ?? counts.dueReviewsCount) > 0
                ? NORDIC.primaryBtn
                : NORDIC.secondaryBtn
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {(recallQueue?.dueCount ?? counts.dueReviewsCount) > 0
                ? `Open Consolidation Hub (${recallQueue?.dueCount ?? counts.dueReviewsCount} Due)`
                : 'Open Consolidation Hub'}
            </span>
          </button>
        </section>

        <section className="flex-1 min-h-0 bg-white flex flex-col overflow-hidden">
          <header className="h-10 px-5 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
            <h2 className={NORDIC.paneHeadingClass}>Pedagogical Rating System</h2>
            <span className="text-[11px] text-[#64748B] inline-flex items-center gap-1">
              <Zap className="w-3 h-3 text-[#2563EB]" />
              <span>Click to audition SFX</span>
            </span>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-2">
            {CHESS_RATING_ORDER.map((id) => {
              const rating = CHESS_RATINGS[id];
              return (
                <button
                  key={rating.id}
                  type="button"
                  onClick={() => sfx.playChessRating(rating.id, rating.id === 'brilliant')}
                  style={{ borderColor: rating.hex }}
                  className="w-full text-left px-3 py-2 bg-white border-2 rounded-lg flex items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-[#0F172A]">
                      {rating.label}
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">{rating.trigger}</div>
                  </div>
                  <span
                    style={{ backgroundColor: rating.hex }}
                    className="h-6 min-w-[26px] px-1.5 rounded-full text-white text-[11px] font-bold font-mono-tabular inline-flex items-center justify-center shrink-0"
                  >
                    <ChessRatingGlyph ratingId={rating.id} size="sm" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}
