-- Single-use, PKCE-bound desktop OAuth handoff codes. No browser session token is exposed in the deep link.
ALTER TABLE m3gan_login_states ADD COLUMN desktop_challenge TEXT;
CREATE TABLE IF NOT EXISTS m3gan_desktop_auth_codes (
  code_hash TEXT PRIMARY KEY,
  challenge_hash TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desktop_auth_codes_expiry ON m3gan_desktop_auth_codes(expires_at);
