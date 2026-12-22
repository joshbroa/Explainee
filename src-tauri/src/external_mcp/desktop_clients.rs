use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde_json::{json, Map, Value};

use crate::error::{AppError, AppResult};
use crate::external_mcp::{
    DesktopAppActionResult, DesktopAppIntegration, ExternalMcpStatus, EXTERNAL_MCP_SERVER_KEY,
};

fn home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("USERPROFILE").ok().map(PathBuf::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var("HOME").ok().map(PathBuf::from)
    }
}

fn appdata_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("APPDATA").ok().map(PathBuf::from)
    }
    #[cfg(target_os = "macos")]
    {
        home_dir().map(|h| h.join("Library").join("Application Support"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::var("XDG_CONFIG_HOME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| home_dir().map(|h| h.join(".config")))
    }
}

#[cfg(target_os = "windows")]
fn local_appdata_dir() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA").ok().map(PathBuf::from)
}

fn modified_time_or_epoch(path: &Path) -> SystemTime {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

/// Resolves Claude Desktop's `claude_desktop_config.json` across all Windows packaging generations:
/// 1. Current Cowork/MSIX data dir: `%LOCALAPPDATA%\Claude-Data\claude_*\claude_desktop_config.json`
/// 2. Earlier Store/MSIX virtualized dir: `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json`
/// 3. Legacy Squirrel / standard dir: `%APPDATA%\Claude\claude_desktop_config.json`
fn resolve_claude_desktop_config_windows(
    local_appdata: Option<&Path>,
    roaming_appdata: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(local) = local_appdata {
        // Priority 1: Current MSIX / Cowork-era `%LOCALAPPDATA%\Claude-Data\claude_*`
        let claude_data = local.join("Claude-Data");
        if let Ok(entries) = std::fs::read_dir(&claude_data) {
            let mut candidates: Vec<(bool, SystemTime, PathBuf)> = Vec::new();
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if !name.starts_with("claude_") && name != "claude" {
                    continue;
                }
                let cfg = path.join("claude_desktop_config.json");
                let has_cfg = cfg.exists();
                let mtime = if has_cfg {
                    modified_time_or_epoch(&cfg)
                } else {
                    modified_time_or_epoch(&path)
                };
                candidates.push((has_cfg, mtime, cfg));
            }
            // Prefer folders that already contain claude_desktop_config.json, then most recently modified
            candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
            if let Some((_, _, best)) = candidates.into_iter().next() {
                return Some(best);
            }
        }

        // Priority 2: Earlier MSIX / Microsoft Store virtualized AppData
        let packages = local.join("Packages");
        if let Ok(entries) = std::fs::read_dir(&packages) {
            let mut candidates: Vec<(bool, SystemTime, PathBuf)> = Vec::new();
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if !name.starts_with("claude_") {
                    continue;
                }
                let roaming_claude = path.join("LocalCache").join("Roaming").join("Claude");
                let cfg = roaming_claude.join("claude_desktop_config.json");
                let has_cfg = cfg.exists();
                let dir_exists = roaming_claude.exists();
                if has_cfg || dir_exists {
                    let mtime = if has_cfg {
                        modified_time_or_epoch(&cfg)
                    } else {
                        modified_time_or_epoch(&roaming_claude)
                    };
                    candidates.push((has_cfg, mtime, cfg));
                }
            }
            candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
            if let Some((_, _, best)) = candidates.into_iter().next() {
                return Some(best);
            }
        }
    }

    // Priority 3: Legacy non-MSIX Squirrel installer
    roaming_appdata.map(|d| d.join("Claude").join("claude_desktop_config.json"))
}

fn claude_desktop_config_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let local = local_appdata_dir();
        let roaming = appdata_dir();
        resolve_claude_desktop_config_windows(local.as_deref(), roaming.as_deref())
    }
    #[cfg(not(target_os = "windows"))]
    {
        appdata_dir().map(|d| d.join("Claude").join("claude_desktop_config.json"))
    }
}

fn claude_code_config_path() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".claude.json"))
}

fn codex_config_path() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".codex").join("config.toml"))
}

