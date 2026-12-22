-- Migration 006: External Authoring MCP Server config & Course/Lesson tags
-- Completely isolated from internal AI provider settings (app_settings.mcp_enabled).

ALTER TABLE courses ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE lessons ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS external_mcp_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 1,
    port INTEGER NOT NULL DEFAULT 14280 CHECK (port >= 1024 AND port <= 65535),
    bearer_token TEXT NOT NULL,
    require_auth INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);
