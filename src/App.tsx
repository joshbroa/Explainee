import { useEffect, useState } from 'react';
import { BookOpen, Layers, ShoppingBag, User } from 'lucide-react';
import { sfx } from './audio/sfx';
import { AppShell } from './components/shell/AppShell';
import { getBootstrapState, updateUserPreferences } from './lib/tauri';
import {
  BootstrapState,
  NavSectionId,
  UpdatePreferencesInput,
} from './types/domain';
import { HomeView } from './views/HomeView';
import { SectionStubView } from './views/SectionStubView';
import { SettingsFoundationView } from './views/SettingsFoundationView';

const SECTION_META: Record<
  NavSectionId,
  { crumbParent: string; crumbCurrent: string }
> = {
  home: { crumbParent: 'Explainee', crumbCurrent: 'Home Dashboard' },
  courses: { crumbParent: 'Library', crumbCurrent: 'Courses & Context Vault' },
  consolidation: { crumbParent: 'Spaced Repetition', crumbCurrent: 'Consolidation Hub' },
  shop: { crumbParent: 'Rewards', crumbCurrent: 'Gem Shop & Agent Roster' },
  profile: { crumbParent: 'Learner', crumbCurrent: 'Character Creator & Stats' },
  settings: { crumbParent: 'Preferences', crumbCurrent: 'Settings' },
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSectionId>('home');
  const [navExpanded, setNavExpanded] = useState(false);
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    getBootstrapState()
      .then((state) => {
        if (!mounted) return;
        setBootstrap(state);
        sfx.configure({
          muted: state.settings.sfxMuted,
          volumePercent: state.settings.sfxVolume,
        });
        document.documentElement.dataset.animationIntensity =
          state.settings.animationIntensity;
      })
      .catch((err: unknown) => {
        if (!mounted) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      mounted = false;
    };
  }, []);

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

  const meta = SECTION_META[activeSection];

  return (
    <AppShell
      activeSection={activeSection}
      navExpanded={navExpanded}
      crumbParent={meta.crumbParent}
      crumbCurrent={meta.crumbCurrent}
      profile={bootstrap.profile}
      onToggleNav={() => setNavExpanded((prev) => !prev)}
      onSelectSection={setActiveSection}
    >
      {activeSection === 'home' && (
        <HomeView bootstrap={bootstrap} onNavigate={setActiveSection} />
      )}

      {activeSection === 'courses' && (
        <SectionStubView
          title="Courses & Context Vault"
          milestoneLabel="Milestone 2"
          icon={BookOpen}
          summary="Manage Courses, optional Topics, ordered Lessons with estimated completion times, PDF/slide/image Context Vault uploads, and portable .explainee archive import/export."
          bullets={[
            'Course -> optional Topic -> ordered Lesson -> Concept CRUD backed by SQLite',
            'PDF, PPTX, DOCX, Markdown, and slide image Context Vault ingestion',
            'Portable .explainee ZIP export & import for whole courses or individual lessons',
          ]}
          onReturnHome={setActiveSection}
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
        <SettingsFoundationView
          bootstrap={bootstrap}
          onUpdatePreferences={handleUpdatePreferences}
        />
      )}
    </AppShell>
  );
}
