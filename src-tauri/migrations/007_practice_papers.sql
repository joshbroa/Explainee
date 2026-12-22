-- Milestone 9.1 (v0.9.1): Filtered Practice Papers with Silent 0:00 Snapshot & Blind Dual-Grading
CREATE TABLE IF NOT EXISTS practice_papers (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    filter_course_id TEXT,
    filter_topic_id TEXT,
    filter_tag TEXT,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'cancelled')),
    target_total_seconds INTEGER NOT NULL DEFAULT 300,
    total_elapsed_seconds INTEGER NOT NULL DEFAULT 0,
    reached_overtime INTEGER NOT NULL DEFAULT 0,
    questions_json TEXT NOT NULL DEFAULT '[]',
    review_json TEXT,
    in_time_marks INTEGER NOT NULL DEFAULT 0,
    final_marks INTEGER NOT NULL DEFAULT 0,
    total_marks INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_practice_papers_created ON practice_papers(created_at DESC);
