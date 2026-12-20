import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Check,
  Flame,
  Gem,
  Lock,
  Pencil,
  Shuffle,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import {
  AVATAR_PALETTES,
  UserProfileAvatar,
} from '../components/avatar/UserProfileAvatar';
import { ChessRatingGlyph } from '../components/teaching/ChessRatingGlyph';
import {
  getProfileStats,
  purchaseShopItem,
  updateAvatarConfig,
  updateUserPreferences,
} from '../lib/tauri';
import { CHESS_RATING_ORDER, CHESS_RATINGS, ChessRatingId, NORDIC } from '../theme/nordic';
import {
  AvatarConfig,
  BootstrapState,
  ProfileStatsDto,
  UserProfile,
} from '../types/domain';

type CreatorTab =
  | 'skin'
  | 'face'
  | 'eyes'
  | 'hair'
  | 'glasses'
  | 'hat'
  | 'outfit'
  | 'deskPet'
  | 'backdrop';

const PREMIUM_COSMETIC_PRICES: Record<string, number> = {
  'cosmetic:glasses:cobalt': 65,
  'cosmetic:glasses:aviator': 80,
  'cosmetic:hat:headphones': 85,
  'cosmetic:hat:beret': 95,
  'cosmetic:hat:gradCap': 135,
  'cosmetic:outfit:slateBlazer': 110,
  'cosmetic:outfit:indigoKnit': 90,
  'cosmetic:outfit:varsity': 130,
  'cosmetic:deskPet:cat': 125,
  'cosmetic:deskPet:bot': 140,
  'cosmetic:deskPet:fox': 150,
  'cosmetic:hairColor:indigo': 70,
  'cosmetic:hairColor:teal': 75,
  'cosmetic:backdrop:glacierTeal': 75,
  'cosmetic:backdrop:aurora': 95,
};

interface ProfileViewProps {
  profile: UserProfile;
  onBootstrapChange: (b: BootstrapState) => void;
}

