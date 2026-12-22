import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  Cpu,
  Database,
  Download,
  Key,
  Mic,
  MicOff,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { sfx, SfxCue } from '../audio/sfx';
import {
  ensureKokoroReady,
  KOKORO_VOICES,
  KokoroLoadProgress,
  subscribeKokoroProgress,
} from '../audio/kokoro';
import {
  isWebSpeechRecognitionSupported,
  startWebVoiceCapture,
  stopSpeaking,
  subscribeVoicePlayback,
  toggleSpeakNarration,
  VoicePlaybackState,
} from '../audio/voice';
import { ExternalMcpSettingsPanel } from '../components/settings/ExternalMcpSettingsPanel';
import {
  detectCliProviders,
  discoverLocalRuntimeModels,
  exportFullVaultBackupWithDialog,
  getMcpServerStatus,
  isTauriRuntime,
  listApiKeyStatuses,
  removeApiKeySecret,
  restoreFullVaultBackupFromFile,
  restoreFullVaultBackupWithDialog,
  saveApiKeySecret,
  testAiProviderConnection,
  toggleMcpServer,
  updateAiVoiceSettings,
} from '../lib/tauri';
import { NORDIC } from '../theme/nordic';
import {
  AiProviderConfig,
  AiTier,
  AnimationIntensity,
  BootstrapState,
  CliToolStatus,
  KeySlotStatus,
  LocalModelDiscovery,
  McpServerStatus,
  parseAiProviderConfig,
  ProviderHealth,
  SttProviderId,
  TtsProviderId,
  UpdatePreferencesInput,
} from '../types/domain';

interface SettingsHubViewProps {
  bootstrap: BootstrapState;
  onBootstrapChange: (next: BootstrapState) => void;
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
  { id: 'full', label: 'Full', desc: 'Tactile transitions, spring reveals, and confetti' },
  { id: 'reduced', label: 'Reduced', desc: 'Subtle fades only, disabling celebratory bursts' },
  { id: 'minimal', label: 'Minimal', desc: 'Instant state transitions with near-zero motion' },
];

const BYOK_VENDORS: Array<{
  id: AiProviderConfig['byokVendor'];
  providerId: string;
  label: string;
  defaultModel: string;
}> = [
  { id: 'openai', providerId: 'byok_openai', label: 'OpenAI', defaultModel: 'gpt-4.1-mini' },
  {
    id: 'anthropic',
    providerId: 'byok_anthropic',
    label: 'Anthropic',
    defaultModel: 'claude-sonnet-4-20250514',
  },
  { id: 'gemini', providerId: 'byok_gemini', label: 'Google Gemini', defaultModel: 'gemini-2.5-flash' },
  {
    id: 'openrouter',
    providerId: 'byok_openrouter',
    label: 'OpenRouter',
    defaultModel: 'anthropic/claude-3.5-sonnet',
  },
  {
    id: 'custom_openai',
    providerId: 'byok_custom',
    label: 'Custom OpenAI-Compat',
    defaultModel: 'gpt-4o-mini',
  },
];

