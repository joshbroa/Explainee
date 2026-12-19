use std::path::PathBuf;
use std::time::Instant;

use async_trait::async_trait;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use uuid::Uuid;

use crate::ai::{AiProviderConfig, CliToolStatus, LlmProvider, LlmRequest, LlmResponse, ProviderHealth};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CliKind {
    Claude,
    Codex,
    Custom,
}

pub struct CliBridgeProvider {
    kind: CliKind,
    executable: String,
    custom_args_template: String,
}

impl CliBridgeProvider {
    pub fn claude(executable: &str) -> Self {
        Self {
            kind: CliKind::Claude,
            executable: if executable.trim().is_empty() {
                "claude".into()
            } else {
                executable.trim().into()
            },
            custom_args_template: String::new(),
        }
    }

    pub fn codex(executable: &str) -> Self {
        Self {
            kind: CliKind::Codex,
            executable: if executable.trim().is_empty() {
                "codex".into()
            } else {
                executable.trim().into()
            },
            custom_args_template: String::new(),
        }
    }

    pub fn custom(executable: &str, args_template: &str) -> Self {
        Self {
            kind: CliKind::Custom,
            executable: executable.trim().into(),
            custom_args_template: args_template.trim().into(),
        }
    }

    fn provider_id(&self) -> &'static str {
        match self.kind {
            CliKind::Claude => "claude_cli",
            CliKind::Codex => "codex_cli",
            CliKind::Custom => "custom_cli",
        }
    }

    fn build_combined_prompt(req: &LlmRequest, image_paths: &[PathBuf]) -> String {
        let mut out = String::new();
        if !req.system_prompt.trim().is_empty() {
            out.push_str("[SYSTEM INSTRUCTIONS]\n");
            out.push_str(req.system_prompt.trim());
            out.push_str("\n\n");
        }
        for msg in &req.messages {
            out.push_str(&format!("[{}]\n{}\n\n", msg.role.to_uppercase(), msg.content));
        }
        if !image_paths.is_empty() {
            out.push_str("[ATTACHED IMAGE FILES]\n");
            for p in image_paths {
                out.push_str(&format!("- {}\n", p.to_string_lossy()));
            }
            out.push('\n');
        }
        out
    }

    fn parse_cli_output(stdout: &str) -> (String, Option<serde_json::Value>, Option<String>) {
        let trimmed = stdout.trim();
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            let session_id = val
                .get("session_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if let Some(structured) = val.get("structured_output") {
                return (
                    serde_json::to_string_pretty(structured).unwrap_or_else(|_| trimmed.into()),
                    Some(structured.clone()),
                    session_id,
                );
            }
            if let Some(result_str) = val.get("result").and_then(|v| v.as_str()) {
                let parsed = serde_json::from_str::<serde_json::Value>(result_str).ok();
                return (result_str.to_string(), parsed, session_id);
            }
            return (trimmed.to_string(), Some(val), session_id);
        }

        // JSONL stream fallback (e.g. `codex exec --json`)
        let mut last_text = String::new();
        let mut last_json = None;
        for line in trimmed.lines().rev() {
            if let Ok(obj) = serde_json::from_str::<serde_json::Value>(line) {
                if let Some(msg) = obj
                    .get("message")
                    .or_else(|| obj.get("text"))
                    .or_else(|| obj.get("content"))
                    .and_then(|v| v.as_str())
                {
                    last_text = msg.to_string();
                    last_json = serde_json::from_str::<serde_json::Value>(msg).ok();
                    break;
                }
            }
        }
        if !last_text.is_empty() {
            return (last_text, last_json, None);
        }

        (trimmed.to_string(), None, None)
    }
}

#[async_trait]
impl LlmProvider for CliBridgeProvider {
    fn id(&self) -> &str {
        self.provider_id()
    }

