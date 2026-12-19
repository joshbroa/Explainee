use std::time::Instant;

use async_trait::async_trait;
use base64::Engine;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::ai::secrets::get_api_key;
use crate::ai::{LlmMessage, LlmProvider, LlmRequest, LlmResponse, ProviderHealth};
use crate::error::{AppError, AppResult};

fn extract_json_payload(text: &str) -> Option<Value> {
    let trimmed = text.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return Some(v);
    }
    // Strip markdown ```json ... ``` fences if present
    if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end > start {
                return serde_json::from_str::<Value>(&trimmed[start..=end]).ok();
            }
        }
    }
    None
}

fn encode_image_data_url(path: &std::path::Path) -> Option<(String, String)> {
    let bytes = std::fs::read(path).ok()?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "png".into());
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/png",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some((mime.to_string(), b64))
}

fn build_openai_messages(system_prompt: &str, messages: &[LlmMessage]) -> Vec<Value> {
    let mut out = Vec::new();
    if !system_prompt.trim().is_empty() {
        out.push(json!({ "role": "system", "content": system_prompt }));
    }
    for m in messages {
        if m.image_paths.is_empty() {
            out.push(json!({ "role": m.role, "content": m.content }));
        } else {
            let mut parts = vec![json!({ "type": "text", "text": m.content })];
            for path in &m.image_paths {
                if let Some((mime, b64)) = encode_image_data_url(path) {
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": { "url": format!("data:{mime};base64,{b64}") }
                    }));
                }
            }
            out.push(json!({ "role": m.role, "content": parts }));
        }
    }
    out
}

// ============================================================================
// TIER 2 — BYOK API PROVIDERS (OpenAI, Anthropic, Gemini, OpenRouter, Custom)
// ============================================================================

pub struct ByokProvider {
    vendor: String,
    model: String,
    base_url: String,
    client: Client,
}

impl ByokProvider {
    pub fn new(vendor: &str, model: &str, base_url: &str) -> Self {
        let default_model = match vendor {
            "anthropic" => "claude-sonnet-4-20250514",
            "gemini" => "gemini-2.5-flash",
            "openrouter" => "anthropic/claude-3.5-sonnet",
            _ => "gpt-4.1-mini",
        };
        let default_base = match vendor {
            "anthropic" => "https://api.anthropic.com/v1",
            "gemini" => "https://generativelanguage.googleapis.com/v1beta",
            "openrouter" => "https://openrouter.ai/api/v1",
            _ => "https://api.openai.com/v1",
        };

        Self {
            vendor: vendor.to_string(),
            model: if model.trim().is_empty() {
                default_model.to_string()
            } else {
                model.trim().to_string()
            },
            base_url: if base_url.trim().is_empty() {
                default_base.to_string()
            } else {
                base_url.trim().trim_end_matches('/').to_string()
            },
            client: Client::new(),
        }
    }

    fn require_key(&self) -> AppResult<String> {
        get_api_key(&self.vendor)?.ok_or_else(|| {
            AppError::Validation(format!(
                "No API key saved in OS Keyring for '{}'. Add it in Settings -> AI Providers.",
                self.vendor
            ))
        })
    }

