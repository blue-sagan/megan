import os

os.environ["CASSIE_API_TOKEN"] = "test-secret"

from fastapi.testclient import TestClient

from cassie_companion.app import app

client = TestClient(app, base_url="http://127.0.0.1:8766")


def test_health_requires_bearer_token():
    assert client.get("/health").status_code == 401


def test_health_accepts_valid_bearer_token():
    response = client.get("/health", headers={"Authorization": "Bearer test-secret"})
    assert response.status_code == 200
    assert response.json()["runtime"] == "OpenJarvis"


def test_chat_rejects_empty_messages_before_proxying():
    response = client.post(
        "/v1/chat/completions",
        json={"messages": []},
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 400


def test_companion_rejects_non_loopback_host_header():
    response = TestClient(app).get(
        "/health",
        headers={"Authorization": "Bearer test-secret"},
    )
    assert response.status_code == 403