    async fn complete(&self, req: LlmRequest) -> AppResult<LlmResponse> {
        if self.executable.is_empty() {
            return Err(AppError::Validation(
                "CLI executable path is not configured in Settings".into(),
            ));
        }

        // Sandboxed per-session temp-file handoff to avoid Windows command-line length limits
        let session_dir = std::env::temp_dir()
            .join("explainee_cli_sessions")
            .join(Uuid::new_v4().to_string());
        tokio::fs::create_dir_all(&session_dir).await?;

        let all_images: Vec<PathBuf> = req
            .messages
            .iter()
            .flat_map(|m| m.image_paths.clone())
            .collect();
        let combined_prompt = Self::build_combined_prompt(&req, &all_images);

        let prompt_file = session_dir.join("prompt.txt");
        tokio::fs::write(&prompt_file, combined_prompt.as_bytes()).await?;

        let schema_file = if let Some(schema) = &req.json_schema {
            let p = session_dir.join("schema.json");
            tokio::fs::write(&p, serde_json::to_vec_pretty(schema)?).await?;
            Some(p)
        } else {
            None
        };

        let mcp_file = if let Some(mcp_cfg) = &req.mcp_config_json {
            let p = session_dir.join("mcp-config.json");
            tokio::fs::write(&p, serde_json::to_vec_pretty(mcp_cfg)?).await?;
            Some(p)
        } else {
            None
        };

        let output_file = session_dir.join("output.json");

        // Direct subprocess invocation via tokio::process::Command (NEVER cmd /c or sh -c)
        let mut cmd = Command::new(&self.executable);
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());

        match self.kind {
            CliKind::Claude => {
                cmd.arg("-p").arg("--output-format").arg("json");
                if let Some(schema) = &req.json_schema {
                    cmd.arg("--json-schema")
                        .arg(serde_json::to_string(schema)?);
                }
                if let Some(sid) = &req.session_id {
                    if !sid.trim().is_empty() {
                        cmd.arg("--resume").arg(sid);
                    }
                }
                if let Some(mcp_path) = &mcp_file {
                    cmd.arg("--mcp-config").arg(mcp_path);
                }
            }
            CliKind::Codex => {
                cmd.arg("exec").arg("--json");
                if let Some(schema_path) = &schema_file {
                    cmd.arg("--output-schema").arg(schema_path);
                }
                cmd.arg("--output-last-message").arg(&output_file);
                cmd.arg("-");
            }
            CliKind::Custom => {
                for raw_tok in self.custom_args_template.split_whitespace() {
                    let resolved = raw_tok
                        .replace("{prompt_file}", &prompt_file.to_string_lossy())
                        .replace(
                            "{schema_file}",
                            &schema_file
                                .as_ref()
                                .map(|p| p.to_string_lossy().into_owned())
                                .unwrap_or_default(),
                        )
                        .replace("{output_file}", &output_file.to_string_lossy())
                        .replace(
                            "{mcp_config}",
                            &mcp_file
                                .as_ref()
                                .map(|p| p.to_string_lossy().into_owned())
                                .unwrap_or_default(),
                        );
                    if !resolved.is_empty() {
                        cmd.arg(resolved);
                    }
                }
            }
        }

