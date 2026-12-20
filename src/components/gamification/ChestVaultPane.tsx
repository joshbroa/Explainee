import { useState } from 'react';
import confetti from 'canvas-confetti';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Gem,
  Package,
  Plus,
  Shield,
  Sparkles,
  Zap,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { activateInventoryBoost, openChest } from '../../lib/tauri';
import { NORDIC } from '../../theme/nordic';
import {
  AppSettings,
  BootstrapState,
  GamificationStateDto,
  OpenChestRewardDto,
  UserProfile,
} from '../../types/domain';

const RARITY_STYLES: Record<
  string,
  { label: string; glow: string; accent: string; badgeBg: string; badgeText: string }
> = {
  common: {
    label: 'Common',
    glow: 'rgba(148,163,184,0.24)',
    accent: '#475569',
    badgeBg: '#F1F5F9',
    badgeText: '#334155',
  },
  rare: {
    label: 'Rare',
    glow: 'rgba(37,99,235,0.20)',
    accent: '#2563EB',
    badgeBg: '#EFF6FF',
    badgeText: '#1D4ED8',
  },
  epic: {
    label: 'Epic',
    glow: 'rgba(27,172,166,0.22)',
    accent: '#1BACA6',
    badgeBg: '#F0FDFA',
    badgeText: '#0F766E',
  },
  legendary: {
    label: 'Legendary',
    glow: 'rgba(234,179,8,0.24)',
    accent: '#CA8A04',
    badgeBg: '#FEFCE8',
    badgeText: '#A16207',
  },
};

interface ChestVaultPaneProps {
  profile: UserProfile;
  settings: AppSettings;
  gamification: GamificationStateDto;
  onBootstrapChange: (b: BootstrapState) => void;
  onRefreshAll: () => Promise<void>;
  onGoToShopBoosts?: () => void;
}

