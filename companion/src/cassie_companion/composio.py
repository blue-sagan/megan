from __future__ import annotations

import keyring

from .providers import _ensure_secure_keyring

SERVICE_NAME = "Megan Composio project credentials"
USERNAME = "project-api-key"


def save_project_key(api_key: str) -> None:
    value = api_key.strip()
    if not value:
        raise ValueError("Composio project API key is required.")
    _ensure_secure_keyring()
    keyring.set_password(SERVICE_NAME, USERNAME, value)


def get_project_key() -> str | None:
    return keyring.get_password(SERVICE_NAME, USERNAME)


def is_configured() -> bool:
    return bool(get_project_key())
