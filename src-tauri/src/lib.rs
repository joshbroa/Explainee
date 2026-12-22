mod ai;
mod archive;
mod commands;
mod consolidation;
pub mod db;
#[cfg(test)]
mod e2e_tests;
pub mod error;
pub mod external_mcp;
mod gamification;
mod ingestion;
mod lesson_engine;
pub mod models;
mod native_tts;
mod practice;
mod voice;

use std::sync::Arc;
use tauri::{Emitter, Manager};

use crate::ai::kokoro_proxy::KokoroProxyManager;
use crate::ai::mcp_server::EmbeddedMcpManager;
use crate::db::Database;
use crate::external_mcp::http_server::ExternalMcpManager;
use crate::native_tts::NativeKokoroManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed to resolve OS app data directory: {e}"))?;

            std::fs::create_dir_all(app_data_dir.join("assets"))?;
            std::fs::create_dir_all(app_data_dir.join("whiteboards"))?;
            std::fs::create_dir_all(app_data_dir.join("audio_cache"))?;
            let kokoro_cache_dir = app_data_dir.join("kokoro_cache");
            std::fs::create_dir_all(&kokoro_cache_dir)?;

            let db_path = app_data_dir.join("explainee.db");
            let database = Arc::new(
                Database::open(app_data_dir, db_path)
                    .map_err(|e| format!("Failed to initialize Explainee SQLite database: {e}"))?,
            );

            let mcp_manager = EmbeddedMcpManager::new(Arc::clone(&database));
            let external_mcp = Arc::new(ExternalMcpManager::new(Arc::clone(&database)));
            let kokoro_proxy = KokoroProxyManager::new(kokoro_cache_dir.clone());
            let native_kokoro = Arc::new(NativeKokoroManager::new(kokoro_cache_dir));

            // Boot dedicated External Authoring MCP HTTP server cleanly on startup (isolated from internal AI MCP!)
            let ext_for_boot = Arc::clone(&external_mcp);
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                ext_for_boot
                    .set_mutation_callback(Arc::new(move || {
                        let _ = app_handle.emit("external-mcp-data-changed", ());
                    }))
                    .await;
                let _ = ext_for_boot.sync_with_db_config().await;
            });

            app.manage(database);
            app.manage(mcp_manager);
            app.manage(external_mcp);
            app.manage(kokoro_proxy);
            app.manage(native_kokoro);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap_state,
            commands::update_user_preferences,
            commands::update_ai_voice_settings,
            commands::detect_cli_providers,
            commands::test_ai_provider_connection,
            commands::discover_local_runtime_models,
            commands::list_api_key_statuses,
            commands::save_api_key_secret,
            commands::remove_api_key_secret,
            commands::get_mcp_server_status,
            commands::toggle_mcp_server,
            commands::ensure_kokoro_proxy,
            commands::warm_up_native_tts,
            commands::generate_lesson_autonomously,
            commands::synthesize_tts_audio,
            commands::transcribe_stt_audio,
            commands::start_or_resume_lesson_session,
            commands::cancel_lesson_session,
            commands::sync_concept_timer,
            commands::advance_lesson_step,
            commands::submit_teaching_reply,
            commands::send_mentor_message,
            commands::get_consolidation_queue,
            commands::start_consolidation_session,
            commands::submit_consolidation_answer,
            commands::send_consolidation_mentor_message,
            commands::advance_consolidation_item,
            commands::sync_consolidation_timer,
            commands::cancel_consolidation_session,
            commands::list_courses,
            commands::get_course_detail,
            commands::create_course,
            commands::update_course,
            commands::delete_course,
            commands::create_topic,
            commands::update_topic,
            commands::delete_topic,
            commands::create_lesson,
            commands::update_lesson,
            commands::delete_lesson,
            commands::reorder_lessons,
            commands::list_concepts,
            commands::create_concept,
            commands::update_concept,
            commands::delete_concept,
            commands::add_context_asset_path,
            commands::add_context_asset_bytes,
            commands::list_context_assets,
            commands::get_context_asset_preview,
            commands::update_context_asset_kind,
            commands::delete_context_asset,
            commands::export_course_archive,
            commands::export_lesson_archive,
            commands::import_explainee_archive_path,
            commands::import_explainee_archive_bytes,
            commands::get_gamification_state,
            commands::open_chest,
            commands::activate_inventory_boost,
            commands::purchase_shop_item,
            commands::equip_agent,
            commands::update_avatar_config,
            commands::get_profile_stats,
            commands::dismiss_streak_freeze_notice,
            commands::get_external_mcp_status,
            commands::update_external_mcp_config,
            commands::rotate_external_mcp_token,
            commands::list_desktop_mcp_integrations,
            commands::install_desktop_mcp_integration,
            commands::uninstall_desktop_mcp_integration,
            commands::set_course_tags,
            commands::set_lesson_tags,
            commands::global_search,
            commands::export_full_vault_backup,
            commands::restore_full_vault_backup_path,
            commands::restore_full_vault_backup_bytes,
            commands::get_weak_spots_report,
            commands::get_practice_pool_summary,
            commands::start_practice_paper,
            commands::submit_practice_paper,
            commands::get_practice_paper_review,
            commands::cancel_practice_paper,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Explainee desktop application");
}
