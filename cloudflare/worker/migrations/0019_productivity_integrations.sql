-- Workspace-scoped encrypted Notion and Slack integration credentials.
CREATE TABLE IF NOT EXISTS tenant_notion_credentials (
  tenant_id TEXT PRIMARY KEY,
  encrypted_access_token TEXT NOT NULL,
  workspace_name TEXT,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_verified_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
CREATE TABLE IF NOT EXISTS tenant_slack_credentials (
  tenant_id TEXT PRIMARY KEY,
  encrypted_bot_token TEXT NOT NULL,
  team_id TEXT,
  team_name TEXT,
  bot_user_id TEXT,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_verified_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);
