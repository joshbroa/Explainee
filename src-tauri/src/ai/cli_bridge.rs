use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Instant;

use async_trait::async_trait;
use serde_json::Value;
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

    fn build_user_prompt(
        req: &LlmRequest,
        include_system_inline: bool,
        image_paths: &[PathBuf],
    ) -> String {
        let mut out = String::new();
        if include_system_inline && !req.system_prompt.trim().is_empty() {
            out.push_str("[SYSTEM INSTRUCTIONS]\n");
            out.push_str(req.system_prompt.trim());
            out.push_str("\n\n");
        }
        if !image_paths.is_empty() {
            out.push_str(
                "[WHITEBOARD IMAGE ATTACHED — REQUIRED ACTION]\n\
The learner has drawn on the interactive whiteboard. You MUST inspect the attached PNG image file(s) using your Read tool BEFORE replying, and directly reference what is drawn on the whiteboard in your response:\n",
            );
            for p in image_paths {
                out.push_str(&format!("- {}\n", p.to_string_lossy()));
            }
            out.push('\n');
        }
        for msg in &req.messages {
            out.push_str(&format!("[{}]\n{}\n\n", msg.role.to_uppercase(), msg.content));
        }
        out
    }

    fn extract_error_detail(stdout: &str, stderr: &str) -> String {
        let err_trim = stderr.trim();
        let out_trim = stdout.trim();

        if let Ok(val) = serde_json::from_str::<Value>(out_trim) {
            if let Some(msg) = val
                .get("result")
                .or_else(|| val.get("error"))
                .or_else(|| val.get("message"))
                .and_then(|v| v.as_str())
            {
                if !msg.trim().is_empty() {
                    return msg.trim().to_string();
                }
            }
        }
        if !err_trim.is_empty() {
            return err_trim.to_string();
        }
        if !out_trim.is_empty() {
            return out_trim.chars().take(400).collect();
        }
        "No diagnostic output returned. Verify the CLI is signed in (e.g. run 'claude auth login')."
            .to_string()
    }

    fn extract_json_from_text(text: &str) -> Option<Value> {
        let trimmed = text.trim();
        if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
            return Some(v);
        }
        if let Some(start) = trimmed.find('{') {
            if let Some(end) = trimmed.rfind('}') {
                if end > start {
                    return serde_json::from_str::<Value>(&trimmed[start..=end]).ok();
                }
            }
        }
        None
    }

    fn parse_cli_output(stdout: &str) -> (String, Option<Value>, Option<String>) {
        let trimmed = stdout.trim();
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            let session_id = val
                .get("session_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if let Some(structured) = val.get("structured_output") {
                if !structured.is_null() {
                    return (
                        serde_json::to_string_pretty(structured)
                            .unwrap_or_else(|_| trimmed.into()),
                        Some(structured.clone()),
                        session_id,
                    );
                }
            }
            if let Some(result_str) = val.get("result").and_then(|v| v.as_str()) {
                let parsed = Self::extract_json_from_text(result_str);
                return (result_str.to_string(), parsed, session_id);
            }
            return (trimmed.to_string(), Some(val), session_id);
        }

        // JSONL stream fallback (e.g. `codex exec --json`)
        let mut last_text = String::new();
        let mut last_json = None;
        for line in trimmed.lines().rev() {
            if let Ok(obj) = serde_json::from_str::<Value>(line) {
                if let Some(msg) = obj
                    .get("message")
                    .or_else(|| obj.get("text"))
                    .or_else(|| obj.get("content"))
                    .and_then(|v| v.as_str())
                {
                    last_text = msg.to_string();
                    last_json = Self::extract_json_from_text(msg);
                    break;
                }
            }
        }
        if !last_text.is_empty() {
            return (last_text, last_json, None);
        }

        let parsed = Self::extract_json_from_text(trimmed);
        (trimmed.to_string(), parsed, None)
    }

    async fn run_once(
        &self,
        req: &LlmRequest,
        include_mcp: bool,
    ) -> AppResult<LlmResponse> {
        let session_dir = std::env::temp_dir()
            .join("explainee_cli_sessions")
            .join(Uuid::new_v4().to_string());
        tokio::fs::create_dir_all(&session_dir).await?;

        let all_images: Vec<PathBuf> = req
            .messages
            .iter()
            .flat_map(|m| m.image_paths.clone())
            .collect();

        let inline_system = self.kind != CliKind::Claude;
        let combined_prompt = Self::build_user_prompt(req, inline_system, &all_images);

        let prompt_file = session_dir.join("prompt.txt");
        tokio::fs::write(&prompt_file, combined_prompt.as_bytes()).await?;

        let schema_file = if let Some(schema) = &req.json_schema {
            let p = session_dir.join("schema.json");
            tokio::fs::write(&p, serde_json::to_vec_pretty(schema)?).await?;
            Some(p)
        } else {
            None
        };

        let mcp_file = if include_mcp {
            if let Some(mcp_cfg) = &req.mcp_config_json {
                let p = session_dir.join("mcp-config.json");
                tokio::fs::write(&p, serde_json::to_vec_pretty(mcp_cfg)?).await?;
                Some(p)
            } else {
                None
            }
        } else {
            None
        };

        let output_file = session_dir.join("output.json");

        // Direct subprocess invocation via tokio::process::Command (NEVER cmd /c or sh -c)
        let mut cmd = Command::new(&self.executable);
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            // Prevent console window flash when invoking CLI from Tauri GUI on Windows
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        match self.kind {
            CliKind::Claude => {
                cmd.arg("-p")
                    .arg("--output-format")
                    .arg("json")
                    .arg("--permission-mode")
                    .arg("dontAsk")
                    .arg("--no-session-persistence")
                    .arg("--disable-slash-commands");

                if !req.system_prompt.trim().is_empty() {
                    cmd.arg("--system-prompt").arg(req.system_prompt.trim());
                }

                if let Some(schema) = &req.json_schema {
                    cmd.arg("--json-schema")
                        .arg(serde_json::to_string(schema)?);
                }

                // Grant Read access strictly to whiteboard/image directories so Claude can inspect drawings
                if !all_images.is_empty() {
                    cmd.arg("--tools")
                        .arg("Read")
                        .arg("--allowedTools")
                        .arg("Read");
                    let mut dirs = HashSet::new();
                    for img in &all_images {
                        if let Some(parent) = img.parent() {
                            dirs.insert(parent.to_path_buf());
                        }
                    }
                    for dir in dirs {
                        cmd.arg("--add-dir").arg(dir);
                    }
                } else if mcp_file.is_none() && req.json_schema.is_none() {
                    // Pure freeform text tutoring: disable coding tools for fast, safe responses
                    cmd.arg("--tools").arg("");
                } else if mcp_file.is_none() {
                    // Structured output mode: keep internal StructuredOutput tool working while blocking coding/shell tools
                    cmd.arg("--disallowedTools")
                        .arg("Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch");
                }

                if let Some(mcp_path) = &mcp_file {
                    cmd.arg("--mcp-config")
                        .arg(mcp_path)
                        .arg("--strict-mcp-config");
                }
            }
            CliKind::Codex => {
                cmd.arg("exec").arg("--json");
                if let Some(schema_path) = &schema_file {
                    cmd.arg("--output-schema").arg(schema_path);
                }
                for img in &all_images {
                    cmd.arg("-i").arg(img);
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

        let _ = tokio::fs::remove_dir_all(&session_dir).await;

        if !output.status.success() {
            let detail = Self::extract_error_detail(&stdout_str, &stderr_str);
            return Err(AppError::State(format!(
                "{} failed ({}): {}",
                self.provider_id(),
                output.status,
                detail
            )));
        }

        // Check Claude JSON envelope `is_error: true` even if exit code was 0
        if let Ok(val) = serde_json::from_str::<Value>(final_text.trim()) {
            if val.get("is_error").and_then(|v| v.as_bool()) == Some(true) {
                let detail = Self::extract_error_detail(&final_text, &stderr_str);
                return Err(AppError::State(format!("{} error: {}", self.provider_id(), detail)));
            }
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

        // Try with Embedded MCP config if provided; automatically fall back to pure Structured-JSON if MCP fails
        if req.mcp_config_json.is_some() {
            match self.run_once(&req, true).await {
                Ok(resp) => return Ok(resp),
                Err(_) => return self.run_once(&req, false).await,
            }
        }

        self.run_once(&req, false).await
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

        let mut ver_cmd = Command::new(&self.executable);
        ver_cmd.arg("--version");
        #[cfg(target_os = "windows")]
        ver_cmd.creation_flags(0x08000000);

        let version_res = ver_cmd.output().await;
        let elapsed = start.elapsed().as_millis() as u64;

        match version_res {
            Ok(out) if out.status.success() => {
                let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();

                // For Claude Code CLI, also verify active login via `claude auth status`
                if self.kind == CliKind::Claude {
                    if let Some((logged_in, method)) = probe_claude_auth(&self.executable).await {
                        if !logged_in {
                            return Ok(ProviderHealth {
                                ok: false,
                                provider_id: self.provider_id().into(),
                                latency_ms: elapsed,
                                summary: "Installed, not signed in".into(),
                                detail: Some(format!(
                                    "{ver} detected, but Claude Code is not logged in. Run 'claude auth login' in your terminal."
                                )),
                            });
                        }
                        return Ok(ProviderHealth {
                            ok: true,
                            provider_id: self.provider_id().into(),
                            latency_ms: elapsed,
                            summary: format!("Connected ({method}) · {elapsed}ms"),
                            detail: Some(ver),
                        });
                    }
                }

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
                detail: Some(Self::extract_error_detail(
                    &String::from_utf8_lossy(&out.stdout),
                    &String::from_utf8_lossy(&out.stderr),
                )),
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

async fn probe_claude_auth(bin: &str) -> Option<(bool, String)> {
    let mut cmd = Command::new(bin);
    cmd.arg("auth").arg("status");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let out = cmd.output().await.ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let val: Value = serde_json::from_str(stdout.trim()).ok()?;
    let logged_in = val.get("loggedIn").and_then(|v| v.as_bool())?;
    let method = val
        .get("authMethod")
        .and_then(|v| v.as_str())
        .unwrap_or("oauth")
        .to_string();
    Some((logged_in, method))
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

    let mut cmd = Command::new(finder);
    cmd.arg(bin);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let out = cmd.output().await.ok()?;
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
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let out = cmd.output().await.ok()?;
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
        let base_ver = probe_version(p).await;
        match probe_claude_auth(p).await {
            Some((true, method)) => Some(format!(
                "{} · signed in ({method})",
                base_ver.unwrap_or_else(|| "installed".into())
            )),
            Some((false, _)) => Some(format!(
                "{} · NOT signed in (run 'claude auth login')",
                base_ver.unwrap_or_else(|| "installed".into())
            )),
            None => base_ver,
        }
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
            install_hint: "npm install -g @anthropic-ai/claude-code && claude auth login".into(),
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
