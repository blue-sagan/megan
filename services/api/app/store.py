import json
import os
import sqlite3
from contextlib import contextmanager
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.policy import ActionKind, PermissionDecision, classify_action


class ActionStateError(RuntimeError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def _connect(db_path: str):
    Path(db_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(db_path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS actions (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            summary TEXT NOT NULL,
            details TEXT NOT NULL,
            payload TEXT NOT NULL DEFAULT '{}',
            status TEXT NOT NULL,
            decision TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            claimed_by TEXT,
            claimed_at TEXT,
            result TEXT
        );
        CREATE TABLE IF NOT EXISTS audit_events (
            id TEXT PRIMARY KEY,
            action_id TEXT,
            event_type TEXT NOT NULL,
            details TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(action_id) REFERENCES actions(id)
        );
        CREATE INDEX IF NOT EXISTS idx_actions_status_created
            ON actions(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_action
            ON audit_events(action_id, created_at DESC);
        """
    )
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def init_db(db_path: str) -> None:
    with _connect(db_path) as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                category TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)


def _record_audit(db: sqlite3.Connection, action_id: str | None, event_type: str, details: str) -> None:
    db.execute(
        "INSERT INTO audit_events(id, action_id, event_type, details, created_at) VALUES (?, ?, ?, ?, ?)",
        (str(uuid.uuid4()), action_id, event_type, details, _now()),
    )


def _to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    result = dict(row)
    result["payload"] = json.loads(result.get("payload") or "{}")
    return result


def create_action(
    db_path: str,
    kind: ActionKind | str,
    summary: str,
    details: str,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    decision = classify_action(kind)
    if decision == PermissionDecision.BLOCKED:
        raise PermissionError("This action is blocked by Melyqra's safety policy.")

    action_value = kind.value if isinstance(kind, ActionKind) else str(kind)
    safe_payload = payload or {}
    if action_value == ActionKind.LAUNCH_APP.value:
        allowed_apps = {"notepad", "calculator", "explorer", "vscode"}
        app_id = safe_payload.get("app_id")
        if app_id not in allowed_apps:
            raise PermissionError("Only allowlisted applications can be launched.")
    else:
        safe_payload = {}

    status = "queued" if decision == PermissionDecision.AUTO else "pending_approval"
    action_id = str(uuid.uuid4())
    timestamp = _now()
    with _connect(db_path) as db:
        db.execute(
            """INSERT INTO actions
               (id, kind, summary, details, payload, status, decision, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                action_id,
                action_value,
                summary.strip(),
                details.strip(),
                json.dumps(safe_payload),
                status,
                decision.value,
                timestamp,
                timestamp,
            ),
        )
        _record_audit(db, action_id, "action_created", f"Created with status {status}")
        row = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
    return _to_dict(row)  # type: ignore[return-value]


def get_action(db_path: str, action_id: str) -> dict[str, Any] | None:
    with _connect(db_path) as db:
        row = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
    return _to_dict(row)


def list_actions(db_path: str, status: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    with _connect(db_path) as db:
        if status:
            rows = db.execute(
                "SELECT * FROM actions WHERE status = ? ORDER BY created_at DESC LIMIT ?",
                (status, limit),
            ).fetchall()
        else:
            rows = db.execute(
                "SELECT * FROM actions ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
    return [_to_dict(row) for row in rows if row is not None]


def approve_action(db_path: str, action_id: str) -> dict[str, Any]:
    with _connect(db_path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
        if row is None:
            raise KeyError("Action not found.")
        if row["status"] != "pending_approval":
            raise ActionStateError(f"Cannot approve an action in state '{row['status']}'.")
        timestamp = _now()
        db.execute(
            "UPDATE actions SET status = 'approved', updated_at = ? WHERE id = ?",
            (timestamp, action_id),
        )
        _record_audit(db, action_id, "action_approved", "Approved by the user")
        updated = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
    return _to_dict(updated)  # type: ignore[return-value]


def deny_action(db_path: str, action_id: str) -> dict[str, Any]:
    with _connect(db_path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
        if row is None:
            raise KeyError("Action not found.")
        if row["status"] != "pending_approval":
            raise ActionStateError(f"Cannot deny an action in state '{row['status']}'.")
        timestamp = _now()
        db.execute(
            "UPDATE actions SET status = 'denied', updated_at = ? WHERE id = ?",
            (timestamp, action_id),
        )
        _record_audit(db, action_id, "action_denied", "Denied by the user")
        updated = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
    return _to_dict(updated)  # type: ignore[return-value]


def claim_next_windows_action(db_path: str, agent_id: str) -> dict[str, Any] | None:
    """Atomically claim the next approved allowlisted app launch."""
    with _connect(db_path) as db:
        db.execute("BEGIN IMMEDIATE")
        stale_before = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
        db.execute(
            """UPDATE actions SET status = 'approved', claimed_by = NULL, claimed_at = NULL
               WHERE status = 'executing' AND claimed_at < ?""",
            (stale_before,),
        )
        row = db.execute(
            """SELECT * FROM actions
               WHERE status = 'approved' AND kind = 'launch_app'
               ORDER BY created_at ASC LIMIT 1"""
        ).fetchone()
        if row is None:
            return None
        timestamp = _now()
        db.execute(
            """UPDATE actions SET status = 'executing', claimed_by = ?, claimed_at = ?, updated_at = ?
               WHERE id = ? AND status = 'approved'""",
            (agent_id, timestamp, timestamp, row["id"]),
        )
        _record_audit(db, row["id"], "action_claimed", f"Claimed by local agent {agent_id}")
        updated = db.execute("SELECT * FROM actions WHERE id = ?", (row["id"],)).fetchone()
    return _to_dict(updated)


def finish_windows_action(db_path: str, action_id: str, agent_id: str, success: bool, result: str) -> dict[str, Any]:
    new_status = "completed" if success else "failed"
    with _connect(db_path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
        if row is None:
            raise KeyError("Action not found.")
        if row["kind"] != ActionKind.LAUNCH_APP.value or row["status"] != "executing":
            raise ActionStateError("Only an executing app-launch action can be completed by the Windows agent.")
        if row["claimed_by"] != agent_id:
            raise PermissionError("This action is claimed by a different agent.")
        timestamp = _now()
        db.execute(
            """UPDATE actions SET status = ?, result = ?, updated_at = ? WHERE id = ?""",
            (new_status, result[:1000], timestamp, action_id),
        )
        _record_audit(db, action_id, f"action_{new_status}", result[:1000])
        updated = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
    return _to_dict(updated)  # type: ignore[return-value]


def complete_action(db_path: str, action_id: str, result: str) -> dict[str, Any]:
    """Test/support helper for server-managed actions; not exposed as a public route."""
    with _connect(db_path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
        if row is None:
            raise KeyError("Action not found.")
        if row["status"] not in {"approved", "executing"}:
            raise ActionStateError(f"Cannot complete an action in state '{row['status']}'.")
        timestamp = _now()
        db.execute(
            "UPDATE actions SET status = 'completed', result = ?, updated_at = ? WHERE id = ?",
            (result[:1000], timestamp, action_id),
        )
        _record_audit(db, action_id, "action_completed", result[:1000])
        updated = db.execute("SELECT * FROM actions WHERE id = ?", (action_id,)).fetchone()
    return _to_dict(updated)  # type: ignore[return-value]


def get_counts(db_path: str) -> dict[str, int]:
    with _connect(db_path) as db:
        rows = db.execute("SELECT status, COUNT(*) AS count FROM actions GROUP BY status").fetchall()
    counts = {row["status"]: int(row["count"]) for row in rows}
    return {
        "total": sum(counts.values()),
        "pending_approval": counts.get("pending_approval", 0),
        "queued": counts.get("queued", 0),
        "approved": counts.get("approved", 0),
        "completed": counts.get("completed", 0),
        "failed": counts.get("failed", 0),
        "denied": counts.get("denied", 0),
        "executing": counts.get("executing", 0),
    }


def list_audit_events(db_path: str, limit: int = 50) -> list[dict[str, Any]]:
    with _connect(db_path) as db:
        rows = db.execute(
            "SELECT * FROM audit_events ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [dict(row) for row in rows]

def save_memory(db_path: str, category: str, content: str) -> dict[str, Any]:
    category = category.strip()
    content = content.strip()

    if not category or len(category) > 50:
        raise ValueError("Category must contain 1 to 50 characters.")
    if not content or len(content) > 2000:
        raise ValueError("Memory must contain 1–2000 characters.")

    init_db(db_path)
    memory_id = str(uuid.uuid4())
    timestamp = _now()

    with _connect(db_path) as db:
        db.execute(
            """INSERT INTO memories (id, category, content, created_at)
               VALUES (?, ?, ?, ?)""",
            (memory_id, category, content, timestamp),
        )
        row = db.execute(
            "SELECT * FROM memories WHERE id = ?", (memory_id,)
        ).fetchone()

    return dict(row)


def list_memories(db_path: str, limit: int = 100) -> list[dict[str, Any]]:
    init_db(db_path)

    with _connect(db_path) as db:
        rows = db.execute(
            "SELECT * FROM memories ORDER BY created_at DESC LIMIT ?",
            (max(1, min(limit, 500)),),
        ).fetchall()

    return [dict(row) for row in rows]


def delete_memory(db_path: str, memory_id: str) -> bool:
    init_db(db_path)

    with _connect(db_path) as db:
        cursor = db.execute(
            "DELETE FROM memories WHERE id = ?", (memory_id,)
        )

    return cursor.rowcount > 0
