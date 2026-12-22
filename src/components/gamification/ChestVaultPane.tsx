import { useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  FastForward,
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
import { ChestArtwork } from './ChestArtwork';
import {
  CHEST_LOOT_TABLE,
  CHEST_RARITIES,
  CHEST_RARITY_ORDER,
  ChestRarityId,
  getRarityStyle,
  LootShowcaseItem,
} from './chestRarity';

interface ChestVaultPaneProps {
  profile: UserProfile;
  settings: AppSettings;
  gamification: GamificationStateDto;
  onBootstrapChange: (b: BootstrapState) => void;
  onRefreshAll: () => Promise<void>;
  onGoToShopBoosts?: () => void;
}

type OpeningPhase = 'idle' | 'charging' | 'rolling' | 'locked' | 'revealed';

interface ReelCard {
  key: string;
  rarity: ChestRarityId;
  icon: 'gems' | 'boost' | 'freeze';
  title: string;
  subtitle: string;
  isWinner?: boolean;
}

const REEL_COUNT = 38;
const WIN_INDEX = 30;
const CARD_WIDTH = 148;
const CARD_GAP = 12;
const CARD_STRIDE = CARD_WIDTH + CARD_GAP;
const CHARGE_DURATION_MS = 680;
const ROLL_DURATION_MS = 3200;
const LOCK_PAUSE_MS = 340;

function pickWeightedReelItem(index: number): LootShowcaseItem {
  // Ensure the spinning teaser prominently cycles across ALL 4 rarities so the player
  // sees Legendary, Epic, Rare, and Common items fly past the center pointer!
  if (index % 7 === 3) return CHEST_LOOT_TABLE[7]; // Legendary 3x Surge 60m
  if (index % 5 === 2) return CHEST_LOOT_TABLE[6]; // Epic 3x Surge 30m
  if (index % 3 === 1) {
    const rares = CHEST_LOOT_TABLE.filter((i) => i.rarity === 'rare');
    return rares[index % rares.length];
  }
  const total = CHEST_LOOT_TABLE.reduce((acc, it) => acc + it.weight, 0);
  let r = Math.random() * total;
  for (const item of CHEST_LOOT_TABLE) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return CHEST_LOOT_TABLE[0];
}

function buildRouletteReel(res: OpenChestRewardDto): ReelCard[] {
  const winRarity = getRarityStyle(res.rarity).id;
  const winIcon: 'gems' | 'boost' | 'freeze' = res.boostItem
    ? 'boost'
    : res.streakFreezeGranted
      ? 'freeze'
      : 'gems';
  const winSub = res.boostItem
    ? res.gemsAwarded > 0
      ? `+${res.gemsAwarded} bonus Gems`
      : 'Saved to Inventory'
    : res.streakFreezeGranted
      ? 'Auto-protects streak'
      : res.conversionNotice
        ? 'Freeze overflow bonus'
        : 'Added to Gem Vault';

  const cards: ReelCard[] = [];
  for (let i = 0; i < REEL_COUNT; i++) {
    if (i === WIN_INDEX) {
      cards.push({
        key: `win-${i}`,
        rarity: winRarity,
        icon: winIcon,
        title: res.headline,
        subtitle: winSub,
        isWinner: true,
      });
    } else {
      // Nail-biting Epic / Legendary near-misses right adjacent to the winning stop!
      const picked =
        i === WIN_INDEX - 1
          ? CHEST_LOOT_TABLE[7] // Legendary right before
          : i === WIN_INDEX + 1
            ? CHEST_LOOT_TABLE[6] // Epic right after
            : pickWeightedReelItem(i);
      cards.push({
        key: `reel-${i}-${picked.id}`,
        rarity: picked.rarity,
        icon: picked.icon,
        title: picked.title,
        subtitle: picked.subtitle,
      });
    }
  }
  return cards;
}

function LootIcon({
  icon,
  color,
  className = 'w-4 h-4',
}: {
  icon: 'gems' | 'boost' | 'freeze';
  color: string;
  className?: string;
}) {
  if (icon === 'freeze') return <Shield className={className} style={{ color }} />;
  if (icon === 'boost') return <Zap className={className} style={{ color }} />;
  return <Gem className={className} style={{ color }} />;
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
  const [phase, setPhase] = useState<OpeningPhase>('idle');
  const [openingSource, setOpeningSource] = useState<'daily' | 'milestone'>('daily');
  const [openingLabel, setOpeningLabel] = useState<string>('');
  const [reelCards, setReelCards] = useState<ReelCard[]>([]);
  const [reelX, setReelX] = useState<number>(0);
  const [centeredIndex, setCenteredIndex] = useState<number>(0);
  const [chargeCycleIdx, setChargeCycleIdx] = useState<number>(0);
  const [reward, setReward] = useState<OpenChestRewardDto | null>(null);
  const [boostDecision, setBoostDecision] = useState<'activated' | 'saved' | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pendingRewardRef = useRef<OpenChestRewardDto | null>(null);
  const timersRef = useRef<number[]>([]);
  const rafRef = useRef<number | null>(null);

  const cancelAllAnimations = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelAllAnimations(), [cancelAllAnimations]);

  const activeChest =
    gamification.pendingChests.find((c) => c.id === selectedChestId) ??
    gamification.pendingChests[0] ??
    null;

  const isAnimating = phase === 'charging' || phase === 'rolling' || phase === 'locked';
  const activeVariant: 'daily' | 'milestone' =
    isAnimating || phase === 'revealed'
      ? openingSource
      : activeChest?.chestSource === 'level_milestone'
        ? 'milestone'
        : 'daily';

  // Live dynamic rarity glow:
  // - While charging: cycles energetically through Common -> Rare -> Epic -> Legendary!
  // - While rolling / locked: matches the EXACT card passing under the center pointer right now!
  // - Once revealed: locks onto the winning drop's rarity color!
  const centeredCard = reelCards[centeredIndex] ?? null;
  const activeVisual =
    phase === 'revealed' && reward
      ? getRarityStyle(reward.rarity)
      : (phase === 'rolling' || phase === 'locked') && centeredCard
        ? getRarityStyle(centeredCard.rarity)
        : phase === 'charging'
          ? CHEST_RARITIES[CHEST_RARITY_ORDER[chargeCycleIdx % CHEST_RARITY_ORDER.length]]
          : activeVariant === 'milestone'
            ? CHEST_RARITIES.epic
            : CHEST_RARITIES.rare;

  const finalizeReveal = useCallback(
    async (res: OpenChestRewardDto) => {
      cancelAllAnimations();
      pendingRewardRef.current = null;
      setReward(res);
      setPhase('revealed');
      sfx.play('chest_fanfare');

      const rStyle = getRarityStyle(res.rarity);
      if (res.rarity === 'epic' || res.rarity === 'legendary') {
        timersRef.current.push(window.setTimeout(() => sfx.play('level_up'), 220));
      }

      if (settings.animationIntensity === 'full') {
        const count =
          res.rarity === 'legendary'
            ? 125
            : res.rarity === 'epic'
              ? 82
              : res.rarity === 'rare'
                ? 54
                : 36;
        void confetti({
          particleCount: count,
          spread: res.rarity === 'legendary' ? 88 : 66,
          origin: { y: 0.52 },
          colors: rStyle.confettiColors,
        });
        if (res.rarity === 'legendary') {
          timersRef.current.push(
            window.setTimeout(() => {
              void confetti({
                particleCount: 75,
                spread: 98,
                origin: { y: 0.44 },
                colors: rStyle.confettiColors,
              });
            }, 260),
          );
        }
      }

      await onRefreshAll();
    },
    [cancelAllAnimations, onRefreshAll, settings.animationIntensity],
  );

  const handleOpenChest = async () => {
    if (!activeChest || isAnimating) return;
    cancelAllAnimations();
    setNotice(null);
    setBoostDecision(null);
    setReward(null);
    setOpeningSource(activeChest.chestSource === 'level_milestone' ? 'milestone' : 'daily');
    setOpeningLabel(activeChest.label);
    setChargeCycleIdx(0);
    setPhase('charging');
    sfx.play('ui_click');

    try {
      const res = await openChest(activeChest.id);
      pendingRewardRef.current = res;

      if (settings.animationIntensity === 'minimal') {
        await finalizeReveal(res);
        return;
      }

      const cards = buildRouletteReel(res);
      setReelCards(cards);

      const startX = CARD_WIDTH * 1.2;
      // Land authentically inside the winning card (±24px organic stop jitter)
      const jitter = Math.round((Math.random() - 0.5) * 44);
      const targetX = WIN_INDEX * CARD_STRIDE + CARD_WIDTH / 2 + jitter;
      setReelX(startX);
      setCenteredIndex(1);

      // Phase 1: Intense charging shakes + aura cycling across all 4 rarities
      [150, 300, 450, 580].forEach((ms, idx) => {
        timersRef.current.push(
          window.setTimeout(() => {
            setChargeCycleIdx(idx + 1);
            sfx.play('ui_click');
          }, ms),
        );
      });

      // Phase 2: Real-time requestAnimationFrame spinning prize carousel!
      // Drives exact wheel deceleration, live rarity-glow flashes, AND exact card-boundary tick SFX.
      timersRef.current.push(
        window.setTimeout(() => {
          setPhase('rolling');
          const rollStart = performance.now();
          let lastTickCard = Math.floor(startX / CARD_STRIDE);

          const step = (now: number) => {
            const elapsed = now - rollStart;
            const t = Math.min(1, elapsed / ROLL_DURATION_MS);
            // Smooth, suspenseful ease-out deceleration (fast spin -> dramatic slow crawl -> stop)
            const eased = 1 - Math.pow(1 - t, 4.1);
            const currentX = startX + (targetX - startX) * eased;

            setReelX(currentX);

            const idxUnderNeedle = Math.max(
              0,
              Math.min(cards.length - 1, Math.floor(currentX / CARD_STRIDE)),
            );
            if (idxUnderNeedle !== lastTickCard) {
              lastTickCard = idxUnderNeedle;
              setCenteredIndex(idxUnderNeedle);
              sfx.play('ui_click');
            }

            if (t < 1) {
              rafRef.current = window.requestAnimationFrame(step);
            } else {
              rafRef.current = null;
              setCenteredIndex(WIN_INDEX);
              setPhase('locked');
              sfx.play('timer_shift');

              timersRef.current.push(
                window.setTimeout(() => {
                  void finalizeReveal(res);
                }, LOCK_PAUSE_MS),
              );
            }
          };

          rafRef.current = window.requestAnimationFrame(step);
        }, CHARGE_DURATION_MS),
      );
    } catch (err) {
      cancelAllAnimations();
      setPhase('idle');
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSkipAnimation = () => {
    if (pendingRewardRef.current) {
      void finalizeReveal(pendingRewardRef.current);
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

  const resetToNextChest = (chestId: string | null) => {
    cancelAllAnimations();
    setPhase('idle');
    setReward(null);
    setBoostDecision(null);
    setSelectedChestId(chestId);
  };

  return (
    <div className={`flex-1 min-h-0 w-full flex overflow-hidden ${NORDIC.workspaceWrap}`}>
      {/* Left 58%: Clean, Dramatic Chest Opening Stage */}
      <section className="w-[58%] h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className={NORDIC.paneHeadingClass}>Chest Vault</h2>
            <span className="text-[11px] font-semibold text-[#2563EB] font-mono-tabular">
              {gamification.pendingChests.length} ready
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            {isAnimating && pendingRewardRef.current && (
              <button
                type="button"
                onClick={handleSkipAnimation}
                className={`h-6 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer shrink-0 ${NORDIC.ghostBtn}`}
              >
                <FastForward className="w-3 h-3" />
                <span>Skip</span>
              </button>
            )}
            {!isAnimating &&
              gamification.pendingChests.length > 1 &&
              gamification.pendingChests.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    resetToNextChest(c.id);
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
        </header>

        {notice && (
          <div className="px-4 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[#CA3431] text-[12px]">
            {notice}
          </div>
        )}

        <div className="flex-1 min-h-0 px-6 py-6 flex flex-col items-center justify-center relative overflow-y-auto">
          {/* Dynamic Radial Rarity Aura (pulses live with each item passing the teaser reel!) */}
          <div
            className="w-[360px] h-[360px] rounded-full absolute pointer-events-none transition-all duration-150"
            style={{
              background: `radial-gradient(circle, ${activeVisual.glow} 0%, rgba(255,255,255,0) 68%)`,
              transform:
                phase === 'revealed'
                  ? 'scale(1.38)'
                  : phase === 'locked'
                    ? 'scale(1.28)'
                    : isAnimating
                      ? 'scale(1.18)'
                      : 'scale(0.95)',
            }}
          />

          <div className="relative z-10 flex flex-col items-center w-full max-w-xl">
            {/* Custom Animated Vector Treasure Chest (generous viewBox — NEVER clips at top!) */}
            <motion.div
              key={`chest-${phase === 'charging' ? 'charging' : 'steady'}`}
              animate={
                phase === 'charging'
                  ? {
                      x: [0, -6, 6, -8, 8, -10, 10, -5, 5, 0],
                      rotate: [0, -3, 3, -5, 5, -7, 7, -3, 3, 0],
                      scale: [1, 1.05, 1.09, 1.13],
                    }
                  : phase === 'rolling' || phase === 'locked'
                    ? { scale: 0.9, y: -2 }
                    : phase === 'revealed'
                      ? { scale: [0.92, 1.07, 1], y: 0 }
                      : activeChest
                        ? { y: [0, -5, 0], scale: 1 }
                        : { scale: 1, y: 0 }
              }
              transition={
                phase === 'charging'
                  ? { duration: CHARGE_DURATION_MS / 1000, ease: 'easeInOut' }
                  : phase === 'idle' && activeChest
                    ? { duration: 2.8, repeat: Infinity, ease: 'easeInOut' }
                    : { duration: 0.36, ease: [0.22, 1, 0.36, 1] }
              }
            >
              <ChestArtwork
                variant={activeVariant}
                rarity={
                  phase === 'revealed' && reward
                    ? reward.rarity
                    : (phase === 'rolling' || phase === 'locked') && centeredCard
                      ? centeredCard.rarity
                      : phase === 'charging'
                        ? CHEST_RARITY_ORDER[chargeCycleIdx % CHEST_RARITY_ORDER.length]
                        : null
                }
                state={
                  phase === 'revealed'
                    ? 'opened'
                    : isAnimating
                      ? 'charging'
                      : 'idle'
                }
                size={phase === 'rolling' || phase === 'locked' ? 128 : 164}
              />
            </motion.div>

            {/* PHASE: CHARGING */}
            {phase === 'charging' && (
              <div className="mt-1 text-center space-y-2">
                <div
                  style={{
                    backgroundColor: activeVisual.bg,
                    borderColor: activeVisual.border,
                    color: activeVisual.text,
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border text-[12px] font-bold transition-colors duration-100"
                >
                  <Sparkles className="w-3.5 h-3.5 animate-spin" />
                  <span>Unlocking {openingLabel}...</span>
                </div>
                <p className="text-[11px] text-[#64748B]">Preparing reward reel…</p>
              </div>
            )}

            {/* PHASE: ROLLING / LOCKED — Full-Tension Item-Teasing Roulette Carousel */}
            {(phase === 'rolling' || phase === 'locked') && (
              <div className="w-full mt-2 space-y-3">
                {/* Live Spotlight Header showing the exact rarity currently passing under the needle */}
                <div className="flex items-center justify-between px-1">
                  <span
                    style={{ color: activeVisual.text }}
                    className="inline-flex items-center gap-1.5 text-[12px] font-bold transition-colors duration-100"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full animate-pulse"
                      style={{ backgroundColor: activeVisual.accent }}
                    />
                    <span>
                      {phase === 'locked'
                        ? `Locked: ${activeVisual.label}!`
                        : centeredCard
                          ? `${activeVisual.label} · ${centeredCard.title}`
                          : 'Rolling chest drops...'}
                    </span>
                  </span>

                  <div className="flex items-center gap-2">
                    {CHEST_RARITY_ORDER.map((rid) => {
                      const rs = CHEST_RARITIES[rid];
                      const isLit = centeredCard?.rarity === rid;
                      return (
                        <span
                          key={rid}
                          style={{
                            color: rs.text,
                            opacity: isLit ? 1 : 0.45,
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-bold transition-opacity duration-100"
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: rs.accent }}
                          />
                          {rs.label}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* High-Contrast Teaser Viewport + Center Pointer Needle */}
                <div
                  style={{
                    borderColor: phase === 'locked' ? activeVisual.accent : '#CBD5E1',
                    boxShadow:
                      phase === 'locked'
                        ? `0 0 0 3px ${activeVisual.glow}`
                        : 'inset 0 2px 6px rgba(15,23,42,0.06)',
                  }}
                  className="relative w-full h-[124px] rounded-xl border-2 bg-[#F8FAFC] overflow-hidden transition-all duration-150"
                >
                  {/* Soft Side Fade Masks */}
                  <div className="pointer-events-none absolute inset-y-0 left-0 w-20 bg-gradient-to-r from-[#F8FAFC] to-transparent z-20" />
                  <div className="pointer-events-none absolute inset-y-0 right-0 w-20 bg-gradient-to-l from-[#F8FAFC] to-transparent z-20" />

                  {/* Center Winning Needle */}
                  <div
                    style={{ backgroundColor: activeVisual.accent }}
                    className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[3px] z-30 transition-colors duration-100"
                  />
                  <div
                    style={{ borderTopColor: activeVisual.accent }}
                    className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[8px] border-r-[8px] border-t-[10px] border-l-transparent border-r-transparent z-30 transition-colors duration-100"
                  />
                  <div
                    style={{ borderBottomColor: activeVisual.accent }}
                    className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[8px] border-r-[8px] border-b-[10px] border-l-transparent border-r-transparent z-30 transition-colors duration-100"
                  />

                  {/* Smooth RAF-Driven Card Strip */}
                  <div className="absolute top-1/2 left-1/2 -translate-y-1/2">
                    <div
                      className="flex items-center will-change-transform"
                      style={{
                        gap: `${CARD_GAP}px`,
                        transform: `translate3d(${-reelX}px, 0, 0)`,
                      }}
                    >
                      {reelCards.map((card, idx) => {
                        const rs = getRarityStyle(card.rarity);
                        const isUnderNeedle = idx === centeredIndex;
                        return (
                          <div
                            key={card.key}
                            style={{
                              width: `${CARD_WIDTH}px`,
                              borderTopColor: rs.accent,
                              borderRightColor: isUnderNeedle ? rs.accent : rs.border,
                              borderBottomColor: isUnderNeedle ? rs.accent : rs.border,
                              borderLeftColor: isUnderNeedle ? rs.accent : rs.border,
                              backgroundColor: rs.bg,
                              transform: isUnderNeedle ? 'scale(1.04)' : 'scale(0.97)',
                              opacity: isUnderNeedle ? 1 : 0.82,
                            }}
                            className="h-[92px] shrink-0 rounded-lg border-2 border-t-[4px] px-3 py-2 flex flex-col justify-between transition-transform duration-75 select-none"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span
                                style={{ color: rs.text }}
                                className="text-[10px] font-bold uppercase tracking-wider"
                              >
                                {rs.label}
                              </span>
                              <LootIcon icon={card.icon} color={rs.accent} className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[12px] font-bold text-[#0F172A] truncate">
                                {card.title}
                              </div>
                              <div className="text-[10px] text-[#475569] truncate">
                                {card.subtitle}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PHASE: REVEALED */}
            <AnimatePresence>
              {phase === 'revealed' && reward && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  className="w-full max-w-md space-y-3 text-center mt-1"
                >
                  <div className="space-y-1">
                    <span
                      style={{
                        backgroundColor: activeVisual.bg,
                        color: activeVisual.text,
                        borderColor: activeVisual.border,
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full border text-[11px] font-bold uppercase tracking-wider"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: activeVisual.accent }}
                      />
                      {activeVisual.label} Drop
                    </span>
                    <h3 className="text-[18px] font-bold text-[#0F172A]">{reward.headline}</h3>
                    <p className="text-[12px] text-[#475569]">{reward.detail}</p>
                  </div>

                  <div className="space-y-2 text-left pt-1">
                    {reward.gemsAwarded > 0 && (
                      <div
                        style={{ borderColor: activeVisual.border, backgroundColor: activeVisual.bg }}
                        className="px-3.5 py-2.5 rounded-lg border flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2.5">
                          <Gem className="w-4 h-4 text-[#0284C7]" />
                          <span className="text-[13px] font-semibold text-[#0F172A] font-mono-tabular">
                            +{reward.gemsAwarded} Gems
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-[#047857]">
                          Added to balance
                        </span>
                      </div>
                    )}

                    {reward.streakFreezeGranted && (
                      <div className="px-3.5 py-2.5 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <Shield className="w-4 h-4 text-[#2563EB]" />
                          <span className="text-[13px] font-semibold text-[#0F172A]">
                            Streak Freeze (+1)
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-[#1D4ED8]">
                          Slot equipped
                        </span>
                      </div>
                    )}

                    {reward.conversionNotice && (
                      <div className="px-3.5 py-2 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] text-[11px] text-[#1E3A8A]">
                        {reward.conversionNotice}
                      </div>
                    )}

                    {reward.boostItem && (
                      <div
                        style={{
                          borderTopColor: activeVisual.border,
                          borderRightColor: activeVisual.border,
                          borderBottomColor: activeVisual.border,
                          borderLeftColor: activeVisual.accent,
                        }}
                        className="px-3.5 py-2.5 rounded-lg border border-l-4 bg-white flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Zap
                            className="w-4 h-4 shrink-0"
                            style={{ color: activeVisual.accent }}
                          />
                          <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                            {reward.boostItem.label}
                          </span>
                        </div>
                        {boostDecision ? (
                          <span className="text-[11px] font-semibold text-[#047857] inline-flex items-center gap-1 shrink-0">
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

                  <div className="pt-2 flex items-center justify-center gap-2">
                    {gamification.pendingChests.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          resetToNextChest(gamification.pendingChests[0].id);
                        }}
                        className={`h-8 px-4 text-[12px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                      >
                        Open Next Chest ({gamification.pendingChests.length} remaining)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          sfx.play('ui_click');
                          resetToNextChest(null);
                        }}
                        className="h-8 px-4 rounded-md border border-[#CBD5E1] text-[12px] font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                      >
                        Done
                      </button>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* PHASE: IDLE */}
            {phase === 'idle' &&
              (activeChest ? (
                <div className="text-center space-y-3.5 mt-1">
                  <div className="space-y-2">
                    <h3 className="text-[17px] font-bold text-[#0F172A]">{activeChest.label}</h3>
                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                      {CHEST_RARITY_ORDER.map((rid) => {
                        const rs = CHEST_RARITIES[rid];
                        return (
                          <span
                            key={rid}
                            style={{
                              backgroundColor: rs.bg,
                              color: rs.text,
                              borderColor: rs.border,
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold font-mono-tabular"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: rs.accent }}
                            />
                            {rs.label} {rs.oddsLabel}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenChest()}
                    className={`h-9 px-7 inline-flex items-center gap-2 text-[13px] font-semibold cursor-pointer shadow-sm ${NORDIC.primaryBtn}`}
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Open Chest</span>
                  </button>
                </div>
              ) : (
                <div className="text-center space-y-2 max-w-sm mt-1">
                  <h3 className="text-[15px] font-semibold text-[#0F172A]">No Unopened Chests</h3>
                  <p className="text-[12px] text-[#64748B] leading-relaxed">
                    Extend your daily streak with 1 Lesson or Consolidation Sprint to unlock a Daily
                    Chest, or hit every 5th Level (Lv 5, 10, 15…) for a Milestone Chest.
                  </p>
                </div>
              ))}
          </div>
        </div>
      </section>

      {/* Right 42%: Streak Freeze Slots, Colour-Coded Saved Boosts Inventory & Level Milestone Track */}
      <aside className="w-[42%] h-full bg-white flex flex-col divide-y divide-[#E2E8F0] overflow-y-auto">
        {/* Streak Freeze 0/2 Slots */}
        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className={NORDIC.paneHeadingClass}>Streak Freeze Slots</h3>
            <span className="text-[11px] font-semibold text-[#1D4ED8] font-mono-tabular">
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
                    className="p-3 rounded-lg border border-[#93C5FD] bg-[#EFF6FF]/75 flex items-center gap-2.5"
                  >
                    <Shield className="w-5 h-5 text-[#2563EB] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[#0F172A]">
                        Slot {slotIdx + 1} Active
                      </div>
                      <div className="text-[11px] text-[#475569] truncate">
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

        {/* Saved Boosts Inventory (Colour-Coded by Rarity) */}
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
              {gamification.inventoryBoosts.map((inv) => {
                const rs = getRarityStyle(inv.rarity);
                return (
                  <div
                    key={inv.id}
                    style={{
                      borderTopColor: rs.border,
                      borderRightColor: rs.border,
                      borderBottomColor: rs.border,
                      borderLeftColor: rs.accent,
                      backgroundColor: rs.bg,
                    }}
                    className="px-3 py-2 rounded-md border border-l-[3px] flex items-center justify-between gap-2 text-[12px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Zap className="w-3.5 h-3.5 shrink-0" style={{ color: rs.accent }} />
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F172A] truncate">{inv.label}</div>
                        <span
                          style={{ color: rs.text }}
                          className="text-[10px] font-bold uppercase tracking-wide"
                        >
                          {rs.label}
                        </span>
                      </div>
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
                );
              })}
            </div>
          )}
        </div>

        {/* Level Milestone Chest Track (Colour-Coded by Tier) */}
        <div className="p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className={NORDIC.paneHeadingClass}>Level Milestone Track</h3>
            <span className="text-[11px] text-[#64748B] font-mono-tabular">
              Level {profile.level}
            </span>
          </div>
          <div className="space-y-1.5">
            {gamification.milestones.map((m) => {
              const tierStyle =
                m.level >= 20
                  ? CHEST_RARITIES.legendary
                  : m.level >= 10
                    ? CHEST_RARITIES.epic
                    : CHEST_RARITIES.rare;
              return (
                <div
                  key={m.level}
                  style={{
                    borderLeftColor: m.status === 'locked' ? '#CBD5E1' : tierStyle.accent,
                  }}
                  className="px-3 py-2 rounded-md border border-[#E2E8F0] border-l-[3px] flex items-center justify-between text-[12px]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      style={{ color: m.status === 'locked' ? '#64748B' : tierStyle.text }}
                      className="text-[11px] font-bold w-10 font-mono-tabular shrink-0"
                    >
                      Lv {m.level}
                    </span>
                    <span className="font-medium text-[#0F172A] truncate">{m.label}</span>
                  </div>
                  {m.status === 'ready' && m.pendingChestId ? (
                    <button
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        resetToNextChest(m.pendingChestId);
                      }}
                      className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer shrink-0"
                    >
                      Open
                    </button>
                  ) : (
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        m.status === 'claimed' ? 'text-[#047857]' : 'text-[#94A3B8]'
                      }`}
                    >
                      {m.status === 'claimed' ? 'Claimed' : 'Locked'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
}
