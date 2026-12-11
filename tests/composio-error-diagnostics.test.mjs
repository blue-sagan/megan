import test from "node:test";
import assert from "node:assert/strict";
import { formatComposioError } from "../worker.js";

test("Composio HTTP errors retain the provider reason, suggested fix and request ID", () => {
  const body = JSON.stringify({
    error: {
      message: "No connected account found for this user and toolkit",
      status: 400,
      request_id: "req_abc123",
      suggested_fix: "Connect the user to the toolkit first"
    }
  });
  const result = formatComposioError(
    400,
    body,
    "POST",
    "/tool_router/session/trs_private_session_123456/execute"
  );

  assert.match(result, /Composio rejected POST/);
  assert.match(result, /HTTP 400/);
  assert.match(result, /No connected account found/);
  assert.match(result, /Connect the user to the toolkit first/);
  assert.match(result, /req_abc123/);
  assert.doesNotMatch(result, /trs_private_session_123456/);
});

test("Composio diagnostics redact credentials echoed in provider messages", () => {
  const body = JSON.stringify({
    error: {
      message: "Authorization: Bearer secret-token-value was rejected; api_key=sk-private-key-value",
      request_id: "req_redacted"
    }
  });
  const result = formatComposioError(400, body, "POST", "/tool_router/session/trs_session1234/execute");

  assert.match(result, /Authorization: Bearer \[redacted\]/i);
  assert.match(result, /api_key=\[redacted\]/i);
  assert.doesNotMatch(result, /secret-token-value|sk-private-key-value|trs_session1234/);
});

test("Composio diagnostics fall back safely for plain-text and malformed error responses", () => {
  const result = formatComposioError(
    400,
    "Invalid tool arguments",
    "POST",
    "/tool_router/session/trs_session1234/search"
  );

  assert.match(result, /HTTP 400/);
  assert.match(result, /Invalid tool arguments/);
  assert.doesNotMatch(result, /trs_session1234/);
});

test("Composio diagnostic text is bounded even for oversized upstream errors", () => {
  const result = formatComposioError(
    400,
    JSON.stringify({ error: { message: "x".repeat(5000), suggested_fix: "y".repeat(5000) } }),
    "POST",
    "/tool_router/session/trs_session1234/execute"
  );

  assert.ok(result.length <= 700);
});
