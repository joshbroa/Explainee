use tauri::State;

use crate::db::Database;
use crate::error::AppResult;
use crate::models::{BootstrapState, UpdatePreferencesInput};

#[tauri::command]
pub fn get_bootstrap_state(db: State<'_, Database>) -> AppResult<BootstrapState> {
    db.get_bootstrap_state()
}

#[tauri::command]
pub fn update_user_preferences(
    db: State<'_, Database>,
    input: UpdatePreferencesInput,
) -> AppResult<BootstrapState> {
    db.update_preferences(input)
}
