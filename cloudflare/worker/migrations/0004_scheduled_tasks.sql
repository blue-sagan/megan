-- Recurring, owner-scoped read-only research monitors.
CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('research_web', 'compare_prices')),
    summary TEXT NOT NULL CHECK (length(summary) BETWEEN 3 AND 160),
    details TEXT NOT NULL DEFAULT '',
    interval_minutes INTEGER NOT NULL CHECK (interval_minutes BETWEEN 60 AND 10080),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    next_run_at TEXT NOT NULL,
    last_run_at TEXT,
    last_status TEXT,
    last_result TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (owner_id, id)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_due
    ON scheduled_tasks(active, next_run_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_owner
    ON scheduled_tasks(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduled_task_runs (
    id TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
    result_json TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    FOREIGN KEY (owner_id, schedule_id) REFERENCES scheduled_tasks(owner_id, id)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_task_runs_owner
    ON scheduled_task_runs(owner_id, started_at DESC);
