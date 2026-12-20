-- Explainee SQLite Schema — Migration 005 (Gamification: Daily Activity, Pending Chests & Best Streak)

ALTER TABLE user_profile ADD COLUMN best_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_profile ADD COLUMN last_freeze_notice_date TEXT;

CREATE TABLE IF NOT EXISTS daily_activity (
    activity_date TEXT PRIMARY KEY,
    lessons_completed INTEGER NOT NULL DEFAULT 0,
    consolidations_completed INTEGER NOT NULL DEFAULT 0,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    gems_earned INTEGER NOT NULL DEFAULT 0,
    streak_frozen INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pending_chests (
    id TEXT PRIMARY KEY,
    chest_source TEXT NOT NULL CHECK (chest_source IN ('daily_streak', 'level_milestone')),
    label TEXT NOT NULL,
    milestone_level INTEGER,
    created_at TEXT NOT NULL,
    opened_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_chests_unopened ON pending_chests(opened_at, created_at);
