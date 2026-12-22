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
pub struct UpdateAiVoiceSettingsInput {
    pub ai_tier: Option<String>,
    pub ai_provider_id: Option<String>,
    pub ai_config_json: Option<String>,
    pub mcp_enabled: Option<bool>,
    pub tts_provider: Option<String>,
    pub tts_voice_id: Option<String>,
    pub tts_speed: Option<f64>,
    pub stt_provider: Option<String>,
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

// ============================================================================
// MILESTONE 2 — COURSES, TOPICS, LESSONS, CONCEPTS & CONTEXT VAULT
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseSummary {
    pub id: String,
    pub title: String,
    pub description: String,
    pub accent_color: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub sort_order: i64,
    pub topics_count: i64,
    pub lessons_count: i64,
    pub completed_lessons_count: i64,
    pub concepts_count: i64,
    pub assets_count: i64,
    pub due_count: i64,
    pub next_lesson_title: Option<String>,
    pub next_lesson_minutes: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopicRecord {
    pub id: String,
    pub course_id: String,
    pub title: String,
    pub description: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonRecord {
    pub id: String,
    pub course_id: String,
    pub topic_id: Option<String>,
    pub title: String,
    pub description: String,
    pub estimated_minutes: i64,
    pub status: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub sort_order: i64,
    pub concept_count: i64,
    pub lesson_asset_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConceptRecord {
    pub id: String,
    pub lesson_id: String,
    pub title: String,
    pub sort_order: i64,
    pub teaching_goal: String,
    pub slide_deck_json: String,
    pub student_prompt_context: String,
    pub mentor_prompt_context: String,
    pub question_bank_json: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContextPageExcerpt {
    pub page_number: i64,
    pub label: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextAssetRecord {
    pub id: String,
    pub course_id: String,
    pub lesson_id: Option<String>,
    pub original_filename: String,
    pub relative_path: String,
    pub mime_type: String,
    pub file_size_bytes: i64,
    pub page_count: Option<i64>,
    pub asset_kind: String,
    pub excerpt_preview: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextAssetPreview {
    pub asset: ContextAssetRecord,
    pub pages: Vec<ContextPageExcerpt>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseDetail {
    pub course: CourseSummary,
    pub topics: Vec<TopicRecord>,
    pub lessons: Vec<LessonRecord>,
    pub assets: Vec<ContextAssetRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCourseInput {
    pub title: String,
    pub description: Option<String>,
    pub accent_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCourseInput {
    pub id: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub accent_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTopicInput {
    pub course_id: String,
    pub title: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTopicInput {
    pub id: String,
    pub title: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateLessonInput {
    pub course_id: String,
    pub topic_id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub estimated_minutes: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLessonInput {
    pub id: String,
    pub topic_id: Option<Option<String>>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub estimated_minutes: Option<i64>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReorderLessonsInput {
    pub course_id: String,
    pub lesson_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateConceptInput {
    pub lesson_id: String,
    pub title: String,
    pub teaching_goal: Option<String>,
    pub slide_deck_json: Option<String>,
    pub student_prompt_context: Option<String>,
    pub mentor_prompt_context: Option<String>,
    pub question_bank_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateConceptInput {
    pub id: String,
    pub title: Option<String>,
    pub teaching_goal: Option<String>,
    pub slide_deck_json: Option<String>,
    pub student_prompt_context: Option<String>,
    pub mentor_prompt_context: Option<String>,
    pub question_bank_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddContextAssetBytesInput {
    pub course_id: String,
    pub lesson_id: Option<String>,
    pub filename: String,
    pub bytes: Vec<u8>,
    pub asset_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddContextAssetPathInput {
    pub course_id: String,
    pub lesson_id: Option<String>,
    pub file_path: String,
    pub asset_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateContextAssetKindInput {
    pub id: String,
    pub asset_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportArchiveResult {
    pub export_kind: String,
    pub course_id: String,
    pub course_title: String,
    pub topics_imported: i64,
    pub lessons_imported: i64,
    pub concepts_imported: i64,
    pub assets_imported: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalMcpConfigRecord {
    pub enabled: bool,
    pub port: u16,
    pub bearer_token: String,
    pub require_auth: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalSearchHit {
    pub kind: String, // "course" | "topic" | "lesson" | "concept" | "asset"
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub course_id: String,
    pub course_title: String,
    pub lesson_id: Option<String>,
    pub tags: Vec<String>,
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultBackupResult {
    pub exported_path: String,
    pub size_bytes: u64,
    pub courses_count: i64,
    pub lessons_count: i64,
    pub concepts_count: i64,
    pub assets_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultRestoreResult {
    pub restored_courses: i64,
    pub restored_lessons: i64,
    pub restored_concepts: i64,
    pub restored_assets: i64,
    pub bootstrap: BootstrapState,
}

/// Progressive levelling curve: floor(100 * Level^1.35)
pub fn xp_required_for_next_level(level: i64) -> i64 {
    let clamped = level.max(1) as f64;
    (100.0 * clamped.powf(1.35)).floor() as i64
}