fn cursor_config_path() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".cursor").join("mcp.json"))
}

/// Checks Windsurf's primary `~/.codeium/windsurf/mcp_config.json`, falling back to
/// `%APPDATA%\Windsurf\mcp.json` on Windows if only that folder exists.
fn windsurf_config_path() -> Option<PathBuf> {
    let primary = home_dir().map(|h| h.join(".codeium").join("windsurf").join("mcp_config.json"));
    if let Some(ref p) = primary {
        if p.exists() || p.parent().map(|d| d.exists()).unwrap_or(false) {
            return primary;
        }
    }
    if let Some(alt_dir) = appdata_dir().map(|d| d.join("Windsurf")) {
        if alt_dir.exists() {
            return Some(alt_dir.join("mcp.json"));
        }
    }
    primary
}

/// Checks VS Code Stable (`Code/User/mcp.json`), falling back to VS Code Insiders
/// (`Code - Insiders/User/mcp.json`) if Stable isn't installed.
fn vscode_config_path() -> Option<PathBuf> {
    let base = appdata_dir()?;
    let stable_user = base.join("Code").join("User");
    if stable_user.exists() {
        return Some(stable_user.join("mcp.json"));
    }
    let insiders_user = base.join("Code - Insiders").join("User");
    if insiders_user.exists() {
        return Some(insiders_user.join("mcp.json"));
    }
    Some(stable_user.join("mcp.json"))
}

fn resolve_app_config_path(
    app_id: &str,
    custom_override: Option<&str>,
) -> Option<PathBuf> {
    if let Some(custom) = custom_override {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    match app_id {
        "claude_desktop" => claude_desktop_config_path(),
        "claude_code" => claude_code_config_path(),
        "codex" => codex_config_path(),
        "cursor" => cursor_config_path(),
        "windsurf" => windsurf_config_path(),
        "vscode" => vscode_config_path(),
        _ => None,
    }
}

fn is_chatgpt_desktop_detected() -> bool {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let pkgs = PathBuf::from(&local).join("Packages");
            if let Ok(entries) = std::fs::read_dir(pkgs) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                    if name.starts_with("openai.chatgpt") {
                        return true;
                    }
                }
            }
            if PathBuf::from(&local).join("Programs").join("ChatGPT").exists() {
                return true;
            }
        }
        false
    }
    #[cfg(target_os = "macos")]
    {
        Path::new("/Applications/ChatGPT.app").exists()
            || home_dir()
                .map(|h| h.join("Applications").join("ChatGPT.app").exists())
                .unwrap_or(false)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        false
    }
}

fn json_config_has_server(path: &Path, root_key: &str) -> bool {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    parsed
        .get(root_key)
        .and_then(|v| v.as_object())
        .map(|obj| obj.contains_key(EXTERNAL_MCP_SERVER_KEY))
        .unwrap_or(false)
}

fn codex_toml_has_server(path: &Path) -> bool {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    let header = format!("[mcp_servers.{EXTERNAL_MCP_SERVER_KEY}]");
    let quoted_header = format!("[mcp_servers.\"{EXTERNAL_MCP_SERVER_KEY}\"]");
    raw.lines().any(|line| {
        let t = line.trim();
        t == header || t == quoted_header
    })
}

fn build_stdio_entry_json(status: &ExternalMcpStatus, include_type: bool) -> Value {
    let args = vec!["--data-dir".to_string(), status.data_dir.clone()];
    if include_type {
        json!({
            "type": "stdio",
            "command": status.stdio_command,
            "args": args
        })
    } else {
        json!({
            "command": status.stdio_command,
            "args": args
        })
    }
}

fn build_codex_toml_block(status: &ExternalMcpStatus) -> String {
    let escaped_cmd = status.stdio_command.replace('\\', "\\\\").replace('"', "\\\"");
    let escaped_dir = status.data_dir.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        "[mcp_servers.\"{EXTERNAL_MCP_SERVER_KEY}\"]\ncommand = \"{escaped_cmd}\"\nargs = [\"--data-dir\", \"{escaped_dir}\"]\n"
    )
}

