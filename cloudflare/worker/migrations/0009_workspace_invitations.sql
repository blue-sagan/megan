-- Workspace invitations are email-bound, single-use and stored as token hashes.
CREATE TABLE IF NOT EXISTS workspace_invitations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member','viewer')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (invited_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_invitations_tenant
  ON workspace_invitations(tenant_id,accepted_at,revoked_at,expires_at);

-- Preserve an invitation link through the Google sign-in redirect.
ALTER TABLE m3gan_login_states ADD COLUMN return_to TEXT NOT NULL DEFAULT '/app';
