import { ReactNode } from 'react';
import { NORDIC } from '../../theme/nordic';
import { NavSectionId, UserProfile } from '../../types/domain';
import { NavRail } from './NavRail';
import { TopHeader } from './TopHeader';

interface AppShellProps {
  activeSection: NavSectionId;
  navExpanded: boolean;
  crumbParent: string;
  crumbCurrent: string;
  headerCenter?: ReactNode;
  profile: UserProfile;
  onToggleNav: () => void;
  onSelectSection: (section: NavSectionId) => void;
  onOpenShortcuts?: () => void;
  onOpenSearch?: () => void;
  children: ReactNode;
}

export function AppShell({
  activeSection,
  navExpanded,
  crumbParent,
  crumbCurrent,
  headerCenter,
  profile,
  onToggleNav,
  onSelectSection,
  onOpenShortcuts,
  onOpenSearch,
  children,
}: AppShellProps) {
  return (
    <div
      className={`h-screen w-screen overflow-hidden flex antialiased text-[#0F172A] ${NORDIC.shellBg}`}
    >
      <NavRail
        activeSection={activeSection}
        expanded={navExpanded}
        onToggleExpand={onToggleNav}
        onSelectSection={onSelectSection}
        onOpenShortcuts={onOpenShortcuts}
      />

      <div className="relative z-10 flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <TopHeader
          crumbParent={crumbParent}
          crumbCurrent={crumbCurrent}
          headerCenter={headerCenter}
          profile={profile}
          onNavigate={onSelectSection}
          onOpenSearch={onOpenSearch}
        />

        <main
          className={`flex-1 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
