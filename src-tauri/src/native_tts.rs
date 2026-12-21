use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use loqui_g2p::OovFallback;
use loqui_kokoro::{Blend, Device, Kokoro, KokoroModel, ENGLISH_VOICES, SAMPLE_RATE};
use reqwest::Client;
use tokio::sync::{Mutex, OnceCell};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

const HF_BASE: &str = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main";
const DEFAULT_MODEL_REL: &str = "onnx/model_quantized.onnx";
const FALLBACK_MODEL_REL: &str = "onnx/model.onnx";

/// Native multi-threaded Rust Kokoro-82M Neural TTS engine backed by ONNX Runtime (`ort`)
/// and pure-Rust `loqui-g2p` (GPL-free, zero external C/espeak dependencies).
///
/// Downloads & permanently caches the quantized ONNX model and voice packs under
/// `<app_data_dir>/kokoro_cache/onnx-community/Kokoro-82M-v1.0-ONNX/`.
pub struct NativeKokoroManager {
    repo_root: PathBuf,
    engine: OnceCell<Arc<Kokoro>>,
    download_lock: Mutex<()>,
    client: Client,
}

impl NativeKokoroManager {
    pub fn new(kokoro_cache_dir: PathBuf) -> Self {
        let repo_root = kokoro_cache_dir
            .join("onnx-community")
            .join("Kokoro-82M-v1.0-ONNX");

        let client = Client::builder()
            .user_agent("Explainee-Desktop/0.8 (Native Rust Kokoro-82M)")
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(300))
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            repo_root,
            engine: OnceCell::new(),
            download_lock: Mutex::new(()),
            client,
        }
    }

    pub fn normalize_voice_id(raw: &str) -> String {
        let trimmed = raw.trim();
        let candidate = if trimmed.is_empty() || trimmed == "default" {
            "af_bella"
        } else {
            loqui_kokoro::resolve_alias(trimmed)
        };
        if ENGLISH_VOICES.contains(&candidate) {
            candidate.to_string()
        } else {
            "af_bella".to_string()
        }
    }

    async fn ensure_file_downloaded(&self, rel_path: &str) -> AppResult<PathBuf> {
        let dest = self.repo_root.join(rel_path);
        if let Ok(meta) = tokio::fs::metadata(&dest).await {
            if meta.is_file() && meta.len() > 0 {
                return Ok(dest);
            }
        }

        // Serialize downloads so parallel prewarm calls never download the same file twice
        let _guard = self.download_lock.lock().await;
        if let Ok(meta) = tokio::fs::metadata(&dest).await {
            if meta.is_file() && meta.len() > 0 {
                return Ok(dest);
            }
        }

        let url = format!("{HF_BASE}/{rel_path}");
        let resp = self
            .client
            .get(&url)
            .send()
            .await
            .map_err(|e| AppError::State(format!("Failed to download Kokoro asset ({rel_path}): {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::State(format!(
                "HuggingFace returned HTTP {} downloading Kokoro asset ({rel_path})",
                resp.status()
            )));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| AppError::State(format!("Interrupted downloading Kokoro asset ({rel_path}): {e}")))?;

        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let tmp = dest.with_extension(format!("part.{}", Uuid::new_v4().simple()));
        tokio::fs::write(&tmp, &bytes).await?;
        tokio::fs::rename(&tmp, &dest).await?;
        Ok(dest)
    }

    async fn resolve_model_path(&self) -> AppResult<PathBuf> {
        // Prefer already-cached quantized model (86 MB, fastest on CPU), then full fp32 model if present
        let quant_path = self.repo_root.join(DEFAULT_MODEL_REL);
        if let Ok(meta) = tokio::fs::metadata(&quant_path).await {
            if meta.is_file() && meta.len() > 1_000_000 {
                return Ok(quant_path);
            }
        }
        let fp32_path = self.repo_root.join(FALLBACK_MODEL_REL);
        if let Ok(meta) = tokio::fs::metadata(&fp32_path).await {
            if meta.is_file() && meta.len() > 1_000_000 {
                return Ok(fp32_path);
            }
        }
        // Download quantized q8 ONNX model (~86 MB) once to disk
        self.ensure_file_downloaded(DEFAULT_MODEL_REL).await
    }

    async fn ensure_voice_pack(&self, voice_id: &str) -> AppResult<PathBuf> {
        let rel = format!("voices/{voice_id}.bin");
        self.ensure_file_downloaded(&rel).await
    }

    async fn ensure_engine(&self) -> AppResult<Arc<Kokoro>> {
        let engine = self
            .engine
            .get_or_try_init(|| async {
                let model_path = self.resolve_model_path().await?;
                let voices_dir = self.repo_root.join("voices");
                tokio::fs::create_dir_all(&voices_dir).await?;

                // Load ONNX Runtime session off the Tokio async runtime thread pool
                let loaded = tokio::task::spawn_blocking(move || -> AppResult<Kokoro> {
                    let model = KokoroModel::load(&model_path, Device::Cpu, None)
                        .map_err(|e| AppError::State(format!("Failed to load native Kokoro ONNX model: {e}")))?;
                    Ok(Kokoro::new(model, voices_dir, OovFallback::Neural))
                })
                .await
                .map_err(|e| AppError::State(format!("Kokoro init task panicked: {e}")))??;

                Ok::<Arc<Kokoro>, AppError>(Arc::new(loaded))
            })
            .await?;

        Ok(Arc::clone(engine))
    }

    /// Eagerly downloads (if needed) and loads the ONNX model + default voice pack into RAM.
    pub async fn warm_up(&self, voice_id: &str) -> AppResult<String> {
        let safe_voice = Self::normalize_voice_id(voice_id);
        let _ = self.ensure_voice_pack(&safe_voice).await?;
        let _ = self.ensure_engine().await?;
        Ok(format!("Native Rust Kokoro-82M ready ({safe_voice})"))
    }

    /// Synthesizes `text` into a clean 16-bit 24 kHz mono WAV buffer using native
    /// multi-threaded Rust ONNX Runtime (automatically chunked, silence-trimmed, and normalized).
    pub async fn synthesize_wav(
        &self,
        text: &str,
        voice_id: &str,
        speed: f32,
    ) -> AppResult<Vec<u8>> {
        let clean = text.trim().to_string();
        if clean.is_empty() {
            return Err(AppError::Validation("TTS input text cannot be empty".into()));
        }

        let safe_voice = Self::normalize_voice_id(voice_id);
        let clamped_speed = speed.clamp(0.5, 2.5);

        self.ensure_voice_pack(&safe_voice).await?;
        let engine = self.ensure_engine().await?;

        let samples = tokio::task::spawn_blocking(move || -> AppResult<Vec<f32>> {
            let blend: Blend = safe_voice
                .parse()
                .map_err(|e| AppError::Validation(format!("Invalid Kokoro voice '{safe_voice}': {e}")))?;
            engine
                .speak(&clean, &blend, clamped_speed)
                .map_err(|e| AppError::State(format!("Native Kokoro synthesis failed: {e}")))
        })
        .await
        .map_err(|e| AppError::State(format!("Kokoro synthesis task failed: {e}")))??;

        Ok(encode_pcm_f32_to_wav(&samples, SAMPLE_RATE))
    }

    #[allow(dead_code)]
    pub fn repo_root(&self) -> &Path {
        &self.repo_root
    }
}

