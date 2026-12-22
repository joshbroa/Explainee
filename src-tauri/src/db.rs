use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::ingestion::{
    build_excerpt_preview, detect_mime_and_default_kind, extract_context_pages, save_asset_bytes,
    validate_asset_kind,
};
use crate::models::{
    xp_required_for_next_level, AddContextAssetBytesInput, AddContextAssetPathInput, AppSettings,
    AvatarConfig, BootstrapState, ConceptRecord, ContextAssetPreview, ContextAssetRecord,
    ContextPageExcerpt, CourseDetail, CourseSummary, CreateConceptInput, CreateCourseInput,
    CreateLessonInput, CreateTopicInput, ExternalMcpConfigRecord, GlobalSearchHit, LessonRecord,
    ReorderLessonsInput, TopicRecord, UpdateAiVoiceSettingsInput, UpdateConceptInput,
    UpdateContextAssetKindInput, UpdateCourseInput, UpdateLessonInput, UpdatePreferencesInput,
    UpdateTopicInput, UserProfile, WorkspaceCounts,
};

struct Migration {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "001_initial_schema",
        sql: include_str!("../migrations/001_initial_schema.sql"),
    },
    Migration {
        version: 2,
        name: "002_default_builtin_kokoro",
        sql: include_str!("../migrations/002_default_builtin_kokoro.sql"),
    },
    Migration {
        version: 3,
        name: "003_whiteboard_strokes",
        sql: include_str!("../migrations/003_whiteboard_strokes.sql"),
    },
    Migration {
        version: 4,
        name: "004_consolidation_sessions",
        sql: include_str!("../migrations/004_consolidation_sessions.sql"),
    },
    Migration {
        version: 5,
        name: "005_gamification_activity",
        sql: include_str!("../migrations/005_gamification_activity.sql"),
    },
    Migration {
        version: 6,
        name: "006_external_mcp_and_tags",
        sql: include_str!("../migrations/006_external_mcp_and_tags.sql"),
    },
    Migration {
        version: 7,
        name: "007_practice_papers",
        sql: include_str!("../migrations/007_practice_papers.sql"),
    },
];

pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
    app_data_dir: PathBuf,
}

impl Database {
    pub fn open(app_data_dir: PathBuf, db_path: PathBuf) -> AppResult<Self> {
        std::fs::create_dir_all(&app_data_dir)?;
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&db_path)?;
        let db = Self {
            conn: Mutex::new(conn),
            path: db_path,
            app_data_dir,
        };
        db.configure_and_migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let temp_dir = std::env::temp_dir().join(format!("explainee_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir)?;
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
            path: PathBuf::from(":memory:"),
            app_data_dir: temp_dir,
        };
        db.configure_and_migrate()?;
        Ok(db)
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    pub fn db_path(&self) -> &Path {
        &self.path
    }

    /// Creates a transactionally consistent single-file SQLite snapshot using `VACUUM INTO`,
    /// safe even while the database is actively operating in WAL mode.
    pub fn snapshot_db_to_file(&self, dest: &Path) -> AppResult<()> {
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if dest.exists() {
            let _ = std::fs::remove_file(dest);
        }
        let dest_str = dest.to_string_lossy().to_string();
        let conn = self.lock_conn()?;
        conn.execute("VACUUM INTO ?1", params![dest_str])?;
        Ok(())
    }

    /// Atomically replaces the active SQLite database file with a validated backup file
    /// under the connection mutex, clearing stale WAL/SHM sidecar files and re-running
    /// any pending schema migrations.
    pub fn replace_db_from_file(&self, staged_db: &Path) -> AppResult<()> {
        if self.path == Path::new(":memory:") {
            return Err(AppError::Validation(
                "Full vault restore requires a file-backed SQLite database.".into(),
            ));
        }

        // Validate staged DB before touching live data
        {
            let check = Connection::open(staged_db)?;
            let has_profile: bool = check.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_profile')",
                [],
                |r| r.get(0),
            )?;
            let has_migrations: bool = check.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations')",
                [],
                |r| r.get(0),
            )?;
            if !has_profile || !has_migrations {
                return Err(AppError::Validation(
                    "Backup archive does not contain a valid Explainee SQLite vault.".into(),
                ));
            }
        }

        {
            let mut guard = self.lock_conn()?;
            // Close active file handle cleanly by swapping in a temporary in-memory handle
            let old_conn = std::mem::replace(&mut *guard, Connection::open_in_memory()?);
            drop(old_conn);

            let wal = PathBuf::from(format!("{}-wal", self.path.display()));
            let shm = PathBuf::from(format!("{}-shm", self.path.display()));
            let _ = std::fs::remove_file(&wal);
            let _ = std::fs::remove_file(&shm);

            std::fs::copy(staged_db, &self.path)?;
            *guard = Connection::open(&self.path)?;
        }

