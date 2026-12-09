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
    assert response.json()["choices"][0]["message"]["content"] == "Hello from local AI"


def test_companion_rejects_non_loopback_host_header():
    response = TestClient(app).get(
        "/health",
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 403
