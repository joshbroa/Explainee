use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::Path;

use base64::Engine;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::ai::secrets::get_api_key;
use crate::ai::AiProviderConfig;
use crate::error::{AppError, AppResult};
use crate::native_tts::NativeKokoroManager;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthesizeTtsInput {
    pub text: String,
    pub voice_id: Option<String>,
    pub speed: Option<f64>,
    pub provider: Option<String>, // "web_speech" | "local_kokoro" | "openai_tts"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthesizeTtsResult {
    pub use_web_speech: bool,
    pub audio_base64: Option<String>,
    pub mime_type: String,
    pub cached_relative_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeSttInput {
    pub audio_base64: String,
    pub mime_type: String,
    pub provider: Option<String>, // "web_speech" | "local_whisper" | "openai_stt"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeSttResult {
    pub transcript: String,
    pub provider: String,
}

fn cache_key(provider: &str, voice: &str, speed: f64, text: &str) -> String {
    let mut hasher = DefaultHasher::new();
    provider.hash(&mut hasher);
    voice.hash(&mut hasher);
    ((speed * 100.0).round() as i64).hash(&mut hasher);
    text.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

pub async fn synthesize_tts(
    app_data_dir: &Path,
    native_kokoro: &NativeKokoroManager,
    cfg: &AiProviderConfig,
    default_provider: &str,
    default_voice: &str,
    default_speed: f64,
    input: SynthesizeTtsInput,
) -> AppResult<SynthesizeTtsResult> {
    let provider = input.provider.as_deref().unwrap_or(default_provider);
    if provider == "web_speech" {
        return Ok(SynthesizeTtsResult {
            use_web_speech: true,
            audio_base64: None,
            mime_type: "audio/wav".into(),
            cached_relative_path: None,
        });
    }

    let voice = input.voice_id.as_deref().unwrap_or(default_voice);
    let speed = input.speed.unwrap_or(default_speed).clamp(0.75, 2.0);

    // 1) Native Rust Built-In Kokoro-82M Neural TTS (Multi-threaded ONNX Runtime + Pure-Rust G2P)
    if provider == "builtin_kokoro" {
        let safe_voice = NativeKokoroManager::normalize_voice_id(voice);
        let key = cache_key("builtin_kokoro_rust_v1", &safe_voice, speed, &input.text);
        let rel_path = format!("audio_cache/{key}.wav");
        let full_path = app_data_dir.join(&rel_path);

        if full_path.exists() {
            if let Ok(bytes) = tokio::fs::read(&full_path).await {
                if !bytes.is_empty() {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                    return Ok(SynthesizeTtsResult {
                        use_web_speech: false,
                        audio_base64: Some(b64),
                        mime_type: "audio/wav".into(),
                        cached_relative_path: Some(rel_path),
                    });
                }
            }
        }

        let wav_bytes = native_kokoro
            .synthesize_wav(&input.text, &safe_voice, speed as f32)
            .await?;

        if let Some(parent) = full_path.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
        let _ = tokio::fs::write(&full_path, &wav_bytes).await;

        let b64 = base64::engine::general_purpose::STANDARD.encode(&wav_bytes);
        return Ok(SynthesizeTtsResult {
            use_web_speech: false,
            audio_base64: Some(b64),
            mime_type: "audio/wav".into(),
            cached_relative_path: Some(rel_path),
        });
    }

    let key = cache_key(provider, voice, speed, &input.text);
    let rel_path = format!("audio_cache/{key}.mp3");
    let full_path = app_data_dir.join(&rel_path);

    if full_path.exists() {
        let bytes = tokio::fs::read(&full_path).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok(SynthesizeTtsResult {
            use_web_speech: false,
            audio_base64: Some(b64),
            mime_type: "audio/mpeg".into(),
            cached_relative_path: Some(rel_path),
        });
    }

    let client = Client::new();
    let (url, bearer, model) = if provider == "openai_tts" {
        let api_key = get_api_key("tts_openai")?
            .or(get_api_key("openai")?)
            .ok_or_else(|| {
                AppError::Validation(
                    "OpenAI TTS requires an API key saved in OS Keyring (openai or tts_openai)."
                        .into(),
                )
            })?;
        (
            "https://api.openai.com/v1/audio/speech".to_string(),
            Some(api_key),
            "gpt-4o-mini-tts".to_string(),
        )
    } else {
        // Local Kokoro-82M / Piper OpenAI-compatible sidecar
        let url = if cfg.local_tts_url.trim().is_empty() {
            "http://127.0.0.1:8880/v1/audio/speech".to_string()
        } else {
            cfg.local_tts_url.trim().to_string()
        };
        (url, None, "kokoro".to_string())
    };

    let mut req = client.post(&url).json(&json!({
        "model": model,
        "input": input.text,
        "voice": if voice == "default" { "af_bella" } else { voice },
        "speed": speed,
        "response_format": "mp3"
    }));
    if let Some(token) = bearer {
        req = req.bearer_auth(token);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| AppError::State(format!("TTS endpoint unreachable ({url}): {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::State(format!("TTS server error ({status}): {body}")));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::State(format!("Failed reading TTS audio stream: {e}")))?;

    if let Some(parent) = full_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    let _ = tokio::fs::write(&full_path, &bytes).await;

    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(SynthesizeTtsResult {
        use_web_speech: false,
        audio_base64: Some(b64),
        mime_type: "audio/mpeg".into(),
        cached_relative_path: Some(rel_path),
    })
}

pub async fn transcribe_stt(
    cfg: &AiProviderConfig,
    default_provider: &str,
    input: TranscribeSttInput,
) -> AppResult<TranscribeSttResult> {
    let provider = input.provider.as_deref().unwrap_or(default_provider);
    if provider == "web_speech" {
        return Err(AppError::Validation(
            "Web Speech Recognition runs directly in the browser/webview engine.".into(),
        ));
    }

    let audio_bytes = base64::engine::general_purpose::STANDARD
        .decode(input.audio_base64.trim())
        .map_err(|e| AppError::Validation(format!("Invalid base64 audio payload: {e}")))?;

    let (url, bearer, model) = if provider == "openai_stt" {
        let api_key = get_api_key("stt_openai")?
            .or(get_api_key("openai")?)
            .ok_or_else(|| {
                AppError::Validation(
                    "OpenAI STT requires an API key saved in OS Keyring.".into(),
                )
            })?;
        (
            "https://api.openai.com/v1/audio/transcriptions".to_string(),
            Some(api_key),
            "whisper-1".to_string(),
        )
    } else {
        let url = if cfg.local_stt_url.trim().is_empty() {
            "http://127.0.0.1:8080/v1/audio/transcriptions".to_string()
        } else {
            cfg.local_stt_url.trim().to_string()
        };
        (url, None, "whisper-1".to_string())
    };

    let part = reqwest::multipart::Part::bytes(audio_bytes)
        .file_name("mentor_voice.webm")
        .mime_str(&input.mime_type)
        .map_err(|e| AppError::Validation(format!("Invalid audio mime type: {e}")))?;

    let form = reqwest::multipart::Form::new()
        .part("file", part)
        .text("model", model);

    let client = Client::new();
    let mut req = client.post(&url).multipart(form);
    if let Some(token) = bearer {
        req = req.bearer_auth(token);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| AppError::State(format!("STT endpoint unreachable ({url}): {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::State(format!("STT server error ({status}): {body}")));
    }

    let parsed: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| AppError::State(format!("STT JSON parse error: {e}")))?;

    let transcript = parsed["text"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();

    Ok(TranscribeSttResult {
        transcript,
        provider: provider.to_string(),
    })
}
