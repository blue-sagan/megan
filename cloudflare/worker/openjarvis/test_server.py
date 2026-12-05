import unittest
from unittest.mock import patch

import server


class OpenJarvisAdapterTests(unittest.TestCase):
    def valid_payload(self):
        return {
            "provider": "openai",
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": "You are Megan."},
                {"role": "user", "content": "Hello."},
            ],
        }

    def test_accepts_bounded_chat_only_payload(self):
        self.assertEqual(server.validate_chat_payload(self.valid_payload()), (True, ""))

    def test_rejects_unapproved_provider(self):
        payload = self.valid_payload()
        payload["provider"] = "anthropic"
        self.assertFalse(server.validate_chat_payload(payload)[0])

    def test_rejects_tool_calls_and_tool_roles(self):
        payload = self.valid_payload()
        payload["messages"][1]["tool_calls"] = []
        self.assertFalse(server.validate_chat_payload(payload)[0])
        payload = self.valid_payload()
        payload["messages"] = [{"role": "tool", "content": "execute"}]
        self.assertFalse(server.validate_chat_payload(payload)[0])

    def test_rejects_oversized_and_unbounded_conversations(self):
        payload = self.valid_payload()
        payload["messages"][1]["content"] = "x" * (server.MAX_MESSAGE_CHARS + 1)
        self.assertFalse(server.validate_chat_payload(payload)[0])
        payload = self.valid_payload()
        payload["messages"] = [{"role": "user", "content": "x"}] * (server.MAX_MESSAGES + 1)
        self.assertFalse(server.validate_chat_payload(payload)[0])

    def test_invokes_only_the_no_tool_simple_agent(self):
        payload = self.valid_payload()
        captured = {}

        class FakeEngine:
            def __init__(self, *, host, timeout):
                captured["host"] = host
                captured["timeout"] = timeout

            def close(self):
                captured["closed"] = True

        class FakeAgent:
            def __init__(self, engine, model, **kwargs):
                captured["model"] = model
                captured["agent_options"] = kwargs
                captured["engine"] = engine

            def run(self, message, *, context):
                captured["message"] = message
                captured["history_roles"] = [item.role.value for item in context.conversation.messages]
                return type("Result", (), {"content": "Hello from OpenJarvis"})()

        with patch.object(server, "OpenAICompatEngine", FakeEngine), patch.object(server, "SimpleAgent", FakeAgent):
            result = server.run_chat(payload)

        self.assertEqual(result["reply"], "Hello from OpenJarvis")
        self.assertEqual(captured["host"], "https://api.openai.com")
        self.assertEqual(captured["message"], "Hello.")
        self.assertEqual(captured["history_roles"], ["system"])
        self.assertEqual(captured["agent_options"], {"temperature": 0.4, "max_tokens": 900})
        self.assertTrue(captured["closed"])


if __name__ == "__main__":
    unittest.main()