/// Lists all major desktop AI apps with dynamic MSIX/Store detection, connection status, and snippets.
pub fn list_desktop_app_integrations(
    status: &ExternalMcpStatus,
    custom_paths: Option<&HashMap<String, String>>,
) -> Vec<DesktopAppIntegration> {
    let stdio_entry = build_stdio_entry_json(status, false);
    let vscode_entry = build_stdio_entry_json(status, true);

    let custom_for = |id: &str| custom_paths.and_then(|m| m.get(id)).map(|s| s.as_str());

    let claude_path = resolve_app_config_path("claude_desktop", custom_for("claude_desktop"));
    let claude_code_path = resolve_app_config_path("claude_code", custom_for("claude_code"));
    let codex_path = resolve_app_config_path("codex", custom_for("codex"));
    let cursor_path = resolve_app_config_path("cursor", custom_for("cursor"));
    let windsurf_path = resolve_app_config_path("windsurf", custom_for("windsurf"));
    let vscode_path = resolve_app_config_path("vscode", custom_for("vscode"));

    let chatgpt_snippet = if status.require_auth {
        format!(
            "MCP Server URL:\n{}\n\nAuthentication Header:\nAuthorization: Bearer {}",
            status.endpoint_url, status.bearer_token
        )
    } else {
        format!(
            "MCP Server URL:\n{}\n\nAuthentication: None (localhost auth disabled)",
            status.endpoint_url
        )
    };

    vec![
        DesktopAppIntegration {
            id: "claude_desktop".into(),
            name: "Claude Desktop".into(),
            subtitle: "Anthropic Desktop App · Works with Claude Projects".into(),
            transport: "stdio".into(),
            supports_one_click: true,
            detected: claude_path
                .as_ref()
                .map(|p| p.exists() || p.parent().map(|d| d.exists()).unwrap_or(false))
                .unwrap_or(false),
            connected: claude_path
                .as_ref()
                .map(|p| json_config_has_server(p, "mcpServers"))
                .unwrap_or(false),
            config_path: claude_path.map(|p| p.to_string_lossy().into_owned()),
            config_snippet: serde_json::to_string_pretty(&json!({
                "mcpServers": { EXTERNAL_MCP_SERVER_KEY: stdio_entry }
            }))
            .unwrap_or_default(),
            setup_instructions:
                "Click 'Add to Claude Desktop', then fully quit (via system tray) and reopen Claude Desktop. Automatically detects Windows MSIX (Claude-Data / Packages) and standard installs — or override the path below."
                    .into(),
        },
        DesktopAppIntegration {
            id: "chatgpt_desktop".into(),
            name: "ChatGPT Desktop".into(),
            subtitle: "OpenAI Desktop App · Streamable HTTP MCP Connector".into(),
            transport: "http".into(),
            supports_one_click: false,
            detected: is_chatgpt_desktop_detected(),
            connected: false,
            config_path: None,
            config_snippet: chatgpt_snippet,
            setup_instructions:
                "In ChatGPT Desktop, open Settings -> Apps & Connectors -> Developer Mode -> Create MCP Connector, paste the Local HTTP Endpoint URL above (with Bearer token if auth is enabled), and keep Explainee running."
                    .into(),
        },
        DesktopAppIntegration {
            id: "claude_code".into(),
            name: "Claude Code".into(),
            subtitle: "Anthropic CLI & IDE Agent · Local Stdio MCP".into(),
            transport: "stdio".into(),
            supports_one_click: true,
            detected: claude_code_path.as_ref().map(|p| p.exists()).unwrap_or(false),
            connected: claude_code_path
                .as_ref()
                .map(|p| json_config_has_server(p, "mcpServers"))
                .unwrap_or(false),
            config_path: claude_code_path.map(|p| p.to_string_lossy().into_owned()),
            config_snippet: serde_json::to_string_pretty(&json!({
                "mcpServers": { EXTERNAL_MCP_SERVER_KEY: stdio_entry }
            }))
            .unwrap_or_default(),
            setup_instructions:
                "Click 'Add to Claude Code' to register explainee-authoring in ~/.claude.json, then start a new Claude Code session."
                    .into(),
        },
        DesktopAppIntegration {
            id: "codex".into(),
            name: "Codex Desktop / CLI".into(),
            subtitle: "OpenAI Codex · Local Stdio MCP via config.toml".into(),
            transport: "stdio".into(),
            supports_one_click: true,
            detected: codex_path
                .as_ref()
                .map(|p| p.exists() || p.parent().map(|d| d.exists()).unwrap_or(false))
                .unwrap_or(false),
            connected: codex_path
                .as_ref()
                .map(|p| codex_toml_has_server(p))
                .unwrap_or(false),
            config_path: codex_path.map(|p| p.to_string_lossy().into_owned()),
            config_snippet: build_codex_toml_block(status),
            setup_instructions:
                "Click 'Add to Codex' to append [mcp_servers.\"explainee-authoring\"] safely to ~/.codex/config.toml, then restart Codex."
                    .into(),
        },
        DesktopAppIntegration {
            id: "cursor".into(),
            name: "Cursor".into(),
            subtitle: "AI Code Editor · Global MCP Config".into(),
            transport: "stdio".into(),
            supports_one_click: true,
            detected: cursor_path
                .as_ref()
                .map(|p| p.exists() || p.parent().map(|d| d.exists()).unwrap_or(false))
                .unwrap_or(false),
            connected: cursor_path
                .as_ref()
                .map(|p| json_config_has_server(p, "mcpServers"))
                .unwrap_or(false),
            config_path: cursor_path.map(|p| p.to_string_lossy().into_owned()),
            config_snippet: serde_json::to_string_pretty(&json!({
                "mcpServers": { EXTERNAL_MCP_SERVER_KEY: stdio_entry }
            }))
            .unwrap_or_default(),
            setup_instructions:
                "Click 'Add to Cursor' to register explainee-authoring in ~/.cursor/mcp.json, then reload Cursor MCP tools."
                    .into(),
        },
        DesktopAppIntegration {
            id: "windsurf".into(),
            name: "Windsurf".into(),
            subtitle: "Codeium Windsurf IDE · Cascade MCP".into(),
            transport: "stdio".into(),
            supports_one_click: true,
            detected: windsurf_path
                .as_ref()
                .map(|p| p.exists() || p.parent().map(|d| d.exists()).unwrap_or(false))
                .unwrap_or(false),
            connected: windsurf_path
                .as_ref()
                .map(|p| json_config_has_server(p, "mcpServers"))
                .unwrap_or(false),
            config_path: windsurf_path.map(|p| p.to_string_lossy().into_owned()),
            config_snippet: serde_json::to_string_pretty(&json!({
                "mcpServers": { EXTERNAL_MCP_SERVER_KEY: stdio_entry }
            }))
            .unwrap_or_default(),
            setup_instructions:
                "Click 'Add to Windsurf' to register explainee-authoring in ~/.codeium/windsurf/mcp_config.json (or AppData\\Windsurf\\mcp.json), then refresh Cascade MCP."
                    .into(),
        },
        DesktopAppIntegration {
            id: "vscode".into(),
            name: "VS Code (Copilot)".into(),
            subtitle: "Visual Studio Code · User MCP Servers".into(),
            transport: "stdio".into(),
            supports_one_click: true,
            detected: vscode_path
                .as_ref()
                .map(|p| p.exists() || p.parent().map(|d| d.exists()).unwrap_or(false))
                .unwrap_or(false),
            connected: vscode_path
                .as_ref()
                .map(|p| json_config_has_server(p, "servers"))
                .unwrap_or(false),
            config_path: vscode_path.map(|p| p.to_string_lossy().into_owned()),
            config_snippet: serde_json::to_string_pretty(&json!({
                "servers": { EXTERNAL_MCP_SERVER_KEY: vscode_entry }
            }))
            .unwrap_or_default(),
            setup_instructions:
                "Click 'Add to VS Code' to add explainee-authoring into VS Code's User mcp.json (supports both Stable and Insiders), then start the server from Copilot Agent mode."
                    .into(),
        },
    ]
}

