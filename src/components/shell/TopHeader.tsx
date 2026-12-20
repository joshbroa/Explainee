import { ReactNode, useEffect, useState } from 'react';
import { ChevronRight, Flame, Gem, Zap } from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { NORDIC } from '../../theme/nordic';
import { NavSectionId, UserProfile } from '../../types/domain';
import { UserProfileAvatar } from '../avatar/UserProfileAvatar';

interface TopHeaderProps {
  crumbParent: string;
  crumbCurrent: string;
  headerCenter?: ReactNode;
  profile: UserProfile;
  onNavigate: (section: NavSectionId) => void;
}

function formatBoostRemaining(expiresAt: string | null, nowMs: number): string | null {
  if (!expiresAt) return null;
  const remainingMs = new Date(expiresAt).getTime() - nowMs;
  if (Number.isNaN(remainingMs) || remainingMs <= 0) return null;
  const totalSec = Math.floor(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TopHeader({
  crumbParent,
  crumbCurrent,
  headerCenter,
  profile,
  onNavigate,
}: TopHeaderProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!profile.activeBoostExpiresAt || profile.activeBoostMultiplier <= 1) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [profile.activeBoostExpiresAt, profile.activeBoostMultiplier]);

  const boostRemaining = formatBoostRemaining(profile.activeBoostExpiresAt, nowMs);
  const hasActiveBoost = profile.activeBoostMultiplier > 1 && boostRemaining !== null;

  const navigateWithClick = (section: NavSectionId) => {
    sfx.play('nav_switch');
    onNavigate(section);
  };

  return (
    <header
      className={`h-12 px-4 flex items-center justify-between gap-4 shrink-0 ${NORDIC.headerBar}`}
    >
      {/* Left: Contextual breadcrumbs + optional interleaved lesson step track */}
      <div className="flex items-center gap-3.5 min-w-0">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] min-w-0">
          <span className="text-[#64748B] truncate">{crumbParent}</span>
          <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
          <span className="font-semibold text-[#0F172A] truncate">{crumbCurrent}</span>
        </nav>
        {headerCenter}
      </div>

      {/* Right: Quiet unboxed gamification stats + 30px 2D vector avatar */}
      <div className="flex items-center gap-4 shrink-0">
        <div className="flex items-center gap-4 text-[12px] font-semibold font-mono-tabular">
          <button
            type="button"
            onClick={() => navigateWithClick('home')}
            className="flex items-center gap-1.5 text-[#E11D48] hover:opacity-80 cursor-pointer"
            title={`${profile.streakCount}-day streak`}
          >
            <Flame className="w-4 h-4 fill-[#F43F5E]/15" />
            <span>{profile.streakCount}</span>
          </button>

          <button
            id="header-gem-counter"
            type="button"
            onClick={() => navigateWithClick('shop')}
            className="flex items-center gap-1.5 text-[#0284C7] hover:opacity-80 cursor-pointer"
            title={`${profile.gems} Gems`}
          >
            <Gem className="w-4 h-4 fill-[#0284C7]/15" />
            <span>{profile.gems}</span>
          </button>

          {hasActiveBoost && (
            <button
              type="button"
              onClick={() => navigateWithClick('shop')}
              className="flex items-center gap-1.5 text-[#0F172A] hover:opacity-80 cursor-pointer"
              title={`${profile.activeBoostMultiplier}x XP & Gem Boost active`}
            >
              <Zap className="w-3.5 h-3.5 text-[#2563EB] fill-[#2563EB]/20" />
              <span>{profile.activeBoostMultiplier}x</span>
              <span className="text-[11px] font-medium text-[#64748B]">
                {boostRemaining}
              </span>
            </button>
          )}
        </div>

        <UserProfileAvatar
          size={30}
          config={profile.avatarConfig}
          title={`${profile.displayName} — Level ${profile.level}`}
          onClick={() => navigateWithClick('profile')}
          uidPrefix="hdr"
        />
      </div>
    </header>
  );
}
