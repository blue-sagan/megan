-- Owner-scoped AI request metering and bounded request rates.
-- Additive only; existing chat, memory and task records remain untouched.

CREATE TABLE IF NOT EXISTS ai_usage_daily (
    owner_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    input_characters INTEGER NOT NULL DEFAULT 0 CHECK (input_characters >= 0),
    output_characters INTEGER NOT NULL DEFAULT 0 CHECK (output_characters >= 0),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, usage_date)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_daily_date
    ON ai_usage_daily(usage_date);

CREATE TABLE IF NOT EXISTS ai_usage_minute (
    owner_id TEXT NOT NULL,
    window_start TEXT NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, window_start)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_minute_window
    ON ai_usage_minute(window_start);
