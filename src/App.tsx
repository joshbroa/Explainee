import { useCallback, useEffect, useState } from 'react';
import { Layers, ShoppingBag, User } from 'lucide-react';
import { sfx } from './audio/sfx';
import { AppShell } from './components/shell/AppShell';
import { getBootstrapState, updateUserPreferences } from './lib/tauri';
import {
  BootstrapState,
  NavSectionId,
  UpdatePreferencesInput,
} from './types/domain';
import { CoursesView } from './views/CoursesView';
import { HomeView } from './views/HomeView';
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

  const handleOpenCourse = (courseId: string | null) => {
    setSelectedCourseId(courseId);
    setActiveSection('courses');
  };

  const handleOpenStudio = (courseId: string, lessonId: string | null) => {
    setSelectedCourseId(courseId);
    setStudioLessonId(lessonId);
    setActiveSection('studio');
  };

  if (loadError) {
    return (
      <div className="h-screen w-screen overflow-hidden flex items-center justify-center bg-[#F4F6F9] p-6">
        <div className="max-w-md bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-2">
          <h1 className="text-[14px] font-semibold text-[#CA3431]">
            Failed to initialize Explainee
          </h1>
          <p className="text-[12px] text-[#475569] font-mono-tabular break-words">
            {loadError}
          </p>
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
    activeSection === 'studio' && activeCourseTitle
      ? activeCourseTitle
      : baseMeta.crumbParent;
  const crumbCurrent =
    activeSection === 'courses' && activeCourseTitle
      ? activeCourseTitle
      : baseMeta.crumbCurrent;

  return (
    <AppShell
      activeSection={activeSection}
      navExpanded={navExpanded}
      crumbParent={crumbParent}
      crumbCurrent={crumbCurrent}
      profile={bootstrap.profile}
      onToggleNav={() => setNavExpanded((prev) => !prev)}
      onSelectSection={setActiveSection}
    >
      {activeSection === 'home' && (
        <HomeView
          bootstrap={bootstrap}
          onNavigate={setActiveSection}
          onOpenCourse={handleOpenCourse}
        />
      )}

      {activeSection === 'courses' && (
        <CoursesView
          initialCourseId={selectedCourseId}
          onActiveCourseChange={setActiveCourseTitle}
          onOpenStudio={handleOpenStudio}
          onDataMutated={() => void refreshBootstrap()}
        />
      )}

      {activeSection === 'studio' && selectedCourseId && (
        <LessonStudioView
          courseId={selectedCourseId}
          initialLessonId={studioLessonId}
          settings={bootstrap.settings}
          onBackToCourse={() => setActiveSection('courses')}
          onDataMutated={() => void refreshBootstrap()}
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
          onReturnHome={setActiveSection}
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
          onReturnHome={setActiveSection}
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
          onReturnHome={setActiveSection}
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
