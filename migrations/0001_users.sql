-- Phase 0: the two people who use HomeIQ. A row is created on a person's
-- first verified login (their email must be in the ALLOWED_EMAILS secret).
-- The rest of the schema arrives in Phase 1 as new migrations (append-only).
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  locale        TEXT NOT NULL DEFAULT 'uk' CHECK (locale IN ('uk','en')),
  font_scale    INTEGER NOT NULL DEFAULT 100 CHECK (font_scale IN (100,125,150)),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
