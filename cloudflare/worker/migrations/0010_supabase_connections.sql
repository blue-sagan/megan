-- One encrypted Supabase Management API token per workspace.
-- Tokens are only used for fixed-origin GET requests to list project metadata.
CREATE TABLE IF NOT EXISTS tenant_supabase_credentials (
  tenant_id TEXT PRIMARY KEY,
  encrypted_access_token TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
