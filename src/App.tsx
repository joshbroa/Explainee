import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { sfx } from './audio/sfx';
import { stopSpeaking, warmUpNarrationEngine } from './audio/voice';
import { StreakChestPopup } from './components/gamification/StreakChestPopup';
import { AppShell } from './components/shell/AppShell';
import { CommandPaletteModal } from './components/shell/CommandPaletteModal';
import { KeyboardShortcutsModal } from './components/shell/KeyboardShortcutsModal';
import {
  advanceLessonStep,
  getBootstrapState,
  getGamificationState,
  startOrResumeLessonSession,
  updateUserPreferences,
} from './lib/tauri';
import {
  BootstrapState,
  LessonSessionView,
  NavSectionId,
  UpdatePreferencesInput,
} from './types/domain';
import { ConsolidationView } from './views/ConsolidationView';
import { CoursesView } from './views/CoursesView';
import { HomeView } from './views/HomeView';
import { LessonRunnerView } from './views/LessonRunnerView';
import { LessonStudioView } from './views/LessonStudioView';
import { PracticeView } from './views/PracticeView';
import { ProfileView } from './views/ProfileView';
import { SettingsHubView } from './views/SettingsHubView';
import { ShopView } from './views/ShopView';

const SECTION_META: Record<
  NavSectionId,
  { crumbParent: string; crumbCurrent: string }
