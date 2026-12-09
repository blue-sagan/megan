from __future__ import annotations

import threading
import time
import uuid

APPROVAL_TTL_SECONDS = 300
_pending: dict[str, dict] = {}
_lock = threading.Lock()


def create_pending(record: dict) -> str:
    approval_id = uuid.uuid4().hex
    now = time.monotonic()
    with _lock:
        expired = [key for key, value in _pending.items() if value["expires_at"] <= now]
        for key in expired:
            _pending.pop(key, None)
        _pending[approval_id] = {**record, "expires_at": now + APPROVAL_TTL_SECONDS}
    return approval_id


def consume_pending(approval_id: str) -> dict:
    with _lock:
        record = _pending.pop(approval_id, None)
    if record is None or record["expires_at"] <= time.monotonic():
        raise KeyError("Approval does not exist or has expired.")
    record.pop("expires_at", None)
    return record
