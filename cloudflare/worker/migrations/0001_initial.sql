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
    result TEXT,
    UNIQUE (owner_id, id)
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
    FOREIGN KEY (owner_id, action_id) REFERENCES actions(owner_id, id)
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

-- Keep action state transitions and their audit trail atomic.
CREATE TRIGGER IF NOT EXISTS trg_actions_status_audit
AFTER UPDATE OF status ON actions
FOR EACH ROW
WHEN OLD.status <> NEW.status
BEGIN
    INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at)
    VALUES (
        lower(hex(randomblob(16))),
        NEW.owner_id,
        NEW.id,
        CASE NEW.status
            WHEN 'approved' THEN 'action_approved'
            WHEN 'denied' THEN 'action_denied'
            WHEN 'executing' THEN 'action_claimed'
            WHEN 'completed' THEN 'action_completed'
            WHEN 'failed' THEN 'action_failed'
            ELSE 'action_status_changed'
        END,
        CASE NEW.status
            WHEN 'approved' THEN 'Approved by the user'
            WHEN 'denied' THEN 'Denied by the user'
            ELSE 'Action status changed to ' || NEW.status
        END,
        NEW.updated_at
    );
END;
