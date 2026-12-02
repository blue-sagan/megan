import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from app import main
from app.store import init_db


class MemoryApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.temp_dir.name) / "test.sqlite3")
        init_db(self.db_path)
        self.db_patch = patch.object(main, "DB_PATH", self.db_path)
        self.db_patch.start()
        self.client = TestClient(main.app)

    def tearDown(self):
        self.client.close()
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def test_save_and_list_memory(self):
        saved = self.client.post(
            "/api/memories",
            json={
                "category": "preference",
                "content": "Prefers concise answers"
            }
        )

        self.assertEqual(saved.status_code, 201)
        self.assertEqual(saved.json()["content"], "Prefers concise answers")

        listed = self.client.get("/api/memories")

        self.assertEqual(listed.status_code, 200)
        self.assertEqual(len(listed.json()), 1)
        self.assertEqual(listed.json()[0]["category"], "preference")

    def test_delete_memory(self):
        saved = self.client.post(
            "/api/memories",
            json={"category": "fact", "content": "Temporary test memory"}
        )
        memory_id = saved.json()["id"]

        deleted = self.client.delete(f"/api/memories/{memory_id}")

        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.json()["deleted"])

        listed = self.client.get("/api/memories")
        self.assertEqual(listed.json(), [])

    def test_invalid_memory_is_rejected(self):
        response = self.client.post(
            "/api/memories",
            json={"category": "", "content": ""}
        )

        self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