    async fn complete_openai_compat(&self, api_key: &str, req: LlmRequest) -> AppResult<LlmResponse> {
        let url = format!("{}/chat/completions", self.base_url);
        let mut body = json!({
            "model": self.model,
            "messages": build_openai_messages(&req.system_prompt, &req.messages),
            "temperature": 0.35,
        });
        if let Some(max_tok) = req.max_tokens {
            body["max_tokens"] = json!(max_tok);
        }
        if req.json_schema.is_some() {
            body["response_format"] = json!({ "type": "json_object" });
        }

        let mut builder = self
            .client
            .post(&url)
            .bearer_auth(api_key)
            .json(&body);

        if self.vendor == "openrouter" {
            builder = builder
                .header("HTTP-Referer", "https://github.com/joshbroa/Explainee")
                .header("X-Title", "Explainee");
        }

        let resp = builder
            .send()
            .await
            .map_err(|e| AppError::State(format!("HTTP request failed: {e}")))?;

        let status = resp.status();
        let raw: Value = resp
            .json()
            .await
            .map_err(|e| AppError::State(format!("Invalid JSON response: {e}")))?;

        if !status.is_success() {
            return Err(AppError::State(format!(
                "{} API error ({status}): {}",
                self.vendor,
                raw.get("error").unwrap_or(&raw)
            )));
        }

        let text = raw["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let parsed_json = extract_json_payload(&text);

        Ok(LlmResponse {
            text,
            parsed_json,
            provider_id: format!("byok_{}", self.vendor),
            model: Some(self.model.clone()),
            session_id: req.session_id,
        })
    }

    async fn complete_anthropic(&self, api_key: &str, req: LlmRequest) -> AppResult<LlmResponse> {
        let url = format!("{}/messages", self.base_url);
        let mut msgs = Vec::new();
        for m in &req.messages {
            if m.image_paths.is_empty() {
                msgs.push(json!({ "role": m.role, "content": m.content }));
            } else {
                let mut blocks = vec![json!({ "type": "text", "text": m.content })];
                for p in &m.image_paths {
                    if let Some((mime, b64)) = encode_image_data_url(p) {
                        blocks.push(json!({
                            "type": "image",
                            "source": { "type": "base64", "media_type": mime, "data": b64 }
                        }));
                    }
                }
                msgs.push(json!({ "role": m.role, "content": blocks }));
            }
        }

        let body = json!({
            "model": self.model,
            "max_tokens": req.max_tokens.unwrap_or(4096),
            "system": req.system_prompt,
            "messages": msgs,
        });

        let resp = self
            .client
            .post(&url)
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01")
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::State(format!("Anthropic request failed: {e}")))?;

        let status = resp.status();
        let raw: Value = resp
            .json()
            .await
            .map_err(|e| AppError::State(format!("Anthropic JSON parse error: {e}")))?;

        if !status.is_success() {
            return Err(AppError::State(format!("Anthropic error ({status}): {raw}")));
        }

        let text = raw["content"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
        let parsed_json = extract_json_payload(&text);

        Ok(LlmResponse {
            text,
            parsed_json,
            provider_id: "byok_anthropic".into(),
            model: Some(self.model.clone()),
            session_id: req.session_id,
        })
    }

    async fn complete_gemini(&self, api_key: &str, req: LlmRequest) -> AppResult<LlmResponse> {
        let url = format!(
            "{}/models/{}:generateContent?key={}",
            self.base_url, self.model, api_key
        );

        let mut contents = Vec::new();
        for m in &req.messages {
            let role = if m.role == "assistant" { "model" } else { "user" };
            let mut parts = vec![json!({ "text": m.content })];
            for p in &m.image_paths {
                if let Some((mime, b64)) = encode_image_data_url(p) {
                    parts.push(json!({
                        "inlineData": { "mimeType": mime, "data": b64 }
                    }));
                }
            }
            contents.push(json!({ "role": role, "parts": parts }));
        }

        let mut generation_config = json!({ "temperature": 0.35 });
        if req.json_schema.is_some() {
            generation_config["responseMimeType"] = json!("application/json");
        }

        let body = json!({
            "systemInstruction": { "parts": [{ "text": req.system_prompt }] },
            "contents": contents,
            "generationConfig": generation_config,
        });

        let resp = self
            .client
            .post(&url)
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::State(format!("Gemini request failed: {e}")))?;

        let status = resp.status();
        let raw: Value = resp
            .json()
            .await
            .map_err(|e| AppError::State(format!("Gemini JSON parse error: {e}")))?;

        if !status.is_success() {
            return Err(AppError::State(format!("Gemini error ({status}): {raw}")));
        }

        let text = raw["candidates"][0]["content"]["parts"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let parsed_json = extract_json_payload(&text);

        Ok(LlmResponse {
            text,
            parsed_json,
            provider_id: "byok_gemini".into(),
            model: Some(self.model.clone()),
            session_id: req.session_id,
        })
    }
}

#[async_trait]
impl LlmProvider for ByokProvider {
    fn id(&self) -> &str {
        &self.vendor
    }

    async fn complete(&self, req: LlmRequest) -> AppResult<LlmResponse> {
        let api_key = self.require_key()?;
        match self.vendor.as_str() {
            "anthropic" => self.complete_anthropic(&api_key, req).await,
            "gemini" => self.complete_gemini(&api_key, req).await,
            _ => self.complete_openai_compat(&api_key, req).await,
        }
    }