/// Encodes normalized mono f32 samples (-1.0..=1.0) into a standard 16-bit PCM WAV byte buffer.
pub fn encode_pcm_f32_to_wav(samples: &[f32], sample_rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36u32.saturating_add(data_len)).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // Mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // Byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // Block align
    out.extend_from_slice(&16u16.to_le_bytes()); // Bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for &s in samples {
        let clamped = (s.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        out.extend_from_slice(&clamped.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_valid_24khz_mono_wav_header_and_normalizes_voices() {
        let wav = encode_pcm_f32_to_wav(&[0.0, 0.5, -0.5, 1.0], SAMPLE_RATE);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + 8);
        assert_eq!(NativeKokoroManager::normalize_voice_id("default"), "af_bella");
        assert_eq!(NativeKokoroManager::normalize_voice_id("bf_emma"), "bf_emma");
        assert_eq!(NativeKokoroManager::normalize_voice_id("unknown_voice"), "af_bella");
    }

    #[tokio::test]
    #[ignore = "Live network/ONNX synthesis smoke test (run manually with --ignored)"]
    async fn live_native_kokoro_synthesizes_real_multi_sentence_wav() {
        let base = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
            .join("org.explainee.desktop")
            .join("kokoro_cache");
        let mgr = NativeKokoroManager::new(base);
        let started = std::time::Instant::now();
        let wav = mgr
            .synthesize_wav(
                "Welcome to Explainee. Native Rust Kokoro runs smoothly with zero sentence pauses.",
                "af_bella",
                1.0,
            )
            .await
            .expect("Native Rust Kokoro synthesis should succeed");
        let elapsed = started.elapsed();
        let sample_count = (wav.len().saturating_sub(44)) / 2;
        let audio_secs = sample_count as f32 / SAMPLE_RATE as f32;
        println!(
            "Synthesized {audio_secs:.2}s of 24kHz WAV ({} bytes) in {:.2}s",
            wav.len(),
            elapsed.as_secs_f32()
        );
        assert_eq!(&wav[0..4], b"RIFF");
        assert!(audio_secs > 2.0, "Expected >2s of spoken audio, got {audio_secs:.2}s");
    }
}
