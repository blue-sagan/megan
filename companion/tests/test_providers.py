import pytest

from cassie_companion import providers


class MemoryKeyring:
    def __init__(self):
        self.values = {}

    def set_password(self, service, username, password):
        self.values[(service, username)] = password

    def get_password(self, service, username):
        return self.values.get((service, username))

    def delete_password(self, service, username):
        self.values.pop((service, username), None)


@pytest.fixture
def store(tmp_path, monkeypatch):
    keyring = MemoryKeyring()
    monkeypatch.setattr(providers, "keyring", keyring)
    monkeypatch.setattr(providers, "CONFIG_PATH", tmp_path / "providers.json")
    return keyring


def test_provider_key_is_not_written_to_provider_metadata(store):
    providers.save_provider(
        "openai", "OpenAI", "https://api.openai.com/v1", "secret-key",
        {"fast": "gpt-4.1-mini", "reasoning": "o3"}
    )
    raw = providers.CONFIG_PATH.read_text()
    assert "secret-key" not in raw
    assert store.get_password(providers.SERVICE_NAME, "openai") == "secret-key"


def test_task_router_selects_coding_model(store):
    providers.save_provider(
        "openai", "OpenAI", "https://api.openai.com/v1", "secret-key",
        {"fast": "gpt-4.1-mini", "coding": "gpt-4.1", "reasoning": "o3"}
    )
    selected = providers.select_model("Please debug this Python function and write a unit test")
    assert selected == ("openai", "gpt-4.1", "coding")


def test_task_router_selects_reasoning_model(store):
    providers.save_provider(
        "openai", "OpenAI", "https://api.openai.com/v1", "secret-key",
        {"fast": "gpt-4.1-mini", "reasoning": "o3"}
    )
    assert providers.select_model("Compare these architectures and explain the tradeoffs")[2] == "reasoning"


def test_task_router_falls_back_to_fast_model(store):
    providers.save_provider(
        "openai", "OpenAI", "https://api.openai.com/v1", "secret-key",
        {"fast": "gpt-4.1-mini"}
    )
    assert providers.select_model("What is 2 + 2?") == ("openai", "gpt-4.1-mini", "fast")


def test_provider_listing_never_exposes_credentials(store):
    providers.save_provider("groq", "Groq", "https://api.groq.com/openai/v1", "gsk-secret", {"fast": "llama"})
    assert "api_key" not in providers.list_providers()[0]
    assert "gsk-secret" not in str(providers.list_providers())


def test_delete_provider_removes_metadata_and_secret(store):
    providers.save_provider("openai", "OpenAI", "https://api.openai.com/v1", "secret-key", {"fast": "gpt-4.1-mini"})
    providers.delete_provider("openai")
    assert providers.list_providers() == []
    assert store.get_password(providers.SERVICE_NAME, "openai") is None


def test_remote_provider_urls_require_https(store):
    with pytest.raises(ValueError):
        providers.save_provider("custom", "Custom", "http://example.com/v1", "key", {"fast": "model"})


def test_provider_id_cannot_contain_path_characters(store):
    with pytest.raises(ValueError):
        providers.save_provider("../other", "Custom", "https://api.example.com/v1", "key", {"fast": "model"})
