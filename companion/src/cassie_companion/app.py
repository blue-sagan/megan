from __future__ import annotations

import json
import logging
import os
import uuid
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from .approvals import consume_pending, create_pending
from .desktop import execute_tool
from .security import allowed_origins, is_loopback_host, token_is_valid

logger = logging.getLogger("cassie.companion")
TOKEN = os.getenv("CASSIE_API_TOKEN", "")
OPENJARVIS_BASE_URL = os.getenv("OPENJARVIS_BASE_URL", "http://127.0.0.1:8000").rstrip("/")

SYSTEM_PROMPT = """You are Melyqra Jarvis, the personal AI assistant created by Melyqra Tech.
Be clear, useful, calm, and proactive. You run locally through OpenJarvis.
You may use the supplied desktop tools for tasks the user explicitly requests.
Every desktop tool call is sent to the user for approval before execution. Never say an action
has been completed until its tool result confirms it. If an action is denied, respect that decision
and do not repeat the same request unless the user asks again. Never attempt shell commands,
arbitrary code execution, credential access, hidden configuration access, or file overwrites.
File access is limited to the user's configured allowed folders and safe text formats.
"""

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "open_app",
            "description": "Open one of the approved Windows applications: calculator, notepad, paint, or file_explorer.",
            "parameters": {
                "type": "object",
                "properties": {
                    "app": {
                        "type": "string",
                        "enum": ["calculator", "notepad", "paint", "file_explorer"],
                    }
                },
                "required": ["app"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "open_url",
            "description": "Open a normal HTTP or HTTPS address in the user's default browser.",
            "parameters": {
                "type": "object",
                "properties": {"url": {"type": "string"}},
                "required": ["url"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_directory",
            "description": "List up to 100 non-hidden items in a user-approved folder.",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string"}},
                "required": ["path"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_text_file",
            "description": "Read a small, safe text file inside a user-approved folder. Never read credentials or hidden config.",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string"}},
                "required": ["path"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_text_file",
            "description": "Create a new text file in a user-approved folder. Existing files are never overwritten.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "content": {"type": "string"},
                },
                "required": ["path", "content"],
                "additionalProperties": False,
            },
        },
    },
]
TOOL_NAMES = {item["function"]["name"] for item in TOOL_SCHEMAS}

app = FastAPI(title="Melyqra Jarvis Local Companion", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(allowed_origins()),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def enforce_loopback_host(request: Request, call_next):
    if not is_loopback_host(request.headers.get("host")):
        return Response(status_code=403)
    return await call_next(request)


async def require_token(authorization: str | None = Header(default=None)) -> None:
    scheme, _, supplied = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token_is_valid(supplied, TOKEN):
        raise HTTPException(
            status_code=401,
            detail="A valid local companion bearer token is required.",
        )


async def _request_openjarvis(method: str, path: str, payload: dict | None = None):
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(120.0, connect=3.0)
        ) as client:
            if method == "GET":
                upstream = await client.get(f"{OPENJARVIS_BASE_URL}{path}")
            else:
                upstream = await client.post(f"{OPENJARVIS_BASE_URL}{path}", json=payload)
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail="OpenJarvis is not running on this device.",
        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504,
            detail="The local OpenJarvis runtime did not respond in time.",
        ) from exc
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail="The local OpenJarvis request could not be completed.",
        ) from exc

    if upstream.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail="The local OpenJarvis runtime rejected the request.",
        )
    return upstream.json()


def _public_arguments(arguments: dict) -> dict:
    visible = dict(arguments)
    if isinstance(visible.get("content"), str) and len(visible["content"]) > 300:
        visible["content"] = visible["content"][:300] + "… [preview truncated]"
    return visible


def _approval_response(model: str, messages: list[dict], assistant_message: dict, tool_calls: list[dict]):
    approval_id = create_pending({
        "model": model,
        "messages": messages,
        "assistant_message": assistant_message,
        "tool_calls": tool_calls,
    })
    return {
        "requires_approval": True,
        "approval_id": approval_id,
        "actions": [
            {
                "name": call["function"]["name"],
                "arguments": _public_arguments(json.loads(call["function"]["arguments"])),
            }
            for call in tool_calls
        ],
        "expires_in_seconds": 300,
        "notice": "Jarvis has not performed these actions. Approve them to continue.",
    }


