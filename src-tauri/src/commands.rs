use std::path::Path;
use std::sync::Arc;
use tauri::State;

use crate::ai::cli_bridge::detect_cli_tools;
use crate::ai::http_providers::{discover_local_models, LocalModelDiscovery};
use crate::ai::lesson_builder::{
    run_autonomous_lesson_builder, GenerateLessonInput, GeneratedLessonResult,
};
use crate::ai::kokoro_proxy::KokoroProxyManager;
use crate::ai::mcp_server::{EmbeddedMcpManager, McpServerStatus};
use crate::ai::secrets::{delete_api_key, list_key_statuses, set_api_key, KeySlotStatus};
use crate::ai::{resolve_provider, AiProviderConfig, CliToolStatus, ProviderHealth};
use crate::archive;
use crate::consolidation::{
    self, ConsolidationQueueView, ConsolidationSessionView, SendConsolidationMentorMessageInput,
    StartConsolidationInput, SubmitConsolidationAnswerInput, SyncConsolidationTimerInput,
    WeakSpotsReport,
};
use crate::db::Database;
use crate::error::AppResult;
use crate::external_mcp::desktop_clients::{
    install_desktop_app_mcp, list_desktop_app_integrations, uninstall_desktop_app_mcp,
};
use crate::external_mcp::http_server::ExternalMcpManager;
use crate::external_mcp::{
    DesktopAppActionResult, DesktopAppIntegration, ExternalMcpStatus, UpdateExternalMcpConfigInput,
};
use crate::lesson_engine::{
    self, LessonSessionView, SendMentorMessageInput, SubmitTeachingReplyInput,
    SyncConceptTimerInput,
};
use crate::models::{
    AddContextAssetBytesInput, AddContextAssetPathInput, BootstrapState, ConceptRecord,
    ContextAssetPreview, ContextAssetRecord, CourseDetail, CourseSummary, CreateConceptInput,
    CreateCourseInput, CreateLessonInput, CreateTopicInput, GlobalSearchHit, ImportArchiveResult,
    LessonRecord, ReorderLessonsInput, TopicRecord, UpdateAiVoiceSettingsInput, UpdateConceptInput,
    UpdateContextAssetKindInput, UpdateCourseInput, UpdateLessonInput, UpdatePreferencesInput,
    UpdateTopicInput, VaultBackupResult, VaultRestoreResult,
};
use crate::native_tts::NativeKokoroManager;
use crate::practice::{
    self, PracticePaperReviewView, PracticePaperSessionView, PracticePoolFilter,
    PracticePoolSummary, StartPracticePaperInput, SubmitPracticePaperInput,
};
use crate::voice::{
    synthesize_tts, transcribe_stt, SynthesizeTtsInput, SynthesizeTtsResult, TranscribeSttInput,
    TranscribeSttResult,
};

#[tauri::command]
pub fn get_bootstrap_state(db: State<'_, Arc<Database>>) -> AppResult<BootstrapState> {
    db.get_bootstrap_state()
}

#[tauri::command]
pub fn update_user_preferences(
    db: State<'_, Arc<Database>>,
    input: UpdatePreferencesInput,
) -> AppResult<BootstrapState> {
    db.update_preferences(input)
}

#[tauri::command]
pub async fn update_ai_voice_settings(
    db: State<'_, Arc<Database>>,
    mcp: State<'_, EmbeddedMcpManager>,
    input: UpdateAiVoiceSettingsInput,
) -> AppResult<BootstrapState> {
    let mcp_toggle = input.mcp_enabled;
    let state = db.update_ai_voice_settings(input)?;
    if let Some(enabled) = mcp_toggle {
        if enabled {
            let _ = mcp.ensure_started().await;
        } else {
            mcp.stop().await;
        }
    }
    Ok(state)
}

// --- AI Providers, Keyring, Local Discovery & Embedded MCP ---

#[tauri::command]
pub async fn detect_cli_providers(db: State<'_, Arc<Database>>) -> AppResult<Vec<CliToolStatus>> {
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    Ok(detect_cli_tools(&cfg).await)
}

