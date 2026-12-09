from __future__ import annotations

import json
import re
from pathlib import Path
from urllib.parse import urlparse

import keyring

SERVICE_NAME = "Megan AI provider credentials"
CONFIG_PATH = Path.home() / ".megan" / "providers.json"
PROVIDER_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{1,39}$")


def _read() -> list[dict]:
    try:
        value = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        return value if isinstance(value, list) else []
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return []


def _write(items: list[dict]) -> None:
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(items, indent=2), encoding="utf-8")
    try:
        CONFIG_PATH.chmod(0o600)
    except OSError:
        pass


def _validate_base_url(base_url: str) -> str:
    parsed = urlparse(base_url.strip().rstrip("/"))
    if parsed.scheme not in {"https", "http"} or not parsed.hostname:
        raise ValueError("Provider URL must be a valid HTTPS endpoint (HTTP is allowed for localhost).")
    if parsed.scheme == "http" and parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise ValueError("Non-local provider endpoints must use HTTPS.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("Provider URL must not contain credentials, query parameters, or fragments.")
    return base_url.strip().rstrip("/")


def _ensure_secure_keyring() -> None:
    getter = getattr(keyring, "get_keyring", None)
    if getter is None:
        return
    backend = getter()
    module = backend.__class__.__module__
    secure_modules = (
        "keyring.backends.Windows", "keyring.backends.macOS",
        "keyring.backends.SecretService", "keyring.backends.kwallet",
        "keyring.backends.libsecret",
    )
    if not module.startswith(secure_modules):
        raise RuntimeError("No secure operating-system credential vault is available.")


def save_provider(provider_id: str, name: str, base_url: str, api_key: str, models: dict) -> dict:
    provider_id = provider_id.strip().lower()
    if not PROVIDER_ID.fullmatch(provider_id):
        raise ValueError("Provider ID must be 2–40 lowercase letters, digits, underscores, or hyphens.")
    if not name.strip() or len(name) > 80:
        raise ValueError("Provider name is required and must be 80 characters or fewer.")
    if not api_key.strip():
        raise ValueError("API key is required.")
    if not isinstance(models, dict):
        raise ValueError("Model profiles must be an object.")
    allowed = {"fast", "reasoning", "coding", "vision"}
    clean_models = {key: str(value).strip() for key, value in models.items() if key in allowed and str(value).strip()}
    if not clean_models:
        raise ValueError("Add at least one model profile.")
    clean_url = _validate_base_url(base_url)
    _ensure_secure_keyring()
    keyring.set_password(SERVICE_NAME, provider_id, api_key.strip())
    item = {"id": provider_id, "name": name.strip(), "base_url": clean_url, "models": clean_models}
    items = [entry for entry in _read() if entry.get("id") != provider_id]
    items.append(item)
    _write(items)
    return item


def list_providers() -> list[dict]:
    return _read()


def get_provider(provider_id: str) -> dict | None:
    return next((item for item in _read() if item.get("id") == provider_id), None)


def get_api_key(provider_id: str) -> str | None:
    return keyring.get_password(SERVICE_NAME, provider_id)


def delete_provider(provider_id: str) -> bool:
    items = _read()
    kept = [item for item in items if item.get("id") != provider_id]
    if len(kept) == len(items):
        return False
    _write(kept)
    try:
        keyring.delete_password(SERVICE_NAME, provider_id)
    except keyring.errors.PasswordDeleteError:
        pass
    return True


def select_model(task: str, has_image: bool = False) -> tuple[str, str, str]:
    items = _read()
    text = task.lower()
    if has_image:
        profile = "vision"
    elif re.search(r"\b(code|coding|program|debug|bug|function|script|sql|test suite|unit test|compile|refactor)\\b", text):
        profile = "coding"
    elif re.search(r"\b(analy[sz]e|analysis|compare|tradeoff|architecture|strategy|reason|complex|research|plan|evaluate|design)\\b", text):
        profile = "reasoning"
    else:
        profile = "fast"
    for item in items:
        model = item.get("models", {}).get(profile) or item.get("models", {}).get("fast")
        if model:
            return item["id"], model, profile if item.get("models", {}).get(profile) else "fast"
    raise LookupError("No model is configured for this task. Add a provider and at least one model in Model settings.")
