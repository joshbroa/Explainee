import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Gem,
  Shield,
  Sparkles,
  Zap,
} from 'lucide-react';
import { sfx } from '../audio/sfx';
import { AgentPortrait } from '../components/agents/AgentPortrait';
import { UserProfileAvatar } from '../components/avatar/UserProfileAvatar';
import { ChestArtwork } from '../components/gamification/ChestArtwork';
import { CHEST_RARITIES } from '../components/gamification/chestRarity';
import { ChestVaultPane } from '../components/gamification/ChestVaultPane';
import {
  equipAgent,
  getGamificationState,
  purchaseShopItem,
  updateAvatarConfig,
} from '../lib/tauri';
import { NORDIC } from '../theme/nordic';
import {
  AppSettings,
  AvatarConfig,
  BootstrapState,
  GamificationStateDto,
  ShopItemDto,
  UserProfile,
} from '../types/domain';

type ShopTab = 'all' | 'chests' | 'boosts' | 'students' | 'mentors' | 'cosmetics';

interface ShopViewProps {
  profile: UserProfile;
  settings: AppSettings;
  initialTab?: ShopTab;
  onBootstrapChange: (b: BootstrapState) => void;
  onRefreshBootstrap: () => Promise<void>;
}

export function ShopView({
  profile,
  settings,
  initialTab = 'all',
  onBootstrapChange,
  onRefreshBootstrap,
}: ShopViewProps) {
  const [tab, setTab] = useState<ShopTab>(initialTab);
  const [gamification, setGamification] = useState<GamificationStateDto | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadState = useCallback(async () => {
    try {
      const state = await getGamificationState();
      setGamification(state);
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const refreshAll = useCallback(async () => {
    await Promise.all([onRefreshBootstrap(), loadState()]);
  }, [onRefreshBootstrap, loadState]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 3000);
  };

  const handleBuy = async (item: ShopItemDto) => {
    setBusyId(item.id);
    try {
      const updated = await purchaseShopItem(item.id);
      sfx.play('gem_clink');
      onBootstrapChange(updated);
      await loadState();
      showToast(
        'ok',
        item.category === 'consumable'
          ? `Purchased ${item.name}`
          : `Unlocked ${item.name}!`,
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleEquip = async (role: 'student' | 'mentor', agentId: string, name: string) => {
    setBusyId(agentId);
    try {
      const updated = await equipAgent(role, agentId);
      sfx.play('ui_click');
      onBootstrapChange(updated);
      showToast('ok', `${name} is now your active ${role === 'student' ? 'Student' : 'Mentor'}`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const catalog = gamification?.shopCatalog ?? [];
  const unlockedSet = new Set(gamification?.unlockedItemIds ?? ['alex', 'coach_vera']);
  const consumables = catalog.filter((i) => i.category === 'consumable');
  const students = catalog.filter((i) => i.category === 'student_agent');
  const mentors = catalog.filter((i) => i.category === 'mentor_agent');
  const cosmetics = catalog.filter((i) => i.category === 'avatar_cosmetic');

  const pendingCount = gamification?.pendingChests.length ?? 0;

  return (
    <div className="flex-1 min-h-0 w-full bg-white flex flex-col overflow-hidden">
      {/* Sub-header */}
      <header className="h-11 px-5 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All' },
              {
                id: 'chests',
                label: pendingCount > 0 ? `Chests & Inventory (${pendingCount})` : 'Chests & Inventory',
              },
              { id: 'boosts', label: 'Boosts & Freezes' },
              { id: 'students', label: 'Student Agents' },
              { id: 'mentors', label: 'Mentor Agents' },
              { id: 'cosmetics', label: 'Avatar Cosmetics' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                setTab(t.id);
              }}
              className={`h-7 px-3 rounded-md text-[12px] font-medium transition-colors cursor-pointer shrink-0 ${
                tab === t.id
                  ? 'bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE]'
                  : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {toast && (
            <span
              className={`text-[11px] font-medium ${
                toast.kind === 'err' ? 'text-[#CA3431]' : 'text-[#16A34A]'
              }`}
            >
              {toast.text}
            </span>
          )}
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0284C7] font-mono-tabular">
            <Gem className="w-4 h-4 fill-[#0284C7]/15" />
            <span>{profile.gems} Gems available</span>
          </div>
        </div>
      </header>

      {tab === 'chests' && gamification ? (
        <ChestVaultPane
          profile={profile}
          settings={settings}
          gamification={gamification}
          onBootstrapChange={onBootstrapChange}
          onRefreshAll={refreshAll}
          onGoToShopBoosts={() => setTab('boosts')}
        />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
          {/* Pending Chest Quick Banner when viewing All */}
          {tab === 'all' && pendingCount > 0 && (
            <div className="px-4 py-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <ChestArtwork variant="daily" state="charging" size={44} className="shrink-0" />
                <div>
                  <div className="text-[13px] font-semibold text-[#0F172A]">
                    {pendingCount} {pendingCount === 1 ? 'Chest' : 'Chests'} waiting in your Chest
                    Vault
                  </div>
                  <div className="text-[11px] text-[#475569]">
                    Open chests for Gems, Streak Freezes, and choose-when-to-activate XP &amp; Gem
                    Boosts.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  sfx.play('nav_switch');
                  setTab('chests');
                }}
                className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Open Chest Vault</span>
              </button>
            </div>
          )}

          {/* Boosts & Streak Freezes */}
          {(tab === 'all' || tab === 'boosts') && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className={NORDIC.paneHeadingClass}>Boosts &amp; Streak Freezes</h3>
                <span className="text-[11px] text-[#64748B] font-mono-tabular">
                  {profile.streakFreezes}/2 freezes · {gamification?.inventoryBoosts.length ?? 0}{' '}
                  boosts in inventory
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {consumables.map((item) => {
                  const isFreeze = item.id === 'streak_freeze';
                  const freezeFull = isFreeze && profile.streakFreezes >= 2;
                  const canAfford = profile.gems >= item.priceGems;
                  const Icon = isFreeze ? Shield : Zap;
                  const rarityStyle = isFreeze
                    ? CHEST_RARITIES.rare
                    : (item.multiplier ?? 1) >= 3
                      ? CHEST_RARITIES.epic
                      : (item.multiplier ?? 1) >= 2
                        ? CHEST_RARITIES.rare
                        : CHEST_RARITIES.common;
                  return (
                    <div
                      key={item.id}
                      style={{
                        borderTopColor: rarityStyle.accent,
                        borderRightColor: rarityStyle.border,
                        borderBottomColor: rarityStyle.border,
                        borderLeftColor: rarityStyle.border,
                        backgroundColor: rarityStyle.bg,
                      }}
                      className="p-3.5 rounded-lg border border-t-[3px] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Icon className="w-4 h-4" style={{ color: rarityStyle.accent }} />
                          <div className="flex items-center gap-1.5">
                            <span
                              style={{ color: rarityStyle.text }}
                              className="text-[10px] font-bold uppercase tracking-wide"
                            >
                              {rarityStyle.label}
                            </span>
                            {isFreeze && (
                              <span className="text-[10px] font-semibold text-[#0284C7] font-mono-tabular">
                                · {profile.streakFreezes}/2
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-[13px] font-semibold text-[#0F172A]">{item.name}</div>
                        <p className="text-[11px] text-[#475569] leading-snug">
                          {item.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={freezeFull || !canAfford || busyId === item.id}
                        onClick={() => void handleBuy(item)}
                        className="h-7 w-full rounded-md bg-white hover:bg-[#EFF6FF] disabled:opacity-45 border border-[#CBD5E1] text-[11px] font-semibold text-[#0F172A] inline-flex items-center justify-center gap-1 cursor-pointer font-mono-tabular"
                      >
                        {freezeFull ? (
                          <span>Slots Full (2/2)</span>
                        ) : (
                          <>
                            <Gem className="w-3 h-3 text-[#0284C7]" />
                            <span>{item.priceGems}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Unlockable Student Agents */}
          {(tab === 'all' || tab === 'students') && (
            <section className="space-y-3">
              <h3 className={NORDIC.paneHeadingClass}>Student Agents</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {students.map((ag) => {
                  const owned = ag.priceGems === 0 || unlockedSet.has(ag.id);
                  const equipped = profile.activeStudentAgentId === ag.id;
                  const canAfford = profile.gems >= ag.priceGems;
                  return (
                    <div
                      key={ag.id}
                      className={`p-3.5 rounded-lg border flex flex-col justify-between gap-3 ${
                        equipped
                          ? 'border-[#2563EB] bg-[#EFF6FF]/40'
                          : 'border-[#E2E8F0] bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <AgentPortrait agentId={ag.id} size={48} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                              {ag.name}
                            </span>
                          </div>
                          <div className="text-[11px] font-medium text-[#2563EB]">
                            {ag.subtitle}
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-snug mt-1">
                            {ag.description}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={(!owned && !canAfford) || busyId === ag.id || equipped}
                        onClick={() =>
                          owned
                            ? void handleEquip('student', ag.id, ag.name)
                            : void handleBuy(ag)
                        }
                        className={`h-7 w-full rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          equipped
                            ? 'bg-[#2563EB] text-white cursor-default'
                            : owned
                              ? 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[#0F172A]'
                              : 'bg-white hover:bg-[#EFF6FF] border border-[#CBD5E1] text-[#0F172A] disabled:opacity-45'
                        }`}
                      >
                        {equipped ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Equipped</span>
                          </>
                        ) : owned ? (
                          <span>Equip Student</span>
                        ) : (
                          <>
                            <Gem className="w-3 h-3 text-[#0284C7]" />
                            <span className="font-mono-tabular">{ag.priceGems}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Unlockable Teaching Mentor Agents */}
          {(tab === 'all' || tab === 'mentors') && (
            <section className="space-y-3">
              <h3 className={NORDIC.paneHeadingClass}>Teaching Mentor Agents</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {mentors.map((ag) => {
                  const owned = ag.priceGems === 0 || unlockedSet.has(ag.id);
                  const equipped = profile.activeMentorAgentId === ag.id;
                  const canAfford = profile.gems >= ag.priceGems;
                  return (
                    <div
                      key={ag.id}
                      className={`p-3.5 rounded-lg border flex flex-col justify-between gap-3 ${
                        equipped
                          ? 'border-[#2563EB] bg-[#EFF6FF]/40'
                          : 'border-[#E2E8F0] bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <AgentPortrait agentId={ag.id} size={48} />
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#0F172A] truncate">
                            {ag.name}
                          </div>
                          <div className="text-[11px] font-medium text-[#2563EB]">
                            {ag.subtitle}
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-snug mt-1">
                            {ag.description}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={(!owned && !canAfford) || busyId === ag.id || equipped}
                        onClick={() =>
                          owned
                            ? void handleEquip('mentor', ag.id, ag.name)
                            : void handleBuy(ag)
                        }
                        className={`h-7 w-full rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          equipped
                            ? 'bg-[#2563EB] text-white cursor-default'
                            : owned
                              ? 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[#0F172A]'
                              : 'bg-white hover:bg-[#EFF6FF] border border-[#CBD5E1] text-[#0F172A] disabled:opacity-45'
                        }`}
                      >
                        {equipped ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Equipped</span>
                          </>
                        ) : owned ? (
                          <span>Equip Mentor</span>
                        ) : (
                          <>
                            <Gem className="w-3 h-3 text-[#0284C7]" />
                            <span className="font-mono-tabular">{ag.priceGems}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Unlockable 2D Vector Avatar Cosmetics (with live character try-on previews!) */}
          {(tab === 'all' || tab === 'cosmetics') && (
            <section className="space-y-3">
              <h3 className={NORDIC.paneHeadingClass}>2D Vector Avatar Cosmetics</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {cosmetics.map((cos) => {
                  const owned = unlockedSet.has(cos.id);
                  const canAfford = profile.gems >= cos.priceGems;
                  const slot = cos.cosmeticSlot as keyof AvatarConfig | null;
                  const val = cos.cosmeticValue;
                  const isEquipped =
                    Boolean(slot && val && profile.avatarConfig[slot] === val);
                  const previewConfig: AvatarConfig = slot && val
                    ? {
                        ...profile.avatarConfig,
                        ...(slot === 'hairColor' ? { hat: 'none' } : {}),
                        [slot]: val,
                      }
                    : profile.avatarConfig;

                  const handleEquipCosmetic = async () => {
                    if (!slot || !val) return;
                    setBusyId(cos.id);
                    try {
                      const updated = await updateAvatarConfig({
                        ...profile.avatarConfig,
                        [slot]: val,
                      });
                      sfx.play('ui_click');
                      onBootstrapChange(updated);
                      showToast('ok', `Equipped ${cos.name}`);
                    } catch (err) {
                      showToast('err', err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusyId(null);
                    }
                  };

                  return (
                    <div
                      key={cos.id}
                      className={`p-3.5 rounded-lg border flex flex-col justify-between gap-3 ${
                        isEquipped
                          ? 'border-[#2563EB] bg-[#EFF6FF]/40'
                          : owned
                            ? 'border-[#CBD5E1] bg-[#F8FAFC]'
                            : 'border-[#E2E8F0] bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <UserProfileAvatar
                          size={56}
                          config={previewConfig}
                          roundedClass="rounded-xl"
                          uidPrefix={`shop-${cos.id.replace(/[^a-zA-Z0-9]/g, '')}`}
                          title={`Preview: ${cos.name}`}
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-[13px] font-semibold text-[#0F172A] truncate">
                            {cos.name}
                          </div>
                          <div className="text-[11px] font-medium text-[#2563EB]">
                            {cos.subtitle}
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-snug pt-0.5">
                            {cos.description}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={(!owned && !canAfford) || busyId === cos.id || isEquipped}
                        onClick={() =>
                          owned ? void handleEquipCosmetic() : void handleBuy(cos)
                        }
                        className={`h-7 w-full rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          isEquipped
                            ? 'bg-[#2563EB] text-white cursor-default'
                            : owned
                              ? 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[#0F172A]'
                              : 'bg-white hover:bg-[#EFF6FF] border border-[#CBD5E1] text-[#0F172A] disabled:opacity-45'
                        }`}
                      >
                        {isEquipped ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Equipped</span>
                          </>
                        ) : owned ? (
                          <span>Equip Cosmetic</span>
                        ) : (
                          <>
                            <Gem className="w-3 h-3 text-[#0284C7]" />
                            <span className="font-mono-tabular">{cos.priceGems}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
