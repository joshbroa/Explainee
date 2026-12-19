mod commands;
mod db;
mod error;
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
            let database = Database::open(db_path)
                .map_err(|e| format!("Failed to initialize Explainee SQLite database: {e}"))?;

            app.manage(database);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap_state,
            commands::update_user_preferences,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Explainee desktop application");
}
