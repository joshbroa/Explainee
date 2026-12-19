-- Explainee SQLite Schema — Migration 001 (Initial Foundation)
-- Runs with PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    display_name TEXT NOT NULL DEFAULT 'Learner',
    avatar_config_json TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    gems INTEGER NOT NULL DEFAULT 150,
    streak_count INTEGER NOT NULL DEFAULT 0,
    last_streak_date TEXT,
    streak_freezes INTEGER NOT NULL DEFAULT 0 CHECK (streak_freezes >= 0 AND streak_freezes <= 2),
    active_boost_multiplier REAL NOT NULL DEFAULT 1.0,
    active_boost_expires_at TEXT,
    active_student_agent_id TEXT NOT NULL DEFAULT 'alex',
    active_mentor_agent_id TEXT NOT NULL DEFAULT 'coach_vera',
    daily_chest_last_claimed_date TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    ai_tier TEXT NOT NULL DEFAULT 'cli',
    ai_provider_id TEXT NOT NULL DEFAULT 'mock_demo',
    ai_config_json TEXT NOT NULL DEFAULT '{}',
    mcp_enabled INTEGER NOT NULL DEFAULT 1,
    tts_provider TEXT NOT NULL DEFAULT 'web_speech',
    tts_voice_id TEXT NOT NULL DEFAULT 'default',
    tts_speed REAL NOT NULL DEFAULT 1.0,
    stt_provider TEXT NOT NULL DEFAULT 'web_speech',
    sfx_muted INTEGER NOT NULL DEFAULT 0,
    sfx_volume INTEGER NOT NULL DEFAULT 70 CHECK (sfx_volume >= 0 AND sfx_volume <= 100),
    animation_intensity TEXT NOT NULL DEFAULT 'full' CHECK (animation_intensity IN ('full', 'reduced', 'minimal')),
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#2563EB',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_topics_course_id ON topics(course_id, sort_order);

CREATE TABLE IF NOT EXISTS lessons (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    topic_id TEXT REFERENCES topics(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    estimated_minutes INTEGER NOT NULL DEFAULT 15,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'in_progress', 'completed')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lessons_course_id ON lessons(course_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_lessons_topic_id ON lessons(topic_id, sort_order);

CREATE TABLE IF NOT EXISTS concepts (
    id TEXT PRIMARY KEY,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    teaching_goal TEXT NOT NULL DEFAULT '',
    slide_deck_json TEXT NOT NULL DEFAULT '[]',
    student_prompt_context TEXT NOT NULL DEFAULT '',
    mentor_prompt_context TEXT NOT NULL DEFAULT '',
    question_bank_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_concepts_lesson_id ON concepts(lesson_id, sort_order);

CREATE TABLE IF NOT EXISTS context_assets (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,
    original_filename TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    page_count INTEGER,
    extracted_text_json TEXT NOT NULL DEFAULT '[]',
    asset_kind TEXT NOT NULL DEFAULT 'document' CHECK (asset_kind IN ('document', 'slides', 'past_paper', 'image', 'notes')),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_assets_course ON context_assets(course_id);
CREATE INDEX IF NOT EXISTS idx_context_assets_lesson ON context_assets(lesson_id);

CREATE TABLE IF NOT EXISTS lesson_sessions (
    id TEXT PRIMARY KEY,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    session_kind TEXT NOT NULL DEFAULT 'lesson' CHECK (session_kind IN ('lesson', 'consolidation')),
    current_step_index INTEGER NOT NULL DEFAULT 0,
    step_plan_json TEXT NOT NULL DEFAULT '[]',
    state_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
    started_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_lesson_sessions_lesson ON lesson_sessions(lesson_id, status);

CREATE TABLE IF NOT EXISTS session_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES lesson_sessions(id) ON DELETE CASCADE,
    concept_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    channel TEXT NOT NULL CHECK (channel IN ('student', 'mentor')),
    sender_role TEXT NOT NULL CHECK (sender_role IN ('student', 'mentor', 'user', 'system')),
    content TEXT NOT NULL,
    whiteboard_snapshot_path TEXT,
    chess_rating TEXT,
    marks_awarded INTEGER,
    marks_total INTEGER,
    evaluation_json TEXT,
    gems_awarded INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_session_messages_session ON session_messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS fsrs_states (
    concept_id TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
    stability REAL NOT NULL DEFAULT 0.0,
    difficulty REAL NOT NULL DEFAULT 0.0,
    elapsed_days REAL NOT NULL DEFAULT 0.0,
    scheduled_days REAL NOT NULL DEFAULT 0.0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'new',
    due_at TEXT NOT NULL,
    last_reviewed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_fsrs_states_due ON fsrs_states(due_at);

CREATE TABLE IF NOT EXISTS unlocked_items (
    item_id TEXT PRIMARY KEY,
    item_category TEXT NOT NULL CHECK (item_category IN ('student_agent', 'mentor_agent', 'avatar_cosmetic')),
    unlocked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_items (
    id TEXT PRIMARY KEY,
    item_type TEXT NOT NULL CHECK (item_type IN ('boost_1_5x_30m', 'boost_1_5x_60m', 'boost_2x_30m', 'boost_2x_60m', 'boost_3x_30m', 'boost_3x_60m')),
    multiplier REAL NOT NULL,
    duration_minutes INTEGER NOT NULL,
    rarity TEXT NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
    acquired_at TEXT NOT NULL,
    consumed_at TEXT
);

CREATE TABLE IF NOT EXISTS chest_history (
    id TEXT PRIMARY KEY,
    chest_source TEXT NOT NULL CHECK (chest_source IN ('daily_streak', 'level_milestone')),
    rarity TEXT NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
    reward_type TEXT NOT NULL,
    reward_payload_json TEXT NOT NULL DEFAULT '{}',
    opened_at TEXT NOT NULL
);