> = {
  home: { crumbParent: 'Explainee', crumbCurrent: 'Home Dashboard' },
  courses: { crumbParent: 'Courses', crumbCurrent: 'Library & Context Vault' },
  studio: { crumbParent: 'Courses', crumbCurrent: 'Lesson Studio' },
  lesson: { crumbParent: 'Courses', crumbCurrent: 'Active Lesson' },
  consolidation: { crumbParent: 'Spaced Repetition', crumbCurrent: 'Consolidation Hub' },
  practice: { crumbParent: 'Exam Practice', crumbCurrent: 'Practice Paper Studio' },
  shop: { crumbParent: 'Rewards', crumbCurrent: 'Gem Shop & Agent Roster' },
  profile: { crumbParent: 'Learner', crumbCurrent: 'Character Creator & Stats' },
  settings: { crumbParent: 'Preferences', crumbCurrent: 'AI Provider Hub' },
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSectionId>('home');
  const [navExpanded, setNavExpanded] = useState(false);
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [studioLessonId, setStudioLessonId] = useState<string | null>(null);
  const [activeCourseTitle, setActiveCourseTitle] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<LessonSessionView | null>(null);
  const [shopInitialTab, setShopInitialTab] = useState<'all' | 'chests'>('all');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [streakPopup, setStreakPopup] = useState<{
    streakCount: number;
    chestLabel: string;
  } | null>(null);
  const prevStreakRef = useRef<number | null>(null);

  const refreshBootstrap = useCallback(async () => {
    try {
      const state = await getBootstrapState();
      setBootstrap(state);
      sfx.configure({
        muted: state.settings.sfxMuted,
        volumePercent: state.settings.sfxVolume,
      });
      document.documentElement.dataset.animationIntensity =
        state.settings.animationIntensity;
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  // Live auto-refresh whenever an external desktop AI app mutates Explainee's database
  // (via HTTP MCP event OR via stdio binary when returning focus to Explainee)
  useEffect(() => {
    const onFocus = () => {
      void refreshBootstrap();
    };
    window.addEventListener('focus', onFocus);

    let unlisten: (() => void) | null = null;
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/event')
        .then(({ listen }) =>
          listen('external-mcp-data-changed', () => {
            void refreshBootstrap();
          }),
        )
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {
          // ignore outside Tauri runtime
        });
    }

    return () => {
      window.removeEventListener('focus', onFocus);
      unlisten?.();
    };
  }, [refreshBootstrap]);

  // Watch for daily streak increments (+1 day) and pop up a celebratory Daily Chest notice!
  useEffect(() => {
    const currentStreak = bootstrap?.profile.streakCount;
    if (currentStreak === undefined) return;
    if (prevStreakRef.current === null) {
      prevStreakRef.current = currentStreak;
      return;
    }
    if (currentStreak > prevStreakRef.current) {
      prevStreakRef.current = currentStreak;
      let cancelled = false;
      void getGamificationState()
        .then((g) => {
          if (cancelled) return;
          const dailyChest = g.pendingChests.find((c) => c.chestSource === 'daily_streak');
          setStreakPopup({
            streakCount: currentStreak,
            chestLabel: dailyChest?.label ?? `Day ${currentStreak} Daily Chest`,
          });
          sfx.play('chest_fanfare');
        })
        .catch(() => {
          if (!cancelled) {
            setStreakPopup({
              streakCount: currentStreak,
              chestLabel: `Day ${currentStreak} Daily Chest`,
            });
          }
        });
      return () => {
        cancelled = true;
      };
    }
    prevStreakRef.current = currentStreak;
  }, [bootstrap?.profile.streakCount]);

  // Eagerly warm Kokoro-82M neural engine in the background shortly after app startup
  // so narration plays instantaneously the moment a learner opens a lesson.
  useEffect(() => {
    if (!bootstrap || bootstrap.settings.ttsProvider !== 'builtin_kokoro') return;
    const timer = window.setTimeout(() => {
      warmUpNarrationEngine(bootstrap.settings);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [bootstrap?.settings.ttsProvider]);

  const handleUpdatePreferences = async (input: UpdatePreferencesInput) => {
    const updated = await updateUserPreferences(input);
    setBootstrap(updated);
    sfx.configure({
      muted: updated.settings.sfxMuted,
      volumePercent: updated.settings.sfxVolume,
    });
    document.documentElement.dataset.animationIntensity =
      updated.settings.animationIntensity;
  };

  const handleSelectSection = useCallback(
    (section: NavSectionId) => {
      if (section !== activeSection) stopSpeaking();
      if (section === 'shop') setShopInitialTab('all');
      setActiveSection(section);
    },
    [activeSection],
  );

  // Global desktop keyboard shortcuts (pause automatically while typing inside text inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        sfx.play('ui_click');
        setSearchOpen((prev) => !prev);
        return;
      }

      if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        sfx.play('ui_click');
        setNavExpanded((prev) => !prev);
        return;
      }

      if (mod && e.key === ',') {
        e.preventDefault();
        sfx.play('nav_switch');
        handleSelectSection('settings');
        return;
      }

      if ((mod && e.key === '/') || (!isTyping && !mod && !e.altKey && e.key === '?')) {
        e.preventDefault();
        sfx.play('ui_click');
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (e.altKey && !mod && !isTyping) {
        const map: Record<string, NavSectionId> = {
          '1': 'home',
          '2': 'courses',
          '3': 'consolidation',
          '4': 'practice',
          '5': 'shop',
          '6': 'profile',
        };
        const dest = map[e.key];
        if (dest) {
          e.preventDefault();
          sfx.play('nav_switch');
          handleSelectSection(dest);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSelectSection]);

  const handleOpenCourse = (courseId: string | null) => {
    stopSpeaking();
    setSelectedCourseId(courseId);
    setActiveSection('courses');
  };

  const handleOpenStudio = (courseId: string, lessonId: string | null) => {
    stopSpeaking();
    setSelectedCourseId(courseId);
    setStudioLessonId(lessonId);
    setActiveSection('studio');
  };

  const handleLaunchLesson = async (lessonId: string, mode: 'learn' | 'teach') => {
    try {
      stopSpeaking();
      const session = await startOrResumeLessonSession(lessonId, mode);
      setActiveSession(session);
      setSelectedCourseId(session.lesson.courseId);
      setActiveSection('lesson');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  };

  if (loadError) {
    return (
      <div className="h-screen w-screen overflow-hidden flex items-center justify-center bg-[#F4F6F9] p-6">
        <div className="max-w-md bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
          <h1 className="text-[14px] font-semibold text-[#CA3431]">
            Explainee Notice
          </h1>
          <p className="text-[12px] text-[#475569] font-mono-tabular break-words">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => setLoadError(null)}
            className="h-8 px-3 rounded-md bg-[#2563EB] text-white text-[12px] font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="h-screen w-screen overflow-hidden flex items-center justify-center bg-[#F4F6F9]">
        <div className="text-[12px] font-medium text-[#64748B]">
          Initializing local vault...
        </div>
      </div>
    );
  }

  const baseMeta = SECTION_META[activeSection];
  const crumbParent =
    (activeSection === 'studio' || activeSection === 'lesson') && activeCourseTitle
      ? activeCourseTitle
      : baseMeta.crumbParent;
  const crumbCurrent =
    activeSection === 'lesson' && activeSession
      ? activeSession.lesson.title
      : activeSection === 'courses' && activeCourseTitle
        ? activeCourseTitle
        : baseMeta.crumbCurrent;

  // Nordic Native Interleaved Lesson Step Track inside TopHeader when in an active lesson
  const lessonHeaderTrack =
    activeSection === 'lesson' && activeSession ? (
      <>
        <div className="hidden lg:flex items-center gap-2 pl-3 border-l border-[#CBD5E1]">
          {activeSession.steps.map((step, idx) => {
            const isActive = idx === activeSession.currentStepIndex;
            const isDone =
              idx < activeSession.currentStepIndex ||
              activeSession.status === 'completed';
            const displayLabel = isActive
              ? step.mode === 'teach'
                ? `Teach C${step.conceptIndex}`
                : `Learn C${step.conceptIndex}`
              : step.shortLabel;
            return (
              <button
                key={step.id}
                type="button"
                onClick={async () => {
                  const updated = await advanceLessonStep(activeSession.sessionId, idx);
                  sfx.play('ui_click');
                  setActiveSession(updated);
                }}
                className="flex flex-col gap-0.5 text-left cursor-pointer group"
                title={step.fullLabel}
              >
                <div
                  className={`h-1.5 rounded-full transition-all ${
                    isActive
                      ? 'w-12 bg-[#2563EB]'
                      : isDone
                        ? 'w-6 bg-[#60A5FA]'
                        : 'w-5 bg-[#CBD5E1] group-hover:bg-[#94A3B8]'
                  }`}
                />
                <span
                  className={`text-[10px] leading-none font-mono-tabular ${
                    isActive ? 'font-semibold text-[#2563EB]' : 'text-[#64748B]'
                  }`}
                >
                  {displayLabel}
                </span>
              </button>
            );
          })}
        </div>
        <div className="hidden xl:flex items-center gap-1 text-[11px] text-[#64748B] font-mono-tabular shrink-0">
          <Clock className="w-3 h-3" />
          <span>~{activeSession.lesson.estimatedMinutes}m</span>
        </div>
      </>
    ) : undefined;

  const motionPolicy =
    bootstrap.settings.animationIntensity === 'minimal'
      ? 'always'
      : bootstrap.settings.animationIntensity === 'reduced'
        ? 'user'
        : 'never';

  return (
    <MotionConfig reducedMotion={motionPolicy}>
      <AppShell
        activeSection={activeSection}
        navExpanded={navExpanded}
        crumbParent={crumbParent}
        crumbCurrent={crumbCurrent}
        headerCenter={lessonHeaderTrack}
        profile={bootstrap.profile}
        onToggleNav={() => setNavExpanded((prev) => !prev)}
        onSelectSection={handleSelectSection}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
      >
      {activeSection === 'home' && (
        <HomeView
          bootstrap={bootstrap}
          onNavigate={handleSelectSection}
          onOpenCourse={handleOpenCourse}
          onOpenChestVault={() => {
            stopSpeaking();
            setShopInitialTab('chests');
            setActiveSection('shop');
          }}
        />
      )}

      {activeSection === 'courses' && (
        <CoursesView
          initialCourseId={selectedCourseId}
          onActiveCourseChange={setActiveCourseTitle}
          onOpenStudio={handleOpenStudio}
          onLaunchLesson={(lid, mode) => void handleLaunchLesson(lid, mode)}
          onDataMutated={() => void refreshBootstrap()}
        />
      )}

      {activeSection === 'studio' && selectedCourseId && (
        <LessonStudioView
          courseId={selectedCourseId}
          initialLessonId={studioLessonId}
          settings={bootstrap.settings}
          onBackToCourse={() => handleSelectSection('courses')}
          onLaunchLesson={(lid, mode) => void handleLaunchLesson(lid, mode)}
          onDataMutated={() => void refreshBootstrap()}
        />
      )}

      {activeSection === 'lesson' && activeSession && (
        <LessonRunnerView
          session={activeSession}
          profile={bootstrap.profile}
          settings={bootstrap.settings}
          onSessionUpdate={setActiveSession}
          onBootstrapChange={setBootstrap}
          onRefreshBootstrap={refreshBootstrap}
          onExitLesson={() => handleSelectSection('courses')}
        />
      )}

      {activeSection === 'consolidation' && (
        <ConsolidationView
          profile={bootstrap.profile}
          settings={bootstrap.settings}
          onRefreshBootstrap={refreshBootstrap}
          onNavigateCourses={() => handleSelectSection('courses')}
        />
      )}

      {activeSection === 'practice' && (
        <PracticeView
          onNavigateCourses={() => handleSelectSection('courses')}
          onNavigateConsolidation={() => handleSelectSection('consolidation')}
        />
      )}

      {activeSection === 'shop' && (
        <ShopView
          profile={bootstrap.profile}
          settings={bootstrap.settings}
          initialTab={shopInitialTab}
          onBootstrapChange={setBootstrap}
          onRefreshBootstrap={refreshBootstrap}
        />
      )}

      {activeSection === 'profile' && (
        <ProfileView
          profile={bootstrap.profile}
          onBootstrapChange={setBootstrap}
        />
      )}

        {activeSection === 'settings' && (
          <SettingsHubView
            bootstrap={bootstrap}
            onBootstrapChange={setBootstrap}
            onUpdatePreferences={handleUpdatePreferences}
          />
        )}
      </AppShell>
      <CommandPaletteModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenCourse={(cid) => handleOpenCourse(cid)}
        onOpenStudio={(cid, lid) => handleOpenStudio(cid, lid)}
        onLaunchLesson={(lid) => void handleLaunchLesson(lid, 'learn')}
      />
      <KeyboardShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
      <StreakChestPopup
        open={Boolean(streakPopup)}
        streakCount={streakPopup?.streakCount ?? 1}
        chestLabel={streakPopup?.chestLabel ?? 'Daily Chest'}
        onOpenChestVault={() => {
          setStreakPopup(null);
          stopSpeaking();
          setShopInitialTab('chests');
          setActiveSection('shop');
        }}
        onDismiss={() => setStreakPopup(null)}
      />
    </MotionConfig>
  );
}
