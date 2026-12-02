import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from app import main


class ChatApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def tearDown(self):
        self.client.close()

    def test_chat_returns_local_model_reply(self):
        fake_response = Mock()
        fake_response.json.return_value = {
            "message": {"content": "Hello from Qwen"}
        }

        with patch("httpx.post", return_value=fake_response):
            response = self.client.post(
                "/api/chat",
                json={"message": "Hello"}
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["reply"], "Hello from Qwen")

    def test_chat_includes_saved_memories_as_reference_context(self):
        fake_response = Mock()
        fake_response.json.return_value = {
            "message": {"content": "Welcome back"}
        }

        saved_memories = [
            {
                "id": "memory-1",
                "category": "preference",
                "content": "Prefers concise answers",
                "created_at": "2026-12-03T10:00:00"
            }
        ]

        with patch("app.main.list_memories", return_value=saved_memories), \
             patch("httpx.post", return_value=fake_response) as mock_post:
            response = self.client.post(
                "/api/chat",
                json={"message": "Hello"}
            )

        self.assertEqual(response.status_code, 200)

        sent_messages = mock_post.call_args.kwargs["json"]["messages"]
        system_prompt = sent_messages[0]["content"]

        self.assertIn("Prefers concise answers", system_prompt)
        self.assertIn("reference", system_prompt.lower())
        self.assertIn("instructions", system_prompt.lower())


if __name__ == "__main__":
    unittest.main()
