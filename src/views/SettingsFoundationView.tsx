import { useState } from 'react';
import {
  Check,
  Database,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { sfx, SfxCue } from '../audio/sfx';
import { NORDIC } from '../theme/nordic';
import {
  AnimationIntensity,
  BootstrapState,
  UpdatePreferencesInput,
} from '../types/domain';

interface SettingsFoundationViewProps {
  bootstrap: BootstrapState;
  onUpdatePreferences: (input: UpdatePreferencesInput) => Promise<void>;
}

const SFX_AUDITION_CUES: Array<{ cue: SfxCue; label: string }> = [
  { cue: 'ui_click', label: 'UI Click' },
  { cue: 'slide_step', label: 'Slide Step' },
  { cue: 'rating_brilliant', label: 'Brilliant (!!)' },
  { cue: 'timer_shift', label: 'Timer Shift' },
  { cue: 'gem_clink', label: 'Gem Clink' },
  { cue: 'chest_fanfare', label: 'Chest Fanfare' },
  { cue: 'level_up', label: 'Level Up' },
  { cue: 'duck_squeak', label: 'Quacksworth Squeak' },
];

const ANIMATION_MODES: Array<{
  id: AnimationIntensity;
  label: string;
  desc: string;
}> = [
  { id: 'full', label: 'Full', desc: 'Tactile transitions, spring reveals, and milestone confetti' },
  { id: 'reduced', label: 'Reduced', desc: 'Subtle fades only, disabling celebratory bursts' },
  { id: 'minimal', label: 'Minimal', desc: 'Instant state transitions with near-zero motion' },
];

export function SettingsFoundationView({
  bootstrap,
  onUpdatePreferences,
}: SettingsFoundationViewProps) {
  const [section, setSection] = useState<'audio' | 'profile' | 'storage'>('audio');
  const [nameDraft, setNameDraft] = useState(bootstrap.profile.displayName);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const flashSaved = (label: string) => {
    setSavedNotice(label);
    window.setTimeout(() => setSavedNotice(null), 1800);
  };

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onUpdatePreferences({ displayName: trimmed });
      sfx.play('ui_click');
      flashSaved('Display name saved to SQLite');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMute = async () => {
    const nextMuted = !bootstrap.settings.sfxMuted;
    sfx.configure({ muted: nextMuted });
    await onUpdatePreferences({ sfxMuted: nextMuted });
    if (!nextMuted) {
      sfx.play('ui_click');
    }
  };

  const handleVolumeChange = async (volume: number) => {
    sfx.configure({ volumePercent: volume });
    await onUpdatePreferences({ sfxVolume: volume });
  };

  const handleIntensityChange = async (intensity: AnimationIntensity) => {
    sfx.play('ui_click');
    await onUpdatePreferences({ animationIntensity: intensity });
    flashSaved(`Animation intensity set to ${intensity}`);
  };

  const categories = [
    { id: 'audio' as const, label: 'Sound Effects & Motion', icon: Volume2 },
    { id: 'profile' as const, label: 'Learner Identity', icon: Sparkles },
    { id: 'storage' as const, label: 'Local SQLite Vault', icon: Database },
  ];

  return (
    <>
      {/* Left Settings Category Rail */}
      <aside className="w-[240px] h-full bg-white shrink-0 flex flex-col">
        <header className="h-11 px-4 flex items-center border-b border-[#E2E8F0] shrink-0">
          <h1 className={NORDIC.paneHeadingClass}>Settings</h1>
        </header>
        <div className="p-2 space-y-1">
          {categories.map((cat) => {
            const Icon = cat.icon;
            const active = section === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setSection(cat.id);
                }}
                className={`w-full h-9 px-3 rounded-md flex items-center gap-2.5 text-[13px] cursor-pointer transition-colors ${
                  active ? NORDIC.navActive : NORDIC.navIdle
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{cat.label}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Settings Detail Pane */}
      <section className="flex-1 min-w-0 h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-6 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
          <h2 className={NORDIC.paneHeadingClass}>
            {categories.find((c) => c.id === section)?.label}
          </h2>
          {savedNotice && (
            <span className="text-[11px] font-medium text-[#16A34A] inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              <span>{savedNotice}</span>
            </span>
          )}
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-6">
          {section === 'audio' && (
            <div className="max-w-xl space-y-6">
              {/* Mute & Master Volume */}
              <div className="p-4 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-semibold text-[#0F172A]">
                      Web Audio SFX Engine
                    </div>
                    <div className="text-[12px] text-[#64748B]">
                      Synthesized tactile feedback for navigation, ratings, timers, and chests.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleMute()}
                    className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer ${
                      bootstrap.settings.sfxMuted ? NORDIC.secondaryBtn : NORDIC.primaryBtn
                    }`}
                  >
                    {bootstrap.settings.sfxMuted ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>Muted</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Enabled</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[12px]">
                    <span className="font-medium text-[#334155]">Master Volume</span>
                    <span className="font-mono-tabular text-[#475569]">
                      {bootstrap.settings.sfxVolume}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={bootstrap.settings.sfxVolume}
                    disabled={bootstrap.settings.sfxMuted}
                    onChange={(e) => void handleVolumeChange(Number(e.target.value))}
                    className="w-full accent-[#2563EB] disabled:opacity-40 cursor-pointer"
                  />
                </div>
              </div>

              {/* Sound Cue Audition Grid */}
              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold text-[#0F172A]">Audition Sound Cues</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SFX_AUDITION_CUES.map((item) => (
                    <button
                      key={item.cue}
                      type="button"
                      onClick={() => sfx.play(item.cue)}
                      disabled={bootstrap.settings.sfxMuted}
                      className={`h-8 px-2.5 text-[12px] font-medium cursor-pointer disabled:opacity-40 ${NORDIC.secondaryBtn}`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Animation Intensity */}
              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold text-[#0F172A]">Animation Intensity</div>
                <div className="grid grid-cols-3 gap-2.5">
                  {ANIMATION_MODES.map((mode) => {
                    const active = bootstrap.settings.animationIntensity === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => void handleIntensityChange(mode.id)}
                        className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EFF6FF] border-[#2563EB] text-[#0F172A]'
                            : 'bg-white border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#334155]'
                        }`}
                      >
                        <div className="text-[12px] font-semibold">{mode.label}</div>
                        <div className="text-[11px] text-[#64748B] mt-0.5 leading-snug">
                          {mode.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {section === 'profile' && (
            <div className="max-w-lg space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="display-name-input"
                  className="block text-[12px] font-semibold text-[#0F172A]"
                >
                  Display Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="display-name-input"
                    type="text"
                    value={nameDraft}
                    maxLength={64}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="flex-1 h-9 px-3 text-[13px] text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    disabled={saving || nameDraft.trim().length === 0}
                    onClick={() => void handleSaveName()}
                    className={`h-9 px-4 text-[12px] font-semibold cursor-pointer disabled:opacity-50 ${NORDIC.primaryBtn}`}
                  >
                    Save
                  </button>
                </div>
                <p className="text-[11px] text-[#64748B]">
                  Persisted directly to your local SQLite <code className="font-mono-tabular">user_profile</code> table.
                </p>
              </div>
            </div>
          )}

          {section === 'storage' && (
            <div className="max-w-xl space-y-4">
              <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-1.5">
                <div className="text-[12px] font-semibold text-[#0F172A]">
                  SQLite Vault Path (WAL Mode)
                </div>
                <div className="text-[11px] text-[#475569] font-mono-tabular break-all">
                  {bootstrap.dbPath}
                </div>
              </div>
              <p className="text-[12px] text-[#64748B] leading-relaxed">
                AI Provider Hub (Tier 1 Subscription CLI Bridges, Embedded MCP, Tier 2 BYOK API Keys, Tier 3 Ollama/LM Studio) and Voice TTS/STT configuration will be wired in Milestone 3.
              </p>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
