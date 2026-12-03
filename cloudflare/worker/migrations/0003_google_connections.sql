-- Google account connections for Megan. OAuth tokens are encrypted at the application layer.
-- Every row is scoped to the Cloudflare Access subject; tokens are never returned by API routes.
CREATE TABLE IF NOT EXISTS google_oauth_states (
    state_hash TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_google_oauth_states_expiry
    ON google_oauth_states(expires_at);

CREATE INDEX IF NOT EXISTS idx_google_oauth_states_owner
    ON google_oauth_states(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS google_connections (
    owner_id TEXT PRIMARY KEY,
    account_email TEXT,
    scopes TEXT NOT NULL DEFAULT '',
    encrypted_access_token TEXT NOT NULL,
    encrypted_refresh_token TEXT NOT NULL,
    access_token_expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
