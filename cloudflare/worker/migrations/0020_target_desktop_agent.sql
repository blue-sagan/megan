-- Bind PC-control tasks to the paired device whose mode was used to classify them.
ALTER TABLE actions ADD COLUMN target_agent_id TEXT REFERENCES desktop_agents(id);
CREATE INDEX IF NOT EXISTS idx_actions_target_device_status
  ON actions(target_agent_id, status, created_at);
