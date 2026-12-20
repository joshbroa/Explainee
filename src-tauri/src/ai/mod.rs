pub mod cli_bridge;
pub mod http_providers;
pub mod kokoro_proxy;
pub mod lesson_builder;
pub mod mcp_server;
pub mod mock_provider;
pub mod secrets;

use std::path::PathBuf;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmMessage {
    pub role: String, // "user" | "assistant"
    pub content: String,
    #[serde(default)]
    pub image_paths: Vec<PathBuf>,
}

#[derive(Debug, Clone)]
pub struct LlmRequest {
    pub system_prompt: String,
    pub messages: Vec<LlmMessage>,
    pub json_schema: Option<serde_json::Value>,
    pub session_id: Option<String>,
    pub mcp_config_json: Option<serde_json::Value>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmResponse {
    pub text: String,
    pub parsed_json: Option<serde_json::Value>,
    pub provider_id: String,
    pub model: Option<String>,
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderHealth {
    pub ok: bool,
    pub provider_id: String,
    pub latency_ms: u64,
    pub summary: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliToolStatus {
    pub id: String,
    pub name: String,
    pub command_display: String,
    pub installed: bool,
    pub resolved_path: Option<String>,
    pub version: Option<String>,
    pub install_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    // Tier 1: Subscription CLI Bridges
    #[serde(default = "default_claude_cmd")]
    pub claude_cli_path: String,
    #[serde(default = "default_codex_cmd")]
    pub codex_cli_path: String,
    #[serde(default)]
    pub custom_cli_path: String,
    #[serde(default = "default_custom_cli_args")]
    pub custom_cli_args_template: String,

    // Tier 2: BYOK APIs
    #[serde(default = "default_byok_vendor")]
    pub byok_vendor: String, // "openai" | "anthropic" | "gemini" | "openrouter" | "custom_openai"
    #[serde(default = "default_byok_model")]
    pub byok_model: String,
    #[serde(default)]
    pub byok_base_url: String,

    // Tier 3: Local Hardware Models
    #[serde(default = "default_local_runtime")]
    pub local_runtime: String, // "ollama" | "lm_studio" | "custom"
    #[serde(default = "default_ollama_url")]
    pub local_base_url: String,
    #[serde(default = "default_local_model")]
    pub local_model: String,

    // Voice endpoints (optional sidecars) & per-role voices
    #[serde(default = "default_local_tts_url")]
    pub local_tts_url: String,
    #[serde(default = "default_local_stt_url")]
    pub local_stt_url: String,
    #[serde(default = "default_student_tts_voice")]
    pub student_tts_voice_id: String,
    #[serde(default = "default_mentor_tts_voice")]
    pub mentor_tts_voice_id: String,
    #[serde(default = "default_review_tts_voice")]
    pub review_tts_voice_id: String,
}

fn default_claude_cmd() -> String {
    "claude".into()
}
fn default_codex_cmd() -> String {
    "codex".into()
}
fn default_custom_cli_args() -> String {
    "--prompt-file {prompt_file} --schema-file {schema_file}".into()
}
fn default_byok_vendor() -> String {
    "openai".into()
}
fn default_byok_model() -> String {
    "gpt-4.1-mini".into()
}
fn default_local_runtime() -> String {
    "ollama".into()
}
fn default_ollama_url() -> String {
    "http://localhost:11434/v1".into()
}
fn default_local_model() -> String {
    "qwen2.5:14b".into()
}
fn default_local_tts_url() -> String {
    "http://127.0.0.1:8880/v1/audio/speech".into()
}
fn default_local_stt_url() -> String {
    "http://127.0.0.1:8080/v1/audio/transcriptions".into()
}
fn default_student_tts_voice() -> String {
    "am_michael".into()
}
fn default_mentor_tts_voice() -> String {
    "bf_emma".into()
}
fn default_review_tts_voice() -> String {
    "bf_isabella".into()
}

impl Default for AiProviderConfig {
    fn default() -> Self {
        Self {
            claude_cli_path: default_claude_cmd(),
            codex_cli_path: default_codex_cmd(),
            custom_cli_path: String::new(),
            custom_cli_args_template: default_custom_cli_args(),
            byok_vendor: default_byok_vendor(),
            byok_model: default_byok_model(),
            byok_base_url: String::new(),
            local_runtime: default_local_runtime(),
            local_base_url: default_ollama_url(),
            local_model: default_local_model(),
            local_tts_url: default_local_tts_url(),
            local_stt_url: default_local_stt_url(),
            student_tts_voice_id: default_student_tts_voice(),
            mentor_tts_voice_id: default_mentor_tts_voice(),
            review_tts_voice_id: default_review_tts_voice(),
        }
    }
}

impl AiProviderConfig {
    pub fn from_json_str(raw: &str) -> Self {
        serde_json::from_str(raw).unwrap_or_default()
    }
}

#[async_trait]
pub trait LlmProvider: Send + Sync {
    fn id(&self) -> &str;
    async fn complete(&self, req: LlmRequest) -> AppResult<LlmResponse>;
    async fn health_check(&self) -> AppResult<ProviderHealth>;
}

pub fn resolve_provider(provider_id: &str, cfg: &AiProviderConfig) -> Box<dyn LlmProvider> {
    match provider_id {
        "claude_cli" => Box::new(cli_bridge::CliBridgeProvider::claude(&cfg.claude_cli_path)),
        "codex_cli" => Box::new(cli_bridge::CliBridgeProvider::codex(&cfg.codex_cli_path)),
        "custom_cli" => Box::new(cli_bridge::CliBridgeProvider::custom(
            &cfg.custom_cli_path,
            &cfg.custom_cli_args_template,
        )),
        "byok_openai" => Box::new(http_providers::ByokProvider::new(
            "openai",
            &cfg.byok_model,
            &cfg.byok_base_url,
        )),
        "byok_anthropic" => Box::new(http_providers::ByokProvider::new(
            "anthropic",
            &cfg.byok_model,
            &cfg.byok_base_url,
        )),
        "byok_gemini" => Box::new(http_providers::ByokProvider::new(
            "gemini",
            &cfg.byok_model,
            &cfg.byok_base_url,
        )),
        "byok_openrouter" => Box::new(http_providers::ByokProvider::new(
            "openrouter",
            &cfg.byok_model,
            &cfg.byok_base_url,
        )),
        "byok_custom" => Box::new(http_providers::ByokProvider::new(
            "custom_openai",
            &cfg.byok_model,
            &cfg.byok_base_url,
        )),
        "local_ollama" | "local_lm_studio" | "local_custom" => Box::new(
            http_providers::LocalOpenAiProvider::new(
                provider_id,
                &cfg.local_base_url,
                &cfg.local_model,
            ),
        ),
        _ => Box::new(mock_provider::MockDemoProvider),
    }
}
