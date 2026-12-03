-- Add lease tokens and bounded retry metadata for durable preparation actions.
-- Existing action records remain intact and receive a zero attempt count.

ALTER TABLE actions ADD COLUMN execution_token TEXT;
ALTER TABLE actions ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);

CREATE INDEX IF NOT EXISTS idx_actions_execution_recovery
    ON actions(status, updated_at);
