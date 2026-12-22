import {
  BookOpen,
  ClipboardCheck,
  Home,
  Keyboard,
  Layers,
  Menu,
  Settings,
  ShoppingBag,
  User,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { NORDIC } from '../../theme/nordic';
import { NavSectionId } from '../../types/domain';

interface NavRailProps {
  activeSection: NavSectionId;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelectSection: (section: NavSectionId) => void;
  onOpenShortcuts?: () => void;
}

const PRIMARY_NAV_ITEMS: Array<{
  id: NavSectionId;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'courses', label: 'Courses', icon: BookOpen },
  { id: 'consolidation', label: 'Consolidation', icon: Layers },
  { id: 'practice', label: 'Practice', icon: ClipboardCheck },
  { id: 'shop', label: 'Shop', icon: ShoppingBag },
  { id: 'profile', label: 'Profile', icon: User },
];

export function NavRail({
  activeSection,
  expanded,
  onToggleExpand,
  onSelectSection,
  onOpenShortcuts,
}: NavRailProps) {
  const handleSelect = (id: NavSectionId) => {
    if (id !== activeSection) {
      sfx.play('nav_switch');
    }
    onSelectSection(id);
  };

  const handleToggle = () => {
    sfx.play('ui_click');
    onToggleExpand();
  };

  return (
    <aside
      aria-label="Primary Navigation"
      className={`relative z-10 h-full flex flex-col justify-between shrink-0 transition-[width] duration-200 ease-out py-2.5 px-2 overflow-hidden ${
        expanded ? 'w-52' : 'w-14'
      } ${NORDIC.navRail}`}
    >
      <div className="flex flex-col gap-1.5">
        {/* Anchored-position Burger Toggle (fixed 40px left slot) + Explainee wordmark expanding cleanly to its right */}
        <div className="h-9 flex items-center mb-1.5 overflow-hidden">
          <button
            type="button"
            onClick={handleToggle}
            className={`h-9 w-10 shrink-0 inline-flex items-center justify-center cursor-pointer ${NORDIC.navItemRadius} ${NORDIC.navIdle}`}
            title={expanded ? 'Collapse navigation' : 'Expand navigation'}
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse navigation' : 'Expand navigation'}
          >
            <Menu className="w-4 h-4" />
          </button>
          <span
            className={`ml-2 text-[14px] font-bold tracking-tight text-[#0F172A] whitespace-nowrap transition-opacity duration-150 ${
              expanded ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            Explainee
          </span>
        </div>

        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            activeSection === item.id ||
            (item.id === 'courses' &&
              (activeSection === 'studio' || activeSection === 'lesson'));
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`h-9 w-full flex items-center overflow-hidden transition-colors cursor-pointer ${NORDIC.navItemRadius} ${
                isActive ? NORDIC.navActive : NORDIC.navIdle
              }`}
              title={item.label}
              aria-current={isActive ? 'page' : undefined}
            >
              <span className="w-10 h-9 shrink-0 inline-flex items-center justify-center">
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <span
                className={`text-[13px] whitespace-nowrap pr-2 transition-opacity duration-150 ${
                  expanded ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bottom-anchored Shortcuts & Settings */}
      <div className="pt-2 border-t border-[#E2E8F0] flex flex-col gap-1">
        {onOpenShortcuts && (
          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              onOpenShortcuts();
            }}
            className={`h-8 w-full flex items-center overflow-hidden transition-colors cursor-pointer ${NORDIC.navItemRadius} text-[#64748B] hover:bg-[#E8EEF5] hover:text-[#0F172A]`}
            title="Keyboard Shortcuts (?)"
            aria-label="Keyboard Shortcuts"
          >
            <span className="w-10 h-8 shrink-0 inline-flex items-center justify-center">
              <Keyboard className="w-4 h-4" />
            </span>
            <span
              className={`text-[12px] font-medium whitespace-nowrap pr-2 transition-opacity duration-150 ${
                expanded ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              Shortcuts
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => handleSelect('settings')}
          className={`h-9 w-full flex items-center overflow-hidden transition-colors cursor-pointer ${NORDIC.navItemRadius} ${
            activeSection === 'settings'
              ? NORDIC.navActive
              : 'text-[#334155] hover:bg-[#E8EEF5] hover:text-[#0F172A]'
          }`}
          title="Settings & Preferences (Ctrl+,)"
          aria-label="Settings & Preferences"
          aria-current={activeSection === 'settings' ? 'page' : undefined}
        >
          <span className="w-10 h-9 shrink-0 inline-flex items-center justify-center">
            <Settings className="w-[18px] h-[18px]" />
          </span>
          <span
            className={`text-[13px] font-medium whitespace-nowrap pr-2 transition-opacity duration-150 ${
              expanded ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            Settings
          </span>
        </button>
      </div>
    </aside>
  );
}
