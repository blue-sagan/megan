from __future__ import annotations

import hmac
import os
from urllib.parse import urlparse


def token_is_valid(provided: str | None, expected: str | None) -> bool:
    """Compare bearer tokens safely; an unset server token never authorizes."""
    if not provided or not expected:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def allowed_origins() -> set[str]:
    raw = os.getenv(
        "CASSIE_ALLOWED_ORIGINS",
        "http://localhost:8787,http://127.0.0.1:8787,http://localhost:5173,"
        "http://127.0.0.1:5173,https://megan.melyqratech.site",
    )
    return {item.strip().rstrip("/") for item in raw.split(",") if item.strip()}


def is_loopback_host(host: str | None) -> bool:
    """Accept only loopback Host headers; never permit LAN access by accident."""
    if not host:
        return False
    hostname = urlparse("//" + host).hostname
    return hostname in {"127.0.0.1", "localhost", "::1"}