        let mut child = cmd.spawn().map_err(|e| {
            AppError::State(format!(
                "Failed to launch '{}' ({}): {}. Verify the CLI is installed and on PATH.",
                self.executable,
                self.provider_id(),
                e
            ))
        })?;

        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(combined_prompt.as_bytes()).await;
            let _ = stdin.shutdown().await;
        }

        let output = child.wait_with_output().await?;
        let stdout_str = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr_str = String::from_utf8_lossy(&output.stderr).to_string();

        let final_text = if output_file.exists() {
            tokio::fs::read_to_string(&output_file)
                .await
                .unwrap_or(stdout_str.clone())
        } else {
            stdout_str.clone()
        };

        // Clean up temp session folder asynchronously
        let _ = tokio::fs::remove_dir_all(&session_dir).await;

        if !output.status.success() {
            return Err(AppError::State(format!(
                "{} exited with status {}: {}",
                self.provider_id(),
                output.status,
                stderr_str.trim()
            )));
        }

        let (text, parsed_json, session_id) = Self::parse_cli_output(&final_text);

        Ok(LlmResponse {
            text,
            parsed_json,
            provider_id: self.provider_id().into(),
            model: None,
            session_id,
        })
    }

    async fn health_check(&self) -> AppResult<ProviderHealth> {
        let start = Instant::now();
        if self.executable.is_empty() {
            return Ok(ProviderHealth {
                ok: false,
                provider_id: self.provider_id().into(),
                latency_ms: 0,
                summary: "Not configured".into(),
                detail: Some("Enter an executable path in Settings to enable Custom CLI.".into()),
            });
        }

        let version_res = Command::new(&self.executable)
            .arg("--version")
            .output()
            .await;

        let elapsed = start.elapsed().as_millis() as u64;

        match version_res {
            Ok(out) if out.status.success() => {
                let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
                Ok(ProviderHealth {
                    ok: true,
                    provider_id: self.provider_id().into(),
                    latency_ms: elapsed,
                    summary: format!("Detected · {elapsed}ms"),
                    detail: if ver.is_empty() { None } else { Some(ver) },
                })
            }
            Ok(out) => Ok(ProviderHealth {
                ok: false,
                provider_id: self.provider_id().into(),
                latency_ms: elapsed,
                summary: "Installed but returned error".into(),
                detail: Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
            }),
            Err(_) => Ok(ProviderHealth {
                ok: false,
                provider_id: self.provider_id().into(),
                latency_ms: elapsed,
                summary: "CLI binary not found on PATH".into(),
                detail: Some(format!(
                    "Could not execute '{}'. Install the CLI or set its full path.",
                    self.executable
                )),
            }),
        }
    }
}

async fn resolve_binary(bin: &str) -> Option<String> {
    if bin.trim().is_empty() {
        return None;
    }
    let path = std::path::Path::new(bin);
    if path.is_file() {
        return Some(bin.to_string());
    }

    #[cfg(target_os = "windows")]
    let finder = "where.exe";
    #[cfg(not(target_os = "windows"))]
    let finder = "which";

    let out = Command::new(finder).arg(bin).output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let first = String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()?
        .trim()
        .to_string();
    if first.is_empty() {
        None
    } else {
        Some(first)
    }
}

async fn probe_version(bin: &str) -> Option<String> {
    let out = Command::new(bin).arg("--version").output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let txt = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if txt.is_empty() {
        None
    } else {
        Some(txt.lines().next().unwrap_or(&txt).to_string())
    }
}

pub async fn detect_cli_tools(cfg: &AiProviderConfig) -> Vec<CliToolStatus> {
    let claude_path = resolve_binary(&cfg.claude_cli_path).await;
    let claude_ver = if let Some(ref p) = claude_path {
        probe_version(p).await
    } else {
        None
    };

    let codex_path = resolve_binary(&cfg.codex_cli_path).await;
    let codex_ver = if let Some(ref p) = codex_path {
        probe_version(p).await
    } else {
        None
    };

    let custom_path = resolve_binary(&cfg.custom_cli_path).await;
    let custom_ver = if let Some(ref p) = custom_path {
        probe_version(p).await
    } else {
        None
    };

    vec![
        CliToolStatus {
            id: "claude_cli".into(),
            name: "Claude Code CLI".into(),
            command_display: format!("{} -p --output-format json", cfg.claude_cli_path),
            installed: claude_path.is_some(),
            resolved_path: claude_path,
            version: claude_ver,
            install_hint: "npm install -g @anthropic-ai/claude-code && claude login".into(),
        },
        CliToolStatus {
            id: "codex_cli".into(),
            name: "OpenAI Codex CLI".into(),
            command_display: format!("{} exec --json", cfg.codex_cli_path),
            installed: codex_path.is_some(),
            resolved_path: codex_path,
            version: codex_ver,
            install_hint: "npm install -g @openai/codex && codex login".into(),
        },
        CliToolStatus {
            id: "custom_cli".into(),
            name: "Custom CLI Bridge".into(),
            command_display: if cfg.custom_cli_path.trim().is_empty() {
                "Not configured".into()
            } else {
                format!("{} {}", cfg.custom_cli_path, cfg.custom_cli_args_template)
            },
            installed: custom_path.is_some(),
            resolved_path: custom_path,
            version: custom_ver,
            install_hint: "Configure any local CLI executable + {prompt_file} argument template"
                .into(),
        },
    ]
}
