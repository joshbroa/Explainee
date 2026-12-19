mod archive;
mod commands;
mod db;
mod error;
mod ingestion;
mod models;

use tauri::Manager;

use crate::db::Database;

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

            let db_path = app_data_dir.join("explainee.db");
            let database = Database::open(app_data_dir, db_path)
                .map_err(|e| format!("Failed to initialize Explainee SQLite database: {e}"))?;

            app.manage(database);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap_state,
            commands::update_user_preferences,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Explainee desktop application");
}
