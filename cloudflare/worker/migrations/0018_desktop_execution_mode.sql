-- Persist the selected local execution mode for each paired Windows device.
ALTER TABLE desktop_agents ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'work'
  CHECK (execution_mode IN ('work', 'x'));