#[tauri::command]
pub async fn test_ai_provider_connection(
    db: State<'_, Arc<Database>>,
    provider_id: Option<String>,
) -> AppResult<ProviderHealth> {
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let target = provider_id.unwrap_or(bootstrap.settings.ai_provider_id);
    let provider = resolve_provider(&target, &cfg);
    provider.health_check().await
}

#[tauri::command]
pub async fn discover_local_runtime_models(base_url: String) -> AppResult<LocalModelDiscovery> {
    Ok(discover_local_models(&base_url).await)
}

#[tauri::command]
pub fn list_api_key_statuses() -> AppResult<Vec<KeySlotStatus>> {
    Ok(list_key_statuses())
}

#[tauri::command]
pub fn save_api_key_secret(slot: String, secret: String) -> AppResult<Vec<KeySlotStatus>> {
    set_api_key(&slot, &secret)?;
    Ok(list_key_statuses())
}

#[tauri::command]
pub fn remove_api_key_secret(slot: String) -> AppResult<Vec<KeySlotStatus>> {
    delete_api_key(&slot)?;
    Ok(list_key_statuses())
}

#[tauri::command]
pub async fn get_mcp_server_status(
    mcp: State<'_, EmbeddedMcpManager>,
) -> AppResult<McpServerStatus> {
    Ok(mcp.status().await)
}

#[tauri::command]
pub async fn toggle_mcp_server(
    db: State<'_, Arc<Database>>,
    mcp: State<'_, EmbeddedMcpManager>,
    enabled: bool,
) -> AppResult<McpServerStatus> {
    db.update_ai_voice_settings(UpdateAiVoiceSettingsInput {
        ai_tier: None,
        ai_provider_id: None,
        ai_config_json: None,
        mcp_enabled: Some(enabled),
        tts_provider: None,
        tts_voice_id: None,
        tts_speed: None,
        stt_provider: None,
    })?;
    if enabled {
        mcp.ensure_started().await?;
    } else {
        mcp.stop().await;
    }
    Ok(mcp.status().await)
}

// --- Autonomous Lesson Builder ---

#[tauri::command]
pub async fn generate_lesson_autonomously(
    db: State<'_, Arc<Database>>,
    mcp: State<'_, EmbeddedMcpManager>,
    input: GenerateLessonInput,
) -> AppResult<GeneratedLessonResult> {
    run_autonomous_lesson_builder(&db, &mcp, input).await
}

// --- Voice (TTS & STT) ---

#[tauri::command]
pub async fn synthesize_tts_audio(
    db: State<'_, Arc<Database>>,
    native_kokoro: State<'_, Arc<NativeKokoroManager>>,
    input: SynthesizeTtsInput,
) -> AppResult<SynthesizeTtsResult> {
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    synthesize_tts(
        db.app_data_dir(),
        &native_kokoro,
        &cfg,
        &bootstrap.settings.tts_provider,
        &bootstrap.settings.tts_voice_id,
        bootstrap.settings.tts_speed,
        input,
    )
    .await
}

#[tauri::command]
pub async fn warm_up_native_tts(
    db: State<'_, Arc<Database>>,
    native_kokoro: State<'_, Arc<NativeKokoroManager>>,
) -> AppResult<String> {
    let bootstrap = db.get_bootstrap_state()?;
    native_kokoro.warm_up(&bootstrap.settings.tts_voice_id).await
}

#[tauri::command]
pub async fn transcribe_stt_audio(
    db: State<'_, Arc<Database>>,
    input: TranscribeSttInput,
) -> AppResult<TranscribeSttResult> {
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    transcribe_stt(&cfg, &bootstrap.settings.stt_provider, input).await
}

#[tauri::command]
pub async fn ensure_kokoro_proxy(
    proxy: State<'_, KokoroProxyManager>,
) -> AppResult<String> {
    proxy.ensure_started().await
}

// --- Interleaved Lesson Engine & Dual-Agent Teaching Arena ---

#[tauri::command]
pub fn start_or_resume_lesson_session(
    db: State<'_, Arc<Database>>,
    lesson_id: String,
    preferred_mode: Option<String>,
) -> AppResult<LessonSessionView> {
    lesson_engine::start_or_resume_lesson_session(&db, &lesson_id, preferred_mode.as_deref())
}

