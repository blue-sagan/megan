const ALLOWED_SERVICES = new Set(["gmail", "calendar", "drive", "github", "cloudflare", "supabase", "outlook", "whatsapp", "workspace_files"]);

export async function recordChatToolAccess({
  db,
  ownerId,
  services = [],
  publicResearch = false,
  source = "chat",
  now = new Date()
}) {
  if (!db || typeof ownerId !== "string" || !ownerId) {
    throw new Error("The workspace audit context is unavailable.");
  }
  const requested = [...new Set(Array.isArray(services) ? services : [])].filter(Boolean).sort();
  const unsupported = requested.filter(service => !ALLOWED_SERVICES.has(service));
  if (unsupported.length) throw new Error("An unsupported integration was supplied to the chat audit logger.");
  if (!["chat", "workflow"].includes(source)) throw new Error("An unsupported audit source was supplied.");
  const timestamp = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const writes = [];
  if (requested.length) {
    writes.push({
      type: "integration_context_requested",
      details: JSON.stringify({ source, services: requested })
    });
  }
  if (publicResearch) {
    writes.push({
      type: "public_research_requested",
      details: JSON.stringify({ source })
    });
  }
  for (const item of writes) {
    await db.prepare(
      "INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, item.type, item.details, timestamp).run();
  }
  return { recorded: writes.length };
}
