const TOOL_CATALOG = Object.freeze([
  {
    id: "programmatic_tool_calling",
    name: "Programmatic tool calling",
    description: "Invoke a bounded sequence of up to five registered tools. One explicit approval authorizes the complete reviewed batch; each nested tool still enforces its own safety checks.",
    approval: "batch_approval",
    input_schema: {
      type: "object",
      required: ["calls"],
      properties: {
        calls: {
          type: "array",
          minItems: 1,
          maxItems: 5,
          items: {
            type: "object",
            required: ["tool", "arguments"],
            properties: {
              tool: { type: "string", enum: ["image_generation", "code_execution", "file_access", "apply_patch", "view_images", "video_creation", "browser_automation"] },
              arguments: { type: "object" }
            }
          }
        }
      }
    }
  },
  {
    id: "image_generation",
    name: "Image generation",
    description: "Generate images with the configured Cloudflare Workers AI image model.",
    approval: "required",
    input_schema: { type: "object", required: ["prompt"], properties: { prompt: { type: "string", minLength: 5, maxLength: 2000 } } }
  },
  {
    id: "code_execution",
    name: "Code execution",
    description: "Run JavaScript inside a disposable Cloudflare Browser Run Web Worker with HTTP and HTTPS access blocked. No Windows installation or paid Dynamic Workers plan is required; the browser execution uses the account browser-time quota.",
    approval: "required",
    input_schema: { type: "object", required: ["code"], properties: { language: { type: "string", enum: ["javascript"] }, code: { type: "string", minLength: 1, maxLength: 20000 }, timeout_ms: { type: "integer", minimum: 250, maximum: 3000 } } }
  },
  {
    id: "file_access",
    name: "File access",
    description: "List and read text files under the authenticated workspace prefix without approval; writing or overwriting files requires explicit approval.",
    approval: "conditional",
    input_schema: { type: "object", required: ["operation"], properties: { operation: { type: "string", enum: ["list", "read", "write"] }, path: { type: "string", maxLength: 300 }, content: { type: "string", maxLength: 50000 }, content_type: { type: "string" }, overwrite: { type: "boolean" } } }
  },
  {
    id: "apply_patch",
    name: "Apply patch",
    description: "Apply an approved exact-match patch to a workspace text file.",
    approval: "required",
    input_schema: { type: "object", required: ["path", "old_text", "new_text"], properties: { path: { type: "string", maxLength: 300 }, old_text: { type: "string", maxLength: 50000 }, new_text: { type: "string", maxLength: 50000 }, dry_run: { type: "boolean" } } }
  },
  {
    id: "view_images",
    name: "View images",
    description: "Analyze a user-supplied image with the configured vision model.",
    approval: "read_only",
    input_schema: { type: "object", required: ["image_base64"], properties: { image_base64: { type: "string" }, mime_type: { type: "string", enum: ["image/png", "image/jpeg", "image/webp"] }, prompt: { type: "string", maxLength: 1000 } } }
  },
  {
    id: "browser_automation",
    name: "Browser automation",
    description: "Run a bounded sequence of approved Playwright actions in the authenticated workspace remote browser session.",
    approval: "required",
    input_schema: {
      type: "object",
      required: ["session_id", "steps"],
      properties: {
        session_id: { type: "string" },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["click", "fill", "select", "press", "wait", "extract", "read_page"] },
              selector: { type: "string", maxLength: 240 },
              value: { type: "string", maxLength: 2000 },
              key: { type: "string", enum: ["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Space"] },
              milliseconds: { type: "integer", minimum: 0, maximum: 3000 }
            }
          }
        }
      }
    }
  },
  {
    id: "video_creation",
    name: "Video creation",
    description: "Create video with the Cloudflare AI Gateway Flux 3 Video model; provider billing may apply.",
    approval: "required",
    input_schema: { type: "object", required: ["prompt"], properties: { prompt: { type: "string", minLength: 10, maxLength: 4000 }, duration_seconds: { type: "integer", minimum: 5, maximum: 20 }, generate_audio: { type: "boolean" } } }
  }
]);

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_CODE_CHARS = 20000;
const MAX_PATCH_CHARS = 50000;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9._ -]+(?:\/[a-zA-Z0-9._ -]+)*$/;

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function cleanTenant(tenantId) {
  if (typeof tenantId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(tenantId)) {
    throw fail("An authenticated workspace is required.", 401);
  }
  return tenantId;
}

