CREATE TABLE IF NOT EXISTS browser_run_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  session_id TEXT NOT NULL UNIQUE,
  target_id TEXT NOT NULL,
  origin_url TEXT NOT NULL,
  origin_host TEXT NOT NULL,
  page_title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_browser_run_sessions_owner_expiry
  ON browser_run_sessions(owner_id, expires_at);
