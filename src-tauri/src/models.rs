use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AvatarConfig {
    pub skin: String,
    pub face: String,
    pub eyes: String,
    pub hair_style: String,
    pub hair_color: String,
    pub glasses: String,
    pub hat: String,
    pub outfit: String,
    pub desk_pet: String,
    pub backdrop: String,
}

impl Default for AvatarConfig {
    fn default() -> Self {
        Self {
            skin: "light".into(),
            face: "smile".into(),
            eyes: "slate".into(),
            hair_style: "sweep".into(),
            hair_color: "obsidian".into(),
            glasses: "rect".into(),
            hat: "none".into(),
            outfit: "cobaltHoodie".into(),
            desk_pet: "duck".into(),
            backdrop: "iceBlue".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub display_name: String,
    pub avatar_config: AvatarConfig,
    pub xp: i64,
    pub level: i64,
    pub xp_for_next_level: i64,
    pub gems: i64,
    pub streak_count: i64,
    pub last_streak_date: Option<String>,
    pub streak_freezes: i64,
    pub active_boost_multiplier: f64,
    pub active_boost_expires_at: Option<String>,
    pub active_student_agent_id: String,
    pub active_mentor_agent_id: String,
    pub daily_chest_last_claimed_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub ai_tier: String,
    pub ai_provider_id: String,
    pub ai_config_json: String,
    pub mcp_enabled: bool,
    pub tts_provider: String,
    pub tts_voice_id: String,
    pub tts_speed: f64,
    pub stt_provider: String,
    pub sfx_muted: bool,
    pub sfx_volume: i64,
    pub animation_intensity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePreferencesInput {
    pub display_name: Option<String>,
    pub sfx_muted: Option<bool>,
    pub sfx_volume: Option<i64>,
    pub animation_intensity: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCounts {
    pub courses_count: i64,
    pub lessons_count: i64,
    pub concepts_count: i64,
    pub due_reviews_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapState {
    pub profile: UserProfile,
    pub settings: AppSettings,
    pub counts: WorkspaceCounts,
    pub db_path: String,
    pub app_version: String,
}

/// Progressive levelling curve: floor(100 * Level^1.35)
pub fn xp_required_for_next_level(level: i64) -> i64 {
    let clamped = level.max(1) as f64;
    (100.0 * clamped.powf(1.35)).floor() as i64
}
