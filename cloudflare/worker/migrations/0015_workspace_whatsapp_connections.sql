-- Workspace-scoped Meta WhatsApp Business Cloud API credentials and encrypted message content.
-- Outbound messages are recorded only after a separately approved send action.
CREATE TABLE IF NOT EXISTS tenant_whatsapp_credentials (
  tenant_id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  encrypted_app_secret TEXT NOT NULL,
  encrypted_access_token TEXT NOT NULL,
  waba_id TEXT NOT NULL,
  phone_number_id TEXT NOT NULL,
  display_phone_number TEXT,
  verified_name TEXT,
  webhook_key_hash TEXT NOT NULL UNIQUE,
  encrypted_webhook_path_key TEXT NOT NULL,
  verify_token_hash TEXT NOT NULL,
  encrypted_webhook_verify_token TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE TABLE IF NOT EXISTS tenant_whatsapp_messages (
  id TEXT PRIMARY KEY,
  provider_message_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  wa_id TEXT NOT NULL,
  contact_name TEXT,
  encrypted_text TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text',
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, provider_message_id),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_whatsapp_messages_recent
  ON tenant_whatsapp_messages(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_whatsapp_messages_inbound_window
  ON tenant_whatsapp_messages(tenant_id, wa_id, direction, created_at DESC);

-- Explicit opt-outs are stored separately so future send actions cannot bypass a customer's STOP request.
CREATE TABLE IF NOT EXISTS tenant_whatsapp_optouts (
  tenant_id TEXT NOT NULL,
  wa_id TEXT NOT NULL,
  source_provider_message_id TEXT NOT NULL,
  opted_out_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, wa_id),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
