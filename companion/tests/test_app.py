import os

os.environ["CASSIE_API_TOKEN"] = "test-secret"

from fastapi.testclient import TestClient

from cassie_companion.app import app

client = TestClient(app, base_url="http://127.0.0.1:8766")


class FakeResponse:
    status_code = 200

    def __init__(self, data):
        self.data = data

    def json(self):
        return self.data


class FakeAsyncClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def get(self, url):
        assert url.endswith("/v1/models")
        return FakeResponse({"object": "list", "data": [{"id": "local-test-model"}]})

    async def post(self, url, json):
        assert url.endswith("/v1/chat/completions")
        return FakeResponse({
            "choices": [{"message": {"role": "assistant", "content": "Hello from local AI"}}]
        })


class FakeToolAsyncClient(FakeAsyncClient):
    async def post(self, url, json):
        assert url.endswith("/v1/chat/completions")
        if any(message.get("role") == "tool" for message in json["messages"]):
            denied = '"status": "denied"' in json["messages"][-1].get("content", "")
            answer = "I did not open the calculator because you denied the action." if denied else "The calculator is open."
            return FakeResponse({
                "choices": [{"message": {"role": "assistant", "content": answer}}]
            })
        return FakeResponse({
            "choices": [{
                "message": {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [{
                        "id": "call-open-calculator",
                        "type": "function",
                        "function": {"name": "open_app", "arguments": "{\"app\":\"calculator\"}"},
                    }],
                }
            }]
        })


def test_health_requires_bearer_token():
    assert client.get("/health").status_code == 401


def test_health_accepts_valid_bearer_token():
    response = client.get("/health", headers={"Authorization": "Bearer test-secret"})
    assert response.status_code == 200
    assert response.json()["runtime"] == "OpenJarvis"


def test_models_are_discovered_from_local_runtime(monkeypatch):
    monkeypatch.setattr("cassie_companion.app.httpx.AsyncClient", FakeAsyncClient)
    response = client.get("/v1/models", headers={"Authorization": "Bearer test-secret"})
    assert response.status_code == 200
    assert response.json()["data"][0]["id"] == "local-test-model"


def test_chat_rejects_empty_messages_before_proxying():
    response = client.post(
        "/v1/chat/completions",
        json={"model": "local-test-model", "messages": []},
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 400


def test_chat_requires_a_model_name():
    response = client.post(
        "/v1/chat/completions",
        json={"model": "", "messages": [{"role": "user", "content": "hello"}]},
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 400


def test_chat_rejects_streaming_until_stream_proxy_is_implemented():
    response = client.post(
        "/v1/chat/completions",
        json={"model": "local-test-model", "messages": [{"role": "user", "content": "hello"}], "stream": True},
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 400


def test_chat_forwards_to_openjarvis(monkeypatch):
    monkeypatch.setattr("cassie_companion.app.httpx.AsyncClient", FakeAsyncClient)
    response = client.post(
        "/v1/chat/completions",
        json={"model": "local-test-model", "messages": [{"role": "user", "content": "hello"}]},
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 200
    assert response.json()["response"]["choices"][0]["message"]["content"] == "Hello from local AI"


def test_tool_call_waits_for_user_approval_then_executes(monkeypatch):
    executed = []
    monkeypatch.setattr("cassie_companion.app.httpx.AsyncClient", FakeToolAsyncClient)
    monkeypatch.setattr(
        "cassie_companion.app.execute_tool",
        lambda name, arguments: executed.append((name, arguments)) or {"status": "opened"},
    )
    headers = {"Authorization": "Bearer test-secret"}
    response = client.post(
        "/v1/chat/completions",
        json={"model": "local-test-model", "messages": [{"role": "user", "content": "Open calculator"}]},
        headers=headers,
    )
    pending = response.json()
    assert response.status_code == 200
    assert pending["requires_approval"] is True
    assert executed == []

    result = client.post(
        f"/v1/approvals/{pending['approval_id']}",
        json={"decision": "approve"},
        headers=headers,
    )
    assert result.status_code == 200
    assert executed[0][0] == "open_app"
    assert result.json()["response"]["choices"][0]["message"]["content"] == "The calculator is open."


def test_denied_tool_call_is_not_executed(monkeypatch):
    monkeypatch.setattr("cassie_companion.app.httpx.AsyncClient", FakeToolAsyncClient)

    def should_not_execute(*args):
        raise AssertionError("A denied action must never execute.")

    monkeypatch.setattr("cassie_companion.app.execute_tool", should_not_execute)
    headers = {"Authorization": "Bearer test-secret"}
    response = client.post(
        "/v1/chat/completions",
        json={"model": "local-test-model", "messages": [{"role": "user", "content": "Open calculator"}]},
        headers=headers,
    )
    pending = response.json()
    result = client.post(
        f"/v1/approvals/{pending['approval_id']}",
        json={"decision": "deny"},
        headers=headers,
    )
    assert result.status_code == 200
    assert result.json()["response"]["choices"][0]["message"]["content"] == "I did not open the calculator because you denied the action."


def test_companion_rejects_non_loopback_host_header():
    response = TestClient(app).get(
        "/health",
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 403


class FakeProviderAsyncClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def post(self, url, json, headers):
        assert url == "https://api.example.com/v1/chat/completions"
        assert headers["Authorization"] == "Bearer provider-secret"
        assert json["model"] == "reasoning-model"
        return FakeResponse({
            "choices": [{"message": {"role": "assistant", "content": "Routed to the reasoning model"}}]
        })


def test_provider_listing_requires_companion_token():
    assert client.get("/providers").status_code == 401


def test_auto_chat_uses_task_selected_api_provider(monkeypatch):
    monkeypatch.setattr("cassie_companion.app.providers.select_model", lambda task, has_image=False: ("custom", "reasoning-model", "reasoning"))
    monkeypatch.setattr("cassie_companion.app.providers.get_provider", lambda provider_id: {
        "id": "custom", "name": "Custom", "base_url": "https://api.example.com/v1", "models": {"reasoning": "reasoning-model"}
    })
    monkeypatch.setattr("cassie_companion.app.providers.get_api_key", lambda provider_id: "provider-secret")
    monkeypatch.setattr("cassie_companion.app.httpx.AsyncClient", FakeProviderAsyncClient)
    response = client.post(
        "/v1/chat/completions",
        json={"model": "auto", "messages": [{"role": "user", "content": "Compare these architectures"}]},
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 200
    assert response.json()["response"]["choices"][0]["message"]["content"] == "Routed to the reasoning model"
