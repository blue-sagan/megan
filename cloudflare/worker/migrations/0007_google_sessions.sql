CREATE TABLE IF NOT EXISTS m3gan_login_states (state_hash TEXT PRIMARY KEY, code_verifier TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_m3gan_login_states_expiry ON m3gan_login_states(expires_at);
CREATE TABLE IF NOT EXISTS m3gan_sessions (token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_m3gan_sessions_expiry ON m3gan_sessions(expires_at);