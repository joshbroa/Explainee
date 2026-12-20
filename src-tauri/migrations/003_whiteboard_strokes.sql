-- Store serialized vector strokes alongside whiteboard PNG snapshots so users can
-- view whiteboard thumbnails in chat history and click any snapshot to reload & edit it.
ALTER TABLE session_messages ADD COLUMN whiteboard_strokes_json TEXT;
