-- Melyqra AI cloud schema.
-- Apply only to a newly created Melyqra AI D1 database.
-- Do not reuse databases belonging to Melyqra Pay, iHotel or other apps.

CREATE TABLE IF NOT EXISTS actions (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    summary TEXT NOT NULL CHECK (length(summary) BETWEEN 3 AND 160),
    details TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL CHECK (
        status IN (
            'queued',
            'pending_approval',
            'approved',
            'executing',
            'completed',
            'failed',
            'denied'
        )
    ),
    decision TEXT NOT NULL CHECK (
        decision IN ('auto', 'requires_approval')
    ),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    result TEXT
);

CREATE INDEX IF NOT EXISTS idx_actions_owner_created
    ON actions(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_actions_owner_status_created
    ON actions(owner_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    action_id TEXT,
    event_type TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (action_id) REFERENCES actions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_owner_created
    ON audit_events(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_action_created
    ON audit_events(action_id, created_at DESC);

CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    category TEXT NOT NULL CHECK (length(category) BETWEEN 1 AND 50),
    content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memories_owner_created
    ON memories(owner_id, created_at DESC);