fn upsert_json_mcp_server(path: &Path, root_key: &str, entry: Value) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut root: Map<String, Value> = if path.exists() {
        let raw = std::fs::read_to_string(path)?;
        if raw.trim().is_empty() {
            Map::new()
        } else {
            serde_json::from_str::<Value>(&raw)
                .map_err(|e| {
                    AppError::Validation(format!(
                        "Existing config file '{}' contains invalid JSON: {e}",
                        path.display()
                    ))
                })?
                .as_object()
                .cloned()
                .ok_or_else(|| {
                    AppError::Validation(format!(
                        "Existing config file '{}' root must be a JSON object",
                        path.display()
                    ))
                })?
        }
    } else {
        Map::new()
    };

    let servers_val = root
        .entry(root_key.to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    let servers_obj = servers_val.as_object_mut().ok_or_else(|| {
        AppError::Validation(format!(
            "'{root_key}' inside '{}' is not a JSON object",
            path.display()
        ))
    })?;
    servers_obj.insert(EXTERNAL_MCP_SERVER_KEY.to_string(), entry);

    let formatted = format!("{}\n", serde_json::to_string_pretty(&Value::Object(root))?);
    write_atomic(path, formatted.as_bytes())
}

fn remove_json_mcp_server(path: &Path, root_key: &str) -> AppResult<()> {
    if !path.exists() {
        return Ok(());
    }
    let raw = std::fs::read_to_string(path)?;
    let Ok(mut val) = serde_json::from_str::<Value>(&raw) else {
        return Ok(());
    };
    if let Some(servers) = val.get_mut(root_key).and_then(|v| v.as_object_mut()) {
        servers.remove(EXTERNAL_MCP_SERVER_KEY);
    }
    let formatted = format!("{}\n", serde_json::to_string_pretty(&val)?);
    write_atomic(path, formatted.as_bytes())
}