export function ChestVaultPane({
  profile,
  settings,
  gamification,
  onBootstrapChange,
  onRefreshAll,
  onGoToShopBoosts,
}: ChestVaultPaneProps) {
  const [selectedChestId, setSelectedChestId] = useState<string | null>(
    gamification.pendingChests[0]?.id ?? null,
  );
  const [opening, setOpening] = useState(false);
  const [reward, setReward] = useState<OpenChestRewardDto | null>(null);
  const [boostDecision, setBoostDecision] = useState<'activated' | 'saved' | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeChest =
    gamification.pendingChests.find((c) => c.id === selectedChestId) ??
    gamification.pendingChests[0] ??
    null;

  const activeVisual = reward
    ? (RARITY_STYLES[reward.rarity] ?? RARITY_STYLES.rare)
    : activeChest?.chestSource === 'level_milestone'
      ? RARITY_STYLES.epic
      : RARITY_STYLES.rare;

  const handleOpenChest = async () => {
    if (!activeChest || opening) return;
    setOpening(true);
    setNotice(null);
    setBoostDecision(null);
    try {
      const res = await openChest(activeChest.id);
      setReward(res);
      sfx.play('chest_fanfare');
      if (settings.animationIntensity === 'full') {
        void confetti({
          particleCount: res.rarity === 'legendary' ? 95 : res.rarity === 'epic' ? 65 : 40,
          spread: 65,
          origin: { y: 0.58 },
        });
      }
      await onRefreshAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  };

  const handleActivateBoost = async (inventoryItemId: string, fromReveal = false) => {
    setActivatingId(inventoryItemId);
    setNotice(null);
    try {
      const updated = await activateInventoryBoost(inventoryItemId);
      sfx.play('level_up');
      onBootstrapChange(updated);
      if (fromReveal) {
        setBoostDecision('activated');
      }
      await onRefreshAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setActivatingId(null);
    }
  };

  return (
    <div className={`flex-1 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}>
      {/* Left 58%: Tactile Chest Opening Stage */}
      <section className="w-[58%] h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className={NORDIC.paneHeadingClass}>Chest Vault</h2>
            <span className="text-[11px] font-semibold text-[#2563EB] font-mono-tabular">
              {gamification.pendingChests.length} ready
            </span>
          </div>

          {gamification.pendingChests.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto">
              {gamification.pendingChests.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setSelectedChestId(c.id);
                    setReward(null);
                    setBoostDecision(null);
                  }}
                  className={`h-6 px-2 rounded text-[11px] font-medium cursor-pointer shrink-0 ${
                    activeChest?.id === c.id
                      ? 'bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE]'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {c.chestSource === 'level_milestone'
                    ? `Lv ${c.milestoneLevel ?? ''}`
                    : 'Daily'}
                </button>
              ))}
            </div>
          )}
        </header>

        {notice && (
          <div className="px-4 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[#CA3431] text-[12px]">
            {notice}
          </div>
        )}

        <div className="flex-1 min-h-0 p-6 flex flex-col items-center justify-center relative overflow-y-auto">
          {/* Subtle Nordic rarity glow */}
          <div
            className="w-60 h-60 rounded-full absolute pointer-events-none transition-all duration-300"
            style={{
              background: `radial-gradient(circle, ${activeVisual.glow} 0%, rgba(255,255,255,0) 70%)`,
              transform: reward ? 'scale(1.28)' : 'scale(1)',
            }}
          />

          <div className="relative z-10 flex flex-col items-center w-full max-w-md">
            {/* Tactile Vector Chest with Lid Animation */}
            <motion.div
              animate={
                reward
                  ? { scale: [1, 1.05, 1] }
                  : opening
                    ? { rotate: [-2, 2, -2, 0] }
                    : { scale: 1 }
              }
              transition={{ duration: 0.35 }}
            >
              <svg viewBox="0 0 160 130" className="w-40 h-32 mb-2" aria-hidden="true">
                <ellipse cx="80" cy="116" rx="54" ry="8" fill="#0F172A" opacity="0.08" />
                <rect
                  x="26"
                  y="56"
                  width="108"
                  height="56"
                  rx="8"
                  fill="#F8FAFC"
                  stroke="#334155"
                  strokeWidth="3"
                />
                <rect
                  x="26"
                  y="74"
                  width="108"
                  height="10"
                  fill={activeVisual.accent}
                  opacity="0.18"
                />
                <g
                  style={{
                    transform: reward ? 'translateY(-14px) rotate(-9deg)' : 'none',
                    transformOrigin: '26px 56px',
                    transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  <path
                    d="M26 56 C26 30, 134 30, 134 56 Z"
                    fill="#E2E8F0"
                    stroke="#334155"
                    strokeWidth="3"
                  />
                  <rect x="70" y="34" width="20" height="22" fill={activeVisual.accent} />
                </g>
                <rect
                  x="71"
                  y="50"
                  width="18"
                  height="18"
                  rx="4"
                  fill="#FFFFFF"
                  stroke={activeVisual.accent}
                  strokeWidth="3"
                />
                <circle cx="80" cy="59" r="2.5" fill={activeVisual.accent} />
              </svg>
            </motion.div>

            {reward ? (
              <div className="w-full space-y-3 text-center">
                <div className="space-y-1">
                  <span
                    style={{
                      backgroundColor: activeVisual.badgeBg,
                      color: activeVisual.badgeText,
                    }}
                    className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide"
                  >
                    {activeVisual.label} Drop
                  </span>
                  <h3 className="text-[15px] font-bold text-[#0F172A]">{reward.headline}</h3>
                  <p className="text-[12px] text-[#475569]">{reward.detail}</p>
                </div>

                <div className="space-y-2 text-left pt-1">
                  {reward.gemsAwarded > 0 && (
                    <div className="px-3.5 py-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Gem className="w-4 h-4 text-[#0284C7]" />
                        <span className="text-[13px] font-semibold text-[#0F172A] font-mono-tabular">
                          +{reward.gemsAwarded} Gems
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-[#16A34A]">
                        Added to balance
                      </span>
                    </div>
                  )}

                  {reward.streakFreezeGranted && (
                    <div className="px-3.5 py-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Shield className="w-4 h-4 text-[#2563EB]" />
                        <span className="text-[13px] font-semibold text-[#0F172A]">
                          Streak Freeze (+1)
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-[#2563EB]">
                        Slot equipped
                      </span>
                    </div>
                  )}

                  {reward.conversionNotice && (
                    <div className="px-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[11px] text-[#334155]">
                      {reward.conversionNotice}
                    </div>
                  )}

                  {reward.boostItem && (
                    <div className="px-3.5 py-2.5 rounded-lg border border-[#CBD5E1] bg-white flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Zap className="w-4 h-4 text-[#2563EB] shrink-0" />
                        <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                          {reward.boostItem.label}
                        </span>
                      </div>
                      {boostDecision ? (
                        <span className="text-[11px] font-semibold text-[#16A34A] inline-flex items-center gap-1 shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {boostDecision === 'activated' ? 'Activated' : 'Saved'}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={activatingId === reward.boostItem.id}
                            onClick={() => void handleActivateBoost(reward.boostItem!.id, true)}
                            className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                          >
                            Activate Now
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              sfx.play('ui_click');
                              setBoostDecision('saved');
                            }}
                            className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                          >
                            Save to Inventory
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {gamification.pendingChests.length > 0 && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setReward(null);
                        setBoostDecision(null);
                        setSelectedChestId(gamification.pendingChests[0].id);
                      }}
                      className={`h-8 px-4 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                    >
                      Open Next Chest ({gamification.pendingChests.length} remaining)
                    </button>
                  </div>
                )}
              </div>
            ) : activeChest ? (
              <div className="text-center space-y-3">
                <div>
                  <h3 className="text-[15px] font-bold text-[#0F172A]">{activeChest.label}</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Weighted drop table: Common 55% · Rare 33% · Epic 9% · Legendary 3%
                  </p>
                </div>
                <button
                  type="button"
                  disabled={opening}
                  onClick={() => void handleOpenChest()}
                  className={`h-9 px-6 inline-flex items-center gap-2 text-[13px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{opening ? 'Opening...' : 'Open Chest'}</span>
                </button>
              </div>
            ) : (
              <div className="text-center space-y-2 max-w-sm">
                <h3 className="text-[14px] font-semibold text-[#0F172A]">No Unopened Chests</h3>
                <p className="text-[12px] text-[#64748B] leading-relaxed">
                  Complete 1 Lesson or 1 Consolidation Sprint on a new day to unlock your Daily
                  Chest, or reach every 5th Level (Lv 5, 10, 15...) for a Milestone Chest.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Right 42%: Streak Freeze Slots, Saved Boosts Inventory & Level Milestone Track */}
      <aside className="w-[42%] h-full bg-white flex flex-col divide-y divide-[#E2E8F0] overflow-y-auto">
        {/* Streak Freeze 0/2 Slots */}
        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className={NORDIC.paneHeadingClass}>Streak Freeze Slots</h3>
            <span className="text-[11px] font-semibold text-[#0284C7] font-mono-tabular">
              {profile.streakFreezes} / 2 Equipped
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {[0, 1].map((slotIdx) => {
              const filled = slotIdx < profile.streakFreezes;
              if (filled) {
                return (
                  <div
                    key={slotIdx}
                    className="p-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 flex items-center gap-2.5"
                  >
                    <Shield className="w-5 h-5 text-[#2563EB] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[#0F172A]">
                        Slot {slotIdx + 1} Active
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate">
                        Auto-protects streak
                      </div>
                    </div>
                  </div>
                );
              }
              return (
                <button
                  key={slotIdx}
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    onGoToShopBoosts?.();
                  }}
                  className="p-3 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#2563EB] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#64748B] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[#334155]">
                      Slot {slotIdx + 1} Empty
                    </div>
                    <div className="text-[11px] text-[#2563EB] font-mono-tabular">
                      120 Gems in Shop
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Saved Boosts Inventory */}
        <div className="p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className={NORDIC.paneHeadingClass}>Saved Boosts Inventory</h3>
            <span className="text-[11px] text-[#64748B] font-mono-tabular">
              {gamification.inventoryBoosts.length} stored
            </span>
          </div>

          {gamification.inventoryBoosts.length === 0 ? (
            <div className="px-3 py-3 rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-[12px] text-[#64748B] flex items-center gap-2">
              <Package className="w-4 h-4 text-[#94A3B8] shrink-0" />
              <span>Win boosts from chests or pick one up in the Gem Shop.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {gamification.inventoryBoosts.map((inv) => (
                <div
                  key={inv.id}
                  className="px-3 py-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2 text-[12px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Zap className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                    <span className="font-medium text-[#0F172A] truncate">{inv.label}</span>
                  </div>
                  <button
                    type="button"
                    disabled={activatingId === inv.id}
                    onClick={() => void handleActivateBoost(inv.id, false)}
                    className={`h-6 px-2.5 text-[11px] font-semibold shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
                  >
                    {activatingId === inv.id ? '...' : 'Activate'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Level Milestone Chest Track */}
        <div className="p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className={NORDIC.paneHeadingClass}>Level Milestone Track</h3>
            <span className="text-[11px] text-[#64748B] font-mono-tabular">
              Level {profile.level}
            </span>
          </div>
          <div className="space-y-1.5">
            {gamification.milestones.map((m) => (
              <div
                key={m.level}
                className="px-3 py-2 rounded-md border border-[#E2E8F0] flex items-center justify-between text-[12px]"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-semibold text-[#475569] w-10 font-mono-tabular">
                    Lv {m.level}
                  </span>
                  <span className="font-medium text-[#0F172A]">{m.label}</span>
                </div>
                {m.status === 'ready' && m.pendingChestId ? (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.play('ui_click');
                      setSelectedChestId(m.pendingChestId);
                      setReward(null);
                    }}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    Open
                  </button>
                ) : (
                  <span
                    className={`text-[11px] font-semibold ${
                      m.status === 'claimed' ? 'text-[#16A34A]' : 'text-[#94A3B8]'
                    }`}
                  >
                    {m.status === 'claimed' ? 'Claimed' : 'Locked'}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
