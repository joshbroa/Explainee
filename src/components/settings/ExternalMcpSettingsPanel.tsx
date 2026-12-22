import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  Plug,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Shield,
  Terminal,
  Unplug,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import {
  getExternalMcpStatus,
  installDesktopMcpIntegration,
  isTauriRuntime,
  listDesktopMcpIntegrations,
  pickCustomMcpConfigFile,
  rotateExternalMcpToken,
  uninstallDesktopMcpIntegration,
  updateExternalMcpConfig,
} from '../../lib/tauri';
import { NORDIC } from '../../theme/nordic';
import {
  DesktopAppIntegration,
  ExternalMcpStatus,
  ExternalMcpToolSummary,
} from '../../types/domain';

const CUSTOM_PATHS_STORAGE_KEY = 'explainee_ext_mcp_custom_paths_v1';

function readCustomPaths(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PATHS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCustomPaths(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(CUSTOM_PATHS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

interface ExternalMcpSettingsPanelProps {
  onFlashSaved: (message: string) => void;
}

export function ExternalMcpSettingsPanel({
  onFlashSaved,
}: ExternalMcpSettingsPanelProps) {
  const [status, setStatus] = useState<ExternalMcpStatus | null>(null);
  const [apps, setApps] = useState<DesktopAppIntegration[]>([]);
  const [customPaths, setCustomPaths] = useState<Record<string, string>>(() => readCustomPaths());
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [portDraft, setPortDraft] = useState('14280');
  const [showToken, setShowToken] = useState(false);
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string; detail?: string } | null>(
    null,
  );

  const loadAll = useCallback(
    async (pathsOverride?: Record<string, string>) => {
      const activePaths = pathsOverride ?? customPaths;
      try {
        const [st, list] = await Promise.all([
          getExternalMcpStatus(),
          listDesktopMcpIntegrations(activePaths),
        ]);
        setStatus(st);
        setPortDraft(String(st.port));
        setApps(list);
      } catch (err) {
        setBanner({
          kind: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setLoading(false);
      }
    },
    [customPaths],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const applyCustomPath = async (appId: string, nextPath: string) => {
    const trimmed = nextPath.trim();
    const updatedMap = { ...customPaths };
    if (trimmed) {
      updatedMap[appId] = trimmed;
    } else {
      delete updatedMap[appId];
    }
    setCustomPaths(updatedMap);
    writeCustomPaths(updatedMap);
    setPathDrafts((prev) => {
      const next = { ...prev };
      delete next[appId];
      return next;
    });
    sfx.play('ui_click');
    await loadAll(updatedMap);
    onFlashSaved(trimmed ? 'Custom MCP config path saved' : 'Reset to auto-detected config path');
  };

  const handleBrowseCustomPath = async (appId: string) => {
    const picked = await pickCustomMcpConfigFile();
    if (picked) {
      await applyCustomPath(appId, picked);
    }
  };

  const copyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      sfx.play('ui_click');
      setCopiedKey(key);
      onFlashSaved(`Copied ${label}`);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      setBanner({ kind: 'err', text: 'Clipboard write blocked by system permissions.' });
    }
  };

  const handleToggleServer = async () => {
    if (!status) return;
    sfx.play('ui_click');
    const next = await updateExternalMcpConfig({ enabled: !status.enabled });
    setStatus(next);
    setApps(await listDesktopMcpIntegrations(customPaths));
    onFlashSaved(
      next.enabled
        ? `External Authoring HTTP MCP listening on port ${next.port}`
        : 'External Authoring HTTP MCP stopped',
    );
  };

  const handleToggleAuth = async () => {
    if (!status) return;
    sfx.play('ui_click');
    const next = await updateExternalMcpConfig({ requireAuth: !status.requireAuth });
    setStatus(next);
    setApps(await listDesktopMcpIntegrations(customPaths));
    onFlashSaved(
      next.requireAuth
        ? 'Bearer token authentication enabled for HTTP MCP'
        : 'Bearer token authentication disabled for localhost HTTP MCP',
    );
  };

  const handleSavePort = async () => {
    const parsed = Number(portDraft.trim());
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      setBanner({ kind: 'err', text: 'Port must be an integer between 1024 and 65535.' });
      return;
    }
    sfx.play('ui_click');
    try {
      const next = await updateExternalMcpConfig({ port: parsed });
      setStatus(next);
      setPortDraft(String(next.port));
      setApps(await listDesktopMcpIntegrations(customPaths));
      setBanner(null);
      onFlashSaved(`External HTTP MCP port updated to ${next.port}`);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRotateToken = async () => {
    sfx.play('ui_click');
    const next = await rotateExternalMcpToken();
    setStatus(next);
    setApps(await listDesktopMcpIntegrations(customPaths));
    onFlashSaved('Rotated External MCP Bearer Token');
  };

  const handleInstallApp = async (app: DesktopAppIntegration) => {
    setBusyAppId(app.id);
    setBanner(null);
    sfx.play('ui_click');
    try {
      const res = await installDesktopMcpIntegration(app.id, customPaths[app.id] ?? null);
      setApps(await listDesktopMcpIntegrations(customPaths));
      setBanner({ kind: 'ok', text: res.message, detail: res.restartHint });
      onFlashSaved(res.message);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAppId(null);
    }
  };

  const handleUninstallApp = async (app: DesktopAppIntegration) => {
    setBusyAppId(app.id);
    setBanner(null);
    sfx.play('ui_click');
    try {
      const res = await uninstallDesktopMcpIntegration(app.id, customPaths[app.id] ?? null);
      setApps(await listDesktopMcpIntegrations(customPaths));
      setBanner({ kind: 'ok', text: res.message, detail: res.restartHint });
      onFlashSaved(res.message);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAppId(null);
    }
  };

  const groupedTools = useMemo(() => {
    const map = new Map<string, ExternalMcpToolSummary[]>();
    for (const t of status?.tools ?? []) {
      const list = map.get(t.category) ?? [];
      list.push(t);
      map.set(t.category, list);
    }
    return Array.from(map.entries());
  }, [status?.tools]);

  if (loading || !status) {
    return (
      <div className="text-[12px] text-[#64748B] py-8">
        Loading External Authoring MCP Server configuration...
      </div>
    );
  }

  const maskedToken = showToken
    ? status.bearerToken
    : `${status.bearerToken.slice(0, 8)}••••••••••••••••••••••••${status.bearerToken.slice(-4)}`;

  return (
    <div className="space-y-6">
      {/* Header & Isolation Guarantee */}
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-[14px] font-semibold text-[#0F172A]">
            External AI Apps — Dedicated Authoring MCP Server
          </h2>
          <p className="text-[12px] text-[#475569] leading-relaxed max-w-2xl">
            Let outside desktop AI apps like <strong>Claude Desktop</strong> (including Claude
            Projects), <strong>ChatGPT Desktop</strong>, <strong>Codex</strong>, and{' '}
            <strong>Cursor</strong> create Courses, Topics, Tags, Context Vault notes, Lessons,
            Interactive Slides, Prompts, and Mark Schemes directly in Explainee using their own
            intelligence.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            sfx.play('ui_click');
            void loadAll();
          }}
          className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 cursor-pointer ${NORDIC.ghostBtn} border border-[#CBD5E1]`}
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Isolation Callout */}
      <div className="px-3.5 py-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/65 flex items-start gap-2.5 text-[12px] text-[#1E3A8A]">
        <Shield className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
        <div className="leading-snug">
          <span className="font-semibold">Completely isolated &amp; single-approval gateway:</span>{' '}
          This server (<code className="font-mono-tabular text-[11px]">explainee-authoring</code>)
          is strictly separate from Explainee&apos;s internal Student/Mentor AI provider and exposes{' '}
          <strong>1 unified <code className="font-mono-tabular text-[11px]">explainee</code> tool</strong>{' '}
          with multi-step batching across all 24 authoring actions — so Claude Desktop only needs{' '}
          <strong>one</strong> permission approval instead of spamming per-tool popups.
        </div>
      </div>

      {banner && (
        <div
          className={`px-3.5 py-2.5 rounded-lg border text-[12px] flex items-start justify-between gap-3 ${
            banner.kind === 'err'
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#CA3431]'
              : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold">{banner.text}</div>
            {banner.detail && <div className="text-[11px] opacity-90">{banner.detail}</div>}
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-[11px] underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {status.bindError && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] text-[12px] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{status.bindError}</span>
        </div>
      )}

      {/* 1-Click Desktop AI App Integrations */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[13px] font-semibold text-[#0F172A]">
              Connect Desktop AI Apps
            </h3>
            <p className="text-[11px] text-[#64748B]">
              One-click setup safely preserves all other MCP servers in your existing config files.
            </p>
          </div>
          <span className="text-[11px] font-mono-tabular text-[#475569]">
            {apps.filter((a) => a.connected).length} connected
          </span>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
          {apps.map((app) => {
            const isExpanded = expandedAppId === app.id;
            const isBusy = busyAppId === app.id;
            const isHttp = app.transport === 'http';

            return (
              <div
                key={app.id}
                className={`p-3.5 rounded-lg border flex flex-col justify-between gap-3 transition-colors ${
                  app.connected
                    ? 'border-[#A7F3D0] bg-[#ECFDF5]/40'
                    : 'border-[#E2E8F0] bg-[#F8FAFC]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {isHttp ? (
                          <Globe className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                        ) : (
                          <Terminal className="w-3.5 h-3.5 text-[#0F172A] shrink-0" />
                        )}
                        <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                          {app.name}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5">{app.subtitle}</p>
                    </div>

                    <span
                      className={`text-[10px] font-semibold font-mono-tabular shrink-0 px-2 py-0.5 rounded border ${
                        app.connected
                          ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#047857]'
                          : app.detected
                            ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                            : 'bg-white border-[#E2E8F0] text-[#64748B]'
                      }`}
                    >
                      {app.connected
                        ? 'Connected'
                        : app.detected
                          ? 'Detected'
                          : isHttp
                            ? 'HTTP'
                            : 'Stdio'}
                    </span>
                  </div>

                  {app.configPath && (
                    <div
                      className="text-[10px] text-[#64748B] font-mono-tabular truncate flex items-center gap-1.5"
                      title={app.configPath}
                    >
                      {customPaths[app.id] && (
                        <span className="text-[#2563EB] font-semibold shrink-0">[Custom]</span>
                      )}
                      <span className="truncate">{app.configPath}</span>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="space-y-2.5 pt-1">
                      <p className="text-[11px] text-[#334155] leading-relaxed">
                        {app.setupInstructions}
                      </p>

                      {app.supportsOneClick && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                              Config File Path Override
                            </label>
                            {customPaths[app.id] && (
                              <button
                                type="button"
                                onClick={() => void applyCustomPath(app.id, '')}
                                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2563EB] hover:underline cursor-pointer"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                                <span>Reset auto-detected</span>
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={pathDrafts[app.id] ?? app.configPath ?? ''}
                              onChange={(e) =>
                                setPathDrafts((prev) => ({ ...prev, [app.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void applyCustomPath(
                                    app.id,
                                    pathDrafts[app.id] ?? app.configPath ?? '',
                                  );
                                }
                              }}
                              placeholder="Custom path to config file..."
                              className="flex-1 min-w-0 h-7 px-2 rounded-md bg-white border border-[#CBD5E1] text-[10px] font-mono-tabular text-[#0F172A] outline-none focus:border-[#2563EB]"
                            />
                            {isTauriRuntime() && (
                              <button
                                type="button"
                                onClick={() => void handleBrowseCustomPath(app.id)}
                                className={`h-7 px-2 inline-flex items-center gap-1 text-[10px] font-medium shrink-0 cursor-pointer ${NORDIC.secondaryBtn}`}
                                title="Browse for config file"
                              >
                                <FolderOpen className="w-3 h-3" />
                                <span>Browse</span>
                              </button>
                            )}
                            {pathDrafts[app.id] !== undefined &&
                              pathDrafts[app.id] !== (app.configPath ?? '') && (
                                <button
                                  type="button"
                                  onClick={() => void applyCustomPath(app.id, pathDrafts[app.id])}
                                  className={`h-7 px-2 text-[10px] font-semibold shrink-0 cursor-pointer ${NORDIC.primaryBtn}`}
                                >
                                  Save
                                </button>
                              )}
                          </div>
                        </div>
                      )}

                      <pre className="p-2.5 rounded-md bg-white border border-[#E2E8F0] text-[10px] font-mono-tabular text-[#0F172A] overflow-x-auto select-text">
                        {app.configSnippet}
                      </pre>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0]/80">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {app.supportsOneClick ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleInstallApp(app)}
                          className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                            app.connected ? NORDIC.secondaryBtn : NORDIC.primaryBtn
                          }`}
                        >
                          <Plug className="w-3 h-3" />
                          <span>
                            {isBusy
                              ? 'Saving...'
                              : app.connected
                                ? 'Re-sync Config'
                                : `Add to ${app.name}`}
                          </span>
                        </button>
                        {app.connected && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUninstallApp(app)}
                            className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-[11px] font-medium text-[#CA3431] cursor-pointer disabled:opacity-50"
                          >
                            <Unplug className="w-3 h-3" />
                            <span>Disconnect</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(`url-${app.id}`, status.endpointUrl, 'HTTP MCP URL')
                          }
                          className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer ${NORDIC.primaryBtn}`}
                        >
                          {copiedKey === `url-${app.id}` ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>Copy Connector URL</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              `setup-${app.id}`,
                              app.configSnippet,
                              `${app.name} setup details`,
                            )
                          }
                          className={`h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy URL + Token</span>
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {app.supportsOneClick && (
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(`cfg-${app.id}`, app.configSnippet, `${app.name} config`)
                        }
                        className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] cursor-pointer ${NORDIC.ghostBtn}`}
                        title="Copy MCP JSON/TOML snippet"
                      >
                        {copiedKey === `cfg-${app.id}` ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        sfx.play('ui_click');
                        setExpandedAppId(isExpanded ? null : app.id);
                      }}
                      className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] cursor-pointer ${NORDIC.ghostBtn}`}
                    >
                      <span>{isExpanded ? 'Hide' : 'Details'}</span>
                      {isExpanded ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Dual-Transport Server Controls: Streamable HTTP & Headless Stdio */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-3 pt-1 border-t border-[#E2E8F0]">
        {/* Streamable HTTP Server (ChatGPT Desktop & Remote/HTTP MCP clients) */}
        <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#2563EB]" />
              <span className="text-[12px] font-semibold text-[#0F172A]">
                Local Streamable HTTP Server
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`text-[10px] font-semibold font-mono-tabular ${
                  status.running ? 'text-[#047857]' : 'text-[#64748B]'
                }`}
              >
                {status.running ? 'Listening' : 'Stopped'} · {status.requestsHandled} req
              </span>
              <button
                type="button"
                onClick={() => void handleToggleServer()}
                className={`h-6 px-2.5 rounded text-[11px] font-semibold cursor-pointer ${
                  status.enabled
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-white border border-[#CBD5E1] text-[#334155]'
                }`}
              >
                {status.enabled ? 'On' : 'Off'}
              </button>
            </div>
          </div>

          {/* Endpoint + Port */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
              Localhost Endpoint URL
            </label>
            <div className="flex items-center gap-1.5">
              <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-white border border-[#CBD5E1] text-[11px] font-mono-tabular text-[#0F172A] truncate select-text">
                {status.endpointUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyText('http-url', status.endpointUrl, 'HTTP MCP URL')}
                className={`h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer shrink-0 ${NORDIC.secondaryBtn}`}
              >
                {copiedKey === 'http-url' ? (
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="flex items-end gap-2">
            <div className="w-28 space-y-1">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                Port
              </label>
              <input
                type="number"
                min={1024}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md bg-white border border-[#CBD5E1] text-[12px] font-mono-tabular text-[#0F172A] outline-none focus:border-[#2563EB]"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleSavePort()}
              className={`h-8 px-3 text-[11px] font-semibold cursor-pointer ${NORDIC.secondaryBtn}`}
            >
              Apply Port
            </button>
            <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-[#334155] cursor-pointer select-none h-8">
              <input
                type="checkbox"
                checked={status.requireAuth}
                onChange={() => void handleToggleAuth()}
                className="accent-[#2563EB]"
              />
              <span>Require Bearer Token</span>
            </label>
          </div>

          {/* Bearer Token */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                Bearer Token
              </label>
              <button
                type="button"
                onClick={() => void handleRotateToken()}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2563EB] hover:underline cursor-pointer"
              >
                <RotateCw className="w-2.5 h-2.5" />
                <span>Rotate Token</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-white border border-[#CBD5E1] text-[11px] font-mono-tabular text-[#0F172A] truncate select-text">
                {maskedToken}
              </code>
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className={`h-8 w-8 inline-flex items-center justify-center cursor-pointer shrink-0 ${NORDIC.secondaryBtn}`}
                title={showToken ? 'Hide token' : 'Reveal token'}
              >
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => void copyText('http-token', status.bearerToken, 'Bearer token')}
                className={`h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer shrink-0 ${NORDIC.secondaryBtn}`}
              >
                {copiedKey === 'http-token' ? (
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy</span>
              </button>
            </div>
          </div>
        </div>

        {/* Headless Stdio Binary (Claude Desktop, Codex, Cursor, Windsurf, VS Code) */}
        <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#0F172A]" />
                <span className="text-[12px] font-semibold text-[#0F172A]">
                  Headless Stdio Binary (Offline-Capable)
                </span>
              </div>
              <span
                className={`text-[10px] font-semibold font-mono-tabular ${
                  status.stdioBinaryExists ? 'text-[#047857]' : 'text-[#B45309]'
                }`}
              >
                {status.stdioBinaryExists ? 'Binary ready' : 'Build explainee-mcp'}
              </span>
            </div>

            <p className="text-[11px] text-[#475569] leading-relaxed">
              Desktop apps using Stdio launch{' '}
              <code className="font-mono-tabular text-[#0F172A]">explainee-mcp</code> directly in
              WAL mode, so Claude Desktop and Cursor can author full courses{' '}
              <strong>even while the Explainee app window is closed</strong>.
            </p>

            <div className="space-y-1">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                Stdio Executable Path
              </label>
              <div className="flex items-center gap-1.5">
                <code
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-white border border-[#CBD5E1] text-[10px] font-mono-tabular text-[#0F172A] truncate select-text"
                  title={status.stdioCommand}
                >
                  {status.stdioCommand}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    void copyText('stdio-cmd', status.stdioCommand, 'Stdio binary path')
                  }
                  className={`h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer shrink-0 ${NORDIC.secondaryBtn}`}
                >
                  {copiedKey === 'stdio-cmd' ? (
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                Local Vault Data Directory
              </label>
              <code
                className="block px-2.5 py-1.5 rounded-md bg-white border border-[#CBD5E1] text-[10px] font-mono-tabular text-[#475569] truncate select-text"
                title={status.dataDir}
              >
                {status.dataDir}
              </code>
            </div>
          </div>

          {!status.stdioBinaryExists && (
            <div className="px-2.5 py-1.5 rounded border border-[#FDE68A] bg-[#FFFBEB] text-[10px] text-[#B45309]">
              Dev tip: run <code className="font-mono-tabular">cargo build --bin explainee-mcp</code>{' '}
              inside <code className="font-mono-tabular">src-tauri</code> so stdio apps can spawn it.
            </div>
          )}
        </div>
      </section>

      {/* Collapsible Authoring Tools Reference */}
      <section className="border border-[#E2E8F0] rounded-lg bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => {
            sfx.play('ui_click');
            setShowTools((v) => !v);
          }}
          className="w-full px-4 py-2.5 flex items-center justify-between text-left hover:bg-[#F8FAFC] cursor-pointer"
        >
          <div className="flex items-center gap-2">
            {showTools ? (
              <ChevronDown className="w-4 h-4 text-[#64748B]" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[#64748B]" />
            )}
            <span className="text-[12px] font-semibold text-[#0F172A]">
              Unified <code className="font-mono-tabular">explainee</code> Tool —{' '}
              {status.tools.length} Authoring Actions + Multi-Step Batching
            </span>
          </div>
          <span className="text-[11px] text-[#64748B]">
            {showTools ? 'Hide' : 'Inspect'}
          </span>
        </button>

        {showTools && (
          <div className="border-t border-[#E2E8F0] p-4 space-y-4 bg-[#F8FAFC]">
            {groupedTools.map(([category, items]) => (
              <div key={category} className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#2563EB]">
                  {category}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                  {items.map((tool) => (
                    <div
                      key={tool.name}
                      className="px-2.5 py-2 rounded-md bg-white border border-[#E2E8F0] space-y-0.5"
                    >
                      <code className="text-[11px] font-semibold text-[#0F172A] font-mono-tabular">
                        {tool.name}
                      </code>
                      <p className="text-[10px] text-[#64748B] leading-snug">{tool.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