fn remove_codex_toml_section(raw: &str) -> String {
    let h1 = format!("[mcp_servers.{EXTERNAL_MCP_SERVER_KEY}]");
    let h2 = format!("[mcp_servers.\"{EXTERNAL_MCP_SERVER_KEY}\"]");
    let mut out = Vec::new();
    let mut skipping = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            if trimmed == h1 || trimmed == h2 {
                skipping = true;
                continue;
            }
            skipping = false;
        }
        if !skipping {
            out.push(line);
        }
    }

    let joined = out.join("\n").trim_end().to_string();
    if joined.is_empty() {
        String::new()
    } else {
        format!("{joined}\n")
    }
}

fn upsert_codex_toml_server(path: &Path, status: &ExternalMcpStatus) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let existing = if path.exists() {
        std::fs::read_to_string(path)?
    } else {
        String::new()
    };
    let cleaned = remove_codex_toml_section(&existing);
    let block = build_codex_toml_block(status);
    let combined = if cleaned.is_empty() {
        block
    } else {
        format!("{cleaned}\n{block}")
    };
    write_atomic(path, combined.as_bytes())
}

fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let tmp = path.with_extension("explainee.tmp");
    std::fs::write(&tmp, bytes)?;
    if std::fs::rename(&tmp, path).is_err() {
        std::fs::write(path, bytes)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

/// 1-Click installer writing `explainee-authoring` safely into the target desktop AI app's config file
/// (respecting an optional user-specified `custom_config_path` override).
pub fn install_desktop_app_mcp(
    app_id: &str,
    status: &ExternalMcpStatus,
    custom_config_path: Option<&str>,
) -> AppResult<DesktopAppActionResult> {
    let (path, label, restart_hint) = match app_id {
        "claude_desktop" => {
            let p = resolve_app_config_path("claude_desktop", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Claude Desktop config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Claude Desktop",
                "Fully quit Claude Desktop (from the Windows system tray / menu bar) and reopen it to activate Explainee's authoring tools.",
            )
        }
        "claude_code" => {
            let p = resolve_app_config_path("claude_code", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Claude Code config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Claude Code",
                "Start a new Claude Code session to use Explainee's authoring tools.",
            )
        }
        "codex" => {
            let p = resolve_app_config_path("codex", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Codex config path".into()))?;
            upsert_codex_toml_server(&p, status)?;
            (
                p,
                "Codex",
                "Restart Codex Desktop / CLI to load the new explainee-authoring MCP server.",
            )
        }
        "cursor" => {
            let p = resolve_app_config_path("cursor", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Cursor config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Cursor",
                "Reload Cursor MCP Servers (Settings -> MCP) to activate explainee-authoring.",
            )
        }
        "windsurf" => {
            let p = resolve_app_config_path("windsurf", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Windsurf config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Windsurf",
                "Refresh Cascade MCP servers in Windsurf to activate explainee-authoring.",
            )
        }
        "vscode" => {
            let p = resolve_app_config_path("vscode", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve VS Code config path".into()))?;
            upsert_json_mcp_server(&p, "servers", build_stdio_entry_json(status, true))?;
            (
                p,
                "VS Code",
                "Open VS Code Copilot Chat in Agent mode and start 'explainee-authoring'.",
            )
        }
        "chatgpt_desktop" => {
            return Err(AppError::Validation(
                "ChatGPT Desktop configures MCP connectors inside its UI (Settings -> Apps & Connectors -> Developer Mode). Copy the Local HTTP Endpoint URL & Bearer Token instead."
                    .into(),
            ));
        }
        other => {
            return Err(AppError::Validation(format!(
                "Unsupported desktop app integration '{other}'"
            )));
        }
    };

    Ok(DesktopAppActionResult {
        app_id: app_id.to_string(),
        connected: true,
        config_path: Some(path.to_string_lossy().into_owned()),
        message: format!("Connected Explainee Authoring MCP to {label}."),
        restart_hint: restart_hint.to_string(),
    })
}

/// 1-Click disconnect removing only `explainee-authoring` while preserving all other MCP servers.
pub fn uninstall_desktop_app_mcp(
    app_id: &str,
    custom_config_path: Option<&str>,
) -> AppResult<DesktopAppActionResult> {
    let (path, label) = match app_id {
        "claude_desktop" => {
            let p = resolve_app_config_path("claude_desktop", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Claude Desktop config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Claude Desktop")
        }
        "claude_code" => {
            let p = resolve_app_config_path("claude_code", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Claude Code config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Claude Code")
        }
        "codex" => {
            let p = resolve_app_config_path("codex", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Codex config path".into()))?;
            if p.exists() {
                let raw = std::fs::read_to_string(&p)?;
                let cleaned = remove_codex_toml_section(&raw);
                write_atomic(&p, cleaned.as_bytes())?;
            }
            (p, "Codex")
        }
        "cursor" => {
            let p = resolve_app_config_path("cursor", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Cursor config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Cursor")
        }
        "windsurf" => {
            let p = resolve_app_config_path("windsurf", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve Windsurf config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Windsurf")
        }
        "vscode" => {
            let p = resolve_app_config_path("vscode", custom_config_path)
                .ok_or_else(|| AppError::State("Could not resolve VS Code config path".into()))?;
            remove_json_mcp_server(&p, "servers")?;
            (p, "VS Code")
        }
        other => {
            return Err(AppError::Validation(format!(
                "Unsupported desktop app integration '{other}'"
            )));
        }
    };

    Ok(DesktopAppActionResult {
        app_id: app_id.to_string(),
        connected: false,
        config_path: Some(path.to_string_lossy().into_owned()),
        message: format!("Removed Explainee Authoring MCP from {label}."),
        restart_hint: format!("Restart {label} for the removal to take effect."),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_windows_resolver_prioritizes_claude_data_then_packages_then_roaming() {
        let root = std::env::temp_dir().join(format!("explainee_claude_paths_{}", uuid::Uuid::new_v4()));
        let local = root.join("Local");
        let roaming = root.join("Roaming");
        std::fs::create_dir_all(&local).unwrap();
        std::fs::create_dir_all(&roaming).unwrap();

        // 1. Only legacy Roaming fallback when nothing exists
        let fallback = resolve_claude_desktop_config_windows(Some(&local), Some(&roaming)).unwrap();
        assert_eq!(fallback, roaming.join("Claude").join("claude_desktop_config.json"));

        // 2. Older MSIX Packages dir takes precedence over Roaming
        let pkg_dir = local
            .join("Packages")
            .join("Claude_pzs8sxrjxfjjc")
            .join("LocalCache")
            .join("Roaming")
            .join("Claude");
        std::fs::create_dir_all(&pkg_dir).unwrap();
        let pkg_cfg = pkg_dir.join("claude_desktop_config.json");
        std::fs::write(&pkg_cfg, "{}").unwrap();
        let resolved_pkg =
            resolve_claude_desktop_config_windows(Some(&local), Some(&roaming)).unwrap();
        assert_eq!(resolved_pkg, pkg_cfg);

        // 3. Current Cowork/MSIX Claude-Data dir takes highest precedence over Packages & Roaming!
        let claude_data_dir = local.join("Claude-Data").join("claude_pzs8sxrjxfjjc");
        std::fs::create_dir_all(&claude_data_dir).unwrap();
        let claude_data_cfg = claude_data_dir.join("claude_desktop_config.json");
        std::fs::write(&claude_data_cfg, "{}").unwrap();
        let resolved_data =
            resolve_claude_desktop_config_windows(Some(&local), Some(&roaming)).unwrap();
        assert_eq!(resolved_data, claude_data_cfg);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn json_and_toml_installers_preserve_other_mcp_servers() {
        let tmp_dir = std::env::temp_dir().join(format!("explainee_mcp_cfg_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let json_path = tmp_dir.join("claude_desktop_config.json");
        std::fs::write(
            &json_path,
            r#"{"mcpServers":{"other-tool":{"command":"npx","args":["other"]}}}"#,
        )
        .unwrap();
        let fake_status = ExternalMcpStatus {
            enabled: true,
            running: true,
            port: 14280,
            endpoint_url: "http://127.0.0.1:14280/mcp".into(),
            bearer_token: "exp_test".into(),
            require_auth: true,
            stdio_command: "C:\\Explainee\\explainee-mcp.exe".into(),
            stdio_binary_exists: true,
            data_dir: "C:\\Users\\Test\\AppData\\Roaming\\org.explainee.desktop".into(),
            requests_handled: 0,
            last_activity_at: None,
            bind_error: None,
            tools: vec![],
        };

        upsert_json_mcp_server(
            &json_path,
            "mcpServers",
            build_stdio_entry_json(&fake_status, false),
        )
        .unwrap();
        assert!(json_config_has_server(&json_path, "mcpServers"));
        let parsed: Value =
            serde_json::from_str(&std::fs::read_to_string(&json_path).unwrap()).unwrap();
        assert!(parsed["mcpServers"]["other-tool"].is_object());
        assert!(parsed["mcpServers"][EXTERNAL_MCP_SERVER_KEY].is_object());

        remove_json_mcp_server(&json_path, "mcpServers").unwrap();
        assert!(!json_config_has_server(&json_path, "mcpServers"));
        let after: Value =
            serde_json::from_str(&std::fs::read_to_string(&json_path).unwrap()).unwrap();
        assert!(after["mcpServers"]["other-tool"].is_object());

        let toml_path = tmp_dir.join("config.toml");
        std::fs::write(
            &toml_path,
            "model = \"o3\"\n\n[mcp_servers.other]\ncommand = \"node\"\n",
        )
        .unwrap();
        upsert_codex_toml_server(&toml_path, &fake_status).unwrap();
        assert!(codex_toml_has_server(&toml_path));
        let content = std::fs::read_to_string(&toml_path).unwrap();
        assert!(content.contains("[mcp_servers.other]"));

        let removed = remove_codex_toml_section(&content);
        assert!(removed.contains("[mcp_servers.other]"));
        assert!(!removed.contains(EXTERNAL_MCP_SERVER_KEY));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
