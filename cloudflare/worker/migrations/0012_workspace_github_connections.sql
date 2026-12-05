-- One encrypted GitHub fine-grained token per workspace.
-- The token is used only for fixed-origin, read-only GitHub API requests.
CREATE TABLE IF NOT EXISTS tenant_github_credentials (
  tenant_id TEXT PRIMARY KEY,
  encrypted_access_token TEXT NOT NULL,
  account_login TEXT,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
