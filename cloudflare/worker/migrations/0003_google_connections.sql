-- Google Workspace OAuth state and encrypted refresh-token storage.
-- Tokens are encrypted by the Worker before insertion; plaintext tokens are never stored.

CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires
    ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS google_connections (
    owner_id TEXT PRIMARY KEY,
    email TEXT,
    refresh_token_encrypted TEXT NOT NULL,
    granted_scopes TEXT NOT NULL,
    connected_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
