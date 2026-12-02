import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app import main
from app.store import init_db


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        main.DB_PATH = str(Path(self.temp_dir.name) / "api.sqlite3")
        init_db(main.DB_PATH)
        self.client = TestClient(main.app)

    def tearDown(self):
        self.client.close()
        self.temp_dir.cleanup()

    def test_health_is_local_service(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["mode"], "local-only")

    def test_external_action_requires_approval(self):
        response = self.client.post("/api/actions", json={
            "kind": "send_message", "summary": "Reply to a customer", "details": "Draft reply"
        })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["status"], "pending_approval")
        action_id = response.json()["id"]
        approved = self.client.post(f"/api/actions/{action_id}/approve")
        self.assertEqual(approved.status_code, 200)
        self.assertEqual(approved.json()["status"], "approved")

    def test_arbitrary_command_is_not_an_api_action(self):
        response = self.client.post("/api/actions", json={
            "kind": "run_command", "summary": "Run arbitrary command", "details": "whoami"
        })
        self.assertEqual(response.status_code, 403)

    def test_local_agent_only_claims_approved_allowlisted_app_action(self):
        created = self.client.post("/api/actions", json={
            "kind": "launch_app", "summary": "Open Notepad", "app_id": "notepad"
        }).json()
        self.client.post(f"/api/actions/{created['id']}/approve")
        claim = self.client.post("/api/agent/claim", json={"agent_id": "windows-test"})
        self.assertEqual(claim.status_code, 200)
        self.assertEqual(claim.json()["status"], "executing")
        wrong_agent = self.client.post(f"/api/agent/result/{created['id']}", json={
            "agent_id": "someone-else", "success": True, "result": "Launched"
        })
        self.assertEqual(wrong_agent.status_code, 403)
        completed = self.client.post(f"/api/agent/result/{created['id']}", json={
            "agent_id": "windows-test", "success": True, "result": "Launched"
        })
        self.assertEqual(completed.status_code, 200)
        self.assertEqual(completed.json()["status"], "completed")

    def test_unlisted_application_is_rejected(self):
        response = self.client.post("/api/actions", json={
            "kind": "launch_app", "summary": "Open an unknown app", "app_id": "powershell"
        })
        self.assertEqual(response.status_code, 422)

    def test_windows_agent_api_rejects_non_local_clients(self):
        from fastapi.testclient import TestClient
        remote_client = TestClient(main.app, client=("10.0.0.25", 5555))
        response = remote_client.post("/api/agent/claim", json={"agent_id": "windows-remote"})
        remote_client.close()
        self.assertEqual(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