    async fn health_check(&self) -> AppResult<ProviderHealth> {
        let start = Instant::now();
        let Ok(Some(_)) = get_api_key(&self.vendor) else {
            return Ok(ProviderHealth {
                ok: false,
                provider_id: format!("byok_{}", self.vendor),
                latency_ms: 0,
                summary: "API key not stored".into(),
                detail: Some("Save your API key into the OS Keyring to activate this provider.".into()),
            });
        };

        let elapsed = start.elapsed().as_millis() as u64;
        Ok(ProviderHealth {
            ok: true,
            provider_id: format!("byok_{}", self.vendor),
            latency_ms: elapsed,
            summary: format!("Key configured · {}", self.model),
            detail: Some(format!("Endpoint: {}", self.base_url)),
        })
    }
}

// ============================================================================
// TIER 3 — LOCAL HARDWARE MODELS (Ollama, LM Studio, llama.cpp / OpenAI-compat)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelDiscovery {
    pub reachable: bool,
    pub base_url: String,
    pub models: Vec<String>,
    pub error: Option<String>,
}

pub async fn discover_local_models(base_url: &str) -> LocalModelDiscovery {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return LocalModelDiscovery {
            reachable: false,
            base_url: String::new(),
            models: vec![],
            error: Some("Local base URL is empty".into()),
        };
    }

    let models_url = if trimmed.ends_with("/v1") {
        format!("{trimmed}/models")
    } else {
        format!("{trimmed}/v1/models")
    };

    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(4))
        .build()
        .unwrap_or_else(|_| Client::new());

    match client.get(&models_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let parsed = resp.json::<Value>().await.unwrap_or(Value::Null);
            let models: Vec<String> = parsed["data"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| m.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            LocalModelDiscovery {
                reachable: true,
                base_url: trimmed.to_string(),
                models,
                error: None,
            }
        }
        Ok(resp) => LocalModelDiscovery {
            reachable: false,
            base_url: trimmed.to_string(),
            models: vec![],
            error: Some(format!("HTTP {}", resp.status())),
        },
        Err(e) => LocalModelDiscovery {
            reachable: false,
            base_url: trimmed.to_string(),
            models: vec![],
            error: Some(format!("Runtime offline ({e})")),
        },
    }
}

pub struct LocalOpenAiProvider {
    provider_id: String,
    base_url: String,
    model: String,
    client: Client,
}

impl LocalOpenAiProvider {
    pub fn new(provider_id: &str, base_url: &str, model: &str) -> Self {
        let default_url = if provider_id == "local_lm_studio" {
            "http://localhost:1234/v1"
        } else {
            "http://localhost:11434/v1"
        };
        Self {
            provider_id: provider_id.to_string(),
            base_url: if base_url.trim().is_empty() {
                default_url.to_string()
            } else {
                base_url.trim().trim_end_matches('/').to_string()
            },
            model: if model.trim().is_empty() {
                "qwen2.5:14b".to_string()
            } else {
                model.trim().to_string()
            },
            client: Client::new(),
        }
    }
}

#[async_trait]
impl LlmProvider for LocalOpenAiProvider {
    fn id(&self) -> &str {
        &self.provider_id
    }

    async fn complete(&self, req: LlmRequest) -> AppResult<LlmResponse> {
        let url = if self.base_url.ends_with("/v1") {
            format!("{}/chat/completions", self.base_url)
        } else {
            format!("{}/v1/chat/completions", self.base_url)
        };

        let mut body = json!({
            "model": self.model,
            "messages": build_openai_messages(&req.system_prompt, &req.messages),
            "temperature": 0.35,
        });
        if req.json_schema.is_some() {
            body["response_format"] = json!({ "type": "json_object" });
        }

        let resp = self
            .client
            .post(&url)
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::State(format!("Local model endpoint error: {e}")))?;

        let status = resp.status();
        let raw: Value = resp
            .json()
            .await
            .map_err(|e| AppError::State(format!("Local model JSON parse error: {e}")))?;

        if !status.is_success() {
            return Err(AppError::State(format!(
                "Local model error ({status}): {raw}"
            )));
        }

        let text = raw["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let parsed_json = extract_json_payload(&text);

        Ok(LlmResponse {
            text,
            parsed_json,
            provider_id: self.provider_id.clone(),
            model: Some(self.model.clone()),
            session_id: req.session_id,
        })
    }

    async fn health_check(&self) -> AppResult<ProviderHealth> {
        let start = Instant::now();
        let discovery = discover_local_models(&self.base_url).await;
        let elapsed = start.elapsed().as_millis() as u64;
        if discovery.reachable {
            Ok(ProviderHealth {
                ok: true,
                provider_id: self.provider_id.clone(),
                latency_ms: elapsed,
                summary: format!("Running · {} models detected", discovery.models.len()),
                detail: Some(discovery.models.join(", ")),
            })
        } else {
            Ok(ProviderHealth {
                ok: false,
                provider_id: self.provider_id.clone(),
                latency_ms: elapsed,
                summary: "Local runtime offline".into(),
                detail: discovery.error,
            })
        }
    }
}