#[tauri::command]
pub fn cancel_lesson_session(
    db: State<'_, Arc<Database>>,
    lesson_id: String,
) -> AppResult<LessonRecord> {
    lesson_engine::cancel_lesson_session(&db, &lesson_id)
}

#[tauri::command]
pub fn sync_concept_timer(
    db: State<'_, Arc<Database>>,
    input: SyncConceptTimerInput,
) -> AppResult<()> {
    lesson_engine::sync_concept_timer(&db, input)
}

#[tauri::command]
pub fn advance_lesson_step(
    db: State<'_, Arc<Database>>,
    session_id: String,
    target_step_index: Option<usize>,
) -> AppResult<LessonSessionView> {
    lesson_engine::advance_lesson_step(&db, &session_id, target_step_index)
}

#[tauri::command]
pub async fn submit_teaching_reply(
    db: State<'_, Arc<Database>>,
    input: SubmitTeachingReplyInput,
) -> AppResult<LessonSessionView> {
    lesson_engine::submit_teaching_reply(&db, input).await
}

#[tauri::command]
pub async fn send_mentor_message(
    db: State<'_, Arc<Database>>,
    input: SendMentorMessageInput,
) -> AppResult<LessonSessionView> {
    lesson_engine::send_mentor_message(&db, input).await
}

// --- Consolidation (FSRS Spaced Repetition & Active Recall Arena) ---

#[tauri::command]
pub fn get_consolidation_queue(
    db: State<'_, Arc<Database>>,
) -> AppResult<ConsolidationQueueView> {
    consolidation::get_consolidation_queue(&db)
}

#[tauri::command]
pub async fn start_consolidation_session(
    db: State<'_, Arc<Database>>,
    input: StartConsolidationInput,
) -> AppResult<ConsolidationSessionView> {
    consolidation::start_consolidation_session(&db, input).await
}

#[tauri::command]
pub async fn submit_consolidation_answer(
    db: State<'_, Arc<Database>>,
    input: SubmitConsolidationAnswerInput,
) -> AppResult<ConsolidationSessionView> {
    consolidation::submit_consolidation_answer(&db, input).await
}

#[tauri::command]
pub async fn send_consolidation_mentor_message(
    db: State<'_, Arc<Database>>,
    input: SendConsolidationMentorMessageInput,
) -> AppResult<ConsolidationSessionView> {
    consolidation::send_consolidation_mentor_message(&db, input).await
}

#[tauri::command]
pub fn advance_consolidation_item(
    db: State<'_, Arc<Database>>,
    session_id: String,
) -> AppResult<ConsolidationSessionView> {
    consolidation::advance_consolidation_item(&db, &session_id)
}

#[tauri::command]
pub fn sync_consolidation_timer(
    db: State<'_, Arc<Database>>,
    input: SyncConsolidationTimerInput,
) -> AppResult<()> {
    consolidation::sync_consolidation_timer(&db, input)
}

#[tauri::command]
pub fn cancel_consolidation_session(
    db: State<'_, Arc<Database>>,
    session_id: String,
) -> AppResult<()> {
    consolidation::cancel_consolidation_session(&db, &session_id)
}

// --- Courses ---

#[tauri::command]
pub fn list_courses(db: State<'_, Arc<Database>>) -> AppResult<Vec<CourseSummary>> {
    db.list_courses()
}

#[tauri::command]
pub fn get_course_detail(
    db: State<'_, Arc<Database>>,
    course_id: String,
) -> AppResult<CourseDetail> {
    db.get_course_detail(&course_id)
}

#[tauri::command]
pub fn create_course(
    db: State<'_, Arc<Database>>,
    input: CreateCourseInput,
) -> AppResult<CourseSummary> {
    db.create_course(input)
}

#[tauri::command]
pub fn update_course(
    db: State<'_, Arc<Database>>,
    input: UpdateCourseInput,
) -> AppResult<CourseSummary> {
    db.update_course(input)
}

