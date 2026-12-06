const COMPLETION_STATES = new Set(["completed", "queued", "failed"]);
export const DEFAULT_ACTION_LEASE_MILLISECONDS = 15 * 60 * 1000;

function isoTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) throw new TypeError("A valid action timestamp is required.");
  return date.toISOString();
}

function requireDb(db) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("An action database is required.");
}

export async function claimAction(db, ownerId, actionId, now = new Date()) {
  requireDb(db);
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  if (typeof actionId !== "string" || !actionId.trim()) throw new TypeError("An action ID is required.");
  const token = crypto.randomUUID();
  const updatedAt = isoTimestamp(now);
  const claimed = await db.prepare(
    `UPDATE actions
        SET status = 'executing', execution_token = ?,
            attempt_count = attempt_count + 1, updated_at = ?
      WHERE id = ? AND owner_id = ? AND status = 'queued'
      RETURNING id, attempt_count`
  ).bind(token, updatedAt, actionId, ownerId).first();
  if (!claimed) return null;
  return { token, attemptCount: Number(claimed.attempt_count) || 1, claimedAt: updatedAt };
}

export async function claimApprovedAction(db, ownerId, actionId, now = new Date(), kind = "send_whatsapp_message") {
  requireDb(db);
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  if (typeof actionId !== "string" || !actionId.trim()) throw new TypeError("An action ID is required.");
  if (!["send_whatsapp_message", "agent_tool_execution"].includes(kind)) throw new TypeError("Unsupported approved action kind.");
  const token = crypto.randomUUID();
  const updatedAt = isoTimestamp(now);
  const claimed = await db.prepare(
    `UPDATE actions
        SET status = 'executing', execution_token = ?,
            attempt_count = attempt_count + 1, updated_at = ?
      WHERE id = ? AND owner_id = ? AND status = 'approved'
        AND decision = 'requires_approval' AND kind = ?
      RETURNING id, attempt_count`
  ).bind(token, updatedAt, actionId, ownerId, kind).first();
  if (!claimed) return null;
  return { token, attemptCount: Number(claimed.attempt_count) || 1, claimedAt: updatedAt };
}

export async function saveActionProgress(db, ownerId, actionId, token, progress, now = new Date()) {
  requireDb(db);
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  if (typeof actionId !== "string" || !actionId.trim()) throw new TypeError("An action ID is required.");
  if (typeof token !== "string" || !token.trim()) throw new TypeError("An action lease token is required.");
  if (typeof progress !== "string" || progress.length > 32_000) throw new TypeError("Action progress must be a string of at most 32000 characters.");
  const updatedAt = isoTimestamp(now);
  const result = await db.prepare(
    `UPDATE actions
        SET result = ?, updated_at = ?
      WHERE id = ? AND owner_id = ? AND status = 'executing' AND execution_token = ?`
  ).bind(progress, updatedAt, actionId, ownerId, token).run();
  return Number(result.meta?.changes) === 1;
}

export async function completeAction(db, ownerId, actionId, token, status, result, now = new Date()) {
  requireDb(db);
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  if (typeof actionId !== "string" || !actionId.trim()) throw new TypeError("An action ID is required.");
  if (typeof token !== "string" || !token.trim()) throw new TypeError("An action lease token is required.");
  if (!COMPLETION_STATES.has(status)) throw new TypeError("Invalid action completion state.");
  const updatedAt = isoTimestamp(now);
  return db.prepare(
    `UPDATE actions
        SET status = ?, result = ?, updated_at = ?, execution_token = NULL
      WHERE id = ? AND owner_id = ? AND status = 'executing' AND execution_token = ?
      RETURNING id, kind, summary, details, payload_json, status, decision,
                created_at, updated_at, result, attempt_count`
  ).bind(status, result, updatedAt, actionId, ownerId, token).first();
}

export async function recoverStaleActions(db, {
  now = new Date(),
  leaseMilliseconds = DEFAULT_ACTION_LEASE_MILLISECONDS
} = {}) {
  requireDb(db);
  const current = new Date(isoTimestamp(now));
  const safeLease = Number.isSafeInteger(leaseMilliseconds) && leaseMilliseconds >= 60_000 && leaseMilliseconds <= 24 * 60 * 60 * 1000
    ? leaseMilliseconds
    : DEFAULT_ACTION_LEASE_MILLISECONDS;
  const cutoff = new Date(current.getTime() - safeLease).toISOString();
  const result = await db.prepare(
    `UPDATE actions
        SET status = CASE WHEN decision = 'requires_approval' THEN 'failed' ELSE 'queued' END,
            result = CASE WHEN decision = 'requires_approval'
              THEN '{"error":"Execution timed out; delivery status is unknown. Check the WhatsApp conversation before sending again."}'
              ELSE result END,
            execution_token = NULL, execution_agent_id = NULL, updated_at = ?
      WHERE status = 'executing' AND updated_at < ?`
  ).bind(current.toISOString(), cutoff).run();
  return Number(result.meta?.changes) || 0;
}
