-- Megan cloud chat history. All rows are scoped to the authenticated Access subject.
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (owner_id, id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated
    ON conversations(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS conversation_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 8000),
    created_at TEXT NOT NULL,
    FOREIGN KEY (owner_id, conversation_id)
      REFERENCES conversations(owner_id, id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_messages_owner_conversation
    ON conversation_messages(owner_id, conversation_id, created_at DESC);
