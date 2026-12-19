use crate::error::{AppError, AppResult};

const KEYRING_SERVICE: &str = "org.explainee.desktop";

pub const SUPPORTED_SECRET_SLOTS: &[&str] = &[
    "openai",
    "anthropic",
    "gemini",
    "openrouter",
    "custom_openai",
    "tts_openai",
    "stt_openai",
];

fn validate_slot(slot: &str) -> AppResult<&str> {
    if SUPPORTED_SECRET_SLOTS.contains(&slot) {
        Ok(slot)
    } else {
        Err(AppError::Validation(format!(
            "Unsupported API key slot '{slot}'"
        )))
    }
}

pub fn set_api_key(slot: &str, secret: &str) -> AppResult<()> {
    let slot = validate_slot(slot)?;
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return delete_api_key(slot);
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, slot)
        .map_err(|e| AppError::State(format!("OS keyring init error: {e}")))?;
    entry
        .set_password(trimmed)
        .map_err(|e| AppError::State(format!("OS keyring store error: {e}")))?;
    Ok(())
}

pub fn get_api_key(slot: &str) -> AppResult<Option<String>> {
    let slot = validate_slot(slot)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, slot)
        .map_err(|e| AppError::State(format!("OS keyring init error: {e}")))?;
    match entry.get_password() {
        Ok(val) if !val.trim().is_empty() => Ok(Some(val)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::State(format!("OS keyring read error: {e}"))),
    }
}

pub fn delete_api_key(slot: &str) -> AppResult<()> {
    let slot = validate_slot(slot)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, slot)
        .map_err(|e| AppError::State(format!("OS keyring init error: {e}")))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::State(format!("OS keyring delete error: {e}"))),
    }
}

pub fn mask_secret(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let prefix: String = chars.iter().take(6).collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}••••••••{suffix}")
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeySlotStatus {
    pub slot: String,
    pub configured: bool,
    pub masked_preview: Option<String>,
}

pub fn list_key_statuses() -> Vec<KeySlotStatus> {
    SUPPORTED_SECRET_SLOTS
        .iter()
        .map(|slot| match get_api_key(slot) {
            Ok(Some(secret)) => KeySlotStatus {
                slot: (*slot).to_string(),
                configured: true,
                masked_preview: Some(mask_secret(&secret)),
            },
            _ => KeySlotStatus {
                slot: (*slot).to_string(),
                configured: false,
                masked_preview: None,
            },
        })
        .collect()
}
