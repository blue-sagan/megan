-- Tenant-scoped Microsoft Entra app credentials, PKCE OAuth state, and encrypted Graph refresh tokens.
-- Mail and calendar permissions are read-only; OAuth app secrets and refresh tokens are encrypted by the Worker.
CREATE TABLE IF NOT EXISTS tenant_microsoft_app_credentials (
  tenant_id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  encrypted_client_secret TEXT NOT NULL,
  authority TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE TABLE IF NOT EXISTS tenant_microsoft_oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  started_by TEXT NOT NULL,
  encrypted_code_verifier TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_microsoft_oauth_states_expires
  ON tenant_microsoft_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS tenant_microsoft_connections (
  tenant_id TEXT PRIMARY KEY,
  encrypted_refresh_token TEXT NOT NULL,
  display_name TEXT,
  email TEXT,
  granted_scopes TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