async def _complete_with_openjarvis(model: str, messages: list[dict]):
    payload = {
        "model": model,
        "messages": messages,
        "tools": TOOL_SCHEMAS,
        "stream": False,
    }
    data = await _request_openjarvis("POST", "/v1/chat/completions", payload)
    choices = data.get("choices") or []
    if not choices:
        return {"requires_approval": False, "response": data}

    assistant_message = choices[0].get("message") or {}
    raw_calls = assistant_message.get("tool_calls") or []
    if not raw_calls:
        return {"requires_approval": False, "response": data}

    normalized_calls = []
    for raw_call in raw_calls[:5]:
        function = raw_call.get("function") or {}
        name = function.get("name")
        if name not in TOOL_NAMES:
            logger.warning("Model requested an unsupported desktop capability: %s", name)
            return {
                "requires_approval": False,
                "response": {
                    "choices": [{
                        "message": {
                            "role": "assistant",
                            "content": "I requested a capability that is not enabled on this device, so I did not perform it.",
                        }
                    }]
                },
            }
        raw_arguments = function.get("arguments", "{}")
        try:
            arguments = json.loads(raw_arguments) if isinstance(raw_arguments, str) else raw_arguments
        except json.JSONDecodeError:
            arguments = None
        if not isinstance(arguments, dict):
            return {
                "requires_approval": False,
                "response": {
                    "choices": [{
                        "message": {
                            "role": "assistant",
                            "content": "I could not validate the requested action, so I did not perform it.",
                        }
                    }]
                },
            }
        normalized_calls.append({
            "id": raw_call.get("id") or uuid.uuid4().hex,
            "type": "function",
            "function": {
                "name": name,
                "arguments": json.dumps(arguments, ensure_ascii=False),
            },
        })

    safe_assistant_message = {
        "role": "assistant",
        "content": assistant_message.get("content"),
        "tool_calls": normalized_calls,
    }
    return _approval_response(model, messages, safe_assistant_message, normalized_calls)


@app.get("/health")
async def health(_: None = Depends(require_token)) -> dict[str, Any]:
    return {
        "ok": True,
        "service": "cassie-companion",
        "runtime": "OpenJarvis",
        "version": "0.2.0",
    }


@app.get("/v1/models")
async def list_models(_: None = Depends(require_token)):
    """Return models discovered by the local OpenJarvis server."""
    return await _request_openjarvis("GET", "/v1/models")


@app.post("/v1/chat/completions")
async def chat_completions(payload: dict[str, Any], _: None = Depends(require_token)):
    if not isinstance(payload.get("messages"), list) or not payload["messages"]:
        raise HTTPException(status_code=400, detail="messages must be a non-empty array")
    model = payload.get("model")
    if not isinstance(model, str) or not model.strip():
        raise HTTPException(status_code=400, detail="model must be a non-empty string")
    if payload.get("stream") is True:
        raise HTTPException(status_code=400, detail="Streaming is not enabled in this foundation.")

    user_messages = [
        message for message in payload["messages"]
        if isinstance(message, dict) and message.get("role") != "system"
    ]
    if len(user_messages) != len(payload["messages"]):
        logger.info("Client-supplied system messages were ignored; Cassie supplies its own policy prompt.")
    messages = [{"role": "system", "content": SYSTEM_PROMPT}, *user_messages]
    return await _complete_with_openjarvis(model, messages)


@app.post("/v1/approvals/{approval_id}")
async def resolve_approval(
    approval_id: str,
    payload: dict[str, Any],
    _: None = Depends(require_token),
):
    decision = payload.get("decision")
    if decision not in {"approve", "deny"}:
        raise HTTPException(status_code=400, detail="decision must be 'approve' or 'deny'")
    try:
        pending = consume_pending(approval_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Approval is unknown, expired, or already used.") from exc

    tool_messages = []
    for call in pending["tool_calls"]:
        function = call["function"]
        name = function["name"]
        arguments = json.loads(function["arguments"])
        if decision == "approve":
            try:
                result = execute_tool(name, arguments)
                logger.info("User approved and executed desktop capability: %s", name)
            except Exception as exc:
                logger.warning("Approved desktop capability failed (%s): %s", name, type(exc).__name__)
                result = {"error": str(exc)}
        else:
            logger.info("User denied desktop capability: %s", name)
            result = {"status": "denied", "message": "The user denied this action. Do not retry unless asked again."}

        tool_messages.append({
            "role": "tool",
            "tool_call_id": call["id"],
            "content": json.dumps(result, ensure_ascii=False),
        })

    messages = [
        *pending["messages"],
        pending["assistant_message"],
        *tool_messages,
    ]
    return await _complete_with_openjarvis(pending["model"], messages)
