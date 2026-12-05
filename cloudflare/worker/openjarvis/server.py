#!/usr/bin/env python3
"""Minimal HTTP adapter that runs OpenJarvis's no-tool SimpleAgent."""

from __future__ import annotations

import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from openjarvis.agents._stubs import AgentContext
from openjarvis.agents.simple import SimpleAgent
from openjarvis.core.types import Conversation, Message, Role
from openjarvis.engine.openai_compat_engines import OpenAICompatEngine

logging.basicConfig(level=logging.WARNING)
LOGGER = logging.getLogger("megan-openjarvis")

PORT = int(os.environ.get("PORT", "8080"))
MAX_BODY_BYTES = 96 * 1024
MAX_MESSAGES = 15
MAX_MESSAGE_CHARS = 12_000
MAX_TOTAL_CHARS = 80_000

PROVIDERS = {
    "openai": "https://api.openai.com",
    "groq": "https://api.groq.com/openai",
    "openrouter": "https://openrouter.ai/api",
}


def validate_chat_payload(payload: Any) -> tuple[bool, str]:
    if not isinstance(payload, dict):
        return False, "A chat object is required."
    provider = payload.get("provider")
    if provider not in PROVIDERS:
        return False, "This provider is not enabled for the OpenJarvis runtime."
    model = payload.get("model")
    if not isinstance(model, str) or not model.strip() or len(model) > 120 or any(char in model for char in "\r\n\0"):
        return False, "A valid model identifier is required."
    messages = payload.get("messages")
    if not isinstance(messages, list) or not 1 <= len(messages) <= MAX_MESSAGES:
        return False, "The conversation contains an invalid number of messages."
    total_chars = 0
    for index, message in enumerate(messages):
        if not isinstance(message, dict):
            return False, "Only system, user and assistant messages are permitted."
        if message.get("role") not in {"system", "user", "assistant"}:
            return False, "Only system, user and assistant messages are permitted."
        content = message.get("content")
        if not isinstance(content, str) or len(content) > MAX_MESSAGE_CHARS:
            return False, "A message is too large or invalid."
        if "tool_calls" in message or "tool_call_id" in message:
            return False, "OpenJarvis is running without external tools."
        if message.get("role") == "system" and index != 0:
            return False, "System instructions must appear first."
        total_chars += len(content)
        if total_chars > MAX_TOTAL_CHARS:
            return False, "The conversation exceeds the runtime size limit."
    if messages[-1].get("role") != "user":
        return False, "The final conversation message must be from the user."
    if any(key in payload for key in ("tools", "tool_choice", "functions")):
        return False, "OpenJarvis is running without external tools."
    return True, ""


def run_chat(payload: dict[str, Any]) -> dict[str, str]:
    valid, reason = validate_chat_payload(payload)
    if not valid:
        raise ValueError(reason)

    provider = payload["provider"]
    model = payload["model"]
    messages = payload["messages"]

    # No API key is passed to the agent container. The Worker-owned HTTPS
    # egress gateway injects the active tenant's key for this exact provider.
    engine = OpenAICompatEngine(host=PROVIDERS[provider], timeout=45.0)
    history = [
        Message(role=Role(item["role"]), content=item["content"])
        for item in messages[:-1]
    ]
    context = AgentContext(conversation=Conversation(messages=history))
    agent = SimpleAgent(engine, model, temperature=0.4, max_tokens=900)
    try:
        result = agent.run(messages[-1]["content"], context=context)
        reply = result.content if result else ""
        if not isinstance(reply, str) or not reply.strip():
            raise RuntimeError("OpenJarvis returned an empty response.")
        return {"reply": reply.strip()[:8000], "model": model}
    finally:
        engine.close()


class Handler(BaseHTTPRequestHandler):
    server_version = "MeganOpenJarvis/1.0"

    def _send(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send(200, {"service": "megan-openjarvis-runtime", "status": "ok"})
        else:
            self._send(404, {"detail": "Not found."})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/v1/chat/completions":
            self._send(404, {"detail": "Not found."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send(400, {"detail": "Invalid Content-Length."})
            return
        if length < 1 or length > MAX_BODY_BYTES:
            self._send(413, {"detail": "Request body is too large or empty."})
            return
        try:
            payload = json.loads(self.rfile.read(length))
            result = run_chat(payload)
            self._send(200, result)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._send(400, {"detail": "A valid JSON object is required."})
        except ValueError as error:
            self._send(422, {"detail": str(error)})
        except Exception:
            # Never log prompts, credentials, or upstream provider response bodies.
            LOGGER.warning("OpenJarvis chat invocation failed.")
            self._send(502, {"detail": "The OpenJarvis inference engine could not respond."})

    def log_message(self, _format: str, *_args: Any) -> None:
        # Avoid default access logging that can expose request query values.
        return


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    Server(("0.0.0.0", PORT), Handler).serve_forever()
