from __future__ import annotations

import os
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from .security import allowed_origins, is_loopback_host, token_is_valid

TOKEN = os.getenv("CASSIE_API_TOKEN", "")
OPENJARVIS_BASE_URL = os.getenv("OPENJARVIS_BASE_URL", "http://127.0.0.1:8000").rstrip("/")

app = FastAPI(title="Cassie Local Companion", version="0.1.0")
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


@app.get("/health")
async def health(_: None = Depends(require_token)) -> dict[str, Any]:
    return {
        "ok": True,
        "service": "cassie-companion",
        "runtime": "OpenJarvis",
        "version": "0.1.0",
    }


@app.get("/v1/models")
async def list_models(_: None = Depends(require_token)):
    """Return models discovered by the local OpenJarvis server."""
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=3.0)) as client:
            upstream = await client.get(f"{OPENJARVIS_BASE_URL}/v1/models")
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail="OpenJarvis is not running on this device.",
        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="OpenJarvis did not respond in time.") from exc

    if upstream.status_code >= 400:
        raise HTTPException(status_code=502, detail="Could not list local OpenJarvis models.")
    return upstream.json()


@app.post("/v1/chat/completions")
async def chat_completions(payload: dict[str, Any], _: None = Depends(require_token)):
    """Forward an OpenAI-compatible chat request to the local OpenJarvis server."""
    if not isinstance(payload.get("messages"), list) or not payload["messages"]:
        raise HTTPException(status_code=400, detail="messages must be a non-empty array")
    if not isinstance(payload.get("model"), str) or not payload["model"].strip():
        raise HTTPException(status_code=400, detail="model must be a non-empty string")
    if payload.get("stream") is True:
        raise HTTPException(
            status_code=400,
            detail="Streaming is not enabled in this foundation.",
        )

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(120.0, connect=3.0)
        ) as client:
            upstream = await client.post(
                f"{OPENJARVIS_BASE_URL}/v1/chat/completions",
                json=payload,
            )
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail="OpenJarvis is not running on this device.",
        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504,
            detail="The local model did not respond in time.",
        ) from exc

    if upstream.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail="The local OpenJarvis runtime rejected the request.",
        )
    return upstream.json()
