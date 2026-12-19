import { useCallback, useEffect, useState } from 'react';
import { Clock, Layers, ShoppingBag, User } from 'lucide-react';
import { sfx } from './audio/sfx';
import { stopSpeaking } from './audio/voice';
import { AppShell } from './components/shell/AppShell';
import {
  advanceLessonStep,
  getBootstrapState,
  startOrResumeLessonSession,
  updateUserPreferences,
} from './lib/tauri';
import {
  BootstrapState,
  LessonSessionView,
  NavSectionId,
  UpdatePreferencesInput,
} from './types/domain';
import { CoursesView } from './views/CoursesView';
import { HomeView } from './views/HomeView';
import { LessonRunnerView } from './views/LessonRunnerView';
import { LessonStudioView } from './views/LessonStudioView';
import { SectionStubView } from './views/SectionStubView';
import { SettingsHubView } from './views/SettingsHubView';

const SECTION_META: Record<
  NavSectionId,
  { crumbParent: string; crumbCurrent: string }
> = {
  home: { crumbParent: 'Explainee', crumbCurrent: 'Home Dashboard' },
  courses: { crumbParent: 'Courses', crumbCurrent: 'Library & Context Vault' },
  studio: { crumbParent: 'Courses', crumbCurrent: 'Lesson Studio' },
  lesson: { crumbParent: 'Courses', crumbCurrent: 'Active Lesson' },
  consolidation: { crumbParent: 'Spaced Repetition', crumbCurrent: 'Consolidation Hub' },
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

  const handleSelectSection = (section: NavSectionId) => {
    if (section !== activeSection) stopSpeaking();
    setActiveSection(section);
  };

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

  return (
    <AppShell
      activeSection={activeSection}
      navExpanded={navExpanded}
      crumbParent={crumbParent}
      crumbCurrent={crumbCurrent}
      headerCenter={lessonHeaderTrack}
      profile={bootstrap.profile}
      onToggleNav={() => setNavExpanded((prev) => !prev)}
      onSelectSection={handleSelectSection}
    >
      {activeSection === 'home' && (
        <HomeView
          bootstrap={bootstrap}
          onNavigate={handleSelectSection}
          onOpenCourse={handleOpenCourse}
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
        <SectionStubView
          title="Consolidation Hub & Active Recall Arena"
          milestoneLabel="Milestone 5"
          icon={Layers}
          summary="FSRS spaced-repetition scheduler tracking every taught concept with dynamic ~5-minute active recall sessions."
          bullets={[
            'Official Rust fsrs memory states (stability, difficulty, due dates)',
            'Due-concept queue grouped by course and topic',
            'Active recall arena with border-only Chess ratings, spoiler protection, and stepped timers',
          ]}
          onReturnHome={handleSelectSection}
        />
      )}

      {activeSection === 'shop' && (
        <SectionStubView
          title="Gem Shop & Agent Roster"
          milestoneLabel="Milestone 6"
          icon={ShoppingBag}
          summary="Unlock Student & Teaching Mentor personas, Streak Freezes (up to 2 stored), and XP/Gem boosts with tactile chest openings."
          bullets={[
            'Unlockable Student agents: Alex, Quacksworth, Barnaby, Mittens, Bit-0, Archibald',
            'Unlockable Mentor agents: Coach Vera, GM Magnus-Bot, Socrates Jr., Dr. Spark, Chief Examiner Sterling',
            'Weighted Common/Rare/Epic/Legendary chest loot with Activate Now vs Save to Inventory',
          ]}
          onReturnHome={handleSelectSection}
        />
      )}

      {activeSection === 'profile' && (
        <SectionStubView
          title="2D Vector Character Creator & Stats"
          milestoneLabel="Milestone 6"
          icon={User}
          summary="Customize your layered Duolingo-grade 2D SVG avatar and inspect your Chess-rating breakdown and streak calendar."
          bullets={[
            'Live 9-layer modular SVG avatar editor saved as lightweight JSON',
            'Chess.com rating distribution and mastery progression telemetry',
            'Level milestone chest track every 5 levels',
          ]}
          onReturnHome={handleSelectSection}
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
  );
}
