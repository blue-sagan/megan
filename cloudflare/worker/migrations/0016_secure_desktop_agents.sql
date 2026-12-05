-- Secure per-workspace Windows companion pairing and action leases.
ALTER TABLE actions ADD COLUMN execution_agent_id TEXT;

CREATE TABLE IF NOT EXISTS desktop_agent_pairing_codes (
  code_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_desktop_pairing_expiry
  ON desktop_agent_pairing_codes(expires_at, used_at);

CREATE TABLE IF NOT EXISTS desktop_agents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_desktop_agents_tenant
  ON desktop_agents(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_desktop_agents_active
  ON desktop_agents(tenant_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_actions_execution_agent
  ON actions(owner_id, execution_agent_id, status);