export function ProfileView({ profile, onBootstrapChange }: ProfileViewProps) {
  const [activeTab, setActiveTab] = useState<CreatorTab>('hair');
  const [avatarConfig, setAvatarConfig] = useState<AvatarConfig>(profile.avatarConfig);
  const [stats, setStats] = useState<ProfileStatsDto | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(profile.displayName);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setAvatarConfig(profile.avatarConfig);
    setNameDraft(profile.displayName);
  }, [profile.avatarConfig, profile.displayName]);

  const loadStats = useCallback(async () => {
    try {
      const s = await getProfileStats();
      setStats(s);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const unlockedSet = new Set(stats?.unlockedItemIds ?? []);

  const isLocked = (slot: string, value: string): number | null => {
    const key = `cosmetic:${slot}:${value}`;
    const price = PREMIUM_COSMETIC_PRICES[key];
    if (price && !unlockedSet.has(key)) return price;
    return null;
  };

  const applyAvatarChange = async (next: AvatarConfig) => {
    setAvatarConfig(next);
    try {
      const updated = await updateAvatarConfig(next);
      onBootstrapChange(updated);
      sfx.play('ui_click');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
      window.setTimeout(() => setNotice(null), 2600);
    }
  };

  const handleSelectOption = async (slot: keyof AvatarConfig, value: string) => {
    const lockedPrice = isLocked(slot, value);
    if (lockedPrice !== null) {
      if (profile.gems < lockedPrice) {
        setNotice(`Need ${lockedPrice} Gems to unlock (${profile.gems} available).`);
        window.setTimeout(() => setNotice(null), 2800);
        return;
      }
      try {
        const key = `cosmetic:${slot}:${value}`;
        const bought = await purchaseShopItem(key);
        sfx.play('gem_clink');
        onBootstrapChange(bought);
        await loadStats();
        const next = { ...avatarConfig, [slot]: value };
        const equipped = await updateAvatarConfig(next);
        setAvatarConfig(next);
        onBootstrapChange(equipped);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
        window.setTimeout(() => setNotice(null), 2800);
      }
      return;
    }

    await applyAvatarChange({ ...avatarConfig, [slot]: value });
  };

  const randomizeAvatar = async () => {
    const pickUnlocked = <T extends { id: string }>(slot: string, arr: T[]): string => {
      const allowed = arr.filter((o) => isLocked(slot, o.id) === null);
      const pool = allowed.length > 0 ? allowed : arr;
      return pool[Math.floor(Math.random() * pool.length)].id;
    };
    const next: AvatarConfig = {
      skin: pickUnlocked('skin', AVATAR_PALETTES.skin),
      face: pickUnlocked('face', AVATAR_PALETTES.face),
      eyes: pickUnlocked('eyes', AVATAR_PALETTES.eyes),
      hairStyle: pickUnlocked('hairStyle', AVATAR_PALETTES.hairStyle),
      hairColor: pickUnlocked('hairColor', AVATAR_PALETTES.hairColor),
      glasses: pickUnlocked('glasses', AVATAR_PALETTES.glasses),
      hat: pickUnlocked('hat', AVATAR_PALETTES.hat),
      outfit: pickUnlocked('outfit', AVATAR_PALETTES.outfit),
      deskPet: pickUnlocked('deskPet', AVATAR_PALETTES.deskPet),
      backdrop: pickUnlocked('backdrop', AVATAR_PALETTES.backdrop),
    };
    await applyAvatarChange(next);
  };

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    try {
      const updated = await updateUserPreferences({ displayName: trimmed });
      onBootstrapChange(updated);
      setEditingName(false);
      sfx.play('ui_click');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const tabs: { id: CreatorTab; label: string; count: number }[] = [
    { id: 'skin', label: 'Skin', count: AVATAR_PALETTES.skin.length },
    { id: 'face', label: 'Face', count: AVATAR_PALETTES.face.length },
    { id: 'eyes', label: 'Eyes', count: AVATAR_PALETTES.eyes.length },
    { id: 'hair', label: 'Hair', count: AVATAR_PALETTES.hairStyle.length },
    { id: 'glasses', label: 'Glasses', count: AVATAR_PALETTES.glasses.length },
    { id: 'hat', label: 'Hats', count: AVATAR_PALETTES.hat.length },
    { id: 'outfit', label: 'Outfits', count: AVATAR_PALETTES.outfit.length },
    { id: 'deskPet', label: 'Desk Pets', count: AVATAR_PALETTES.deskPet.length },
    { id: 'backdrop', label: 'Backdrops', count: AVATAR_PALETTES.backdrop.length },
  ];

  const xpPct = Math.min(
    100,
    Math.round((profile.xp / Math.max(1, profile.xpForNextLevel)) * 100),
  );

  const ratingCountMap: Record<string, number> = {};
  for (const rc of stats?.ratingCounts ?? []) {
    ratingCountMap[rc.ratingId] = rc.count;
  }
  const maxRatingCount = Math.max(1, ...Object.values(ratingCountMap));

  return (
    <div className={`flex-1 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}>
      {/* Left 52%: Live Layered 2D Vector Character Creator with Visual Previews */}
      <section className="w-[52%] h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <h2 className={NORDIC.paneHeadingClass}>Character Studio</h2>
          <div className="flex items-center gap-2">
            {notice && <span className="text-[11px] text-[#CA3431]">{notice}</span>}
            <button
              type="button"
              onClick={() => void randomizeAvatar()}
              className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>Randomize</span>
            </button>
          </div>
        </header>

        {/* Large Vector Preview */}
        <div className="py-4 px-5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-col items-center justify-center shrink-0">
          <UserProfileAvatar
            size={168}
            config={avatarConfig}
            roundedClass="rounded-2xl"
            uidPrefix="studio"
            title={`${profile.displayName} Avatar Preview`}
          />
          <span className="text-[11px] text-[#64748B] mt-2">
            Saved locally &amp; synced live to your top-right profile avatar
          </span>
        </div>

        {/* 9 Customisation Tabs */}
        <div className="px-4 py-2 border-b border-[#E2E8F0] flex flex-wrap gap-1 shrink-0 bg-white">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setActiveTab(tab.id);
              }}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE]'
                  : 'text-[#475569] hover:bg-[#F1F5F9]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Active Customisation Controls — Live Visual Previews on Every Option! */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {activeTab === 'skin' && (
            <div className="grid grid-cols-4 gap-2.5">
              {AVATAR_PALETTES.skin.map((s, idx) => {
                const active = avatarConfig.skin === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => void handleSelectOption('skin', s.id)}
                    aria-label={`Skin tone ${idx + 1}`}
                    className={`p-3 rounded-lg border flex flex-col items-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#2563EB] bg-[#EFF6FF]/70 ring-1 ring-[#2563EB]/30'
                        : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="relative">
                      <UserProfileAvatar
                        size={54}
                        config={{ ...avatarConfig, skin: s.id }}
                        roundedClass="rounded-xl"
                        uidPrefix={`p-skin-${s.id}`}
                        title={`Skin tone ${idx + 1}`}
                      />
                      {active && (
                        <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#2563EB] text-white inline-flex items-center justify-center ring-2 ring-white">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <span
                      className="w-6 h-2 rounded-full border border-black/10"
                      style={{
                        background: `linear-gradient(90deg, ${s.top} 0%, ${s.bottom} 100%)`,
                      }}
                    />
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === 'hair' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-[#475569]">
                    Hair Style ({AVATAR_PALETTES.hairStyle.length})
                  </span>
                  {avatarConfig.hat !== 'none' && (
                    <span className="text-[10px] text-[#64748B]">
                      Previews shown without hat for clarity
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {AVATAR_PALETTES.hairStyle.map((h) => {
                    const active = avatarConfig.hairStyle === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => void handleSelectOption('hairStyle', h.id)}
                        className={`p-2 rounded-lg border flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'border-[#2563EB] bg-[#EFF6FF]/70 text-[#2563EB] font-semibold'
                            : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <UserProfileAvatar
                          size={50}
                          config={{ ...avatarConfig, hat: 'none', hairStyle: h.id }}
                          roundedClass="rounded-xl"
                          uidPrefix={`p-hs-${h.id}`}
                        />
                        <span className="text-[10px] leading-tight text-center truncate w-full">
                          {h.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[#475569] mb-2">
                  Hair Colour ({AVATAR_PALETTES.hairColor.length})
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {AVATAR_PALETTES.hairColor.map((hc) => {
                    const active = avatarConfig.hairColor === hc.id;
                    const price = isLocked('hairColor', hc.id);
                    return (
                      <button
                        key={hc.id}
                        type="button"
                        onClick={() => void handleSelectOption('hairColor', hc.id)}
                        className={`px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-[11px] cursor-pointer ${
                          active
                            ? 'border-[#2563EB] bg-[#EFF6FF] text-[#2563EB] font-semibold'
                            : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-5 h-5 rounded-full shrink-0 border border-black/10"
                            style={{
                              background: `linear-gradient(135deg, ${hc.hi} 0%, ${hc.main} 60%, ${hc.dark} 100%)`,
                            }}
                          />
                          <span className="truncate">{hc.label}</span>
                        </div>
                        {price !== null && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#0284C7] font-mono-tabular shrink-0">
                            <Lock className="w-2.5 h-2.5" />
                            {price}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {(['face', 'eyes', 'glasses', 'hat', 'outfit', 'deskPet', 'backdrop'] as const).includes(
            activeTab as 'face',
          ) && (
            <div className="grid grid-cols-4 gap-2.5">
              {AVATAR_PALETTES[
                activeTab as
                  | 'face'
                  | 'eyes'
                  | 'glasses'
                  | 'hat'
                  | 'outfit'
                  | 'deskPet'
                  | 'backdrop'
              ].map((opt) => {
                const slot = activeTab as keyof AvatarConfig;
                const active = avatarConfig[slot] === opt.id;
                const price = isLocked(slot, opt.id);
                const previewCfg: AvatarConfig = {
                  ...avatarConfig,
                  [slot]: opt.id,
                };
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void handleSelectOption(slot, opt.id)}
                    className={`relative p-2 rounded-lg border flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#2563EB] bg-[#EFF6FF]/70 text-[#2563EB] font-semibold'
                        : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <UserProfileAvatar
                      size={52}
                      config={previewCfg}
                      roundedClass="rounded-xl"
                      uidPrefix={`p-${slot}-${opt.id}`}
                    />
                    <span className="text-[11px] leading-tight text-center truncate w-full">
                      {opt.label}
                    </span>
                    {price !== null && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#0284C7] font-mono-tabular">
                        <Gem className="w-2.5 h-2.5" />
                        {price}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Right 48%: Profile Level, Chess-Rating Breakdown & 10-Week Streak Calendar */}
      <section className="w-[48%] h-full bg-white flex flex-col divide-y divide-[#E2E8F0] overflow-y-auto">
        {/* Level & Editable Name Header */}
        <div className="p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              {editingName ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleSaveName()}
                    className="h-7 px-2 rounded border border-[#2563EB] text-[13px] font-semibold text-[#0F172A] outline-none"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveName()}
                    className={`h-7 px-2 inline-flex items-center justify-center cursor-pointer ${NORDIC.primaryBtn}`}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h2 className="text-[15px] font-bold text-[#0F172A] truncate">
                    {profile.displayName}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setEditingName(true)}
                    className="p-1 text-[#64748B] hover:text-[#2563EB] cursor-pointer"
                    title="Edit display name"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>
              )}
              <p className="text-[11px] text-[#64748B] font-mono-tabular mt-0.5">
                {stats
                  ? `${stats.totalLessonsCompleted} lessons · ${stats.totalConsolidationsCompleted} recalls`
                  : 'Loading study history...'}
              </p>
            </div>

            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#2563EB] shrink-0">
              <Award className="w-4 h-4" />
              <span>Level {profile.level}</span>
            </div>
          </div>

          <div className="h-2 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#2563EB] rounded-full transition-all"
              style={{ width: `${xpPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-mono-tabular">
            <span>
              {profile.xp} / {profile.xpForNextLevel} XP
            </span>
            <span>{stats?.totalExplanationsGraded ?? 0} explanations graded</span>
          </div>
        </div>

        {/* Official 10 Chess.com Rating Distribution */}
        <div className="p-5 space-y-2.5">
          <h3 className={NORDIC.paneHeadingClass}>Explanation Rating Breakdown</h3>
          <div className="space-y-1.5">
            {CHESS_RATING_ORDER.map((ratingId) => {
              const spec = CHESS_RATINGS[ratingId];
              const count = ratingCountMap[ratingId] ?? 0;
              const pct = count > 0 ? Math.max(6, Math.round((count / maxRatingCount) * 100)) : 0;
              return (
                <div key={ratingId} className="flex items-center gap-2.5 text-[11px]">
                  <span
                    style={{ backgroundColor: spec.hex }}
                    className="w-6 h-5 rounded text-white font-bold inline-flex items-center justify-center shrink-0 font-mono-tabular"
                  >
                    <ChessRatingGlyph ratingId={ratingId as ChessRatingId} size="sm" />
                  </span>
                  <span className="w-20 text-[#334155] font-medium shrink-0">{spec.label}</span>
                  <div className="flex-1 h-2 bg-[#F1F5F9] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${pct}%`, backgroundColor: spec.hex }}
                    />
                  </div>
                  <span className="w-7 text-right text-[#475569] font-mono-tabular shrink-0">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 10-Week (70-Day) Streak Calendar */}
        <div className="p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className={NORDIC.paneHeadingClass}>Streak Calendar (10 Weeks)</h3>
            <span className="text-[11px] font-semibold text-[#E11D48] inline-flex items-center gap-1 font-mono-tabular">
              <Flame className="w-3.5 h-3.5" />
              <span>
                {stats?.currentStreak ?? profile.streakCount}d current ·{' '}
                {stats?.bestStreak ?? profile.streakCount}d best
              </span>
            </span>
          </div>
          <div className="grid grid-cols-14 gap-1">
            {(
              stats?.calendarDays ??
              Array.from({ length: 70 }, (_, idx) => ({
                date: `day-${idx}`,
                level: 0,
                frozen: false,
                sessions: 0,
              }))
            ).map((day) => (
              <div
                key={day.date}
                title={
                  day.frozen
                    ? `${day.date} · Streak Frozen`
                    : `${day.date} · ${day.sessions} ${day.sessions === 1 ? 'session' : 'sessions'}`
                }
                className={`h-3.5 rounded-[3px] ${
                  day.frozen
                    ? 'bg-[#38BDF8] ring-1 ring-[#0284C7]/40'
                    : day.level === 0
                      ? 'bg-[#F1F5F9]'
                      : day.level === 1
                        ? 'bg-[#BFDBFE]'
                        : day.level === 2
                          ? 'bg-[#60A5FA]'
                          : 'bg-[#2563EB]'
                }`}
              />
            ))}
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#64748B]">
            <span>10 weeks ago</span>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#38BDF8]" />
                Frozen
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#2563EB]" />
                Active
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
