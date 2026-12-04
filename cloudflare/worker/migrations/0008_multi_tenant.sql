-- Multi-tenant identity and per-tenant AI provider credentials.
-- Existing owner_id values become isolated personal workspaces without moving user data.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','team','enterprise')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenant_memberships (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','admin','member','viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','invited','suspended')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id,user_id),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON tenant_memberships(user_id,status);
CREATE TABLE IF NOT EXISTS tenant_provider_credentials (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  encrypted_api_key TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id,provider),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
CREATE TABLE IF NOT EXISTS tenant_ai_settings (
  tenant_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
CREATE TABLE IF NOT EXISTS tenant_ai_usage (
  tenant_id TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  input_characters INTEGER NOT NULL DEFAULT 0,
  output_characters INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id,usage_date),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

INSERT OR IGNORE INTO tenants(id,name,created_at,updated_at)
SELECT owner_id, 'Personal workspace', MIN(created_at), MAX(created_at)
FROM actions GROUP BY owner_id;

INSERT OR IGNORE INTO tenants(id,name,created_at,updated_at)
SELECT owner_id, 'Personal workspace', MIN(created_at), MAX(created_at)
FROM memories GROUP BY owner_id;

INSERT OR IGNORE INTO tenants(id,name,created_at,updated_at)
SELECT owner_id, 'Personal workspace', MIN(created_at), MAX(created_at)
FROM conversations GROUP BY owner_id;

INSERT OR IGNORE INTO tenants(id,name,created_at,updated_at)
SELECT owner_id, 'Personal workspace', MIN(connected_at), MAX(connected_at)
FROM google_connections GROUP BY owner_id;

INSERT OR IGNORE INTO tenants(id,name,created_at,updated_at)
SELECT owner_id, 'Personal workspace', MIN(created_at), MAX(created_at)
FROM scheduled_tasks GROUP BY owner_id;

INSERT OR IGNORE INTO tenants(id,name,created_at,updated_at)
SELECT owner_id, 'Personal workspace', MIN(created_at), MAX(created_at)
FROM m3gan_google_accounts GROUP BY owner_id;

INSERT OR IGNORE INTO users(id,email,display_name,created_at,updated_at)
SELECT google_sub,email,'',created_at,created_at FROM m3gan_google_accounts;

INSERT OR IGNORE INTO tenant_memberships(tenant_id,user_id,role,status,created_at)
SELECT owner_id,google_sub,'owner','active',created_at FROM m3gan_google_accounts;

ALTER TABLE m3gan_sessions ADD COLUMN user_id TEXT;
UPDATE m3gan_sessions
SET user_id = COALESCE(
  (SELECT google_sub FROM m3gan_google_accounts WHERE owner_id = m3gan_sessions.owner_id),
  owner_id
)
WHERE user_id IS NULL;
