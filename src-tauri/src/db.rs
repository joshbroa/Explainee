use std::path::PathBuf;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};
use crate::models::{
    xp_required_for_next_level, AppSettings, AvatarConfig, BootstrapState, UpdatePreferencesInput,
    UserProfile, WorkspaceCounts,
};

struct Migration {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[Migration {
    version: 1,
    name: "001_initial_schema",
    sql: include_str!("../migrations/001_initial_schema.sql"),
}];

pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Database {
    pub fn open(db_path: PathBuf) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&db_path)?;
        let db = Self {
            conn: Mutex::new(conn),
            path: db_path,
        };
        db.configure_and_migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
            path: PathBuf::from(":memory:"),
        };
        db.configure_and_migrate()?;
        Ok(db)
    }

    fn lock_conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::State("SQLite connection mutex poisoned".into()))
    }

    fn configure_and_migrate(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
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
                'web_speech', 'default', 1.0, 'web_speech',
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

        Ok(())
    }

    pub fn get_bootstrap_state(&self) -> AppResult<BootstrapState> {
        let conn = self.lock_conn()?;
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
}

#[cfg(test)]
mod tests {
    use super::*;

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

        let invalid_volume = db.update_preferences(UpdatePreferencesInput {
            display_name: None,
            sfx_muted: None,
            sfx_volume: Some(150),
            animation_intensity: None,
        });
        assert!(invalid_volume.is_err());

        let invalid_intensity = db.update_preferences(UpdatePreferencesInput {
            display_name: None,
            sfx_muted: None,
            sfx_volume: None,
            animation_intensity: Some("turbo".into()),
        });
        assert!(invalid_intensity.is_err());
    }

    #[test]
    fn xp_curve_follows_progressive_formula() {
        assert_eq!(xp_required_for_next_level(1), 100);
        assert_eq!(xp_required_for_next_level(2), 254);
        assert_eq!(xp_required_for_next_level(5), 878);
        assert_eq!(xp_required_for_next_level(10), 2238);
    }
}
