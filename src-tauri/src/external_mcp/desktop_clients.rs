use std::path::{Path, PathBuf};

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

fn claude_desktop_config_path() -> Option<PathBuf> {
    appdata_dir().map(|d| d.join("Claude").join("claude_desktop_config.json"))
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

fn windsurf_config_path() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".codeium").join("windsurf").join("mcp_config.json"))
}

fn vscode_config_path() -> Option<PathBuf> {
    appdata_dir().map(|d| d.join("Code").join("User").join("mcp.json"))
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

/// Lists all major desktop AI apps with detection status, connection status, and ready-to-use snippets.
pub fn list_desktop_app_integrations(status: &ExternalMcpStatus) -> Vec<DesktopAppIntegration> {
    let stdio_entry = build_stdio_entry_json(status, false);
    let vscode_entry = build_stdio_entry_json(status, true);

    let claude_path = claude_desktop_config_path();
    let claude_code_path = claude_code_config_path();
    let codex_path = codex_config_path();
    let cursor_path = cursor_config_path();
    let windsurf_path = windsurf_config_path();
    let vscode_path = vscode_config_path();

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
                .and_then(|p| p.parent())
                .map(|d| d.exists())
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
                "Click 'Add to Claude Desktop', then restart Claude Desktop. Explainee's authoring tools will appear automatically in every chat and Claude Project — even when Explainee is closed."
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
                .and_then(|p| p.parent())
                .map(|d| d.exists())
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
                .and_then(|p| p.parent())
                .map(|d| d.exists())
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
                .and_then(|p| p.parent())
                .map(|d| d.exists())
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
                "Click 'Add to Windsurf' to register explainee-authoring in ~/.codeium/windsurf/mcp_config.json, then refresh Cascade MCP."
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
                .and_then(|p| p.parent())
                .map(|d| d.exists())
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
                "Click 'Add to VS Code' to add explainee-authoring into VS Code's User mcp.json, then start the server from Copilot Agent mode."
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
    if let Err(_) = std::fs::rename(&tmp, path) {
        // Fallback for cross-device / Windows replace quirks
        std::fs::write(path, bytes)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

/// 1-Click installer writing `explainee-authoring` safely into the target desktop AI app's config file.
pub fn install_desktop_app_mcp(
    app_id: &str,
    status: &ExternalMcpStatus,
) -> AppResult<DesktopAppActionResult> {
    let (path, label, restart_hint) = match app_id {
        "claude_desktop" => {
            let p = claude_desktop_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Claude Desktop config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Claude Desktop",
                "Quit and reopen Claude Desktop to activate the Explainee Authoring MCP tools.",
            )
        }
        "claude_code" => {
            let p = claude_code_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Claude Code config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Claude Code",
                "Start a new Claude Code session to use Explainee's authoring tools.",
            )
        }
        "codex" => {
            let p = codex_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Codex config path".into()))?;
            upsert_codex_toml_server(&p, status)?;
            (
                p,
                "Codex",
                "Restart Codex Desktop / CLI to load the new explainee-authoring MCP server.",
            )
        }
        "cursor" => {
            let p = cursor_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Cursor config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Cursor",
                "Reload Cursor MCP Servers (Settings -> MCP) to activate explainee-authoring.",
            )
        }
        "windsurf" => {
            let p = windsurf_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Windsurf config path".into()))?;
            upsert_json_mcp_server(&p, "mcpServers", build_stdio_entry_json(status, false))?;
            (
                p,
                "Windsurf",
                "Refresh Cascade MCP servers in Windsurf to activate explainee-authoring.",
            )
        }
        "vscode" => {
            let p = vscode_config_path()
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
pub fn uninstall_desktop_app_mcp(app_id: &str) -> AppResult<DesktopAppActionResult> {
    let (path, label) = match app_id {
        "claude_desktop" => {
            let p = claude_desktop_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Claude Desktop config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Claude Desktop")
        }
        "claude_code" => {
            let p = claude_code_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Claude Code config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Claude Code")
        }
        "codex" => {
            let p = codex_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Codex config path".into()))?;
            if p.exists() {
                let raw = std::fs::read_to_string(&p)?;
                let cleaned = remove_codex_toml_section(&raw);
                write_atomic(&p, cleaned.as_bytes())?;
            }
            (p, "Codex")
        }
        "cursor" => {
            let p = cursor_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Cursor config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Cursor")
        }
        "windsurf" => {
            let p = windsurf_config_path()
                .ok_or_else(|| AppError::State("Could not resolve Windsurf config path".into()))?;
            remove_json_mcp_server(&p, "mcpServers")?;
            (p, "Windsurf")
        }
        "vscode" => {
            let p = vscode_config_path()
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
    fn json_and_toml_installers_preserve_other_mcp_servers() {
        let tmp_dir = std::env::temp_dir().join(format!("explainee_mcp_cfg_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();

        // JSON config preserves sibling servers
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

        // TOML config preserves sibling sections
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
