use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::ingestion::{extract_context_pages, save_asset_bytes};
use crate::models::{ContextPageExcerpt, ImportArchiveResult};

const ARCHIVE_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveCourse {
    id: String,
    title: String,
    description: String,
    accent_color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveTopic {
    id: String,
    title: String,
    description: String,
    sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveLesson {
    id: String,
    topic_id: Option<String>,
    title: String,
    description: String,
    estimated_minutes: i64,
    status: String,
    sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveConcept {
    id: String,
    lesson_id: String,
    title: String,
    sort_order: i64,
    teaching_goal: String,
    slide_deck_json: String,
    student_prompt_context: String,
    mentor_prompt_context: String,
    question_bank_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveAsset {
    id: String,
    lesson_id: Option<String>,
    original_filename: String,
    archive_entry_path: String,
    mime_type: String,
    file_size_bytes: i64,
    page_count: Option<i64>,
    asset_kind: String,
    extracted_pages: Vec<ContextPageExcerpt>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExplaineeManifest {
    schema_version: u32,
    export_kind: String, // "course" | "lesson"
    exported_at: String,
    course: ArchiveCourse,
    topics: Vec<ArchiveTopic>,
    lessons: Vec<ArchiveLesson>,
    concepts: Vec<ArchiveConcept>,
    context_assets: Vec<ArchiveAsset>,
}

fn validate_safe_archive_entry(entry: &str) -> AppResult<()> {
    if entry.is_empty() || entry.starts_with('/') || entry.starts_with('\\') || entry.contains("..")
    {
        return Err(AppError::Validation(format!(
            "Unsafe path inside .explainee archive: {entry}"
        )));
    }
    Ok(())
}

fn write_manifest_and_assets(
    manifest: &ExplaineeManifest,
    asset_files: &[(String, Vec<u8>)],
) -> AppResult<Vec<u8>> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let manifest_json = serde_json::to_vec_pretty(manifest)?;
        zip.start_file("manifest.json", options)
            .map_err(|e| AppError::State(format!("ZIP write error: {e}")))?;
        zip.write_all(&manifest_json)?;

        for (entry_path, bytes) in asset_files {
            validate_safe_archive_entry(entry_path)?;
            zip.start_file(entry_path, options)
                .map_err(|e| AppError::State(format!("ZIP asset write error: {e}")))?;
            zip.write_all(bytes)?;
        }

        zip.finish()
            .map_err(|e| AppError::State(format!("ZIP finish error: {e}")))?;
    }
    Ok(cursor.into_inner())
}

pub fn export_course_bytes(db: &Database, course_id: &str) -> AppResult<Vec<u8>> {
    let detail = db.get_course_detail(course_id)?;
    let mut concepts = Vec::new();
    for lesson in &detail.lessons {
        for c in db.list_concepts(&lesson.id)? {
            concepts.push(ArchiveConcept {
                id: c.id,
                lesson_id: c.lesson_id,
                title: c.title,
                sort_order: c.sort_order,
                teaching_goal: c.teaching_goal,
                slide_deck_json: c.slide_deck_json,
                student_prompt_context: c.student_prompt_context,
                mentor_prompt_context: c.mentor_prompt_context,
                question_bank_json: c.question_bank_json,
            });
        }
    }

    let mut archive_assets = Vec::new();
    let mut asset_files = Vec::new();
    for asset in &detail.assets {
        let preview = db.get_context_asset_preview(&asset.id)?;
        let entry_path = format!("assets/{}_{}", asset.id, asset.original_filename.replace(['/', '\\'], "_"));
        let disk_path = db.app_data_dir().join(&asset.relative_path);
        if let Ok(bytes) = std::fs::read(&disk_path) {
            asset_files.push((entry_path.clone(), bytes));
        }
        archive_assets.push(ArchiveAsset {
            id: asset.id.clone(),
            lesson_id: asset.lesson_id.clone(),
            original_filename: asset.original_filename.clone(),
            archive_entry_path: entry_path,
            mime_type: asset.mime_type.clone(),
            file_size_bytes: asset.file_size_bytes,
            page_count: asset.page_count,
            asset_kind: asset.asset_kind.clone(),
            extracted_pages: preview.pages,
        });
    }

    let manifest = ExplaineeManifest {
        schema_version: ARCHIVE_SCHEMA_VERSION,
        export_kind: "course".into(),
        exported_at: Utc::now().to_rfc3339(),
        course: ArchiveCourse {
            id: detail.course.id,
            title: detail.course.title,
            description: detail.course.description,
            accent_color: detail.course.accent_color,
        },
        topics: detail
            .topics
            .into_iter()
            .map(|t| ArchiveTopic {
                id: t.id,
                title: t.title,
                description: t.description,
                sort_order: t.sort_order,
            })
            .collect(),
        lessons: detail
            .lessons
            .into_iter()
            .map(|l| ArchiveLesson {
                id: l.id,
                topic_id: l.topic_id,
                title: l.title,
                description: l.description,
                estimated_minutes: l.estimated_minutes,
                status: l.status,
                sort_order: l.sort_order,
            })
            .collect(),
        concepts,
        context_assets: archive_assets,
    };

    write_manifest_and_assets(&manifest, &asset_files)
}

pub fn export_lesson_bytes(db: &Database, lesson_id: &str) -> AppResult<Vec<u8>> {
    let lesson = db.get_lesson_by_id(lesson_id)?;
    let detail = db.get_course_detail(&lesson.course_id)?;

    // Preserve associated Topic if this lesson belongs to one
    let topics: Vec<ArchiveTopic> = match &lesson.topic_id {
        Some(tid) => detail
            .topics
            .into_iter()
            .filter(|t| &t.id == tid)
            .map(|t| ArchiveTopic {
                id: t.id,
                title: t.title,
                description: t.description,
                sort_order: t.sort_order,
            })
            .collect(),
        None => vec![],
    };

    let concepts: Vec<ArchiveConcept> = db
        .list_concepts(&lesson.id)?
        .into_iter()
        .map(|c| ArchiveConcept {
            id: c.id,
            lesson_id: c.lesson_id,
            title: c.title,
            sort_order: c.sort_order,
            teaching_goal: c.teaching_goal,
            slide_deck_json: c.slide_deck_json,
            student_prompt_context: c.student_prompt_context,
            mentor_prompt_context: c.mentor_prompt_context,
            question_bank_json: c.question_bank_json,
        })
        .collect();

    // Include lesson-level assets (and course-level assets so standalone lesson imports keep full context)
    let relevant_assets = detail
        .assets
        .into_iter()
        .filter(|a| a.lesson_id.is_none() || a.lesson_id.as_deref() == Some(lesson_id));

    let mut archive_assets = Vec::new();
    let mut asset_files = Vec::new();
    for asset in relevant_assets {
        let preview = db.get_context_asset_preview(&asset.id)?;
        let entry_path = format!(
            "assets/{}_{}",
            asset.id,
            asset.original_filename.replace(['/', '\\'], "_")
        );
        let disk_path = db.app_data_dir().join(&asset.relative_path);
        if let Ok(bytes) = std::fs::read(&disk_path) {
            asset_files.push((entry_path.clone(), bytes));
        }
        archive_assets.push(ArchiveAsset {
            id: asset.id,
            lesson_id: asset.lesson_id,
            original_filename: asset.original_filename,
            archive_entry_path: entry_path,
            mime_type: asset.mime_type,
            file_size_bytes: asset.file_size_bytes,
            page_count: asset.page_count,
            asset_kind: asset.asset_kind,
            extracted_pages: preview.pages,
        });
    }

    let manifest = ExplaineeManifest {
        schema_version: ARCHIVE_SCHEMA_VERSION,
        export_kind: "lesson".into(),
        exported_at: Utc::now().to_rfc3339(),
        course: ArchiveCourse {
            id: detail.course.id,
            title: detail.course.title,
            description: detail.course.description,
            accent_color: detail.course.accent_color,
        },
        topics,
        lessons: vec![ArchiveLesson {
            id: lesson.id,
            topic_id: lesson.topic_id,
            title: lesson.title,
            description: lesson.description,
            estimated_minutes: lesson.estimated_minutes,
            status: lesson.status,
            sort_order: lesson.sort_order,
        }],
        concepts,
        context_assets: archive_assets,
    };

    write_manifest_and_assets(&manifest, &asset_files)
}

pub fn export_course_to_path(db: &Database, course_id: &str, dest_path: &Path) -> AppResult<String> {
    let bytes = export_course_bytes(db, course_id)?;
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(dest_path, bytes)?;
    Ok(dest_path.to_string_lossy().into_owned())
}

pub fn export_lesson_to_path(db: &Database, lesson_id: &str, dest_path: &Path) -> AppResult<String> {
    let bytes = export_lesson_bytes(db, lesson_id)?;
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(dest_path, bytes)?;
    Ok(dest_path.to_string_lossy().into_owned())
}

pub fn import_archive_bytes(
    db: &Database,
    bytes: &[u8],
    target_course_id: Option<&str>,
) -> AppResult<ImportArchiveResult> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| AppError::Validation(format!("Invalid .explainee ZIP archive: {e}")))?;

    let manifest: ExplaineeManifest = {
        let mut manifest_file = archive
            .by_name("manifest.json")
            .map_err(|_| AppError::Validation("Archive is missing manifest.json".into()))?;
        let mut raw = String::new();
        manifest_file.read_to_string(&mut raw)?;
        serde_json::from_str(&raw)?
    };

    if manifest.schema_version != ARCHIVE_SCHEMA_VERSION {
        return Err(AppError::Validation(format!(
            "Unsupported .explainee schema version {}",
            manifest.schema_version
        )));
    }

    if manifest.export_kind != "course" && manifest.export_kind != "lesson" {
        return Err(AppError::Validation(format!(
            "Unknown exportKind '{}'",
            manifest.export_kind
        )));
    }

    // Decide target course:
    // - For whole-course exports: always create a fresh course so existing courses aren't overwritten.
    // - For lesson exports: import into target_course_id if provided, otherwise create a course from manifest metadata.
    let (course_id, course_title) = if manifest.export_kind == "lesson" {
        if let Some(existing_id) = target_course_id {
            let existing = db.get_course_detail(existing_id)?;
            (existing.course.id, existing.course.title)
        } else {
            let created = db.create_course(crate::models::CreateCourseInput {
                title: manifest.course.title.clone(),
                description: Some(manifest.course.description.clone()),
                accent_color: Some(manifest.course.accent_color.clone()),
            })?;
            (created.id, created.title)
        }
    } else {
        let created = db.create_course(crate::models::CreateCourseInput {
            title: manifest.course.title.clone(),
            description: Some(manifest.course.description.clone()),
            accent_color: Some(manifest.course.accent_color.clone()),
        })?;
        (created.id, created.title)
    };

    // Map old topic IDs -> new topic IDs (reusing matching topic title when importing a lesson into an existing course)
    let existing_topics = db.get_course_detail(&course_id)?.topics;
    let mut topic_id_map: HashMap<String, String> = HashMap::new();
    let mut topics_imported = 0i64;

    for topic in &manifest.topics {
        if let Some(found) = existing_topics
            .iter()
            .find(|t| t.title.eq_ignore_ascii_case(&topic.title))
        {
            topic_id_map.insert(topic.id.clone(), found.id.clone());
        } else {
            let created = db.create_topic(crate::models::CreateTopicInput {
                course_id: course_id.clone(),
                title: topic.title.clone(),
                description: Some(topic.description.clone()),
            })?;
            topic_id_map.insert(topic.id.clone(), created.id);
            topics_imported += 1;
        }
    }

    // Import lessons
    let mut lesson_id_map: HashMap<String, String> = HashMap::new();
    let mut lessons_imported = 0i64;
    for lesson in &manifest.lessons {
        let mapped_topic_id = lesson
            .topic_id
            .as_ref()
            .and_then(|old_tid| topic_id_map.get(old_tid).cloned());

        let created = db.create_lesson(crate::models::CreateLessonInput {
            course_id: course_id.clone(),
            topic_id: mapped_topic_id,
            title: lesson.title.clone(),
            description: Some(lesson.description.clone()),
            estimated_minutes: Some(lesson.estimated_minutes),
        })?;
        lesson_id_map.insert(lesson.id.clone(), created.id);
        lessons_imported += 1;
    }

    // Import concepts
    let mut concepts_imported = 0i64;
    for concept in &manifest.concepts {
        let Some(new_lesson_id) = lesson_id_map.get(&concept.lesson_id) else {
            continue;
        };
        db.create_concept(crate::models::CreateConceptInput {
            lesson_id: new_lesson_id.clone(),
            title: concept.title.clone(),
            teaching_goal: Some(concept.teaching_goal.clone()),
            slide_deck_json: Some(concept.slide_deck_json.clone()),
            student_prompt_context: Some(concept.student_prompt_context.clone()),
            mentor_prompt_context: Some(concept.mentor_prompt_context.clone()),
            question_bank_json: Some(concept.question_bank_json.clone()),
        })?;
        concepts_imported += 1;
    }

    // Unpack referenced context assets
    let mut assets_imported = 0i64;
    for asset in &manifest.context_assets {
        validate_safe_archive_entry(&asset.archive_entry_path)?;
        let mapped_lesson_id = asset
            .lesson_id
            .as_ref()
            .and_then(|old_lid| lesson_id_map.get(old_lid).cloned());

        let mut file_bytes = Vec::new();
        if let Ok(mut entry) = archive.by_name(&asset.archive_entry_path) {
            entry.read_to_end(&mut file_bytes)?;
        }

        let new_asset_id = Uuid::new_v4().to_string();
        let rel_path = save_asset_bytes(
            db.app_data_dir(),
            &course_id,
            &new_asset_id,
            &asset.original_filename,
            &file_bytes,
        )?;

        let (page_count, pages) = if !asset.extracted_pages.is_empty() {
            (asset.page_count, asset.extracted_pages.clone())
        } else {
            extract_context_pages(&asset.original_filename, &asset.mime_type, &file_bytes)
        };

        db.insert_imported_context_asset(
            &new_asset_id,
            &course_id,
            mapped_lesson_id.as_deref(),
            &asset.original_filename,
            &rel_path,
            &asset.mime_type,
            file_bytes.len() as i64,
            page_count,
            &asset.asset_kind,
            &pages,
        )?;
        assets_imported += 1;
    }

    Ok(ImportArchiveResult {
        export_kind: manifest.export_kind,
        course_id,
        course_title,
        topics_imported,
        lessons_imported,
        concepts_imported,
        assets_imported,
    })
}

pub fn import_archive_from_path(
    db: &Database,
    archive_path: &Path,
    target_course_id: Option<&str>,
) -> AppResult<ImportArchiveResult> {
    let bytes = std::fs::read(archive_path)?;
    import_archive_bytes(db, &bytes, target_course_id)
}
