import { PC_CONTROL_ACTIONS, PC_CONTROL_RISK_ACTIONS, normalizeExecutionMode } from "./execution-mode.js";

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function randomSecret() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function hashSecret(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64Url(new Uint8Array(digest));
}

function validDb(db) {
  if (!db || typeof db.prepare !== "function") throw fail("Desktop agent storage is unavailable.", 503);
}

function cleanLabel(value, fallback = "Windows device") {
  const label = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
  return (label || fallback).slice(0, 80);
}

function timestamp(value) {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) throw new TypeError("A valid timestamp is required.");
  return date.toISOString();
}

function mapAction(row, leaseToken) {
  if (!row) return null;
  let payload = {};
  try {
    const parsed = JSON.parse(row.payload_json || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
  } catch {}
  return {
    id: row.id,
    kind: row.kind,
    summary: row.summary,
    details: row.details,
    payload,
    decision: row.decision || "requires_approval",
    lease_token: leaseToken,
    lease_expires_at: row.updated_at
  };
}

export async function createDesktopAgentPairing({
  db, tenantId, userId, deviceName, now = new Date()
}) {
  validDb(db);
  if (typeof tenantId !== "string" || !tenantId.trim() ||
      typeof userId !== "string" || !userId.trim()) {
    throw fail("An authenticated workspace user is required.", 401);
  }
  const createdAt = timestamp(now);
  const expiresAt = new Date(new Date(createdAt).getTime() + 10 * 60 * 1000).toISOString();
  const code = randomSecret();
  const codeHash = await hashSecret(code);
  const label = cleanLabel(deviceName);
  await db.prepare(
    "INSERT INTO desktop_agent_pairing_codes (code_hash, tenant_id, user_id, device_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(codeHash, tenantId, userId, label, createdAt, expiresAt).run();
  return { code, device_name: label, created_at: createdAt, expires_at: expiresAt };
}

export async function pairDesktopAgent({
  db, pairingCode, deviceName, now = new Date()
}) {
  validDb(db);
  const code = typeof pairingCode === "string" ? pairingCode.trim() : "";
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(code)) throw fail("The device pairing code is invalid or expired.", 401);
  const nowIso = timestamp(now);
  const codeHash = await hashSecret(code);
  const pairing = await db.prepare(
    "UPDATE desktop_agent_pairing_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL AND expires_at>? RETURNING tenant_id, user_id, device_name"
  ).bind(nowIso, codeHash, nowIso).first();
  if (!pairing) throw fail("The device pairing code is invalid, expired or already used. Generate a new code in Megan.", 401);

  const id = crypto.randomUUID();
  const token = randomSecret();
  const tokenHash = await hashSecret(token);
  const label = cleanLabel(deviceName, pairing.device_name || "Windows device");
  await db.prepare(
    "INSERT INTO desktop_agents (id, tenant_id, user_id, device_name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, pairing.tenant_id, pairing.user_id, label, tokenHash, nowIso, nowIso).run();
  return { id, device_name: label, token, paired_at: nowIso };
}

export async function authenticateDesktopAgent({ db, token, now = new Date() }) {
  validDb(db);
  if (typeof token !== "string" || token.length < 40 || token.length > 64) return null;
  const tokenHash = await hashSecret(token);
  const agent = await db.prepare(
    "SELECT a.id, a.tenant_id, a.user_id, a.device_name, a.created_at, a.last_seen_at, a.execution_mode FROM desktop_agents a JOIN tenants t ON t.id=a.tenant_id AND t.status='active' JOIN users u ON u.id=a.user_id AND u.status='active' WHERE a.token_hash=? AND a.revoked_at IS NULL"
  ).bind(tokenHash).first();
  if (!agent) return null;
  await db.prepare("UPDATE desktop_agents SET last_seen_at=? WHERE id=? AND revoked_at IS NULL")
    .bind(timestamp(now), agent.id).run();
  return agent;
}

export async function listDesktopAgents({ db, tenantId }) {
  validDb(db);
  const result = await db.prepare(
    "SELECT id, device_name, created_at, last_seen_at, revoked_at, telemetry_json, telemetry_updated_at, execution_mode FROM desktop_agents WHERE tenant_id=? ORDER BY created_at DESC LIMIT 50"
  ).bind(tenantId).all();
  return (result.results || []).map(row => {
    let telemetry = null;
    try {
      const parsed = JSON.parse(row.telemetry_json || "null");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) telemetry = parsed;
    } catch {}
    const { telemetry_json: _discard, ...safeRow } = row;
    return { ...safeRow, telemetry, status: row.revoked_at ? "revoked" : "active" };
  });
}

export async function revokeDesktopAgent({ db, tenantId, agentId, now = new Date() }) {
  validDb(db);
  const revokedAt = timestamp(now);
  const result = await db.prepare(
    "UPDATE desktop_agents SET revoked_at=? WHERE id=? AND tenant_id=? AND revoked_at IS NULL"
  ).bind(revokedAt, agentId, tenantId).run();
  if (!result.meta?.changes) throw fail("Paired Windows device not found or already revoked.", 404);
  await db.prepare(
    "UPDATE actions SET status='failed', result=?, updated_at=?, execution_token=NULL, execution_agent_id=NULL WHERE owner_id=? AND execution_agent_id=? AND status='executing'"
  ).bind(JSON.stringify({ error: "The paired Windows device was revoked while this action was running." }),
    revokedAt, tenantId, agentId).run();
  return { revoked: true, agent_id: agentId, revoked_at: revokedAt };
}

export async function setDesktopAgentExecutionMode({ db, tenantId, agentId, mode, now = new Date() }) {
  validDb(db);
  const normalized = typeof mode === "string" ? mode.trim().toLowerCase() : "";
  if (!["x", "x-mode", "work", "work-mode"].includes(normalized)) {
    throw fail("Choose X-Mode or Work Mode.", 422);
  }
  const executionMode = normalizeExecutionMode(normalized);
  const updatedAt = timestamp(now);
  const updated = await db.prepare(
    "UPDATE desktop_agents SET execution_mode=? WHERE id=? AND tenant_id=? AND revoked_at IS NULL RETURNING id, device_name, execution_mode, last_seen_at"
  ).bind(executionMode, agentId, tenantId).first();
  if (!updated) throw fail("Active paired Windows device not found.", 404);
  await db.prepare(
    "INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
  ).bind(crypto.randomUUID(), tenantId, "desktop_execution_mode_changed",
    JSON.stringify({ device_id: agentId, execution_mode: executionMode }), updatedAt).run();
  return updated;
}

export async function claimApprovedDesktopAction({ db, agent, now = new Date() }) {
  validDb(db);
  if (!agent?.id || !agent?.tenant_id) throw fail("A paired Windows device is required.", 401);
  const nowIso = timestamp(now);
  const leaseToken = randomSecret();
  const kinds = [...new Set([...PC_CONTROL_ACTIONS, ...PC_CONTROL_RISK_ACTIONS])];
  const placeholders = kinds.map(() => "?").join(",");
  const action = await db.prepare(
    `UPDATE actions
        SET status='executing', execution_token=?, execution_agent_id=?,
            attempt_count=attempt_count+1, updated_at=?
      WHERE id=(
        SELECT id FROM actions
         WHERE owner_id=? AND kind IN (${placeholders})
           AND (target_agent_id IS NULL OR target_agent_id=?)
           AND ((decision='requires_approval' AND status='approved')
             OR (decision='auto' AND status='queued' AND ?='x'))
         ORDER BY created_at ASC LIMIT 1
      )
      RETURNING id, kind, summary, details, payload_json, decision, updated_at`
  ).bind(leaseToken, agent.id, nowIso, agent.tenant_id, ...kinds, agent.id, normalizeExecutionMode(agent.execution_mode)).first();
  if (!action) return null;
  return { ...mapAction(action, leaseToken), execution_mode: normalizeExecutionMode(agent.execution_mode) };
}

export async function completeDesktopAction({
  db, agent, actionId, leaseToken, success, result, now = new Date()
}) {
  validDb(db);
  if (!agent?.id || !agent?.tenant_id) throw fail("A paired Windows device is required.", 401);
  if (typeof actionId !== "string" || !/^[a-f0-9-]{36}$/i.test(actionId) ||
      typeof leaseToken !== "string" || leaseToken.length < 40 || leaseToken.length > 64) {
    throw fail("A valid action ID and execution lease are required.", 422);
  }
  const status = success === true ? "completed" : "failed";
  const details = typeof result === "string" ? result.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, 2000) : "";
  const updatedAt = timestamp(now);
  const kinds = [...new Set([...PC_CONTROL_ACTIONS, ...PC_CONTROL_RISK_ACTIONS])];
  const placeholders = kinds.map(() => "?").join(",");
  const updated = await db.prepare(
    `UPDATE actions
        SET status=?, result=?, updated_at=?, execution_token=NULL, execution_agent_id=NULL
      WHERE id=? AND owner_id=? AND kind IN (${placeholders}) AND status='executing'
        AND execution_agent_id=? AND execution_token=?
      RETURNING id, status, updated_at`
  ).bind(status, JSON.stringify({ result: details }), updatedAt, actionId, agent.tenant_id, ...kinds, agent.id, leaseToken).first();
  if (!updated) throw fail("This action lease is no longer valid or the device was revoked.", 409);
  await db.prepare(
    "INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), agent.tenant_id, actionId,
    status === "completed" ? "desktop_action_completed" : "desktop_action_failed",
    JSON.stringify({ device_id: agent.id, result: details }), updatedAt).run();
  return updated;
}


