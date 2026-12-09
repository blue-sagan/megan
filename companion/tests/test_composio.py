import pytest

from cassie_companion import composio


class MemoryKeyring:
    def __init__(self):
        self.values = {}

    def set_password(self, service, username, password):
        self.values[(service, username)] = password

    def get_password(self, service, username):
        return self.values.get((service, username))


def test_composio_project_key_is_saved_separately_from_ai_provider_keys(monkeypatch):
    store = MemoryKeyring()
    monkeypatch.setattr(composio, "keyring", store)
    monkeypatch.setattr(composio, "_ensure_secure_keyring", lambda: None)
    composio.save_project_key("composio-project-secret")
    assert composio.get_project_key() == "composio-project-secret"
    assert "composio-project-secret" not in str(store.values.keys())


def test_composio_key_must_not_be_empty(monkeypatch):
    monkeypatch.setattr(composio, "_ensure_secure_keyring", lambda: None)
    with pytest.raises(ValueError):
        composio.save_project_key(" ")
