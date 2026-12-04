const API_ORIGIN = "https://api.cloudflare.com";
const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;

function config(env) {
  const accountId = typeof env?.CLOUDFLARE_ACCOUNT_ID === "string" ? env.CLOUDFLARE_ACCOUNT_ID.trim() : "";
  const token = typeof env?.CLOUDFLARE_API_TOKEN === "string" ? env.CLOUDFLARE_API_TOKEN.trim() : "";
  if (!accountId || !token) {
    throw Object.assign(new Error("Cloudflare read-only access is not configured on Megan's Worker."), { status: 503 });
  }
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(accountId)) {
    throw Object.assign(new Error("Cloudflare account ID configuration is invalid."), { status: 503 });
  }
  return { accountId, token };
}

function safeScriptName(value) {
  if (typeof value !== "string" || !SCRIPT_NAME.test(value)) {
    throw Object.assign(new Error("A valid Cloudflare Worker script name is required."), { status: 422 });
  }
  return encodeURIComponent(value);
}

async function cloudflareGet(env, path, fetchImpl = fetch) {
  const { token } = config(env);
  if (typeof path !== "string" || !path.startsWith("/client/v4/")) {
    throw Object.assign(new Error("Cloudflare API path is invalid."), { status: 400 });
  }
  const url = new URL(path, API_ORIGIN);
  if (url.origin !== API_ORIGIN) throw Object.assign(new Error("Cloudflare API destination is not allowed."), { status: 400 });
  let response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json"
      }
    });
  } catch {
    throw Object.assign(new Error("Cloudflare could not be reached. Try again later."), { status: 502 });
  }
  if (!response.ok) {
    throw Object.assign(new Error(response.status === 404
      ? "The requested Cloudflare resource was not found or is not accessible."
      : "Cloudflare rejected the read-only request. Check the Worker token permissions and rate limit."), {
      status: response.status === 404 ? 404 : 502
    });
  }
  const payload = await response.json();
  if (!payload?.success || !Array.isArray(payload.result)) {
    throw Object.assign(new Error("Cloudflare returned an unexpected API response."), { status: 502 });
  }
  return payload.result;
}

export function cloudflareConnectionStatus(env) {
  const configured = Boolean(
    typeof env?.CLOUDFLARE_ACCOUNT_ID === "string" && env.CLOUDFLARE_ACCOUNT_ID.trim() &&
    typeof env?.CLOUDFLARE_API_TOKEN === "string" && env.CLOUDFLARE_API_TOKEN.trim()
  );
  return { configured, connected: configured, mode: "read_only" };
}

export async function listCloudflareWorkers(env, fetchImpl = fetch) {
  const { accountId } = config(env);
  const rows = await cloudflareGet(env, `/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts`, fetchImpl);
  return {
    workers: rows.slice(0, 50).map(row => ({
      id: typeof row.id === "string" ? row.id : "",
      modified_on: typeof row.modified_on === "string" ? row.modified_on : null,
      created_on: typeof row.created_on === "string" ? row.created_on : null,
      usage_model: typeof row.usage_model === "string" ? row.usage_model : null,
      compatibility_date: typeof row.compatibility_date === "string" ? row.compatibility_date : null
    }))
  };
}

export async function listCloudflareDeployments(env, scriptName, fetchImpl = fetch) {
  const { accountId } = config(env);
  const safeName = safeScriptName(scriptName);
  const rows = await cloudflareGet(
    env,
    `/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${safeName}/deployments`,
    fetchImpl
  );
  return {
    deployments: rows.slice(0, 20).map(row => ({
      id: typeof row.id === "string" ? row.id : "",
      source: typeof row.source === "string" ? row.source : null,
      strategy: typeof row.strategy === "string" ? row.strategy : null,
      created_on: typeof row.created_on === "string" ? row.created_on : null,
      versions: Array.isArray(row.versions) ? row.versions.slice(0, 10).map(version => ({
        version_id: typeof version.version_id === "string" ? version.version_id : null,
        percentage: typeof version.percentage === "number" ? version.percentage : null
      })) : []
    }))
  };
}