#[tauri::command]
pub fn delete_course(db: State<'_, Arc<Database>>, course_id: String) -> AppResult<()> {
    db.delete_course(&course_id)
}

// --- Topics ---

#[tauri::command]
pub fn create_topic(
    db: State<'_, Arc<Database>>,
    input: CreateTopicInput,
) -> AppResult<TopicRecord> {
    db.create_topic(input)
}

#[tauri::command]
pub fn update_topic(
    db: State<'_, Arc<Database>>,
    input: UpdateTopicInput,
) -> AppResult<TopicRecord> {
    db.update_topic(input)
}

#[tauri::command]
pub fn delete_topic(db: State<'_, Arc<Database>>, topic_id: String) -> AppResult<()> {
    db.delete_topic(&topic_id)
}

// --- Lessons ---

#[tauri::command]
pub fn create_lesson(
    db: State<'_, Arc<Database>>,
    input: CreateLessonInput,
) -> AppResult<LessonRecord> {
    db.create_lesson(input)
}

#[tauri::command]
pub fn update_lesson(
    db: State<'_, Arc<Database>>,
    input: UpdateLessonInput,
) -> AppResult<LessonRecord> {
    db.update_lesson(input)
}

#[tauri::command]
pub fn delete_lesson(db: State<'_, Arc<Database>>, lesson_id: String) -> AppResult<()> {
    db.delete_lesson(&lesson_id)
}

#[tauri::command]
pub fn reorder_lessons(
    db: State<'_, Arc<Database>>,
    input: ReorderLessonsInput,
) -> AppResult<Vec<LessonRecord>> {
    db.reorder_lessons(input)
}

// --- Concepts ---

#[tauri::command]
pub fn list_concepts(
    db: State<'_, Arc<Database>>,
    lesson_id: String,
) -> AppResult<Vec<ConceptRecord>> {
    db.list_concepts(&lesson_id)
}

#[tauri::command]
pub fn create_concept(
    db: State<'_, Arc<Database>>,
    input: CreateConceptInput,
) -> AppResult<ConceptRecord> {
    db.create_concept(input)
}

#[tauri::command]
pub fn update_concept(
    db: State<'_, Arc<Database>>,
    input: UpdateConceptInput,
) -> AppResult<ConceptRecord> {
    db.update_concept(input)
}

#[tauri::command]
pub fn delete_concept(db: State<'_, Arc<Database>>, concept_id: String) -> AppResult<()> {
    db.delete_concept(&concept_id)
}

// --- Context Vault ---

#[tauri::command]
pub fn add_context_asset_path(
    db: State<'_, Arc<Database>>,
    input: AddContextAssetPathInput,
) -> AppResult<ContextAssetRecord> {
    db.add_context_asset_path(input)
}

#[tauri::command]
pub fn add_context_asset_bytes(
    db: State<'_, Arc<Database>>,
    input: AddContextAssetBytesInput,
) -> AppResult<ContextAssetRecord> {
    db.add_context_asset_bytes(input)
}

#[tauri::command]
pub fn list_context_assets(
    db: State<'_, Arc<Database>>,
    course_id: String,
    lesson_id: Option<String>,
    include_course_level: Option<bool>,
) -> AppResult<Vec<ContextAssetRecord>> {
    db.list_context_assets(
        &course_id,
        lesson_id.as_deref(),
        include_course_level.unwrap_or(true),
    )
}

#[tauri::command]
pub fn get_context_asset_preview(
    db: State<'_, Arc<Database>>,
    asset_id: String,
) -> AppResult<ContextAssetPreview> {
    db.get_context_asset_preview(&asset_id)
}

#[tauri::command]
pub fn update_context_asset_kind(
    db: State<'_, Arc<Database>>,
    input: UpdateContextAssetKindInput,
) -> AppResult<ContextAssetRecord> {
    db.update_context_asset_kind(input)
}

#[tauri::command]
pub fn delete_context_asset(db: State<'_, Arc<Database>>, asset_id: String) -> AppResult<()> {
    db.delete_context_asset(&asset_id)
}

// --- .explainee Portable Archives ---

