-- One encrypted read-only Cloudflare API token and account ID per workspace.
-- Used only for token verification and Workers Scripts/deployment metadata GET requests.
CREATE TABLE IF NOT EXISTS tenant_cloudflare_credentials (
  tenant_id TEXT PRIMARY KEY,
  encrypted_api_token TEXT NOT NULL,
  account_id TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
