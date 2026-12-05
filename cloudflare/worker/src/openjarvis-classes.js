import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { decodeProviderEncryptionKey, decryptProviderSecret } from "./provider-vault.js";
import {
  getOpenJarvisProvider,
  isAllowedOpenJarvisEgressRequest,
  validateOpenJarvisChatPayload
} from "./openjarvis-gateway.js";

const PORT = 8080;
const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_REQUEST_BYTES = 96 * 1024;
const encoder = new TextEncoder();

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
}

function readTenantId(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 160
    ? value
    : null;
}

export class OpenJarvisProviderEgress extends WorkerEntrypoint {
  async fetch(request) {
    const props = this.ctx.props || {};
    const tenantId = readTenantId(props.tenantId);
    const provider = typeof props.provider === "string" ? props.provider : "";
    const config = getOpenJarvisProvider(provider);
    const url = new URL(request.url);

    if (!tenantId || !config || !isAllowedOpenJarvisEgressRequest(provider, url.toString(), request.method)) {
      return new Response("Forbidden", { status: 403 });
    }

    let payload;
    try {
      if (Number(request.headers.get("Content-Length") || 0) > MAX_REQUEST_BYTES) {
        return new Response("Request too large", { status: 413 });
      }
      const raw = await request.clone().text();
      if (encoder.encode(raw).byteLength > MAX_REQUEST_BYTES) {
        return new Response("Request too large", { status: 413 });
      }
      payload = JSON.parse(raw);
    } catch {
      return new Response("Invalid model request", { status: 400 });
    }

    const validated = validateOpenJarvisChatPayload({
      provider,
      model: payload?.model,
      messages: payload?.messages,
      ...(Object.hasOwn(payload || {}, "tools") ? { tools: payload.tools } : {}),
      ...(Object.hasOwn(payload || {}, "tool_choice") ? { tool_choice: payload.tool_choice } : {}),
      ...(Object.hasOwn(payload || {}, "functions") ? { functions: payload.functions } : {})
    });
    const allowedRequestKeys = new Set(["model", "messages", "temperature", "max_tokens", "stream"]);
    const requestKeys = payload && typeof payload === "object" ? Object.keys(payload) : [];
    if (!validated.valid ||
        requestKeys.some(key => !allowedRequestKeys.has(key)) ||
        payload?.stream !== false ||
        !Number.isInteger(payload?.max_tokens) || payload.max_tokens < 1 || payload.max_tokens > 900 ||
        typeof payload?.temperature !== "number" || !Number.isFinite(payload.temperature) ||
        payload.temperature < 0 || payload.temperature > 1) {
      return new Response("Model request is outside the allowed chat-only policy", { status: 403 });
    }

    try {
      const settings = await this.env.DB.prepare(
        "SELECT provider, model FROM tenant_ai_settings WHERE tenant_id=?"
      ).bind(tenantId).first();
      const selectedModel = settings?.model || config.default_model;
      if (settings?.provider !== provider || payload.model !== selectedModel) {
        return new Response("Workspace model selection changed. Retry the request.", { status: 409 });
      }

      const credential = await this.env.DB.prepare(
        "SELECT encrypted_api_key FROM tenant_provider_credentials WHERE tenant_id=? AND provider=?"
      ).bind(tenantId, provider).first();
      if (!credential?.encrypted_api_key) return new Response("Workspace provider is not connected.", { status: 403 });

      const keyValue = this.env.MEGAN_PROVIDER_ENCRYPTION_KEY || this.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
      const apiKey = await decryptProviderSecret(
        credential.encrypted_api_key,
        decodeProviderEncryptionKey(keyValue)
      );
      // Forward only the minimal headers needed by the model API. Never relay
      // container-supplied credentials, cookies, proxy headers or provider overrides.
      const headers = new Headers({
        Authorization: "Bearer " + apiKey,
        Accept: "application/json",
        "Content-Type": "application/json"
      });

      const upstream = new Request(url.toString(), {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        redirect: "manual"
      });
      // Redirects remain manual so a provider token can never be forwarded to another host.
      return await fetch(upstream, { redirect: "manual" });
    } catch {
      return new Response("The workspace model provider could not be reached.", { status: 502 });
    }
  }
}

export class OpenJarvisTenantRuntime extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.startPromise = null;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ service: "megan-openjarvis-runtime", status: "ok" });
    }
    if (request.method !== "POST" || url.pathname !== "/v1/chat/completions") {
      return json({ detail: "Not found." }, 404);
    }

    let raw;
    try {
      raw = await request.text();
    } catch {
      return json({ detail: "Invalid request body." }, 400);
    }
    if (encoder.encode(raw).byteLength > MAX_REQUEST_BYTES) {
      return json({ detail: "Request body is too large." }, 413);
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ detail: "A valid JSON object is required." }, 400);
    }

    const tenantId = readTenantId(body?.tenant_id);
    const provider = typeof body?.provider === "string" ? body.provider : "";
    const config = getOpenJarvisProvider(provider);
    const validation = validateOpenJarvisChatPayload(body);
    if (!tenantId || !config || !validation.valid) {
      return json({ detail: validation.reason || "Invalid tenant runtime request." }, 422);
    }

    const storedTenantId = await this.ctx.storage.get("tenant_id");
    if (storedTenantId && storedTenantId !== tenantId) {
      return json({ detail: "This agent runtime belongs to another workspace." }, 403);
    }
    if (!storedTenantId) {
      await this.ctx.storage.put("tenant_id", tenantId);
    }

    try {
      await this.ensureContainer(tenantId, provider, config);
      const response = await this.ctx.container.getTcpPort(PORT).fetch("http://container/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ provider, model: body.model, messages: body.messages }),
        signal: AbortSignal.timeout(55_000)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.reply !== "string" || !result.reply.trim()) {
        return json({ detail: "OpenJarvis could not complete this chat request." }, 502);
      }
      return json({ reply: result.reply.slice(0, 8000), model: body.model });
    } catch {
      return json({ detail: "The isolated OpenJarvis runtime is temporarily unavailable." }, 503);
    }
  }

  async ensureContainer(tenantId, provider, config) {
    const container = this.ctx.container;
    if (!container) throw new Error("OpenJarvis container binding is unavailable.");

    const egress = this.ctx.exports.OpenJarvisProviderEgress({
      props: { tenantId, provider }
    });
    // This is the only network destination the container can reach.
    await container.interceptOutboundHttps(config.hostname, egress);

    if (!container.running) {
      if (!this.startPromise) {
        this.startPromise = (async () => {
          container.start({
            image: container.images.base,
            instance: "lite",
            enableInternet: false
          });
          await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
        })();
      }
      try {
        await this.startPromise;
      } finally {
        this.startPromise = null;
      }
    } else {
      await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    }

    await this.waitForReady();
  }

  async waitForReady() {
    const fetcher = this.ctx.container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 16; attempt += 1) {
      try {
        const response = await fetcher.fetch("http://container/health", {
          method: "GET",
          signal: AbortSignal.timeout(1500)
        });
        if (response.ok) return;
      } catch {
        // The HTTP server may still be starting after the container process is ready.
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw new Error("OpenJarvis container did not become ready.");
  }
}
