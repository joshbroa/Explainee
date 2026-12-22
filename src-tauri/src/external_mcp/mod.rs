pub mod desktop_clients;
pub mod http_server;
pub mod protocol;

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub const EXTERNAL_MCP_SERVER_KEY: &str = "explainee-authoring";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalMcpToolSummary {
    pub name: String,
    pub category: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalMcpStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub endpoint_url: String,
    pub bearer_token: String,
    pub require_auth: bool,
    pub stdio_command: String,
    pub stdio_binary_exists: bool,
    pub data_dir: String,
    pub requests_handled: u64,
    pub last_activity_at: Option<String>,
    pub bind_error: Option<String>,
    pub tools: Vec<ExternalMcpToolSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateExternalMcpConfigInput {
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub require_auth: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAppIntegration {
    pub id: String,
    pub name: String,
    pub subtitle: String,
    pub transport: String, // "stdio" | "http"
    pub supports_one_click: bool,
    pub detected: bool,
    pub connected: bool,
    pub config_path: Option<String>,
    pub config_snippet: String,
    pub setup_instructions: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAppActionResult {
    pub app_id: String,
    pub connected: bool,
    pub config_path: Option<String>,
    pub message: String,
    pub restart_hint: String,
}

/// Resolves the dedicated console stdio MCP binary (`explainee-mcp` / `explainee-mcp.exe`)
/// located alongside the main Explainee executable (installed Tauri bundle, Tauri sidecar layout,
/// macOS `.app/Contents/Resources`, or `target/debug` during dev).
pub fn resolve_stdio_binary_path() -> (PathBuf, bool) {
    let bin_name = if cfg!(windows) {
        "explainee-mcp.exe"
    } else {
        "explainee-mcp"
    };

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            // 1. Standard sibling next to Explainee(.exe) — covers Tauri externalBin bundles and `target/debug`
            let sibling = dir.join(bin_name);
            if sibling.exists() {
                return (sibling, true);
            }
            // 2. Target-triple-suffixed sidecar binary if run directly from a staging folder
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_file() {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                    let matches_prefix = name.starts_with("explainee-mcp-");
                    let matches_ext = if cfg!(windows) {
                        name.ends_with(".exe")
                    } else {
                        !name.ends_with(".d") && !name.ends_with(".pdb")
                    };
                    if matches_prefix && matches_ext {
                        return (path, true);
                    }
                }
            }
            // 3. During `cargo test`, exe lives in `target/debug/deps/`
            if let Some(parent) = dir.parent() {
                let up_sibling = parent.join(bin_name);
                if up_sibling.exists() {
                    return (up_sibling, true);
                }
                // 4. macOS `.app/Contents/MacOS/Explainee` -> `../Resources/explainee-mcp`
                let resources_bin = parent.join("Resources").join(bin_name);
                if resources_bin.exists() {
                    return (resources_bin, true);
                }
            }
            return (sibling, false);
        }
    }

    (PathBuf::from(bin_name), false)
}

/// Resolves the default OS application data directory matching `tauri.conf.json` (`org.explainee.desktop`).
pub fn resolve_default_app_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            return PathBuf::from(appdata).join("org.explainee.desktop");
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("org.explainee.desktop");
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.trim().is_empty() {
                return PathBuf::from(xdg).join("org.explainee.desktop");
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("org.explainee.desktop");
        }
    }
    std::env::temp_dir().join("org.explainee.desktop")
}