export async function recordDesktopAgentTelemetry({
  db, agent, cpuPercent, ramPercent, networkStatus, now = new Date()
}) {
  validDb(db);
  if (!agent?.id || !agent?.tenant_id) throw fail("A paired Windows device is required.", 401);
  const cpu = Number(cpuPercent);
  const ram = Number(ramPercent);
  const network = String(networkStatus || "");
  if (!Number.isFinite(cpu) || cpu < 0 || cpu > 100 ||
      !Number.isFinite(ram) || ram < 0 || ram > 100 ||
      !["online", "offline", "unknown"].includes(network)) {
    throw fail("Windows telemetry values are invalid.", 422);
  }
  const capturedAt = timestamp(now);
  const telemetry = {
    cpu_percent: Math.round(cpu * 10) / 10,
    ram_percent: Math.round(ram * 10) / 10,
    network_status: network,
    captured_at: capturedAt
  };
  const result = await db.prepare(
    "UPDATE desktop_agents SET telemetry_json=?, telemetry_updated_at=?, last_seen_at=? WHERE id=? AND tenant_id=? AND revoked_at IS NULL"
  ).bind(JSON.stringify(telemetry), capturedAt, capturedAt, agent.id, agent.tenant_id).run();
  if (!result.meta?.changes) throw fail("Paired Windows device was not found or has been revoked.", 401);
  return telemetry;
}