        self.configure_and_migrate()?;
        Ok(())
    }

    pub(crate) fn lock_conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::State("SQLite connection mutex poisoned".into()))
    }

    fn configure_and_migrate(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS schema_migrations (
                 version INTEGER PRIMARY KEY,
                 name TEXT NOT NULL,
                 applied_at TEXT NOT NULL
             );",
        )?;

        for migration in MIGRATIONS {
            let applied: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = ?1)",
                params![migration.version],
                |row| row.get(0),
            )?;

            if !applied {
                conn.execute_batch(migration.sql)?;
                conn.execute(
                    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, ?3)",
                    params![migration.version, migration.name, Utc::now().to_rfc3339()],
                )?;
            }
        }

        Self::seed_defaults(&conn)?;
        Ok(())
    }

    fn seed_defaults(conn: &Connection) -> AppResult<()> {
        let now = Utc::now().to_rfc3339();
        let default_avatar = serde_json::to_string(&AvatarConfig::default())?;

        conn.execute(
            "INSERT OR IGNORE INTO user_profile (
                id, display_name, avatar_config_json, xp, level, gems,
                streak_count, last_streak_date, streak_freezes,
                active_boost_multiplier, active_boost_expires_at,
                active_student_agent_id, active_mentor_agent_id,
                daily_chest_last_claimed_date, created_at, updated_at
             ) VALUES (
                1, 'Learner', ?1, 0, 1, 150,
                0, NULL, 0,
                1.0, NULL,
                'alex', 'coach_vera',
                NULL, ?2, ?2
             )",
            params![default_avatar, now],
        )?;

        conn.execute(
            "INSERT OR IGNORE INTO app_settings (
                id, ai_tier, ai_provider_id, ai_config_json, mcp_enabled,
                tts_provider, tts_voice_id, tts_speed, stt_provider,
                sfx_muted, sfx_volume, animation_intensity, updated_at
             ) VALUES (
                1, 'cli', 'mock_demo', '{}', 1,
                'builtin_kokoro', 'af_bella', 1.0, 'web_speech',
                0, 70, 'full', ?1
             )",
            params![now],
        )?;

        conn.execute(
            "INSERT OR IGNORE INTO unlocked_items (item_id, item_category, unlocked_at)
             VALUES ('alex', 'student_agent', ?1)",
            params![now],
        )?;

        conn.execute(
            "INSERT OR IGNORE INTO unlocked_items (item_id, item_category, unlocked_at)
             VALUES ('coach_vera', 'mentor_agent', ?1)",
            params![now],
        )?;

        let default_ext_token = format!("exp_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        conn.execute(
            "INSERT OR IGNORE INTO external_mcp_config (
                id, enabled, port, bearer_token, require_auth, updated_at
             ) VALUES (1, 1, 14280, ?1, 1, ?2)",
            params![default_ext_token, now],
        )?;

        Ok(())
    }

    // ========================================================================
    // BOOTSTRAP & PREFERENCES
    // ========================================================================

    pub fn get_bootstrap_state(&self) -> AppResult<BootstrapState> {
        let conn = self.lock_conn()?;
        let _ = crate::gamification::resolve_active_boost_multiplier(&conn)?;
        let _ = crate::gamification::reconcile_streak_for_date(&conn, chrono::Local::now().date_naive())?;
        let profile = Self::query_profile(&conn)?;
        let settings = Self::query_settings(&conn)?;
        let counts = Self::query_counts(&conn)?;

        Ok(BootstrapState {
            profile,
            settings,
            counts,
            db_path: self.path.to_string_lossy().into_owned(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
        })
    }

    pub fn update_preferences(&self, input: UpdatePreferencesInput) -> AppResult<BootstrapState> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();

        if let Some(name) = input.display_name {
            let trimmed = name.trim();
            if trimmed.is_empty() || trimmed.len() > 64 {
                return Err(AppError::Validation(
                    "Display name must be between 1 and 64 characters".into(),
                ));
            }
            conn.execute(
                "UPDATE user_profile SET display_name = ?1, updated_at = ?2 WHERE id = 1",
                params![trimmed, now],
            )?;
        }

        if let Some(muted) = input.sfx_muted {
            conn.execute(
                "UPDATE app_settings SET sfx_muted = ?1, updated_at = ?2 WHERE id = 1",
                params![if muted { 1 } else { 0 }, now],
            )?;
        }

        if let Some(volume) = input.sfx_volume {
            if !(0..=100).contains(&volume) {
                return Err(AppError::Validation(
                    "SFX volume must be between 0 and 100".into(),
                ));
            }
            conn.execute(
                "UPDATE app_settings SET sfx_volume = ?1, updated_at = ?2 WHERE id = 1",
                params![volume, now],
            )?;
        }

        if let Some(intensity) = input.animation_intensity {
            if !matches!(intensity.as_str(), "full" | "reduced" | "minimal") {
                return Err(AppError::Validation(
                    "Animation intensity must be 'full', 'reduced', or 'minimal'".into(),
                ));
            }
            conn.execute(
                "UPDATE app_settings SET animation_intensity = ?1, updated_at = ?2 WHERE id = 1",
                params![intensity, now],
            )?;
        }

        let profile = Self::query_profile(&conn)?;
        let settings = Self::query_settings(&conn)?;
        let counts = Self::query_counts(&conn)?;

        Ok(BootstrapState {
            profile,
            settings,
            counts,
            db_path: self.path.to_string_lossy().into_owned(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
        })
    }

    pub fn update_ai_voice_settings(
        &self,
        input: UpdateAiVoiceSettingsInput,
    ) -> AppResult<BootstrapState> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();

        if let Some(tier) = input.ai_tier {
            if !matches!(tier.as_str(), "cli" | "byok" | "local" | "mock") {
                return Err(AppError::Validation(format!("Invalid AI tier '{tier}'")));
            }
            conn.execute(
                "UPDATE app_settings SET ai_tier = ?1, updated_at = ?2 WHERE id = 1",
                params![tier, now],
            )?;
        }

        if let Some(provider_id) = input.ai_provider_id {
            let trimmed = provider_id.trim();
            if trimmed.is_empty() {
                return Err(AppError::Validation("AI provider ID cannot be empty".into()));
            }
            conn.execute(
                "UPDATE app_settings SET ai_provider_id = ?1, updated_at = ?2 WHERE id = 1",
                params![trimmed, now],
            )?;
        }

        if let Some(cfg_json) = input.ai_config_json {
            // Validate JSON before storing
            let _: serde_json::Value = serde_json::from_str(&cfg_json)?;
            conn.execute(
                "UPDATE app_settings SET ai_config_json = ?1, updated_at = ?2 WHERE id = 1",
                params![cfg_json, now],
            )?;
        }

        if let Some(mcp_enabled) = input.mcp_enabled {
            conn.execute(
                "UPDATE app_settings SET mcp_enabled = ?1, updated_at = ?2 WHERE id = 1",
                params![if mcp_enabled { 1 } else { 0 }, now],
            )?;
        }

        if let Some(tts_provider) = input.tts_provider {
            if !matches!(
                tts_provider.as_str(),
                "builtin_kokoro" | "web_speech" | "local_kokoro" | "openai_tts"
            ) {
                return Err(AppError::Validation(format!(
                    "Invalid TTS provider '{tts_provider}'"
                )));
            }
            conn.execute(
                "UPDATE app_settings SET tts_provider = ?1, updated_at = ?2 WHERE id = 1",
                params![tts_provider, now],
            )?;
        }

        if let Some(voice_id) = input.tts_voice_id {
            conn.execute(
                "UPDATE app_settings SET tts_voice_id = ?1, updated_at = ?2 WHERE id = 1",
                params![voice_id.trim(), now],
            )?;
        }

        if let Some(speed) = input.tts_speed {
            let clamped = speed.clamp(0.75, 2.0);
            conn.execute(
                "UPDATE app_settings SET tts_speed = ?1, updated_at = ?2 WHERE id = 1",
                params![clamped, now],
            )?;
        }

        if let Some(stt_provider) = input.stt_provider {
            if !matches!(
                stt_provider.as_str(),
                "web_speech" | "local_whisper" | "openai_stt"
            ) {
                return Err(AppError::Validation(format!(
                    "Invalid STT provider '{stt_provider}'"
                )));
            }
            conn.execute(
                "UPDATE app_settings SET stt_provider = ?1, updated_at = ?2 WHERE id = 1",
                params![stt_provider, now],
            )?;
        }

        let profile = Self::query_profile(&conn)?;
        let settings = Self::query_settings(&conn)?;
        let counts = Self::query_counts(&conn)?;

        Ok(BootstrapState {
            profile,
            settings,
            counts,
            db_path: self.path.to_string_lossy().into_owned(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
        })
    }

    // ========================================================================
    // COURSES CRUD
    // ========================================================================

    pub fn list_courses(&self) -> AppResult<Vec<CourseSummary>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, title, description, accent_color, tags_json, sort_order, created_at, updated_at
             FROM courses
             ORDER BY sort_order ASC, created_at DESC",
        )?;

        let ids_and_meta: Vec<(String, String, String, String, String, i64, String, String)> = stmt
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut results = Vec::with_capacity(ids_and_meta.len());
        for (id, title, description, accent_color, tags_json, sort_order, created_at, updated_at) in
            ids_and_meta
        {
            results.push(Self::build_course_summary(
                &conn,
                id,
                title,
                description,
                accent_color,
                Self::parse_tags(&tags_json),
                sort_order,
                created_at,
                updated_at,
            )?);
        }
        Ok(results)
    }

    pub fn create_course(&self, input: CreateCourseInput) -> AppResult<CourseSummary> {
        let title = input.title.trim();
        if title.is_empty() || title.len() > 120 {
            return Err(AppError::Validation(
                "Course title must be between 1 and 120 characters".into(),
            ));
        }

        let conn = self.lock_conn()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let description = input.description.unwrap_or_default().trim().to_string();
        let accent_color = input
            .accent_color
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| "#2563EB".to_string());
        let next_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM courses",
            [],
            |r| r.get(0),
        )?;

        conn.execute(
            "INSERT INTO courses (id, title, description, accent_color, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![id, title, description, accent_color, next_order, now],
        )?;

        Self::build_course_summary(
            &conn,
            id,
            title.to_string(),
            description,
            accent_color,
            vec![],
            next_order,
            now.clone(),
            now,
        )
    }

    pub fn update_course(&self, input: UpdateCourseInput) -> AppResult<CourseSummary> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();

        let existing = conn
            .query_row(
                "SELECT title, description, accent_color, tags_json, sort_order, created_at
                 FROM courses WHERE id = ?1",
                params![input.id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| AppError::Validation(format!("Course '{}' not found", input.id)))?;

        let title = match input.title {
            Some(t) => {
                let trimmed = t.trim().to_string();
                if trimmed.is_empty() || trimmed.len() > 120 {
                    return Err(AppError::Validation(
                        "Course title must be between 1 and 120 characters".into(),
                    ));
                }
                trimmed
            }
            None => existing.0,
        };
        let description = input
            .description
            .map(|d| d.trim().to_string())
            .unwrap_or(existing.1);
        let accent_color = input
            .accent_color
            .filter(|c| !c.trim().is_empty())
            .unwrap_or(existing.2);

        conn.execute(
            "UPDATE courses SET title = ?1, description = ?2, accent_color = ?3, updated_at = ?4 WHERE id = ?5",
            params![title, description, accent_color, now, input.id],
        )?;

        Self::build_course_summary(
            &conn,
            input.id,
            title,
            description,
            accent_color,
            Self::parse_tags(&existing.3),
            existing.4,
            existing.5,
            now,
        )
    }

    pub fn delete_course(&self, course_id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute("DELETE FROM courses WHERE id = ?1", params![course_id])?;
        if affected == 0 {
            return Err(AppError::Validation(format!(
                "Course '{course_id}' not found"
            )));
        }
        drop(conn);

        let asset_dir = self.app_data_dir.join("assets").join(course_id);
        if asset_dir.exists() {
            let _ = std::fs::remove_dir_all(asset_dir);
        }
        Ok(())
    }

    pub fn get_course_detail(&self, course_id: &str) -> AppResult<CourseDetail> {
        let conn = self.lock_conn()?;
        let row = conn
            .query_row(
                "SELECT id, title, description, accent_color, tags_json, sort_order, created_at, updated_at
                 FROM courses WHERE id = ?1",
                params![course_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, i64>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| AppError::Validation(format!("Course '{course_id}' not found")))?;

        let course = Self::build_course_summary(
            &conn,
            row.0,
            row.1,
            row.2,
            row.3,
            Self::parse_tags(&row.4),
            row.5,
            row.6,
            row.7,
        )?;
        let topics = Self::query_topics(&conn, course_id)?;
        let lessons = Self::query_lessons(&conn, course_id)?;
        let assets = Self::query_context_assets(&conn, course_id, None, true)?;

        Ok(CourseDetail {
            course,
            topics,
            lessons,
            assets,
        })
    }

    pub fn set_course_tags(&self, course_id: &str, tags: Vec<String>) -> AppResult<CourseSummary> {
        let normalized = Self::normalize_tags(tags);
        let tags_json = serde_json::to_string(&normalized)?;
        let now = Utc::now().to_rfc3339();
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "UPDATE courses SET tags_json = ?1, updated_at = ?2 WHERE id = ?3",
            params![tags_json, now, course_id],
        )?;
        if affected == 0 {
            return Err(AppError::Validation(format!("Course '{course_id}' not found")));
        }
        drop(conn);
        Ok(self.get_course_detail(course_id)?.course)
    }

    pub fn set_lesson_tags(&self, lesson_id: &str, tags: Vec<String>) -> AppResult<LessonRecord> {
        let normalized = Self::normalize_tags(tags);
        let tags_json = serde_json::to_string(&normalized)?;
        let now = Utc::now().to_rfc3339();
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "UPDATE lessons SET tags_json = ?1, updated_at = ?2 WHERE id = ?3",
            params![tags_json, now, lesson_id],
        )?;
        if affected == 0 {
            return Err(AppError::Validation(format!("Lesson '{lesson_id}' not found")));
        }
        Self::query_lesson_by_id(&conn, lesson_id)
    }

    // ========================================================================
    // EXTERNAL AUTHORING MCP CONFIG (ISOLATED FROM INTERNAL AI SETTINGS)
    // ========================================================================

    pub fn get_external_mcp_config(&self) -> AppResult<ExternalMcpConfigRecord> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT enabled, port, bearer_token, require_auth, updated_at
             FROM external_mcp_config WHERE id = 1",
            [],
            |r| {
                let port_i64: i64 = r.get(1)?;
                Ok(ExternalMcpConfigRecord {
                    enabled: r.get::<_, i64>(0)? != 0,
                    port: port_i64.clamp(1024, 65535) as u16,
                    bearer_token: r.get(2)?,
                    require_auth: r.get::<_, i64>(3)? != 0,
                    updated_at: r.get(4)?,
                })
            },
        )
        .map_err(Into::into)
    }

    pub fn update_external_mcp_config(
        &self,
        enabled: Option<bool>,
        port: Option<u16>,
        require_auth: Option<bool>,
    ) -> AppResult<ExternalMcpConfigRecord> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        if let Some(en) = enabled {
            conn.execute(
                "UPDATE external_mcp_config SET enabled = ?1, updated_at = ?2 WHERE id = 1",
                params![if en { 1 } else { 0 }, now],
            )?;
        }
        if let Some(p) = port {
            if p < 1024 {
                return Err(AppError::Validation(
                    "External MCP port must be between 1024 and 65535".into(),
                ));
            }
            conn.execute(
                "UPDATE external_mcp_config SET port = ?1, updated_at = ?2 WHERE id = 1",
                params![p as i64, now],
            )?;
        }
        if let Some(req) = require_auth {
            conn.execute(
                "UPDATE external_mcp_config SET require_auth = ?1, updated_at = ?2 WHERE id = 1",
                params![if req { 1 } else { 0 }, now],
            )?;
        }
        drop(conn);
        self.get_external_mcp_config()
    }

    pub fn rotate_external_mcp_token(&self) -> AppResult<ExternalMcpConfigRecord> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let new_token = format!("exp_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        conn.execute(
            "UPDATE external_mcp_config SET bearer_token = ?1, updated_at = ?2 WHERE id = 1",
            params![new_token, now],
        )?;
        drop(conn);
        self.get_external_mcp_config()
    }

    // ========================================================================
    // TOPICS CRUD (Optional Grouping)
    // ========================================================================

    pub fn create_topic(&self, input: CreateTopicInput) -> AppResult<TopicRecord> {
        let title = input.title.trim();
        if title.is_empty() || title.len() > 120 {
            return Err(AppError::Validation(
                "Topic title must be between 1 and 120 characters".into(),
            ));
        }

        let conn = self.lock_conn()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let description = input.description.unwrap_or_default().trim().to_string();
        let next_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM topics WHERE course_id = ?1",
            params![input.course_id],
            |r| r.get(0),
        )?;

        conn.execute(
            "INSERT INTO topics (id, course_id, title, description, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![id, input.course_id, title, description, next_order, now],
        )?;

        Ok(TopicRecord {
            id,
            course_id: input.course_id,
            title: title.to_string(),
            description,
            sort_order: next_order,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_topic(&self, input: UpdateTopicInput) -> AppResult<TopicRecord> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();

        let existing = conn
            .query_row(
                "SELECT course_id, title, description, sort_order, created_at FROM topics WHERE id = ?1",
                params![input.id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| AppError::Validation(format!("Topic '{}' not found", input.id)))?;

        let title = match input.title {
            Some(t) => {
                let trimmed = t.trim().to_string();
                if trimmed.is_empty() || trimmed.len() > 120 {
                    return Err(AppError::Validation(
                        "Topic title must be between 1 and 120 characters".into(),
                    ));
                }
                trimmed
            }
            None => existing.1,
        };
        let description = input
            .description
            .map(|d| d.trim().to_string())
            .unwrap_or(existing.2);

        conn.execute(
            "UPDATE topics SET title = ?1, description = ?2, updated_at = ?3 WHERE id = ?4",
            params![title, description, now, input.id],
        )?;

        Ok(TopicRecord {
            id: input.id,
            course_id: existing.0,
            title,
            description,
            sort_order: existing.3,
            created_at: existing.4,
            updated_at: now,
        })
    }

    pub fn delete_topic(&self, topic_id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute("DELETE FROM topics WHERE id = ?1", params![topic_id])?;
        if affected == 0 {
            return Err(AppError::Validation(format!("Topic '{topic_id}' not found")));
        }
        Ok(())
    }

    // ========================================================================
    // LESSONS CRUD & ORDERING
    // ========================================================================

    pub fn get_lesson_by_id(&self, lesson_id: &str) -> AppResult<LessonRecord> {
        let conn = self.lock_conn()?;
        Self::query_lesson_by_id(&conn, lesson_id)
    }

    pub fn create_lesson(&self, input: CreateLessonInput) -> AppResult<LessonRecord> {
        let title = input.title.trim();
        if title.is_empty() || title.len() > 160 {
            return Err(AppError::Validation(
                "Lesson title must be between 1 and 160 characters".into(),
            ));
        }

        let estimated = input.estimated_minutes.unwrap_or(15).clamp(1, 300);
        let conn = self.lock_conn()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let description = input.description.unwrap_or_default().trim().to_string();
        let next_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM lessons WHERE course_id = ?1",
            params![input.course_id],
            |r| r.get(0),
        )?;

        conn.execute(
            "INSERT INTO lessons (id, course_id, topic_id, title, description, estimated_minutes, status, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'draft', ?7, ?8, ?8)",
            params![
                id,
                input.course_id,
                input.topic_id,
                title,
                description,
                estimated,
                next_order,
                now
            ],
        )?;

        Self::query_lesson_by_id(&conn, &id)
    }

    pub fn update_lesson(&self, input: UpdateLessonInput) -> AppResult<LessonRecord> {
        let conn = self.lock_conn()?;
        let existing = Self::query_lesson_by_id(&conn, &input.id)?;
        let now = Utc::now().to_rfc3339();

        let title = match input.title {
            Some(t) => {
                let trimmed = t.trim().to_string();
                if trimmed.is_empty() || trimmed.len() > 160 {
                    return Err(AppError::Validation(
                        "Lesson title must be between 1 and 160 characters".into(),
                    ));
                }
                trimmed
            }
            None => existing.title,
        };
        let description = input
            .description
            .map(|d| d.trim().to_string())
            .unwrap_or(existing.description);
        let topic_id = input.topic_id.unwrap_or(existing.topic_id);
        let estimated_minutes = input
            .estimated_minutes
            .map(|m| m.clamp(1, 300))
            .unwrap_or(existing.estimated_minutes);
        let status = match input.status {
            Some(s) => {
                if !matches!(s.as_str(), "draft" | "ready" | "in_progress" | "completed") {
                    return Err(AppError::Validation(format!("Invalid lesson status '{s}'")));
                }
                s
            }
            None => existing.status,
        };

        conn.execute(
            "UPDATE lessons
             SET topic_id = ?1, title = ?2, description = ?3, estimated_minutes = ?4, status = ?5, updated_at = ?6
             WHERE id = ?7",
            params![topic_id, title, description, estimated_minutes, status, now, input.id],
        )?;

        Self::query_lesson_by_id(&conn, &input.id)
    }

    pub fn delete_lesson(&self, lesson_id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let asset_paths: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT relative_path FROM context_assets WHERE lesson_id = ?1",
            )?;
            let rows = stmt
                .query_map(params![lesson_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let affected = conn.execute("DELETE FROM lessons WHERE id = ?1", params![lesson_id])?;
        if affected == 0 {
            return Err(AppError::Validation(format!(
                "Lesson '{lesson_id}' not found"
            )));
        }
        drop(conn);

        for rel in asset_paths {
            let _ = std::fs::remove_file(self.app_data_dir.join(rel));
        }
        Ok(())
    }

    pub fn reorder_lessons(&self, input: ReorderLessonsInput) -> AppResult<Vec<LessonRecord>> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        for (idx, lesson_id) in input.lesson_ids.iter().enumerate() {
            conn.execute(
                "UPDATE lessons SET sort_order = ?1, updated_at = ?2 WHERE id = ?3 AND course_id = ?4",
                params![idx as i64, now, lesson_id, input.course_id],
            )?;
        }
        Self::query_lessons(&conn, &input.course_id)
    }

    // ========================================================================
    // CONCEPTS CRUD (with automatic lesson time estimation)
    // ========================================================================

    pub fn list_concepts(&self, lesson_id: &str) -> AppResult<Vec<ConceptRecord>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, lesson_id, title, sort_order, teaching_goal, slide_deck_json,
                    student_prompt_context, mentor_prompt_context, question_bank_json,
                    created_at, updated_at
             FROM concepts
             WHERE lesson_id = ?1
             ORDER BY sort_order ASC, created_at ASC",
        )?;

        let rows = stmt
            .query_map(params![lesson_id], |row| {
                Ok(ConceptRecord {
                    id: row.get(0)?,
                    lesson_id: row.get(1)?,
                    title: row.get(2)?,
                    sort_order: row.get(3)?,
                    teaching_goal: row.get(4)?,
                    slide_deck_json: row.get(5)?,
                    student_prompt_context: row.get(6)?,
                    mentor_prompt_context: row.get(7)?,
                    question_bank_json: row.get(8)?,
                    created_at: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(rows)
    }

    pub fn get_concept_by_id(&self, concept_id: &str) -> AppResult<ConceptRecord> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT id, lesson_id, title, sort_order, teaching_goal, slide_deck_json,
                    student_prompt_context, mentor_prompt_context, question_bank_json,
                    created_at, updated_at
             FROM concepts WHERE id = ?1",
            params![concept_id],
            |row| {
                Ok(ConceptRecord {
                    id: row.get(0)?,
                    lesson_id: row.get(1)?,
                    title: row.get(2)?,
                    sort_order: row.get(3)?,
                    teaching_goal: row.get(4)?,
                    slide_deck_json: row.get(5)?,
                    student_prompt_context: row.get(6)?,
                    mentor_prompt_context: row.get(7)?,
                    question_bank_json: row.get(8)?,
                    created_at: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::Validation(format!("Concept '{concept_id}' not found")))
    }

    pub fn create_concept(&self, input: CreateConceptInput) -> AppResult<ConceptRecord> {
        let title = input.title.trim();
        if title.is_empty() || title.len() > 160 {
            return Err(AppError::Validation(
                "Concept title must be between 1 and 160 characters".into(),
            ));
        }

        let conn = self.lock_conn()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let next_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM concepts WHERE lesson_id = ?1",
            params![input.lesson_id],
            |r| r.get(0),
        )?;

        let teaching_goal = input.teaching_goal.unwrap_or_default().trim().to_string();
        let slide_deck_json = input.slide_deck_json.unwrap_or_else(|| "[]".into());
        let student_prompt_context = input.student_prompt_context.unwrap_or_default();
        let mentor_prompt_context = input.mentor_prompt_context.unwrap_or_default();
        let question_bank_json = input.question_bank_json.unwrap_or_else(|| "[]".into());

        conn.execute(
            "INSERT INTO concepts (
                id, lesson_id, title, sort_order, teaching_goal, slide_deck_json,
                student_prompt_context, mentor_prompt_context, question_bank_json,
                created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            params![
                id,
                input.lesson_id,
                title,
                next_order,
                teaching_goal,
                slide_deck_json,
                student_prompt_context,
                mentor_prompt_context,
                question_bank_json,
                now
            ],
        )?;

        Self::recompute_lesson_estimate(&conn, &input.lesson_id, &now)?;

        Ok(ConceptRecord {
            id,
            lesson_id: input.lesson_id,
            title: title.to_string(),
            sort_order: next_order,
            teaching_goal,
            slide_deck_json,
            student_prompt_context,
            mentor_prompt_context,
            question_bank_json,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_concept(&self, input: UpdateConceptInput) -> AppResult<ConceptRecord> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();

        let existing = conn
            .query_row(
                "SELECT lesson_id, title, sort_order, teaching_goal, slide_deck_json,
                        student_prompt_context, mentor_prompt_context, question_bank_json, created_at
                 FROM concepts WHERE id = ?1",
                params![input.id],
                |row| {
                    Ok(ConceptRecord {
                        id: input.id.clone(),
                        lesson_id: row.get(0)?,
                        title: row.get(1)?,
                        sort_order: row.get(2)?,
                        teaching_goal: row.get(3)?,
                        slide_deck_json: row.get(4)?,
                        student_prompt_context: row.get(5)?,
                        mentor_prompt_context: row.get(6)?,
                        question_bank_json: row.get(7)?,
                        created_at: row.get(8)?,
                        updated_at: now.clone(),
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::Validation(format!("Concept '{}' not found", input.id)))?;

        let title = match input.title {
            Some(t) => {
                let trimmed = t.trim().to_string();
                if trimmed.is_empty() || trimmed.len() > 160 {
                    return Err(AppError::Validation(
                        "Concept title must be between 1 and 160 characters".into(),
                    ));
                }
                trimmed
            }
            None => existing.title,
        };
        let teaching_goal = input
            .teaching_goal
            .map(|s| s.trim().to_string())
            .unwrap_or(existing.teaching_goal);
        let slide_deck_json = input.slide_deck_json.unwrap_or(existing.slide_deck_json);
        let student_prompt_context = input
            .student_prompt_context
            .unwrap_or(existing.student_prompt_context);
        let mentor_prompt_context = input
            .mentor_prompt_context
            .unwrap_or(existing.mentor_prompt_context);
        let question_bank_json = input
            .question_bank_json
            .unwrap_or(existing.question_bank_json);

        conn.execute(
            "UPDATE concepts
             SET title = ?1, teaching_goal = ?2, slide_deck_json = ?3,
                 student_prompt_context = ?4, mentor_prompt_context = ?5,
                 question_bank_json = ?6, updated_at = ?7
             WHERE id = ?8",
            params![
                title,
                teaching_goal,
                slide_deck_json,
                student_prompt_context,
                mentor_prompt_context,
                question_bank_json,
                now,
                input.id
            ],
        )?;

        Self::recompute_lesson_estimate(&conn, &existing.lesson_id, &now)?;

        Ok(ConceptRecord {
            id: input.id,
            lesson_id: existing.lesson_id,
            title,
            sort_order: existing.sort_order,
            teaching_goal,
            slide_deck_json,
            student_prompt_context,
            mentor_prompt_context,
            question_bank_json,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn delete_concept(&self, concept_id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let lesson_id: Option<String> = conn
            .query_row(
                "SELECT lesson_id FROM concepts WHERE id = ?1",
                params![concept_id],
                |r| r.get(0),
            )
            .optional()?;

        let Some(lesson_id) = lesson_id else {
            return Err(AppError::Validation(format!(
                "Concept '{concept_id}' not found"
            )));
        };

        conn.execute("DELETE FROM concepts WHERE id = ?1", params![concept_id])?;
        Self::recompute_lesson_estimate(&conn, &lesson_id, &Utc::now().to_rfc3339())?;
        Ok(())
    }

    // ========================================================================
    // CONTEXT VAULT (Course-level & Lesson-level)
    // ========================================================================

    pub fn add_context_asset_path(
        &self,
        input: AddContextAssetPathInput,
    ) -> AppResult<ContextAssetRecord> {
        let path = Path::new(&input.file_path);
        let filename = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| AppError::Validation("Invalid file path".into()))?
            .to_string();
        let bytes = std::fs::read(path)?;
        self.add_context_asset_bytes(AddContextAssetBytesInput {
            course_id: input.course_id,
            lesson_id: input.lesson_id,
            filename,
            bytes,
            asset_kind: input.asset_kind,
        })
    }

    pub fn add_context_asset_bytes(
        &self,
        input: AddContextAssetBytesInput,
    ) -> AppResult<ContextAssetRecord> {
        if input.filename.trim().is_empty() {
            return Err(AppError::Validation("Filename cannot be empty".into()));
        }

        let (mime_type, default_kind) = detect_mime_and_default_kind(&input.filename);
        let asset_kind = match input.asset_kind.as_deref() {
            Some(k) if !k.trim().is_empty() => validate_asset_kind(k.trim())?,
            _ => default_kind,
        };

        let asset_id = Uuid::new_v4().to_string();
        let rel_path = save_asset_bytes(
            &self.app_data_dir,
            &input.course_id,
            &asset_id,
            &input.filename,
            &input.bytes,
        )?;

        let (page_count, pages) = extract_context_pages(&input.filename, mime_type, &input.bytes);
        let file_size_bytes = input.bytes.len() as i64;

        self.insert_imported_context_asset(
            &asset_id,
            &input.course_id,
            input.lesson_id.as_deref(),
            &input.filename,
            &rel_path,
            mime_type,
            file_size_bytes,
            page_count,
            asset_kind,
            &pages,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_imported_context_asset(
        &self,
        asset_id: &str,
        course_id: &str,
        lesson_id: Option<&str>,
        original_filename: &str,
        relative_path: &str,
        mime_type: &str,
        file_size_bytes: i64,
        page_count: Option<i64>,
        asset_kind: &str,
        pages: &[ContextPageExcerpt],
    ) -> AppResult<ContextAssetRecord> {
        let valid_kind = validate_asset_kind(asset_kind)?;
        let pages_json = serde_json::to_string(pages)?;
        let preview = build_excerpt_preview(pages, mime_type);
        let now = Utc::now().to_rfc3339();

        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO context_assets (
                id, course_id, lesson_id, original_filename, relative_path,
                mime_type, file_size_bytes, page_count, extracted_text_json, asset_kind, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                asset_id,
                course_id,
                lesson_id,
                original_filename,
                relative_path,
                mime_type,
                file_size_bytes,
                page_count,
                pages_json,
                valid_kind,
                now
            ],
        )?;

        Ok(ContextAssetRecord {
            id: asset_id.to_string(),
            course_id: course_id.to_string(),
            lesson_id: lesson_id.map(|s| s.to_string()),
            original_filename: original_filename.to_string(),
            relative_path: relative_path.to_string(),
            mime_type: mime_type.to_string(),
            file_size_bytes,
            page_count,
            asset_kind: valid_kind.to_string(),
            excerpt_preview: preview,
            created_at: now,
        })
    }

    pub fn list_context_assets(
        &self,
        course_id: &str,
        lesson_id: Option<&str>,
        include_course_level: bool,
    ) -> AppResult<Vec<ContextAssetRecord>> {
        let conn = self.lock_conn()?;
        Self::query_context_assets(&conn, course_id, lesson_id, include_course_level)
    }

    pub fn get_context_asset_preview(&self, asset_id: &str) -> AppResult<ContextAssetPreview> {
        let conn = self.lock_conn()?;
        let row = conn
            .query_row(
                "SELECT id, course_id, lesson_id, original_filename, relative_path,
                        mime_type, file_size_bytes, page_count, extracted_text_json, asset_kind, created_at
                 FROM context_assets WHERE id = ?1",
                params![asset_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, i64>(6)?,
                        r.get::<_, Option<i64>>(7)?,
                        r.get::<_, String>(8)?,
                        r.get::<_, String>(9)?,
                        r.get::<_, String>(10)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| AppError::Validation(format!("Context asset '{asset_id}' not found")))?;

        let pages: Vec<ContextPageExcerpt> = serde_json::from_str(&row.8).unwrap_or_default();
        let preview = build_excerpt_preview(&pages, &row.5);

        Ok(ContextAssetPreview {
            asset: ContextAssetRecord {
                id: row.0,
                course_id: row.1,
                lesson_id: row.2,
                original_filename: row.3,
                relative_path: row.4,
                mime_type: row.5,
                file_size_bytes: row.6,
                page_count: row.7,
                asset_kind: row.9,
                excerpt_preview: preview,
                created_at: row.10,
            },
            pages,
        })
    }

    pub fn update_context_asset_kind(
        &self,
        input: UpdateContextAssetKindInput,
    ) -> AppResult<ContextAssetRecord> {
        let valid_kind = validate_asset_kind(input.asset_kind.trim())?;
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "UPDATE context_assets SET asset_kind = ?1 WHERE id = ?2",
            params![valid_kind, input.id],
        )?;
        if affected == 0 {
            return Err(AppError::Validation(format!(
                "Context asset '{}' not found",
                input.id
            )));
        }
        drop(conn);
        Ok(self.get_context_asset_preview(&input.id)?.asset)
    }

    pub fn delete_context_asset(&self, asset_id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let rel_path: Option<String> = conn
            .query_row(
                "SELECT relative_path FROM context_assets WHERE id = ?1",
                params![asset_id],
                |r| r.get(0),
            )
            .optional()?;

        let Some(rel_path) = rel_path else {
            return Err(AppError::Validation(format!(
                "Context asset '{asset_id}' not found"
            )));
        };

        conn.execute("DELETE FROM context_assets WHERE id = ?1", params![asset_id])?;
        drop(conn);

        let full_path = self.app_data_dir.join(rel_path);
        if full_path.exists() {
            let _ = std::fs::remove_file(full_path);
        }
        Ok(())
    }

    // ========================================================================
    // INTERNAL QUERY HELPERS
    // ========================================================================

    fn parse_tags(raw: &str) -> Vec<String> {
        serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
    }

    fn normalize_tags(raw: Vec<String>) -> Vec<String> {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for item in raw {
            let cleaned = item.trim().trim_start_matches('#').trim();
            if cleaned.is_empty() {
                continue;
            }
            let truncated: String = cleaned.chars().take(40).collect();
            let key = truncated.to_ascii_lowercase();
            if seen.insert(key) {
                out.push(truncated);
                if out.len() >= 16 {
                    break;
                }
            }
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn build_course_summary(
        conn: &Connection,
        id: String,
        title: String,
        description: String,
        accent_color: String,
        tags: Vec<String>,
        sort_order: i64,
        created_at: String,
        updated_at: String,
    ) -> AppResult<CourseSummary> {
        let now = Utc::now().to_rfc3339();
        let topics_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM topics WHERE course_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        let lessons_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM lessons WHERE course_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        let completed_lessons_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM lessons WHERE course_id = ?1 AND status = 'completed'",
            params![id],
            |r| r.get(0),
        )?;
        let concepts_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM concepts c JOIN lessons l ON l.id = c.lesson_id WHERE l.course_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        let assets_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM context_assets WHERE course_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        let due_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM fsrs_states f
             JOIN concepts c ON c.id = f.concept_id
             JOIN lessons l ON l.id = c.lesson_id
             WHERE l.course_id = ?1 AND f.due_at <= ?2",
            params![id, now],
            |r| r.get(0),
        )?;
        let next_lesson: Option<(String, i64)> = conn
            .query_row(
                "SELECT title, estimated_minutes FROM lessons
                 WHERE course_id = ?1 AND status != 'completed'
                 ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'ready' THEN 1 ELSE 2 END, sort_order ASC
                 LIMIT 1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;

        Ok(CourseSummary {
            id,
            title,
            description,
            accent_color,
            tags,
            sort_order,
            topics_count,
            lessons_count,
            completed_lessons_count,
            concepts_count,
            assets_count,
            due_count,
            next_lesson_title: next_lesson.as_ref().map(|x| x.0.clone()),
            next_lesson_minutes: next_lesson.map(|x| x.1),
            created_at,
            updated_at,
        })
    }

    fn query_topics(conn: &Connection, course_id: &str) -> AppResult<Vec<TopicRecord>> {
        let mut stmt = conn.prepare(
            "SELECT id, course_id, title, description, sort_order, created_at, updated_at
             FROM topics WHERE course_id = ?1
             ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![course_id], |r| {
                Ok(TopicRecord {
                    id: r.get(0)?,
                    course_id: r.get(1)?,
                    title: r.get(2)?,
                    description: r.get(3)?,
                    sort_order: r.get(4)?,
                    created_at: r.get(5)?,
                    updated_at: r.get(6)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn query_lessons(conn: &Connection, course_id: &str) -> AppResult<Vec<LessonRecord>> {
        let mut stmt = conn.prepare(
            "SELECT l.id, l.course_id, l.topic_id, l.title, l.description,
                    l.estimated_minutes, l.status, l.tags_json, l.sort_order, l.created_at, l.updated_at,
                    (SELECT COUNT(*) FROM concepts c WHERE c.lesson_id = l.id) AS concept_count,
                    (SELECT COUNT(*) FROM context_assets a WHERE a.lesson_id = l.id) AS lesson_asset_count
             FROM lessons l
             WHERE l.course_id = ?1
             ORDER BY l.sort_order ASC, l.created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![course_id], |r| {
                let tags_raw: String = r.get(7)?;
                Ok(LessonRecord {
                    id: r.get(0)?,
                    course_id: r.get(1)?,
                    topic_id: r.get(2)?,
                    title: r.get(3)?,
                    description: r.get(4)?,
                    estimated_minutes: r.get(5)?,
                    status: r.get(6)?,
                    tags: Self::parse_tags(&tags_raw),
                    sort_order: r.get(8)?,
                    created_at: r.get(9)?,
                    updated_at: r.get(10)?,
                    concept_count: r.get(11)?,
                    lesson_asset_count: r.get(12)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn query_lesson_by_id(conn: &Connection, lesson_id: &str) -> AppResult<LessonRecord> {
        conn.query_row(
            "SELECT l.id, l.course_id, l.topic_id, l.title, l.description,
                    l.estimated_minutes, l.status, l.tags_json, l.sort_order, l.created_at, l.updated_at,
                    (SELECT COUNT(*) FROM concepts c WHERE c.lesson_id = l.id) AS concept_count,
                    (SELECT COUNT(*) FROM context_assets a WHERE a.lesson_id = l.id) AS lesson_asset_count
             FROM lessons l
             WHERE l.id = ?1",
            params![lesson_id],
            |r| {
                let tags_raw: String = r.get(7)?;
                Ok(LessonRecord {
                    id: r.get(0)?,
                    course_id: r.get(1)?,
                    topic_id: r.get(2)?,
                    title: r.get(3)?,
                    description: r.get(4)?,
                    estimated_minutes: r.get(5)?,
                    status: r.get(6)?,
                    tags: Self::parse_tags(&tags_raw),
                    sort_order: r.get(8)?,
                    created_at: r.get(9)?,
                    updated_at: r.get(10)?,
                    concept_count: r.get(11)?,
                    lesson_asset_count: r.get(12)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::Validation(format!("Lesson '{lesson_id}' not found")))
    }

    fn query_context_assets(
        conn: &Connection,
        course_id: &str,
        lesson_id: Option<&str>,
        include_course_level: bool,
    ) -> AppResult<Vec<ContextAssetRecord>> {
        let mut results = Vec::new();
        let sql = match (lesson_id, include_course_level) {
            (Some(_), true) => {
                "SELECT id, course_id, lesson_id, original_filename, relative_path,
                        mime_type, file_size_bytes, page_count, extracted_text_json, asset_kind, created_at
                 FROM context_assets
                 WHERE course_id = ?1 AND (lesson_id IS NULL OR lesson_id = ?2)
                 ORDER BY created_at DESC"
            }
            (Some(_), false) => {
                "SELECT id, course_id, lesson_id, original_filename, relative_path,
                        mime_type, file_size_bytes, page_count, extracted_text_json, asset_kind, created_at
                 FROM context_assets
                 WHERE course_id = ?1 AND lesson_id = ?2
                 ORDER BY created_at DESC"
            }
            (None, _) => {
                "SELECT id, course_id, lesson_id, original_filename, relative_path,
                        mime_type, file_size_bytes, page_count, extracted_text_json, asset_kind, created_at
                 FROM context_assets
                 WHERE course_id = ?1
                 ORDER BY created_at DESC"
            }
        };

        let mut stmt = conn.prepare(sql)?;
        let mapper = |r: &rusqlite::Row<'_>| {
            let mime: String = r.get(5)?;
            let extracted_json: String = r.get(8)?;
            let pages: Vec<ContextPageExcerpt> =
                serde_json::from_str(&extracted_json).unwrap_or_default();
            let preview = build_excerpt_preview(&pages, &mime);
            Ok(ContextAssetRecord {
                id: r.get(0)?,
                course_id: r.get(1)?,
                lesson_id: r.get(2)?,
                original_filename: r.get(3)?,
                relative_path: r.get(4)?,
                mime_type: mime,
                file_size_bytes: r.get(6)?,
                page_count: r.get(7)?,
                asset_kind: r.get(9)?,
                excerpt_preview: preview,
                created_at: r.get(10)?,
            })
        };

        if let Some(lid) = lesson_id {
            for row in stmt.query_map(params![course_id, lid], mapper)? {
                results.push(row?);
            }
        } else {
            for row in stmt.query_map(params![course_id], mapper)? {
                results.push(row?);
            }
        }

        Ok(results)
    }

    fn recompute_lesson_estimate(
        conn: &Connection,
        lesson_id: &str,
        now: &str,
    ) -> AppResult<()> {
        let mut stmt = conn.prepare(
            "SELECT slide_deck_json, question_bank_json FROM concepts WHERE lesson_id = ?1",
        )?;
        let rows: Vec<(String, String)> = stmt
            .query_map(params![lesson_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        if rows.is_empty() {
            return Ok(());
        }

        // Baseline: ~5 min per concept (learning + Feynman teaching), plus extra time for deeper slides/questions
        let mut total_minutes = 0i64;
        for (slides_json, questions_json) in &rows {
            let slide_count = serde_json::from_str::<Vec<serde_json::Value>>(slides_json)
                .map(|v| v.len() as i64)
                .unwrap_or(0);
            let q_count = serde_json::from_str::<Vec<serde_json::Value>>(questions_json)
                .map(|v| v.len() as i64)
                .unwrap_or(0);
            total_minutes += 5 + (slide_count / 2) + q_count;
        }
        let clamped = total_minutes.clamp(5, 180);

        conn.execute(
            "UPDATE lessons SET estimated_minutes = ?1, updated_at = ?2 WHERE id = ?3",
            params![clamped, now, lesson_id],
        )?;
        Ok(())
    }

    fn query_profile(conn: &Connection) -> AppResult<UserProfile> {
        conn.query_row(
            "SELECT display_name, avatar_config_json, xp, level, gems,
                    streak_count, last_streak_date, streak_freezes,
                    active_boost_multiplier, active_boost_expires_at,
                    active_student_agent_id, active_mentor_agent_id,
                    daily_chest_last_claimed_date
             FROM user_profile WHERE id = 1",
            [],
            |row| {
                let avatar_raw: String = row.get(1)?;
                let avatar_config =
                    serde_json::from_str::<AvatarConfig>(&avatar_raw).unwrap_or_default();
                let level: i64 = row.get(3)?;
                Ok(UserProfile {
                    display_name: row.get(0)?,
                    avatar_config,
                    xp: row.get(2)?,
                    level,
                    xp_for_next_level: xp_required_for_next_level(level),
                    gems: row.get(4)?,
                    streak_count: row.get(5)?,
                    last_streak_date: row.get(6)?,
                    streak_freezes: row.get(7)?,
                    active_boost_multiplier: row.get(8)?,
                    active_boost_expires_at: row.get(9)?,
                    active_student_agent_id: row.get(10)?,
                    active_mentor_agent_id: row.get(11)?,
                    daily_chest_last_claimed_date: row.get(12)?,
                })
            },
        )
        .map_err(AppError::from)
    }

    fn query_settings(conn: &Connection) -> AppResult<AppSettings> {
        conn.query_row(
            "SELECT ai_tier, ai_provider_id, ai_config_json, mcp_enabled,
                    tts_provider, tts_voice_id, tts_speed, stt_provider,
                    sfx_muted, sfx_volume, animation_intensity
             FROM app_settings WHERE id = 1",
            [],
            |row| {
                let mcp_enabled: i64 = row.get(3)?;
                let sfx_muted: i64 = row.get(8)?;
                Ok(AppSettings {
                    ai_tier: row.get(0)?,
                    ai_provider_id: row.get(1)?,
                    ai_config_json: row.get(2)?,
                    mcp_enabled: mcp_enabled != 0,
                    tts_provider: row.get(4)?,
                    tts_voice_id: row.get(5)?,
                    tts_speed: row.get(6)?,
                    stt_provider: row.get(7)?,
                    sfx_muted: sfx_muted != 0,
                    sfx_volume: row.get(9)?,
                    animation_intensity: row.get(10)?,
                })
            },
        )
        .map_err(AppError::from)
    }

    fn query_counts(conn: &Connection) -> AppResult<WorkspaceCounts> {
        let now = Utc::now().to_rfc3339();
        let courses_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM courses", [], |r| r.get(0))?;
        let lessons_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM lessons", [], |r| r.get(0))?;
        let concepts_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM concepts", [], |r| r.get(0))?;
        let due_reviews_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM fsrs_states WHERE due_at <= ?1",
            params![now],
            |r| r.get(0),
        )?;

        Ok(WorkspaceCounts {
            courses_count,
            lessons_count,
            concepts_count,
            due_reviews_count,
        })
    }

    /// Global full-workspace search across courses, topics, lessons, concepts, tags, and
    /// Context Vault assets (filename + extracted page snippets).
    pub fn global_search(&self, query: &str, limit: usize) -> AppResult<Vec<GlobalSearchHit>> {
        let q = query.trim().to_lowercase();
        let max_hits = limit.clamp(5, 80);
        let conn = self.lock_conn()?;
        let mut hits: Vec<(i32, GlobalSearchHit)> = Vec::new();

        // 1. Courses
        {
            let mut stmt = conn.prepare(
                "SELECT id, title, description, tags_json FROM courses ORDER BY sort_order ASC, updated_at DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })?;
            for row in rows.flatten() {
                let (id, title, description, tags_json) = row;
                let tags = Self::parse_tags(&tags_json);
                if q.is_empty() {
                    hits.push((
                        90,
                        GlobalSearchHit {
                            kind: "course".into(),
                            id: id.clone(),
                            title: title.clone(),
                            subtitle: if description.trim().is_empty() {
                                "Course".into()
                            } else {
                                description.clone()
                            },
                            course_id: id,
                            course_title: title,
                            lesson_id: None,
                            tags,
                            snippet: None,
                        },
                    ));
                    continue;
                }
                let tl = title.to_lowercase();
                let dl = description.to_lowercase();
                let tag_hit = tags.iter().any(|t| t.to_lowercase().contains(&q));
                if tl.contains(&q) || dl.contains(&q) || tag_hit {
                    let score = if tl.starts_with(&q) {
                        120
                    } else if tl.contains(&q) {
                        105
                    } else if tag_hit {
                        95
                    } else {
                        75
                    };
                    hits.push((
                        score,
                        GlobalSearchHit {
                            kind: "course".into(),
                            id: id.clone(),
                            title: title.clone(),
                            subtitle: if description.trim().is_empty() {
                                "Course".into()
                            } else {
                                description.clone()
                            },
                            course_id: id,
                            course_title: title,
                            lesson_id: None,
                            tags,
                            snippet: None,
                        },
                    ));
                }
            }
        }

        // 2. Topics
        if !q.is_empty() {
            let mut stmt = conn.prepare(
                "SELECT t.id, t.title, t.description, c.id, c.title
                 FROM topics t
                 JOIN courses c ON c.id = t.course_id
                 ORDER BY t.sort_order ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })?;
            for row in rows.flatten() {
                let (id, title, description, course_id, course_title) = row;
                let tl = title.to_lowercase();
                let dl = description.to_lowercase();
                if tl.contains(&q) || dl.contains(&q) {
                    let score = if tl.contains(&q) { 92 } else { 70 };
                    hits.push((
                        score,
                        GlobalSearchHit {
                            kind: "topic".into(),
                            id,
                            title,
                            subtitle: format!("Topic in {course_title}"),
                            course_id,
                            course_title,
                            lesson_id: None,
                            tags: vec![],
                            snippet: if description.trim().is_empty() {
                                None
                            } else {
                                Some(description)
                            },
                        },
                    ));
                }
            }
        }

        // 3. Lessons
        {
            let mut stmt = conn.prepare(
                "SELECT l.id, l.title, l.description, l.tags_json, l.status, c.id, c.title, COALESCE(t.title, '')
                 FROM lessons l
                 JOIN courses c ON c.id = l.course_id
                 LEFT JOIN topics t ON t.id = l.topic_id
                 ORDER BY l.updated_at DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                ))
            })?;
            let mut empty_lesson_count = 0usize;
            for row in rows.flatten() {
                let (id, title, description, tags_json, status, course_id, course_title, topic_title) =
                    row;
                let tags = Self::parse_tags(&tags_json);
                let path_sub = if topic_title.is_empty() {
                    format!("{course_title} · {status}")
                } else {
                    format!("{course_title} / {topic_title} · {status}")
                };

                if q.is_empty() {
                    if empty_lesson_count < 8 {
                        empty_lesson_count += 1;
                        hits.push((
                            80,
                            GlobalSearchHit {
                                kind: "lesson".into(),
                                id: id.clone(),
                                title,
                                subtitle: path_sub,
                                course_id,
                                course_title,
                                lesson_id: Some(id),
                                tags,
                                snippet: None,
                            },
                        ));
                    }
                    continue;
                }

                let tl = title.to_lowercase();
                let dl = description.to_lowercase();
                let tag_hit = tags.iter().any(|t| t.to_lowercase().contains(&q));
                if tl.contains(&q) || dl.contains(&q) || tag_hit {
                    let score = if tl.starts_with(&q) {
                        115
                    } else if tl.contains(&q) {
                        100
                    } else if tag_hit {
                        92
                    } else {
                        72
                    };
                    hits.push((
                        score,
                        GlobalSearchHit {
                            kind: "lesson".into(),
                            id: id.clone(),
                            title,
                            subtitle: path_sub,
                            course_id,
                            course_title,
                            lesson_id: Some(id),
                            tags,
                            snippet: if description.trim().is_empty() {
                                None
                            } else {
                                Some(description)
                            },
                        },
                    ));
                }
            }
        }

        // 4. Concepts
        if !q.is_empty() {
            let mut stmt = conn.prepare(
                "SELECT k.id, k.title, k.teaching_goal, l.id, l.title, c.id, c.title
                 FROM concepts k
                 JOIN lessons l ON l.id = k.lesson_id
                 JOIN courses c ON c.id = l.course_id
                 ORDER BY k.sort_order ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                ))
            })?;
            for row in rows.flatten() {
                let (id, title, goal, lesson_id, lesson_title, course_id, course_title) = row;
                let tl = title.to_lowercase();
                let gl = goal.to_lowercase();
                if tl.contains(&q) || gl.contains(&q) {
                    let score = if tl.contains(&q) { 96 } else { 74 };
                    hits.push((
                        score,
                        GlobalSearchHit {
                            kind: "concept".into(),
                            id,
                            title,
                            subtitle: format!("{course_title} · {lesson_title}"),
                            course_id,
                            course_title,
                            lesson_id: Some(lesson_id),
                            tags: vec![],
                            snippet: if goal.trim().is_empty() {
                                None
                            } else {
                                Some(goal)
                            },
                        },
                    ));
                }
            }

            // 5. Context Vault Assets (filename, kind, extracted page text)
            let mut stmt = conn.prepare(
                "SELECT a.id, a.original_filename, a.asset_kind, a.extracted_text_json, a.lesson_id, c.id, c.title
                 FROM context_assets a
                 JOIN courses c ON c.id = a.course_id
                 ORDER BY a.created_at DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                ))
            })?;
            for row in rows.flatten() {
                let (id, filename, asset_kind, extracted_json, lesson_id, course_id, course_title) =
                    row;
                let fl = filename.to_lowercase();
                let kl = asset_kind.to_lowercase();
                let mut matched_snippet: Option<String> = None;
                let mut score = 0;

                if fl.contains(&q) {
                    score = 88;
                } else if kl.contains(&q) {
                    score = 68;
                }

                if score == 0 {
                    if let Ok(pages) =
                        serde_json::from_str::<Vec<ContextPageExcerpt>>(&extracted_json)
                    {
                        for p in pages {
                            let lower = p.text.to_lowercase();
                            if let Some(byte_idx) = lower.find(&q) {
                                // Safe char-boundary snippet window
                                let chars: Vec<char> = p.text.chars().collect();
                                let char_pos = p.text[..byte_idx].chars().count();
                                let start = char_pos.saturating_sub(36);
                                let end = (char_pos + 110).min(chars.len());
                                let raw: String = chars[start..end].iter().collect();
                                let cleaned = raw.replace('\n', " ").trim().to_string();
                                matched_snippet = Some(format!("p.{}: …{}…", p.page_number, cleaned));
                                score = 66;
                                break;
                            }
                        }
                    }
                }

                if score > 0 {
                    hits.push((
                        score,
                        GlobalSearchHit {
                            kind: "asset".into(),
                            id,
                            title: filename,
                            subtitle: format!("{course_title} · Vault ({})", asset_kind.replace('_', " ")),
                            course_id,
                            course_title,
                            lesson_id,
                            tags: vec![],
                            snippet: matched_snippet,
                        },
                    ));
                }
            }
        }

        hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.title.cmp(&b.1.title)));
        Ok(hits.into_iter().take(max_hits).map(|(_, h)| h).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::{export_course_bytes, export_lesson_bytes, import_archive_bytes};

    #[test]
    fn initializes_migrations_and_seeds_defaults() {
        let db = Database::open_in_memory().expect("in-memory sqlite should open");
        let state = db
            .get_bootstrap_state()
            .expect("bootstrap state should load");

        assert_eq!(state.profile.display_name, "Learner");
        assert_eq!(state.profile.level, 1);
        assert_eq!(state.profile.xp_for_next_level, 100);
        assert_eq!(state.profile.gems, 150);
        assert_eq!(state.profile.active_student_agent_id, "alex");
        assert_eq!(state.profile.active_mentor_agent_id, "coach_vera");
        assert_eq!(state.settings.sfx_volume, 70);
        assert!(!state.settings.sfx_muted);
        assert_eq!(state.settings.animation_intensity, "full");
        assert_eq!(state.counts.courses_count, 0);
    }

    #[test]
    fn updates_preferences_and_validates_bounds() {
        let db = Database::open_in_memory().expect("in-memory sqlite should open");

        let updated = db
            .update_preferences(UpdatePreferencesInput {
                display_name: Some("Alex Rivera".into()),
                sfx_muted: Some(true),
                sfx_volume: Some(45),
                animation_intensity: Some("reduced".into()),
            })
            .expect("valid preference update should succeed");

        assert_eq!(updated.profile.display_name, "Alex Rivera");
        assert!(updated.settings.sfx_muted);
        assert_eq!(updated.settings.sfx_volume, 45);
        assert_eq!(updated.settings.animation_intensity, "reduced");

        assert!(db
            .update_preferences(UpdatePreferencesInput {
                display_name: None,
                sfx_muted: None,
                sfx_volume: Some(150),
                animation_intensity: None,
            })
            .is_err());

        assert!(db
            .update_preferences(UpdatePreferencesInput {
                display_name: None,
                sfx_muted: None,
                sfx_volume: None,
                animation_intensity: Some("turbo".into()),
            })
            .is_err());
    }

    #[test]
    fn xp_curve_follows_progressive_formula() {
        assert_eq!(xp_required_for_next_level(1), 100);
        assert_eq!(xp_required_for_next_level(2), 254);
        assert_eq!(xp_required_for_next_level(5), 878);
        assert_eq!(xp_required_for_next_level(10), 2238);
    }

    #[test]
    fn course_topic_lesson_concept_crud_and_nullable_topic_delete() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "A-Level Physics".into(),
                description: Some("AQA Specification".into()),
                accent_color: None,
            })
            .unwrap();

        let topic = db
            .create_topic(CreateTopicInput {
                course_id: course.id.clone(),
                title: "Waves & Superposition".into(),
                description: None,
            })
            .unwrap();

        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: Some(topic.id.clone()),
                title: "Interference & Path Difference".into(),
                description: None,
                estimated_minutes: Some(12),
            })
            .unwrap();

        assert_eq!(lesson.topic_id.as_deref(), Some(topic.id.as_str()));

        // Create 3 concepts -> auto-recomputes estimated_minutes to >= 15
        for idx in 1..=3 {
            db.create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: format!("Concept {idx}"),
                teaching_goal: Some("Explain clearly without jargon".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: None,
            })
            .unwrap();
        }

        let updated_lesson = db.get_lesson_by_id(&lesson.id).unwrap();
        assert_eq!(updated_lesson.concept_count, 3);
        assert_eq!(updated_lesson.estimated_minutes, 15);

        // Deleting a topic preserves the lesson with topic_id = None
        db.delete_topic(&topic.id).unwrap();
        let ungrouped = db.get_lesson_by_id(&lesson.id).unwrap();
        assert!(ungrouped.topic_id.is_none());
    }

    #[test]
    fn context_vault_and_explainee_archive_round_trip() {
        let src_db = Database::open_in_memory().unwrap();
        let course = src_db
            .create_course(CreateCourseInput {
                title: "A-Level Physics".into(),
                description: Some("Waves and Quantum".into()),
                accent_color: Some("#2563EB".into()),
            })
            .unwrap();

        let topic = src_db
            .create_topic(CreateTopicInput {
                course_id: course.id.clone(),
                title: "Topic 1: Waves".into(),
                description: None,
            })
            .unwrap();

        let lesson = src_db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: Some(topic.id.clone()),
                title: "Lesson 3: Interference".into(),
                description: Some("Two-source interference".into()),
                estimated_minutes: Some(20),
            })
            .unwrap();

        src_db
            .create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: "Superposition Principle".into(),
                teaching_goal: Some("Explain displacement addition".into()),
                slide_deck_json: Some(r#"[{"title":"Slide 1"}]"#.into()),
                student_prompt_context: Some("Ask about two speakers".into()),
                mentor_prompt_context: Some("Do not spoil path difference".into()),
                question_bank_json: None,
            })
            .unwrap();

        // Add course-level context and lesson-level context
        src_db
            .add_context_asset_bytes(AddContextAssetBytesInput {
                course_id: course.id.clone(),
                lesson_id: None,
                filename: "Physics_Syllabus.md".into(),
                bytes: b"# Waves Syllabus\nPath difference and coherence.".to_vec(),
                asset_kind: Some("notes".into()),
            })
            .unwrap();

        src_db
            .add_context_asset_bytes(AddContextAssetBytesInput {
                course_id: course.id.clone(),
                lesson_id: Some(lesson.id.clone()),
                filename: "Interference_Past_Paper.txt".into(),
                bytes: b"Q3b (4 marks): Explain silent spots between two speakers.".to_vec(),
                asset_kind: Some("past_paper".into()),
            })
            .unwrap();

        // 1) Whole-course .explainee export -> import into fresh DB
        let course_zip = export_course_bytes(&src_db, &course.id).unwrap();
        let dest_db = Database::open_in_memory().unwrap();
        let imported = import_archive_bytes(&dest_db, &course_zip, None).unwrap();

        assert_eq!(imported.export_kind, "course");
        assert_eq!(imported.topics_imported, 1);
        assert_eq!(imported.lessons_imported, 1);
        assert_eq!(imported.concepts_imported, 1);
        assert_eq!(imported.assets_imported, 2);

        let dest_detail = dest_db.get_course_detail(&imported.course_id).unwrap();
        assert_eq!(dest_detail.course.title, "A-Level Physics");
        assert_eq!(dest_detail.topics[0].title, "Topic 1: Waves");
        assert_eq!(
            dest_detail.lessons[0].topic_id.as_deref(),
            Some(dest_detail.topics[0].id.as_str())
        );
        assert_eq!(dest_detail.assets.len(), 2);

        // Verify disk files unpacked cleanly
        for asset in &dest_detail.assets {
            assert!(dest_db.app_data_dir().join(&asset.relative_path).exists());
        }

        // 2) Single-lesson .explainee export -> import into fresh DB preserving Topic
        let lesson_zip = export_lesson_bytes(&src_db, &lesson.id).unwrap();
        let third_db = Database::open_in_memory().unwrap();
        let lesson_import = import_archive_bytes(&third_db, &lesson_zip, None).unwrap();

        assert_eq!(lesson_import.export_kind, "lesson");
        assert_eq!(lesson_import.topics_imported, 1);
        assert_eq!(lesson_import.lessons_imported, 1);
        assert_eq!(lesson_import.concepts_imported, 1);
        assert_eq!(lesson_import.assets_imported, 2);

        let third_detail = third_db.get_course_detail(&lesson_import.course_id).unwrap();
        assert_eq!(third_detail.topics.len(), 1);
        assert_eq!(third_detail.topics[0].title, "Topic 1: Waves");
        assert_eq!(
            third_detail.lessons[0].topic_id.as_deref(),
            Some(third_detail.topics[0].id.as_str())
        );
    }

    #[test]
    fn global_search_matches_courses_lessons_tags_concepts_and_assets() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "Quantum Mechanics".into(),
                description: Some("Wavefunctions and operators".into()),
                accent_color: None,
            })
            .unwrap();
        db.set_course_tags(&course.id, vec!["Physics".into(), "Year-2".into()])
            .unwrap();
        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: None,
                title: "Photoelectric Effect".into(),
                description: Some("Threshold frequency and work function".into()),
                estimated_minutes: Some(15),
            })
            .unwrap();
        db.set_lesson_tags(&lesson.id, vec!["Exam-High-Yield".into()])
            .unwrap();
        db.create_concept(CreateConceptInput {
            lesson_id: lesson.id.clone(),
            title: "Stopping Potential".into(),
            teaching_goal: Some("Relate kinetic energy to stopping voltage".into()),
            slide_deck_json: None,
            student_prompt_context: None,
            mentor_prompt_context: None,
            question_bank_json: None,
        })
        .unwrap();
        db.add_context_asset_bytes(AddContextAssetBytesInput {
            course_id: course.id.clone(),
            lesson_id: Some(lesson.id.clone()),
            filename: "millikan_lab.md".into(),
            bytes: b"Planck constant h can be extracted from the gradient of stopping voltage."
                .to_vec(),
            asset_kind: Some("notes".into()),
        })
        .unwrap();

        // Search by tag
        let tag_hits = db.global_search("Exam-High-Yield", 20).unwrap();
        assert!(tag_hits.iter().any(|h| h.kind == "lesson" && h.id == lesson.id));

        // Search inside Context Vault extracted text
        let vault_hits = db.global_search("Planck constant", 20).unwrap();
        assert!(vault_hits
            .iter()
            .any(|h| h.kind == "asset" && h.title == "millikan_lab.md" && h.snippet.is_some()));

        // Search by concept title
        let concept_hits = db.global_search("Stopping Potential", 20).unwrap();
        assert!(concept_hits.iter().any(|h| h.kind == "concept"));

        // Empty query returns quick-jump items
        let recent = db.global_search("", 20).unwrap();
        assert!(!recent.is_empty());
    }
}