function requireApproval(approved, tool) {
  if (approved !== true) throw fail(`Explicit approval is required before ${tool} can run.`, 403);
}

function bytesToBase64(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64(value, maxBytes) {
  if (typeof value !== "string" || value.length > Math.ceil(maxBytes * 4 / 3) + 16) {
    throw fail("Image data is missing or exceeds the size limit.", 413);
  }
  const normalized = value.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, "");
  let binary;
  try { binary = atob(normalized); } catch { throw fail("Image data must be valid base64.", 422); }
  if (!binary.length || binary.length > maxBytes) throw fail("Image exceeds the size limit.", 413);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export function listAgentTools() {
  return TOOL_CATALOG.map(tool => ({ ...tool }));
}

export function getAgentToolCapabilities(env = {}) {
  return TOOL_CATALOG.map(tool => {
    let available = false;
    if (tool.id === "programmatic_tool_calling") available = true;
    if (tool.id === "browser_automation") available = Boolean(env.BROWSER && typeof env.BROWSER.script === "function" && typeof env.BROWSER.getSession === "function");
    if (tool.id === "file_access") available = Boolean(env.FILES && typeof env.FILES.get === "function" && typeof env.FILES.list === "function");
    if (tool.id === "image_generation") available = Boolean(env.AI && typeof env.AI.run === "function" && env.FILES && typeof env.FILES.put === "function");
    if (tool.id === "view_images") available = Boolean(env.AI && typeof env.AI.run === "function");
    if (tool.id === "code_execution") available = Boolean(
      env.BROWSER && typeof env.BROWSER.acquire === "function" &&
      typeof env.BROWSER.script === "function" && typeof env.BROWSER.closeSession === "function"
    );
    if (tool.id === "apply_patch") available = Boolean(env.FILES && typeof env.FILES.get === "function" && typeof env.FILES.put === "function");
    if (tool.id === "video_creation") available = Boolean(env.AI && typeof env.AI.run === "function" && env.FILES && typeof env.FILES.put === "function");
    return { ...tool, available };
  });
}

export function buildBrowserCodeExecutionScript(source, timeoutMs = 2000) {
  const args = JSON.stringify({ source, timeoutMs }).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026");
  return `async ({ page }) => {
    await page.goto("about:blank");
    return await page.evaluate(async ({ source, timeoutMs }) => {
      return await new Promise((resolve) => {
        const sourceLiteral = JSON.stringify(source).replaceAll("<", "\\\\u003c").replaceAll(">", "\\\\u003e").replaceAll("&", "\\\\u0026");
        const frameScript = \`(() => {
          const source = \${sourceLiteral};
          window.addEventListener("message", async (event) => {
            if (event.data?.__meganRunCode !== true) return;
            try {
              const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
              const run = new AsyncFunction(source);
              const value = await run();
              const encoded = JSON.stringify(value === undefined ? null : value);
              if (encoded.length > 16000) throw new Error("The result exceeds the 16 KB output limit.");
              parent.postMessage({ __meganCodeResult: true, ok: true, value: JSON.parse(encoded) }, "*");
            } catch (error) {
              parent.postMessage({ __meganCodeResult: true, ok: false, error: String(error && error.message || error).slice(0, 400) }, "*");
            }
          });
        })();\`;
        const html = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; script-src &#39;unsafe-inline&#39; &#39;unsafe-eval&#39;; connect-src &#39;none&#39;; img-src data:; media-src data:; font-src data:; form-action &#39;none&#39;; base-uri &#39;none&#39;; navigate-to &#39;none&#39;"><script>' + frameScript + '<\\/script>';
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-scripts");
        frame.style.display = "none";
        let finished = false;
        const finish = result => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          window.removeEventListener("message", onMessage);
          frame.remove();
          resolve(result);
        };
        const onMessage = event => {
          if (event.source !== frame.contentWindow || event.data?.__meganCodeResult !== true) return;
          finish(event.data);
        };
        window.addEventListener("message", onMessage);
        const timer = setTimeout(() => finish({ ok: false, error: "Execution timed out." }), timeoutMs);
        frame.addEventListener("load", () => frame.contentWindow.postMessage({ __meganRunCode: true }, "*"), { once: true });
        frame.srcdoc = html;
        document.body.replaceChildren(frame);
      });
    }, ${args});
  }`;
}

export async function executeAgentTool({ tool, args = {}, env = {}, db, tenantId, approved = false, fetchImpl = fetch }) {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw fail("Tool arguments must be an object.", 422);
  if (tool === "programmatic_tool_calling") {
    const calls = Array.isArray(args.calls) ? args.calls : [];
    if (!calls.length || calls.length > 5) throw fail("Provide between one and five tool calls.", 422);
    const results = [];
    for (const call of calls) {
      if (!call || typeof call.tool !== "string" || call.tool === "programmatic_tool_calling") {
        throw fail("Nested or invalid programmatic tool calls are not allowed.", 422);
      }
      results.push({
        tool: call.tool,
        result: await executeAgentTool({
          tool: call.tool, args: call.arguments || {}, env, db, tenantId,
          approved, fetchImpl
        })
      });
    }
    return { results };
  }

  if (tool === "image_generation") {
    requireApproval(approved, "image generation");
    if (!env.AI || typeof env.AI.run !== "function" || !env.FILES || typeof env.FILES.put !== "function") throw fail("Cloudflare Workers AI and workspace R2 storage are required for image generation.", 503);
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (prompt.length < 5 || prompt.length > 2000) throw fail("Image prompt must contain 5 to 2000 characters.", 422);
    const output = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt });
    const image = output?.image || output?.data?.[0];
    if (!image) throw fail("The configured image model did not return an image.", 502);
    const bytes = typeof image === "string" ? decodeBase64(image, MAX_IMAGE_BYTES) : new Uint8Array(image);
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw fail("Generated image exceeds the response size limit.", 413);
    const path = `generated-images/${crypto.randomUUID()}.png`;
    await env.FILES.put(`${cleanTenant(tenantId)}/${path}`, bytes, { httpMetadata: { contentType: "image/png" } });
    return { image_path: path, mime_type: "image/png", model: "@cf/black-forest-labs/flux-1-schnell" };
  }

  if (tool === "view_images") {
    const image = decodeBase64(args.image_base64, MAX_IMAGE_BYTES);
    const prompt = typeof args.prompt === "string" && args.prompt.trim()
      ? args.prompt.trim().slice(0, 1000)
      : "Describe this image and answer the user's question.";
    if (!env.AI || typeof env.AI.run !== "function") throw fail("A vision-capable Workers AI binding is not configured.", 503);
    const mime = typeof args.mime_type === "string" && ["image/png", "image/jpeg", "image/webp"].includes(args.mime_type) ? args.mime_type : "image/png";
    const imageDataUri = `data:${mime};base64,${bytesToBase64(image)}`;
    const output = await env.AI.run("@cf/moondream/moondream3.1-9B-A2B", {
      task: "query", image: imageDataUri, question: prompt, reasoning: false, max_tokens: 1200
    });
    const description = output?.answer || output?.description || output?.response || output?.text;
    if (typeof description !== "string" || !description.trim()) throw fail("The vision model returned no image description.", 502);
    return { description: description.slice(0, 6000), model: "@cf/moondream/moondream3.1-9B-A2B" };
  }

  if (tool === "file_access") {
    const tenant = cleanTenant(tenantId);
    if (!env.FILES || typeof env.FILES.get !== "function" || typeof env.FILES.list !== "function") {
      throw fail("Workspace file storage is not configured.", 503);
    }
    const operation = args.operation;
    if (operation === "list") {
      const prefix = `${tenant}/`;
      const result = await env.FILES.list({ prefix, limit: 100 });
      return { files: (result.objects || []).map(item => ({
        path: item.key.slice(prefix.length),
        size: item.size,
        uploaded: item.uploaded
      })) };
    }
    const path = typeof args.path === "string" ? args.path.trim() : "";
    if (!path || path.length > 300 || !SAFE_PATH.test(path)) throw fail("Invalid file path.", 422);
    const key = `${tenant}/${path}`;
    if (operation === "write") {
      requireApproval(approved, "writing a workspace file");
      if (typeof env.FILES.put !== "function") throw fail("Workspace file writing is not configured.", 503);
      const content = typeof args.content === "string" ? args.content : "";
      if (!content || new TextEncoder().encode(content).byteLength > MAX_FILE_BYTES) throw fail("Text file content must contain 1 byte to 1 megabyte.", 413);
      const contentType = typeof args.content_type === "string" && /^(text\/(plain|markdown|csv)|application\/(json|xml|javascript))$/.test(args.content_type)
        ? args.content_type : "text/plain; charset=utf-8";
      const existing = await env.FILES.get(key);
      if (existing && args.overwrite !== true) throw fail("File already exists. Set overwrite=true to replace it after reviewing the action.", 409);
      const options = existing
        ? { onlyIf: { etagMatches: existing.etag }, httpMetadata: { contentType } }
        : { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType } };
      const stored = await env.FILES.put(key, content, options);
      if (!stored) throw fail("File changed during the write. No update was applied; read it again and retry.", 409);
      return { path, written: true, overwritten: Boolean(existing), size_bytes: new TextEncoder().encode(content).byteLength };
    }
    if (operation !== "read") throw fail("File access supports only list, read and write operations.", 422);
    const object = await env.FILES.get(key);
    if (!object) throw fail("File not found in this workspace.", 404);
    if (Number(object.size || 0) > MAX_FILE_BYTES) throw fail("File exceeds the one-megabyte text-read limit.", 413);
    const contentType = object.httpMetadata?.contentType || "";
    if (contentType && !/^(text\/|application\/(json|xml|javascript|yaml|toml))/.test(contentType)) {
      throw fail("Only text-based files can be read by this tool.", 415);
    }
    const content = await object.text();
    if (new TextEncoder().encode(content).byteLength > MAX_FILE_BYTES) throw fail("File exceeds the one-megabyte text-read limit.", 413);
    return { path, content };
  }

  if (tool === "code_execution") {
    requireApproval(approved, "code execution");
    const code = typeof args.code === "string" ? args.code : "";
    const language = typeof args.language === "string" ? args.language.toLowerCase() : "javascript";
    if (language !== "javascript") throw fail("This free-plan sandbox currently supports JavaScript only.", 422);
    if (!code.trim() || code.length > MAX_CODE_CHARS) throw fail("Code must contain 1 to 20000 characters.", 422);
    const browser = env.BROWSER;
    if (!browser || typeof browser.acquire !== "function" || typeof browser.script !== "function" || typeof browser.closeSession !== "function") {
      throw fail("The isolated Browser Run code sandbox is not configured.", 503);
    }
    const timeoutMs = Math.min(3000, Math.max(250, Number(args.timeout_ms) || 2000));
    let sessionId = "";
    try {
      const session = await browser.acquire({
        keepAlive: 10000,
        targets: true,
        guardrails: { allowedDomains: [] }
      });
      sessionId = session?.sessionId || "";
      if (!sessionId) throw fail("Cloudflare Browser Run did not return a code sandbox session.", 502);

      const script = buildBrowserCodeExecutionScript(code, timeoutMs);
      const response = await browser.script(script, { sessionId, library: "playwright", timeout: timeoutMs + 5000 });
      if (!response.ok) throw fail("The isolated browser code sandbox could not execute the request.", response.status === 429 ? 429 : 502);
      const payload = await response.json().catch(() => null);
      if (!payload || payload.success === false || !payload.result || payload.result.ok !== true) {
        const reason = typeof payload?.result?.error === "string" ? payload.result.error.slice(0, 400) : "Code execution failed or exceeded its time limit.";
        throw fail(reason, 422);
      }
      return {
        result: payload.result.value,
        language: "javascript",
        sandbox: "ephemeral Browser Run sandboxed iframe",
        network_access: false,
        filesystem_access: false,
        timeout_ms: timeoutMs,
        browser_session_closed: true
      };
    } finally {
      if (sessionId) {
        try { await browser.closeSession(sessionId); }
        catch { console.error("Megan could not close a temporary code-execution browser session."); }
      }
    }
  }

  if (tool === "apply_patch") {
    requireApproval(approved, "applying a patch");
    const tenant = cleanTenant(tenantId);
    if (!env.FILES || typeof env.FILES.get !== "function" || typeof env.FILES.put !== "function") {
      throw fail("Workspace file storage is not configured.", 503);
    }
    const path = typeof args.path === "string" ? args.path.trim() : "";
    const oldText = typeof args.old_text === "string" ? args.old_text : "";
    const newText = typeof args.new_text === "string" ? args.new_text : "";
    if (!path || path.length > 300 || !SAFE_PATH.test(path)) throw fail("Invalid patch target path.", 422);
    if (!oldText || oldText.length > MAX_PATCH_CHARS || newText.length > MAX_PATCH_CHARS) {
      throw fail("Patch text must contain a non-empty old_text and no more than 50000 characters per version.", 422);
    }
    const key = `${tenant}/${path}`;
    const object = await env.FILES.get(key);
    if (!object) throw fail("Patch target file was not found in this workspace.", 404);
    if (Number(object.size || 0) > MAX_FILE_BYTES) throw fail("Patch target exceeds the one-megabyte text-file limit.", 413);
    const content = await object.text();
    const first = content.indexOf(oldText);
    if (first < 0 || content.indexOf(oldText, first + oldText.length) >= 0) {
      throw fail("Patch must match exactly one occurrence of old_text. No file changes were made.", 409);
    }
    const updated = content.slice(0, first) + newText + content.slice(first + oldText.length);
    if (new TextEncoder().encode(updated).byteLength > MAX_FILE_BYTES) throw fail("Patched file exceeds the one-megabyte text-file limit.", 413);
    if (args.dry_run === true) return { path, applied: false, dry_run: true, preview: updated.slice(0, 12000) };
    const stored = await env.FILES.put(key, updated, { onlyIf: { etagMatches: object.etag }, httpMetadata: object.httpMetadata || { contentType: "text/plain; charset=utf-8" } });
    if (!stored) throw fail("Patch target changed while the patch was being prepared. No update was applied; read it again and retry.", 409);
    return { path, applied: true, bytes: new TextEncoder().encode(updated).byteLength };
  }

  if (tool === "browser_automation") {
    requireApproval(approved, "browser automation actions");
    return executeBrowserAutomation({ browser: env.BROWSER, db, ownerId: tenantId, args });
  }

  if (tool === "video_creation") {
    requireApproval(approved, "video creation");
    if (!env.AI || typeof env.AI.run !== "function" || !env.FILES || typeof env.FILES.put !== "function") {
      throw fail("Cloudflare AI and workspace R2 storage are required for video generation.", 503);
    }
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (prompt.length < 10 || prompt.length > 4000) throw fail("Video prompt must contain 10 to 4000 characters.", 422);
    const duration = Math.min(20, Math.max(5, Number(args.duration_seconds) || 5));
    const result = await env.AI.run("black-forest-labs/flux-3-video", {
      mode: "t2v", prompt, resolution: "hd", duration, generate_audio: args.generate_audio !== false
    });
    const videoUrl = result?.result?.video || result?.video;
    if (typeof videoUrl !== "string") throw fail("Video model did not return a downloadable video.", 502);
    let parsedUrl;
    try { parsedUrl = new URL(videoUrl); } catch { throw fail("Video model returned an invalid result URL.", 502); }
    if (parsedUrl.protocol !== "https:" || !(parsedUrl.hostname === "aig.cloudflare.com" || parsedUrl.hostname.endsWith(".aig.cloudflare.com"))) {
      throw fail("Video model returned a URL outside the approved Cloudflare media host.", 502);
    }
    const response = await fetchImpl(parsedUrl.href);
    if (!response.ok) throw fail("Megan could not retrieve the generated video before its temporary URL expired.", 502);
    const declaredSize = Number(response.headers.get("Content-Length") || 0);
    if (declaredSize > MAX_VIDEO_BYTES) throw fail("Generated video exceeds the 50 MB workspace storage limit.", 413);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > MAX_VIDEO_BYTES) throw fail("Generated video is empty or exceeds the 50 MB workspace storage limit.", 413);
    const path = `generated-videos/${crypto.randomUUID()}.mp4`;
    await env.FILES.put(`${cleanTenant(tenantId)}/${path}`, bytes, { httpMetadata: { contentType: "video/mp4" } });
    return { video_path: path, model: "black-forest-labs/flux-3-video", duration_seconds: duration, size_bytes: bytes.byteLength, billing_note: "Third-party model usage may require Cloudflare AI Gateway Unified Billing credits. The generated video is saved privately to this workspace." };
  }

  throw fail("Unknown or unsupported Megan tool.", 404);
}
