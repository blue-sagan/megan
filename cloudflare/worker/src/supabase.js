import {
  decryptProviderSecret,
  encryptProviderSecret
} from "./provider-vault.js";

const API_ORIGIN = "https://api.supabase.com";
const MAX_PROJECTS = 50;
const TOKEN_PATTERN = /^[A-Za-z0-9._-]{20,4096}$/;

function validTenantId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160;
}

function normalizeToken(value) {
  if (typeof value !== "string" || !TOKEN_PATTERN.test(value.trim())) {
    throw Object.assign(new Error("A valid Supabase personal access token is required."), { status: 422 });
  }
  return value.trim();
}

function sanitizeProject(project) {
  const database = project?.database && typeof project.database === "object" ? project.database : {};
  return {
    ref: typeof project?.ref === "string" ? project.ref.slice(0, 40) : "",
    name: typeof project?.name === "string" ? project.name.slice(0, 120) : "Unnamed project",
    organization: typeof project?.organization_slug === "string"
      ? project.organization_slug.slice(0, 100)
      : null,
    region: typeof project?.region === "string" ? project.region.slice(0, 80) : null,
    status: typeof project?.status === "string" ? project.status.slice(0, 40) : "UNKNOWN",
    created_at: typeof project?.created_at === "string" ? project.created_at.slice(0, 40) : null,
    database_version: typeof database.version === "string" ? database.version.slice(0, 40) : null,
    postgres_engine: typeof database.postgres_engine === "string" ? database.postgres_engine.slice(0, 40) : null
  };
}

async function listProjectsWithToken(accessToken, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(API_ORIGIN + "/v1/projects", {
      method: "GET",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + accessToken,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw Object.assign(new Error("Supabase could not be reached. Try again shortly."), { status: 502 });
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(new Error("Supabase rejected this token or it lacks Projects read-only permission."), { status: 422 });
    }
    if (response.status === 429) {
      throw Object.assign(new Error("Supabase rate limit reached. Try again shortly."), { status: 429 });
    }
    throw Object.assign(new Error("Supabase could not complete the read-only project request."), { status: 502 });
  }

  const payload = await response.json().catch(() => null);
  if (!Array.isArray(payload)) {
    throw Object.assign(new Error("Supabase returned an unexpected projects response."), { status: 502 });
  }
  return payload.slice(0, MAX_PROJECTS).map(sanitizeProject);
}

export function supabaseConnectionStatus(credential) {
  const connected = Boolean(
    credential && typeof credential.encrypted_access_token === "string" &&
    credential.encrypted_access_token.length > 0
  );
  return {
    configured: connected,
    connected,
    mode: "read_only",
    last_verified_at: connected && typeof credential.last_verified_at === "string"
      ? credential.last_verified_at
      : null
  };
}

export async function connectSupabase({
  db, tenantId, accessToken, encryptionKey, fetchImpl = fetch, now = new Date().toISOString()
}) {
  if (!db || !validTenantId(tenantId)) {
    throw Object.assign(new Error("The active workspace could not be identified."), { status: 400 });
  }
  const token = normalizeToken(accessToken);
  const projects = await listProjectsWithToken(token, fetchImpl);
  const encrypted = await encryptProviderSecret(token, encryptionKey);
  await db.prepare(
    "INSERT INTO tenant_supabase_credentials(tenant_id,encrypted_access_token,connected_at,updated_at,last_verified_at) VALUES(?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET encrypted_access_token=excluded.encrypted_access_token,updated_at=excluded.updated_at,last_verified_at=excluded.last_verified_at"
  ).bind(tenantId, encrypted, now, now, now).run();

  return { connected: true, mode: "read_only", projects_count: projects.length };
}

export async function listSupabaseProjects({
  db, tenantId, encryptionKey, fetchImpl = fetch
}) {
  if (!db || !validTenantId(tenantId)) {
    throw Object.assign(new Error("The active workspace could not be identified."), { status: 400 });
  }
  const credential = await db.prepare(
    "SELECT encrypted_access_token FROM tenant_supabase_credentials WHERE tenant_id=?"
  ).bind(tenantId).first();
  if (!credential?.encrypted_access_token) {
    throw Object.assign(new Error("Connect Supabase to this workspace before loading projects."), { status: 404 });
  }
  const accessToken = await decryptProviderSecret(credential.encrypted_access_token, encryptionKey);
  return { projects: await listProjectsWithToken(accessToken, fetchImpl) };
}

export async function disconnectSupabase({ db, tenantId }) {
  if (!db || !validTenantId(tenantId)) {
    throw Object.assign(new Error("The active workspace could not be identified."), { status: 400 });
  }
  await db.prepare(
    "DELETE FROM tenant_supabase_credentials WHERE tenant_id=?"
  ).bind(tenantId).run();
  return { disconnected: true };
}