export function SettingsHubView({
  bootstrap,
  onBootstrapChange,
  onUpdatePreferences,
}: SettingsHubViewProps) {
  const [section, setSection] = useState<
    'providers' | 'external_mcp' | 'voice' | 'sfx' | 'vault'
  >('providers');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // AI provider state
  const [aiConfig, setAiConfig] = useState<AiProviderConfig>(() =>
    parseAiProviderConfig(bootstrap.settings.aiConfigJson),
  );
  const [cliTools, setCliTools] = useState<CliToolStatus[]>([]);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null);
  const [keyStatuses, setKeyStatuses] = useState<KeySlotStatus[]>([]);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [health, setHealth] = useState<ProviderHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [localDiscovery, setLocalDiscovery] = useState<LocalModelDiscovery | null>(null);
  const [discoveringLocal, setDiscoveringLocal] = useState(false);

  // Voice state
  const [micActive, setMicActive] = useState(false);
  const [micTranscript, setMicTranscript] = useState('');
  const [stopMicFn, setStopMicFn] = useState<(() => void) | null>(null);
  const [kokoroProgress, setKokoroProgress] = useState<KokoroLoadProgress>({
    status: 'idle',
    percent: 0,
    message: '',
  });
  const [voicePlayback, setVoicePlayback] = useState<VoicePlaybackState>({
    activeSourceId: null,
    status: 'idle',
  });

  useEffect(() => subscribeVoicePlayback(setVoicePlayback), []);

  // Learner identity & full vault backup/restore
  const [nameDraft, setNameDraft] = useState(bootstrap.profile.displayName);
  const [backupBusy, setBackupBusy] = useState<'export' | 'restore' | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [vaultNotice, setVaultNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const flashSaved = useCallback((label: string) => {
    setSavedNotice(label);
    window.setTimeout(() => setSavedNotice(null), 2200);
  }, []);

  useEffect(() => {
    void detectCliProviders().then(setCliTools);
    void getMcpServerStatus().then(setMcpStatus);
    void listApiKeyStatuses().then(setKeyStatuses);
    const unsubKokoro = subscribeKokoroProgress(setKokoroProgress);
    return () => {
      unsubKokoro();
      stopSpeaking();
    };
  }, []);

  const persistAiConfig = async (
    nextCfg: AiProviderConfig,
    overrides?: { aiTier?: AiTier; aiProviderId?: string },
  ) => {
    setAiConfig(nextCfg);
    const updated = await updateAiVoiceSettings({
      aiTier: overrides?.aiTier,
      aiProviderId: overrides?.aiProviderId,
      aiConfigJson: JSON.stringify(nextCfg),
    });
    onBootstrapChange(updated);
    flashSaved('AI provider configuration saved');
  };

  const handleSelectProvider = async (tier: AiTier, providerId: string) => {
    sfx.play('ui_click');
    const updated = await updateAiVoiceSettings({
      aiTier: tier,
      aiProviderId: providerId,
    });
    onBootstrapChange(updated);
    flashSaved(`Active provider set to ${providerId}`);
  };

  const handleRunHealthCheck = async (providerId?: string) => {
    setCheckingHealth(true);
    try {
      const [cliRes, healthRes] = await Promise.all([
        detectCliProviders(),
        testAiProviderConnection(providerId ?? bootstrap.settings.aiProviderId),
      ]);
      setCliTools(cliRes);
      setHealth(healthRes);
      sfx.play(healthRes.ok ? 'ui_click' : 'rating_caution');
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleToggleMcp = async () => {
    const nextEnabled = !bootstrap.settings.mcpEnabled;
    sfx.play('ui_click');
    const status = await toggleMcpServer(nextEnabled);
    setMcpStatus(status);
    const updated = await updateAiVoiceSettings({ mcpEnabled: nextEnabled });
    onBootstrapChange(updated);
    flashSaved(nextEnabled ? 'Embedded Explainee MCP Server enabled' : 'Embedded MCP stopped');
  };

  const handleSaveKey = async (slot: string) => {
    const val = (keyDrafts[slot] ?? '').trim();
    if (!val) return;
    const statuses = await saveApiKeySecret(slot, val);
    setKeyStatuses(statuses);
    setKeyDrafts((p) => ({ ...p, [slot]: '' }));
    sfx.play('ui_click');
    flashSaved(`Saved ${slot} API key to OS Keyring`);
  };

  const handleRemoveKey = async (slot: string) => {
    const statuses = await removeApiKeySecret(slot);
    setKeyStatuses(statuses);
    sfx.play('ui_click');
    flashSaved(`Removed ${slot} API key from OS Keyring`);
  };

  const handleDiscoverLocal = async (urlOverride?: string) => {
    const targetUrl = urlOverride ?? aiConfig.localBaseUrl;
    setDiscoveringLocal(true);
    try {
      const res = await discoverLocalRuntimeModels(targetUrl);
      setLocalDiscovery(res);
      if (res.reachable && res.models.length > 0) {
        const nextCfg = { ...aiConfig, localBaseUrl: targetUrl, localModel: res.models[0] };
        await persistAiConfig(nextCfg);
      }
    } finally {
      setDiscoveringLocal(false);
    }
  };

  const handleToggleMicTest = () => {
    if (micActive && stopMicFn) {
      stopMicFn();
      setMicActive(false);
      setStopMicFn(null);
      return;
    }
    setMicTranscript('');
    const stop = startWebVoiceCapture({
      onTranscript: (text) => setMicTranscript(text),
      onError: (msg) => {
        setMicTranscript(`Error: ${msg}`);
        setMicActive(false);
      },
      onEnd: () => {
        setMicActive(false);
        setStopMicFn(null);
      },
    });
    if (stop) {
      setMicActive(true);
      setStopMicFn(() => stop);
    }
  };

  const categories = [
    { id: 'providers' as const, label: 'AI Providers (Tier 1–3)', icon: Terminal },
    { id: 'external_mcp' as const, label: 'External AI Apps (MCP)', icon: Plug },
    { id: 'voice' as const, label: 'Voice & Audio (TTS / STT)', icon: Volume2 },
    { id: 'sfx' as const, label: 'SFX & Animations', icon: SlidersHorizontal },
    { id: 'vault' as const, label: 'Identity & Local Vault', icon: Database },
  ];

  const activeProviderId = bootstrap.settings.aiProviderId;

  return (
    <>
      {/* Left 240px Category Rail */}
      <aside className="w-60 h-full bg-[#F8FAFC] p-3 flex flex-col gap-1 shrink-0">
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
              className={`h-9 px-3 rounded-md flex items-center gap-2.5 text-[12px] font-medium transition-colors cursor-pointer ${
                active ? NORDIC.navActive : NORDIC.navIdle
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{cat.label}</span>
            </button>
          );
        })}
      </aside>

      {/* Right Detail Pane */}
      <section className="flex-1 min-w-0 h-full bg-white flex flex-col overflow-hidden">
        <header className="h-11 px-6 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
          <h1 className={NORDIC.paneHeadingClass}>
            {categories.find((c) => c.id === section)?.label}
          </h1>
          {savedNotice && (
            <span className="text-[11px] font-medium text-[#16A34A] inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              <span>{savedNotice}</span>
            </span>
          )}
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-6">
          {section === 'external_mcp' && (
            <div className="max-w-4xl">
              <ExternalMcpSettingsPanel onFlashSaved={flashSaved} />
            </div>
          )}

          {section === 'providers' && (
            <div className="max-w-3xl space-y-6">
              {/* Active Provider Banner + Health Check */}
              <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[#0F172A]">
                    Active Provider:{' '}
                    <span className="text-[#2563EB] font-mono-tabular">{activeProviderId}</span>
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    {health
                      ? `${health.summary}${health.detail ? ` — ${health.detail}` : ''}`
                      : 'Tier priority: 1) Subscription CLI Bridges -> 2) BYOK API Keys -> 3) Local Hardware Models (or Offline Demo)'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleSelectProvider('mock', 'mock_demo')}
                    className={`h-7 px-2.5 text-[11px] font-medium cursor-pointer ${
                      activeProviderId === 'mock_demo' ? NORDIC.primaryBtn : NORDIC.secondaryBtn
                    }`}
                  >
                    Offline Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunHealthCheck()}
                    className={`h-7 px-3 inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                    <span>Test Connection</span>
                  </button>
                </div>
              </div>

              {/* TIER 1 — Subscription CLI Bridges */}
              <div className="space-y-2.5">
                <div>
                  <h2 className={NORDIC.paneHeadingClass}>
                    Tier 1 — Subscription CLI Bridges (Recommended)
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Invokes locally authenticated CLIs directly via subprocess with temp-file handoff and zero shell interpolation.
                  </p>
                </div>

                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                  {cliTools.map((cli) => {
                    const selected = activeProviderId === cli.id;
                    return (
                      <div
                        key={cli.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#0F172A] flex items-center gap-2">
                            <span>{cli.name}</span>
                            {cli.version && (
                              <span className="text-[10px] font-mono-tabular text-[#64748B]">
                                {cli.version}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#64748B] font-mono-tabular truncate">
                            {cli.installed ? cli.commandDisplay : cli.installHint}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span
                            className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                              cli.installed ? 'text-[#16A34A]' : 'text-[#64748B]'
                            }`}
                          >
                            {cli.installed && <Activity className="w-3.5 h-3.5" />}
                            <span>{cli.installed ? 'Detected' : 'Not installed'}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleSelectProvider('cli', cli.id)}
                            className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${
                              selected ? NORDIC.primaryBtn : NORDIC.secondaryBtn
                            }`}
                          >
                            {selected ? 'Active' : 'Use'}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* Custom CLI Bridge Config */}
                  <div className="px-4 py-3 bg-[#F8FAFC] grid grid-cols-12 gap-2 items-end">
                    <div className="col-span-5 space-y-1">
                      <label className="text-[11px] font-medium text-[#475569] block">
                        Custom CLI Executable Path
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. agy or /usr/local/bin/my-cli"
                        value={aiConfig.customCliPath}
                        onChange={(e) =>
                          setAiConfig((p) => ({ ...p, customCliPath: e.target.value }))
                        }
                        className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[11px] font-mono-tabular"
                      />
                    </div>
                    <div className="col-span-5 space-y-1">
                      <label className="text-[11px] font-medium text-[#475569] block">
                        Argument Template
                      </label>
                      <input
                        type="text"
                        value={aiConfig.customCliArgsTemplate}
                        onChange={(e) =>
                          setAiConfig((p) => ({
                            ...p,
                            customCliArgsTemplate: e.target.value,
                          }))
                        }
                        className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[11px] font-mono-tabular"
                      />
                    </div>
                    <div className="col-span-2">
                      <button
                        type="button"
                        onClick={() => void persistAiConfig(aiConfig)}
                        className={`w-full h-8 text-[11px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
                      >
                        Save
                      </button>
                    </div>
                  </div>

                  {/* Embedded Explainee MCP Server Toggle */}
                  <div className="px-4 py-3 bg-[#F8FAFC] flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[#0F172A]">
                        Embedded Explainee MCP Server
                      </div>
                      <div className="text-[11px] text-[#64748B] font-mono-tabular truncate">
                        {mcpStatus?.running && mcpStatus.endpointUrl
                          ? `${mcpStatus.endpointUrl} · Bearer-authenticated · 6 scoped tools`
                          : 'Bound strictly to 127.0.0.1 with per-session Bearer token (auto-falls back to Structured JSON)'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleMcp()}
                      className={`w-10 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                        bootstrap.settings.mcpEnabled ? 'bg-[#2563EB]' : 'bg-[#CBD5E1]'
                      }`}
                      aria-label="Toggle Embedded MCP Server"
                    >
                      <div
                        className={`w-4 h-4 rounded-full bg-white transition-transform ${
                          bootstrap.settings.mcpEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* TIER 2 — BYOK API Keys (OS Keyring) */}
              <div className="space-y-2.5">
                <div>
                  <h2 className={NORDIC.paneHeadingClass}>
                    Tier 2 — BYOK API Keys (OS Keyring)
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Keys are stored strictly in your operating system credential store and never written to SQLite.
                  </p>
                </div>

                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                  {BYOK_VENDORS.map((vendor) => {
                    const status = keyStatuses.find((k) => k.slot === vendor.id);
                    const selected = activeProviderId === vendor.providerId;
                    return (
                      <div
                        key={vendor.id}
                        className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5"
                      >
                        <div className="min-w-[150px]">
                          <div className="text-[12px] font-semibold text-[#0F172A] flex items-center gap-1.5">
                            <Key className="w-3.5 h-3.5 text-[#475569]" />
                            <span>{vendor.label}</span>
                          </div>
                          <div className="text-[11px] font-mono-tabular text-[#64748B]">
                            {status?.configured
                              ? `Stored: ${status.maskedPreview}`
                              : 'Not stored'}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-1 max-w-md">
                          <input
                            type="password"
                            placeholder={`Paste ${vendor.label} API key...`}
                            value={keyDrafts[vendor.id] ?? ''}
                            onChange={(e) =>
                              setKeyDrafts((p) => ({ ...p, [vendor.id]: e.target.value }))
                            }
                            className="flex-1 h-7 px-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded text-[11px] font-mono-tabular"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveKey(vendor.id)}
                            disabled={!(keyDrafts[vendor.id] ?? '').trim()}
                            className={`h-7 px-2.5 text-[11px] font-medium cursor-pointer disabled:opacity-40 ${NORDIC.secondaryBtn}`}
                          >
                            Save Key
                          </button>
                          {status?.configured && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveKey(vendor.id)}
                              className="h-7 w-7 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#CA3431] hover:bg-[#FEF2F2] cursor-pointer"
                              title="Delete key from OS Keyring"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const nextCfg = {
                                ...aiConfig,
                                byokVendor: vendor.id,
                                byokModel: vendor.defaultModel,
                              };
                              void persistAiConfig(nextCfg, {
                                aiTier: 'byok',
                                aiProviderId: vendor.providerId,
                              });
                            }}
                            className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${
                              selected ? NORDIC.primaryBtn : NORDIC.secondaryBtn
                            }`}
                          >
                            {selected ? 'Active' : 'Use'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* TIER 3 — Local Hardware Models (Ollama / LM Studio) */}
              <div className="space-y-2.5">
                <div>
                  <h2 className={NORDIC.paneHeadingClass}>
                    Tier 3 — Local Hardware Models (Offline Fallback)
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Connect to Ollama, LM Studio, or llama.cpp OpenAI-compatible endpoints with automatic <code className="font-mono-tabular">/v1/models</code> discovery.
                  </p>
                </div>

                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Cpu className="w-4 h-4 text-[#2563EB]" />
                      <div>
                        <div className="text-[13px] font-semibold text-[#0F172A]">Ollama</div>
                        <div className="text-[11px] text-[#64748B] font-mono-tabular">
                          http://localhost:11434/v1
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDiscoverLocal('http://localhost:11434/v1')}
                        className={`h-7 px-2.5 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                      >
                        {discoveringLocal ? 'Scanning...' : 'Discover Models'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void persistAiConfig(
                            {
                              ...aiConfig,
                              localRuntime: 'ollama',
                              localBaseUrl: 'http://localhost:11434/v1',
                            },
                            { aiTier: 'local', aiProviderId: 'local_ollama' },
                          )
                        }
                        className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${
                          activeProviderId === 'local_ollama'
                            ? NORDIC.primaryBtn
                            : NORDIC.secondaryBtn
                        }`}
                      >
                        {activeProviderId === 'local_ollama' ? 'Active' : 'Use'}
                      </button>
                    </div>
                  </div>

                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Bot className="w-4 h-4 text-[#475569]" />
                      <div>
                        <div className="text-[13px] font-semibold text-[#0F172A]">LM Studio</div>
                        <div className="text-[11px] text-[#64748B] font-mono-tabular">
                          http://localhost:1234/v1
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDiscoverLocal('http://localhost:1234/v1')}
                        className={`h-7 px-2.5 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                      >
                        Discover Models
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void persistAiConfig(
                            {
                              ...aiConfig,
                              localRuntime: 'lm_studio',
                              localBaseUrl: 'http://localhost:1234/v1',
                            },
                            { aiTier: 'local', aiProviderId: 'local_lm_studio' },
                          )
                        }
                        className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer ${
                          activeProviderId === 'local_lm_studio'
                            ? NORDIC.primaryBtn
                            : NORDIC.secondaryBtn
                        }`}
                      >
                        {activeProviderId === 'local_lm_studio' ? 'Active' : 'Use'}
                      </button>
                    </div>
                  </div>

                  <div className="px-4 py-3 bg-[#F8FAFC] space-y-2">
                    <div className="grid grid-cols-12 gap-2 items-end">
                      <div className="col-span-6 space-y-1">
                        <label className="text-[11px] font-medium text-[#475569] block">
                          Local Base URL
                        </label>
                        <input
                          type="text"
                          value={aiConfig.localBaseUrl}
                          onChange={(e) =>
                            setAiConfig((p) => ({ ...p, localBaseUrl: e.target.value }))
                          }
                          className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[11px] font-mono-tabular"
                        />
                      </div>
                      <div className="col-span-4 space-y-1">
                        <label className="text-[11px] font-medium text-[#475569] block">
                          Model Name
                        </label>
                        <input
                          type="text"
                          value={aiConfig.localModel}
                          onChange={(e) =>
                            setAiConfig((p) => ({ ...p, localModel: e.target.value }))
                          }
                          className="w-full h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[11px] font-mono-tabular"
                        />
                      </div>
                      <div className="col-span-2">
                        <button
                          type="button"
                          onClick={() => void persistAiConfig(aiConfig)}
                          className={`w-full h-8 text-[11px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
                        >
                          Save
                        </button>
                      </div>
                    </div>

                    {localDiscovery && (
                      <div className="text-[11px] font-mono-tabular text-[#475569]">
                        {localDiscovery.reachable
                          ? `Detected models (${localDiscovery.models.length}): ${
                              localDiscovery.models.join(', ') || 'None loaded'
                            }`
                          : localDiscovery.error}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'voice' && (
            <div className="max-w-2xl space-y-6">
              {/* TTS Narration */}
              <div className="space-y-3">
                <div>
                  <h2 className={NORDIC.paneHeadingClass}>
                    Slide Narration & Mentor Voice (TTS)
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Built-in Kokoro-82M neural narration by default (~86 MB downloaded once &amp; cached locally), with optional local TTS sidecar, OpenAI TTS, or OS Web Speech fallback.
                  </p>
                </div>

                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                  {(
                    [
                      {
                        id: 'builtin_kokoro' as TtsProviderId,
                        name: 'Built-In Kokoro-82M Neural TTS (Native Rust · Zero Setup)',
                        note: 'Runs natively in Rust via multi-threaded ONNX Runtime — downloads ~86 MB once & caches locally',
                      },
                      {
                        id: 'local_kokoro' as TtsProviderId,
                        name: 'External Local TTS Sidecar (Kokoro / Piper HTTP)',
                        note: aiConfig.localTtsUrl,
                      },
                      {
                        id: 'openai_tts' as TtsProviderId,
                        name: 'OpenAI-Compatible TTS API',
                        note: 'Uses API key from OS Keyring with local audio caching',
                      },
                      {
                        id: 'web_speech' as TtsProviderId,
                        name: 'OS / Web Speech API (Lightweight Fallback)',
                        note: 'Basic operating system synthesizer with zero model download',
                      },
                    ] as const
                  ).map((item) => {
                    const selected = bootstrap.settings.ttsProvider === item.id;
                    return (
                      <div
                        key={item.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={async () => {
                            sfx.play('ui_click');
                            const updated = await updateAiVoiceSettings({
                              ttsProvider: item.id,
                            });
                            onBootstrapChange(updated);
                            flashSaved(`TTS provider set to ${item.name}`);
                          }}
                          className="flex items-center gap-3 text-left cursor-pointer"
                        >
                          <span
                            className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              selected ? 'border-[#2563EB]' : 'border-[#CBD5E1]'
                            }`}
                          >
                            {selected && (
                              <span className="w-2 h-2 rounded-full bg-[#2563EB]" />
                            )}
                          </span>
                          <div>
                            <div className="text-[13px] font-semibold text-[#0F172A]">
                              {item.name}
                            </div>
                            <div className="text-[11px] text-[#64748B] font-mono-tabular">
                              {item.note}
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-3">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[#0F172A]">Playback Speed</span>
                    <span className="font-mono-tabular text-[#475569]">
                      {bootstrap.settings.ttsSpeed.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={2.0}
                    step={0.05}
                    value={bootstrap.settings.ttsSpeed}
                    onChange={async (e) => {
                      const updated = await updateAiVoiceSettings({
                        ttsSpeed: Number(e.target.value),
                      });
                      onBootstrapChange(updated);
                    }}
                    className="w-full accent-[#2563EB] cursor-pointer"
                  />
                  <div className="space-y-2.5 pt-1 border-t border-[#E2E8F0]">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-[#0F172A]">
                        Per-Agent Voices
                      </span>
                      {bootstrap.settings.ttsProvider === 'builtin_kokoro' &&
                        kokoroProgress.status !== 'ready' && (
                          <button
                            type="button"
                            disabled={kokoroProgress.status === 'loading'}
                            onClick={() => void ensureKokoroReady()}
                            className={`h-7 px-2.5 text-[11px] font-medium cursor-pointer disabled:opacity-50 ${NORDIC.secondaryBtn}`}
                          >
                            {kokoroProgress.status === 'loading'
                              ? `Caching ${kokoroProgress.percent}%`
                              : 'Preload Kokoro-82M'}
                          </button>
                        )}
                    </div>

                    {(
                      [
                        {
                          role: 'narrator' as const,
                          label: 'Slide Narrator',
                          sample:
                            'Welcome to Explainee. Today we will walk through the core mechanism step by step.',
                          value: bootstrap.settings.ttsVoiceId,
                          onChange: async (voiceId: string) => {
                            const updated = await updateAiVoiceSettings({ ttsVoiceId: voiceId });
                            onBootstrapChange(updated);
                          },
                        },
                        {
                          role: 'student' as const,
                          label: 'Student Agent',
                          sample:
                            'Wait, I am a bit stuck on this problem — could you walk me through how the forces balance?',
                          value: aiConfig.studentTtsVoiceId,
                          onChange: async (voiceId: string) => {
                            await persistAiConfig({ ...aiConfig, studentTtsVoiceId: voiceId });
                          },
                        },
                        {
                          role: 'mentor' as const,
                          label: 'Teaching Mentor',
                          sample:
                            'Good thinking. Consider which physical quantities change first before writing the relationship.',
                          value: aiConfig.mentorTtsVoiceId,
                          onChange: async (voiceId: string) => {
                            await persistAiConfig({ ...aiConfig, mentorTtsVoiceId: voiceId });
                          },
                        },
                        {
                          role: 'review' as const,
                          label: 'Rating & Marking Review',
                          sample:
                            'Great explanation. Both mark scheme points were earned cleanly with clear reasoning.',
                          value: aiConfig.reviewTtsVoiceId,
                          onChange: async (voiceId: string) => {
                            await persistAiConfig({ ...aiConfig, reviewTtsVoiceId: voiceId });
                          },
                        },
                      ] as const
                    ).map((row) => (
                      <div
                        key={row.role}
                        className="flex items-center justify-between gap-2.5"
                      >
                        <span className="text-[12px] text-[#334155] w-40 shrink-0 font-medium">
                          {row.label}
                        </span>
                        <select
                          value={row.value}
                          onChange={(e) => void row.onChange(e.target.value)}
                          className="flex-1 min-w-0 h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A]"
                        >
                          {KOKORO_VOICES.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label} — {v.note}
                            </option>
                          ))}
                          <option value="default">System Default Voice</option>
                        </select>
                        {(() => {
                          const previewId = `settings-preview-${row.role}`;
                          const isPreviewActive =
                            voicePlayback.activeSourceId === previewId &&
                            voicePlayback.status !== 'idle';
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                void toggleSpeakNarration(
                                  previewId,
                                  row.sample,
                                  bootstrap.settings,
                                  {
                                    role: row.role,
                                    voiceIdOverride: row.value,
                                  },
                                )
                              }
                              className={`h-8 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 cursor-pointer ${
                                isPreviewActive
                                  ? 'rounded-md bg-[#E11D48] hover:bg-[#BE123C] text-white transition-colors'
                                  : NORDIC.secondaryBtn
                              }`}
                              title={
                                isPreviewActive
                                  ? 'Stop preview'
                                  : `Preview ${row.label} voice`
                              }
                            >
                              {isPreviewActive ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isPreviewActive
                                  ? voicePlayback.status === 'loading'
                                    ? 'Stop (Loading...)'
                                    : 'Stop'
                                  : 'Preview'}
                              </span>
                            </button>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                  {bootstrap.settings.ttsProvider === 'builtin_kokoro' && kokoroProgress.message && (
                    <div className="space-y-1">
                      <div
                        className={`text-[11px] font-mono-tabular ${
                          kokoroProgress.status === 'error'
                            ? 'text-[#CA3431]'
                            : 'text-[#475569]'
                        }`}
                      >
                        {kokoroProgress.message}
                      </div>
                      {kokoroProgress.status === 'loading' && (
                        <div className="h-1.5 w-full bg-[#E2E8F0] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#2563EB] transition-all duration-300"
                            style={{ width: `${kokoroProgress.percent}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* STT Microphone for Mentor Voice Chat */}
              <div className="space-y-3">
                <div>
                  <h2 className={NORDIC.paneHeadingClass}>
                    Mentor Voice Chat Input (STT)
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Speak directly to Coach Vera during teaching sessions with live transcript confirmation.
                  </p>
                </div>

                <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <select
                      value={bootstrap.settings.sttProvider}
                      onChange={async (e) => {
                        const updated = await updateAiVoiceSettings({
                          sttProvider: e.target.value as SttProviderId,
                        });
                        onBootstrapChange(updated);
                        flashSaved('STT provider updated');
                      }}
                      className="h-8 px-2.5 bg-white border border-[#CBD5E1] rounded text-[12px] text-[#0F172A]"
                    >
                      <option value="web_speech">Web Speech Recognition (Zero Setup)</option>
                      <option value="local_whisper">Local Whisper Server (whisper.cpp)</option>
                      <option value="openai_stt">OpenAI Whisper API (Keyring)</option>
                    </select>

                    <button
                      type="button"
                      onClick={handleToggleMicTest}
                      disabled={!isWebSpeechRecognitionSupported()}
                      className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer disabled:opacity-40 ${
                        micActive
                          ? 'bg-[#E11D48] text-white rounded-md'
                          : NORDIC.secondaryBtn
                      }`}
                    >
                      {micActive ? (
                        <>
                          <MicOff className="w-3.5 h-3.5" />
                          <span>Stop Listening</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-3.5 h-3.5" />
                          <span>Test Microphone</span>
                        </>
                      )}
                    </button>
                  </div>
                  {micTranscript && (
                    <div className="p-2.5 bg-white border border-[#E2E8F0] rounded text-[12px] text-[#334155]">
                      {micTranscript}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'sfx' && (
            <div className="max-w-xl space-y-6">
              <div className="p-4 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-semibold text-[#0F172A]">
                      Web Audio SFX Engine
                    </div>
                    <div className="text-[12px] text-[#64748B]">
                      Synthesized tactile cues for ratings, timers, gems, and chests.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextMuted = !bootstrap.settings.sfxMuted;
                      sfx.configure({ muted: nextMuted });
                      await onUpdatePreferences({ sfxMuted: nextMuted });
                    }}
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
                    onChange={(e) => {
                      const vol = Number(e.target.value);
                      sfx.configure({ volumePercent: vol });
                      void onUpdatePreferences({ sfxVolume: vol });
                    }}
                    className="w-full accent-[#2563EB] disabled:opacity-40 cursor-pointer"
                  />
                </div>
              </div>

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

              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold text-[#0F172A]">Animation Intensity</div>
                <div className="grid grid-cols-3 gap-2.5">
                  {ANIMATION_MODES.map((mode) => {
                    const active = bootstrap.settings.animationIntensity === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={async () => {
                          sfx.play('ui_click');
                          await onUpdatePreferences({ animationIntensity: mode.id });
                          flashSaved(`Animation intensity set to ${mode.label}`);
                        }}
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

          {section === 'vault' && (
            <div className="max-w-xl space-y-5">
              <div className="space-y-1.5">
                <label className="block text-[12px] font-semibold text-[#0F172A]">
                  Display Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nameDraft}
                    maxLength={64}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="flex-1 h-9 px-3 text-[13px] text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    disabled={!nameDraft.trim()}
                    onClick={async () => {
                      await onUpdatePreferences({ displayName: nameDraft.trim() });
                      sfx.play('ui_click');
                      flashSaved('Display name saved');
                    }}
                    className={`h-9 px-4 text-[12px] font-semibold cursor-pointer disabled:opacity-40 ${NORDIC.primaryBtn}`}
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-1.5">
                <div className="text-[12px] font-semibold text-[#0F172A]">
                  SQLite Vault Location (WAL Mode)
                </div>
                <div className="text-[11px] text-[#475569] font-mono-tabular break-all">
                  {bootstrap.dbPath}
                </div>
              </div>

              {/* Full Local Vault Backup & Restore */}
              <div className="p-4 bg-white border border-[#E2E8F0] rounded-lg space-y-3.5">
                <div className="space-y-1">
                  <div className="text-[13px] font-semibold text-[#0F172A]">
                    Full Local Vault Backup &amp; Restore
                  </div>
                  <p className="text-[12px] text-[#475569] leading-relaxed">
                    Snapshot your entire local Explainee profile into a single portable archive:
                    all Courses, Lessons, Context Vault files, Whiteboards, FSRS spaced-repetition
                    schedules, Streaks, XP, Gems, and unlocked items.
                  </p>
                </div>

                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept=".zip,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setBackupBusy('restore');
                    setVaultNotice(null);
                    try {
                      const res = await restoreFullVaultBackupFromFile(file);
                      onBootstrapChange(res.bootstrap);
                      setNameDraft(res.bootstrap.profile.displayName);
                      sfx.play('gem_clink');
                      setVaultNotice({
                        kind: 'ok',
                        text: `Vault restored: ${res.restoredCourses} courses, ${res.restoredLessons} lessons, ${res.restoredConcepts} concepts, ${res.restoredAssets} vault files.`,
                      });
                    } catch (err) {
                      setVaultNotice({
                        kind: 'err',
                        text: err instanceof Error ? err.message : String(err),
                      });
                    } finally {
                      setBackupBusy(null);
                      setConfirmRestore(false);
                    }
                  }}
                />

                {vaultNotice && (
                  <div
                    className={`px-3 py-2 rounded-md border text-[11.5px] font-medium ${
                      vaultNotice.kind === 'ok'
                        ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                        : 'bg-[#FEF2F2] border-[#FECACA] text-[#CA3431]'
                    }`}
                  >
                    {vaultNotice.text}
                  </div>
                )}

                {confirmRestore ? (
                  <div className="p-3 rounded-md border border-[#FDE68A] bg-[#FFFBEB] space-y-2.5">
                    <div className="flex items-start gap-2 text-[12px] text-[#92400E]">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                      <span>
                        Restoring a backup replaces your current local SQLite database, FSRS
                        history, and Context Vault files. Consider exporting a fresh backup first.
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={backupBusy !== null}
                        onClick={async () => {
                          if (!isTauriRuntime()) {
                            backupFileInputRef.current?.click();
                            return;
                          }
                          setBackupBusy('restore');
                          setVaultNotice(null);
                          try {
                            const res = await restoreFullVaultBackupWithDialog();
                            if (res) {
                              onBootstrapChange(res.bootstrap);
                              setNameDraft(res.bootstrap.profile.displayName);
                              sfx.play('gem_clink');
                              setVaultNotice({
                                kind: 'ok',
                                text: `Vault restored: ${res.restoredCourses} courses, ${res.restoredLessons} lessons, ${res.restoredConcepts} concepts, ${res.restoredAssets} vault files.`,
                              });
                            }
                          } catch (err) {
                            setVaultNotice({
                              kind: 'err',
                              text: err instanceof Error ? err.message : String(err),
                            });
                          } finally {
                            setBackupBusy(null);
                            setConfirmRestore(false);
                          }
                        }}
                        className="h-8 px-3 rounded-md bg-[#D97706] hover:bg-[#B45309] text-white text-[12px] font-semibold cursor-pointer disabled:opacity-45"
                      >
                        {backupBusy === 'restore' ? 'Restoring...' : 'Choose Backup File to Restore'}
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy !== null}
                        onClick={() => setConfirmRestore(false)}
                        className={`h-8 px-3 text-[12px] font-medium cursor-pointer ${NORDIC.ghostBtn}`}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={async () => {
                        setBackupBusy('export');
                        setVaultNotice(null);
                        try {
                          const res = await exportFullVaultBackupWithDialog();
                          if (res) {
                            sfx.play('gem_clink');
                            const kb = Math.max(1, Math.round(res.sizeBytes / 1024));
                            setVaultNotice({
                              kind: 'ok',
                              text: `Full backup exported (${kb} KB · ${res.coursesCount} courses, ${res.lessonsCount} lessons, ${res.assetsCount} files).`,
                            });
                          }
                        } catch (err) {
                          setVaultNotice({
                            kind: 'err',
                            text: err instanceof Error ? err.message : String(err),
                          });
                        } finally {
                          setBackupBusy(null);
                        }
                      }}
                      className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer disabled:opacity-45 ${NORDIC.primaryBtn}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {backupBusy === 'export'
                          ? 'Exporting Snapshot...'
                          : 'Export Full Backup (.zip)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => {
                        sfx.play('ui_click');
                        setConfirmRestore(true);
                      }}
                      className={`h-8 px-3.5 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-45 ${NORDIC.secondaryBtn}`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Restore from Backup</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
