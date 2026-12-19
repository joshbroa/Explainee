use std::path::Path;
use tauri::State;

use crate::archive;
use crate::db::Database;
use crate::error::AppResult;
use crate::models::{
    AddContextAssetBytesInput, AddContextAssetPathInput, BootstrapState, ConceptRecord,
    ContextAssetPreview, ContextAssetRecord, CourseDetail, CourseSummary, CreateConceptInput,
    CreateCourseInput, CreateLessonInput, CreateTopicInput, ImportArchiveResult, LessonRecord,
    ReorderLessonsInput, TopicRecord, UpdateConceptInput, UpdateContextAssetKindInput,
    UpdateCourseInput, UpdateLessonInput, UpdatePreferencesInput, UpdateTopicInput,
};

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

// --- Courses ---

#[tauri::command]
pub fn list_courses(db: State<'_, Database>) -> AppResult<Vec<CourseSummary>> {
    db.list_courses()
}

#[tauri::command]
pub fn get_course_detail(db: State<'_, Database>, course_id: String) -> AppResult<CourseDetail> {
    db.get_course_detail(&course_id)
}

#[tauri::command]
pub fn create_course(
    db: State<'_, Database>,
    input: CreateCourseInput,
) -> AppResult<CourseSummary> {
    db.create_course(input)
}

#[tauri::command]
pub fn update_course(
    db: State<'_, Database>,
    input: UpdateCourseInput,
) -> AppResult<CourseSummary> {
    db.update_course(input)
}

#[tauri::command]
pub fn delete_course(db: State<'_, Database>, course_id: String) -> AppResult<()> {
    db.delete_course(&course_id)
}

// --- Topics ---

#[tauri::command]
pub fn create_topic(db: State<'_, Database>, input: CreateTopicInput) -> AppResult<TopicRecord> {
    db.create_topic(input)
}

#[tauri::command]
pub fn update_topic(db: State<'_, Database>, input: UpdateTopicInput) -> AppResult<TopicRecord> {
    db.update_topic(input)
}

#[tauri::command]
pub fn delete_topic(db: State<'_, Database>, topic_id: String) -> AppResult<()> {
    db.delete_topic(&topic_id)
}

// --- Lessons ---

#[tauri::command]
pub fn create_lesson(db: State<'_, Database>, input: CreateLessonInput) -> AppResult<LessonRecord> {
    db.create_lesson(input)
}

#[tauri::command]
pub fn update_lesson(db: State<'_, Database>, input: UpdateLessonInput) -> AppResult<LessonRecord> {
    db.update_lesson(input)
}

#[tauri::command]
pub fn delete_lesson(db: State<'_, Database>, lesson_id: String) -> AppResult<()> {
    db.delete_lesson(&lesson_id)
}

#[tauri::command]
pub fn reorder_lessons(
    db: State<'_, Database>,
    input: ReorderLessonsInput,
) -> AppResult<Vec<LessonRecord>> {
    db.reorder_lessons(input)
}

// --- Concepts ---

#[tauri::command]
pub fn list_concepts(db: State<'_, Database>, lesson_id: String) -> AppResult<Vec<ConceptRecord>> {
    db.list_concepts(&lesson_id)
}

#[tauri::command]
pub fn create_concept(
    db: State<'_, Database>,
    input: CreateConceptInput,
) -> AppResult<ConceptRecord> {
    db.create_concept(input)
}

#[tauri::command]
pub fn update_concept(
    db: State<'_, Database>,
    input: UpdateConceptInput,
) -> AppResult<ConceptRecord> {
    db.update_concept(input)
}

#[tauri::command]
pub fn delete_concept(db: State<'_, Database>, concept_id: String) -> AppResult<()> {
    db.delete_concept(&concept_id)
}

// --- Context Vault ---

#[tauri::command]
pub fn add_context_asset_path(
    db: State<'_, Database>,
    input: AddContextAssetPathInput,
) -> AppResult<ContextAssetRecord> {
    db.add_context_asset_path(input)
}

#[tauri::command]
pub fn add_context_asset_bytes(
    db: State<'_, Database>,
    input: AddContextAssetBytesInput,
) -> AppResult<ContextAssetRecord> {
    db.add_context_asset_bytes(input)
}

#[tauri::command]
pub fn list_context_assets(
    db: State<'_, Database>,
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
    db: State<'_, Database>,
    asset_id: String,
) -> AppResult<ContextAssetPreview> {
    db.get_context_asset_preview(&asset_id)
}

#[tauri::command]
pub fn update_context_asset_kind(
    db: State<'_, Database>,
    input: UpdateContextAssetKindInput,
) -> AppResult<ContextAssetRecord> {
    db.update_context_asset_kind(input)
}

#[tauri::command]
pub fn delete_context_asset(db: State<'_, Database>, asset_id: String) -> AppResult<()> {
    db.delete_context_asset(&asset_id)
}

// --- .explainee Portable Archives ---

#[tauri::command]
pub fn export_course_archive(
    db: State<'_, Database>,
    course_id: String,
    dest_path: String,
) -> AppResult<String> {
    archive::export_course_to_path(&db, &course_id, Path::new(&dest_path))
}

#[tauri::command]
pub fn export_lesson_archive(
    db: State<'_, Database>,
    lesson_id: String,
    dest_path: String,
) -> AppResult<String> {
    archive::export_lesson_to_path(&db, &lesson_id, Path::new(&dest_path))
}

#[tauri::command]
pub fn import_explainee_archive_path(
    db: State<'_, Database>,
    archive_path: String,
    target_course_id: Option<String>,
) -> AppResult<ImportArchiveResult> {
    archive::import_archive_from_path(&db, Path::new(&archive_path), target_course_id.as_deref())
}

#[tauri::command]
pub fn import_explainee_archive_bytes(
    db: State<'_, Database>,
    bytes: Vec<u8>,
    target_course_id: Option<String>,
) -> AppResult<ImportArchiveResult> {
    archive::import_archive_bytes(&db, &bytes, target_course_id.as_deref())
}
