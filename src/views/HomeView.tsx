import {
  ArrowRight,
  BookOpen,
  Check,
  Database,
  Flame,
  Gem,
  Layers,
  Shield,
  SlidersHorizontal,
  Volume2,
  Zap,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import { CHESS_RATING_ORDER, CHESS_RATINGS, NORDIC } from '../theme/nordic';
import { BootstrapState, NavSectionId } from '../types/domain';

interface HomeViewProps {
  bootstrap: BootstrapState;
  onNavigate: (section: NavSectionId) => void;
}

const WEEK_DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function HomeView({ bootstrap, onNavigate }: HomeViewProps) {
  const { profile, counts, settings } = bootstrap;
  const xpPct = Math.min(
    100,
    Math.round((profile.xp / Math.max(1, profile.xpForNextLevel)) * 100),
  );

  const todayIndex = (new Date().getDay() + 6) % 7; // Mon=0 .. Sun=6

  return (
    <>
      {/* Left 62%: Daily Streak + XP Bar + Workspace Readiness */}
      <div className="w-[62%] h-full min-w-0 min-h-0 flex flex-col gap-[1px] bg-[#E2E8F0]">
        <section className="bg-white px-5 py-4 shrink-0 space-y-3.5">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-[14px] font-semibold text-[#0F172A] truncate">
                Welcome back, {profile.displayName}
              </h1>
              <p className="text-[12px] text-[#64748B]">
                {counts.coursesCount === 0
                  ? 'Local SQLite vault is initialized and ready. Course creation arrives in Milestone 2.'
                  : `${counts.dueReviewsCount} concepts due across ${counts.coursesCount} courses.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                onNavigate('settings');
              }}
              className={`h-8 px-3.5 inline-flex items-center gap-2 text-[12px] font-semibold shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Audio & Preferences</span>
            </button>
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
                  const completed =
                    profile.streakCount > 0 && idx < todayIndex && todayIndex - idx <= profile.streakCount;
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
            <h2 className={NORDIC.paneHeadingClass}>Course Library</h2>
            <button
              type="button"
              onClick={() => {
                sfx.play('nav_switch');
                onNavigate('courses');
              }}
              className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
            >
              <span>Open Courses</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col justify-between gap-4">
            <div className="border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]">
                <BookOpen className="w-4 h-4 text-[#2563EB]" />
                <span>No courses in your local vault yet</span>
              </div>
              <p className="text-[12px] text-[#475569] leading-relaxed">
                Your local-first SQLite schema is migrated and seeded. Milestone 2 unlocks full Course, Topic, Lesson, and Context Vault authoring alongside portable <code className="font-mono-tabular text-[11px] text-[#0F172A]">.explainee</code> archive import and export.
              </p>
              <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] border border-[#E2E8F0] rounded-md bg-white py-2.5 text-center">
                <div>
                  <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                    {counts.coursesCount}
                  </div>
                  <div className="text-[11px] text-[#64748B]">Courses</div>
                </div>
                <div>
                  <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                    {counts.lessonsCount}
                  </div>
                  <div className="text-[11px] text-[#64748B]">Lessons</div>
                </div>
                <div>
                  <div className="text-[14px] font-bold text-[#0F172A] font-mono-tabular">
                    {counts.conceptsCount}
                  </div>
                  <div className="text-[11px] text-[#64748B]">Concepts</div>
                </div>
              </div>
            </div>

            {/* System Diagnostics Footer Strip */}
            <div className="border-t border-[#E2E8F0] pt-3 grid grid-cols-2 gap-3 text-[11px] text-[#64748B]">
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

      {/* Right 38%: Quick Consolidation Card + Official Chess.com Rating Palette Check */}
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
                {counts.dueReviewsCount}
              </div>
              <div className="text-[11px] text-[#64748B]">Due today</div>
            </div>
            <div>
              <div className="text-[14px] font-bold text-[#16A34A] font-mono-tabular">--</div>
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
            className={`w-full h-9 inline-flex items-center justify-center gap-2 text-[12px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Open Consolidation Hub</span>
          </button>
        </section>

        {/* Interactive Official 10 Chess.com Rating Border Tokens & SFX Preview */}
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
                    {rating.code}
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