#[tauri::command]
pub fn export_course_archive(
    db: State<'_, Arc<Database>>,
    course_id: String,
    dest_path: String,
) -> AppResult<String> {
    archive::export_course_to_path(&db, &course_id, Path::new(&dest_path))
}

#[tauri::command]
pub fn export_lesson_archive(
    db: State<'_, Arc<Database>>,
    lesson_id: String,
    dest_path: String,
) -> AppResult<String> {
    archive::export_lesson_to_path(&db, &lesson_id, Path::new(&dest_path))
}

#[tauri::command]
pub fn import_explainee_archive_path(
    db: State<'_, Arc<Database>>,
    archive_path: String,
    target_course_id: Option<String>,
) -> AppResult<ImportArchiveResult> {
    archive::import_archive_from_path(&db, Path::new(&archive_path), target_course_id.as_deref())
}

#[tauri::command]
pub fn import_explainee_archive_bytes(
    db: State<'_, Arc<Database>>,
    bytes: Vec<u8>,
    target_course_id: Option<String>,
) -> AppResult<ImportArchiveResult> {
    archive::import_archive_bytes(&db, &bytes, target_course_id.as_deref())
}

// --- Milestone 6: Gamification, Chests, Gem Shop & 2D Character Creator ---

#[tauri::command]
pub fn get_gamification_state(
    db: State<'_, Arc<Database>>,
) -> AppResult<crate::gamification::GamificationStateDto> {
    db.get_gamification_state()
}

#[tauri::command]
pub fn open_chest(
    db: State<'_, Arc<Database>>,
    chest_id: String,
) -> AppResult<crate::gamification::OpenChestRewardDto> {
    db.open_chest(&chest_id)
}

#[tauri::command]
pub fn activate_inventory_boost(
    db: State<'_, Arc<Database>>,
    inventory_item_id: String,
) -> AppResult<BootstrapState> {
    db.activate_inventory_boost(&inventory_item_id)
}

#[tauri::command]
pub fn purchase_shop_item(
    db: State<'_, Arc<Database>>,
    item_id: String,
) -> AppResult<BootstrapState> {
    db.purchase_shop_item(&item_id)
}

#[tauri::command]
pub fn equip_agent(
    db: State<'_, Arc<Database>>,
    role: String,
    agent_id: String,
) -> AppResult<BootstrapState> {
    db.equip_agent(&role, &agent_id)
}

#[tauri::command]
pub fn update_avatar_config(
    db: State<'_, Arc<Database>>,
    avatar_config: crate::models::AvatarConfig,
) -> AppResult<BootstrapState> {
    db.update_avatar_config(avatar_config)
}

#[tauri::command]
pub fn get_profile_stats(
    db: State<'_, Arc<Database>>,
) -> AppResult<crate::gamification::ProfileStatsDto> {
    db.get_profile_stats()
}

#[tauri::command]
pub fn dismiss_streak_freeze_notice(db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.dismiss_streak_freeze_notice()
}

// --- Milestone 8: Dedicated External Authoring MCP Server & Desktop AI App Connectors ---

#[tauri::command]
pub async fn get_external_mcp_status(
    ext_mcp: State<'_, Arc<ExternalMcpManager>>,
) -> AppResult<ExternalMcpStatus> {
    ext_mcp.status().await
}

#[tauri::command]
pub async fn update_external_mcp_config(
    ext_mcp: State<'_, Arc<ExternalMcpManager>>,
    input: UpdateExternalMcpConfigInput,
) -> AppResult<ExternalMcpStatus> {
    ext_mcp.update_config(input).await
}

#[tauri::command]
pub async fn rotate_external_mcp_token(
    ext_mcp: State<'_, Arc<ExternalMcpManager>>,
) -> AppResult<ExternalMcpStatus> {
    ext_mcp.rotate_token().await
}

#[tauri::command]
pub async fn list_desktop_mcp_integrations(
    ext_mcp: State<'_, Arc<ExternalMcpManager>>,
    custom_paths: Option<std::collections::HashMap<String, String>>,
) -> AppResult<Vec<DesktopAppIntegration>> {
    let status = ext_mcp.status().await?;
    Ok(list_desktop_app_integrations(
        &status,
        custom_paths.as_ref(),
    ))
}

#[tauri::command]
pub async fn install_desktop_mcp_integration(
    ext_mcp: State<'_, Arc<ExternalMcpManager>>,
    app_id: String,
    custom_config_path: Option<String>,
) -> AppResult<DesktopAppActionResult> {
    let status = ext_mcp.status().await?;
    install_desktop_app_mcp(&app_id, &status, custom_config_path.as_deref())
}

#[tauri::command]
pub fn uninstall_desktop_mcp_integration(
    app_id: String,
    custom_config_path: Option<String>,
) -> AppResult<DesktopAppActionResult> {
    uninstall_desktop_app_mcp(&app_id, custom_config_path.as_deref())
}

// --- Milestone 9: Global Search, Tag Editors, Full Vault Backup & Weak-Spot Review ---

#[tauri::command]
pub fn set_course_tags(
    db: State<'_, Arc<Database>>,
    course_id: String,
    tags: Vec<String>,
) -> AppResult<CourseSummary> {
    db.set_course_tags(&course_id, tags)
}

#[tauri::command]
pub fn set_lesson_tags(
    db: State<'_, Arc<Database>>,
    lesson_id: String,
    tags: Vec<String>,
) -> AppResult<LessonRecord> {
    db.set_lesson_tags(&lesson_id, tags)
}

#[tauri::command]
pub fn global_search(
    db: State<'_, Arc<Database>>,
    query: String,
    limit: Option<usize>,
) -> AppResult<Vec<GlobalSearchHit>> {
    db.global_search(&query, limit.unwrap_or(28))
}

#[tauri::command]
pub fn export_full_vault_backup(
    db: State<'_, Arc<Database>>,
    target_path: String,
) -> AppResult<VaultBackupResult> {
    archive::export_full_vault_backup_to_path(&db, Path::new(&target_path))
}

#[tauri::command]
pub fn restore_full_vault_backup_path(
    db: State<'_, Arc<Database>>,
    backup_path: String,
) -> AppResult<VaultRestoreResult> {
    archive::restore_full_vault_backup_from_path(&db, Path::new(&backup_path))
}

#[tauri::command]
pub fn restore_full_vault_backup_bytes(
    db: State<'_, Arc<Database>>,
    bytes: Vec<u8>,
) -> AppResult<VaultRestoreResult> {
    archive::restore_full_vault_backup_bytes(&db, &bytes)
}

#[tauri::command]
pub fn get_weak_spots_report(db: State<'_, Arc<Database>>) -> AppResult<WeakSpotsReport> {
    consolidation::get_weak_spots_report(&db)
}

// --- Milestone 9.1 (v0.9.1): Filtered Practice Mode with Silent 0:00 Snapshot & Blind Dual-Grading ---

#[tauri::command]
pub fn get_practice_pool_summary(
    db: State<'_, Arc<Database>>,
    filter: Option<PracticePoolFilter>,
) -> AppResult<PracticePoolSummary> {
    practice::get_practice_pool_summary(&db, filter)
}

#[tauri::command]
pub async fn start_practice_paper(
    db: State<'_, Arc<Database>>,
    input: StartPracticePaperInput,
) -> AppResult<PracticePaperSessionView> {
    practice::start_practice_paper(&db, input).await
}

#[tauri::command]
pub async fn submit_practice_paper(
    db: State<'_, Arc<Database>>,
    input: SubmitPracticePaperInput,
) -> AppResult<PracticePaperReviewView> {
    practice::submit_practice_paper(&db, input).await
}

#[tauri::command]
pub fn get_practice_paper_review(
    db: State<'_, Arc<Database>>,
    paper_id: String,
) -> AppResult<PracticePaperReviewView> {
    practice::get_practice_paper_review(&db, &paper_id)
}

#[tauri::command]
pub fn cancel_practice_paper(db: State<'_, Arc<Database>>, paper_id: String) -> AppResult<()> {
    practice::cancel_practice_paper(&db, &paper_id)
}
