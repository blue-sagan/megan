const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PATH_LENGTH = 300;
const MAX_TENANT_LENGTH = 320;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9._ -]+(?:\/[a-zA-Z0-9._ -]+)*$/;
const CONTENT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/xml",
  "application/javascript"
]);

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function cleanOwner(ownerId) {
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > MAX_TENANT_LENGTH || /[\\/\\\\\u0000-\u001f]/.test(ownerId)) {
    throw fail("An authenticated workspace is required.", 401);
  }
  return ownerId;
}

function cleanPath(path) {
  if (typeof path !== "string") throw fail("A workspace file path is required.", 422);
  const value = path.trim();
  if (!value || value.length > MAX_PATH_LENGTH || !SAFE_PATH.test(value) || value.split("/").some(part => part === "." || part === "..")) {
    throw fail("Invalid workspace file path.", 422);
  }
  return value;
}

function requireFiles(files, methods) {
  if (!files || methods.some(method => typeof files[method] !== "function")) {
    throw fail("Private workspace file storage is not configured.", 503);
  }
}

function requireApproval(approved, action) {
  if (approved !== true) throw fail("Explicit approval is required before " + action + ".", 403);
}

function decodeImageBase64(value) {
  if (typeof value !== "string" || value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 64) {
    throw fail("Image data is missing or exceeds the 5 MB limit.", 413);
  }
  const normalized = value.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, "");
  let binary;
  try { binary = atob(normalized); } catch { throw fail("Image data must be valid base64.", 422); }
  if (!binary.length || binary.length > MAX_IMAGE_BYTES) throw fail("Image data is empty or exceeds the 5 MB limit.", 413);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function listWorkspaceToolCapabilities({ ai, files } = {}) {
  const storageReady = Boolean(files && typeof files.get === "function" && typeof files.list === "function" && typeof files.put === "function");
  const aiReady = Boolean(ai && typeof ai.run === "function");
  return [
    { id: "file_access", name: "Workspace file access", available: storageReady, approval: "read_only_reads_approval_for_writes" },
    { id: "apply_patch", name: "Apply patch", available: storageReady, approval: "required" },
    { id: "image_generation", name: "Image generation", available: storageReady && aiReady, approval: "required" },
    { id: "view_images", name: "Image understanding", available: aiReady, approval: "read_only" },
    { id: "code_execution", name: "Isolated code execution", available: false, reason: "Requires a separately provisioned isolated execution service." },
    { id: "video_creation", name: "Video generation", available: false, reason: "Third-party model billing is not enabled for this workspace." },
    { id: "programmatic_tool_calling", name: "Programmatic tool calling", available: aiReady, approval: "Reads may execute directly; writes and image generation require approval." }
  ];
}

export async function listWorkspaceFiles({ files, ownerId, limit = 50, cursor = "" } = {}) {
  const owner = cleanOwner(ownerId);
  requireFiles(files, ["list"]);
  const safeLimit = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 50;
  if (typeof cursor !== "string" || cursor.length > 2048) throw fail("Invalid workspace file pagination cursor.", 422);
  const prefix = owner + "/";
  const result = await files.list({ prefix, limit: safeLimit, ...(cursor ? { cursor } : {}) });
  return {
    files: (Array.isArray(result.objects) ? result.objects : [])
      .filter(item => typeof item.key === "string" && item.key.startsWith(prefix))
      .map(item => ({
        path: item.key.slice(prefix.length),
        size_bytes: Number.isFinite(Number(item.size)) ? Number(item.size) : null,
        uploaded_at: item.uploaded instanceof Date ? item.uploaded.toISOString() : (item.uploaded || null),
        etag: typeof item.etag === "string" ? item.etag : null
      }))
      .filter(item => item.path && item.path.length <= MAX_PATH_LENGTH),
    truncated: Boolean(result.truncated),
    cursor: typeof result.cursor === "string" ? result.cursor : null
  };
}

export async function readWorkspaceFile({ files, ownerId, path } = {}) {
  const owner = cleanOwner(ownerId);
  const safePath = cleanPath(path);
  requireFiles(files, ["get"]);
  const object = await files.get(owner + "/" + safePath);
  if (!object) throw fail("File not found in this workspace.", 404);
  const size = Number(object.size);
  if (Number.isFinite(size) && size > MAX_TEXT_BYTES) throw fail("Only text files up to one megabyte can be read.", 413);
  const contentType = String(object.httpMetadata?.contentType || "").split(";")[0].toLowerCase();
  if (contentType && !contentType.startsWith("text/") && ![
    "application/json", "application/xml", "application/javascript", "application/yaml", "application/toml"
  ].includes(contentType)) {
    throw fail("Only text-based files can be read by this endpoint.", 415);
  }
  const content = await object.text();
  if (new TextEncoder().encode(content).byteLength > MAX_TEXT_BYTES) throw fail("File exceeds the one-megabyte text-read limit.", 413);
  return { path: safePath, content, content_type: contentType || "text/plain" };
}

export async function writeWorkspaceFile({
  files, ownerId, path, content, contentType = "text/plain", overwrite = false, approved = false
} = {}) {
  requireApproval(approved, "writing a workspace file");
  const owner = cleanOwner(ownerId);
  const safePath = cleanPath(path);
  requireFiles(files, ["get", "put"]);
  if (typeof content !== "string" || !content.length) throw fail("Text file content must contain at least one character.", 422);
  const size = new TextEncoder().encode(content).byteLength;
  if (size > MAX_TEXT_BYTES) throw fail("Text file content is limited to one megabyte.", 413);
  const cleanType = typeof contentType === "string" ? contentType.split(";")[0].trim().toLowerCase() : "text/plain";
  if (!CONTENT_TYPES.has(cleanType)) throw fail("Only plain text, Markdown, CSV, JSON, XML and JavaScript files can be written.", 415);
  const key = owner + "/" + safePath;
  const existing = await files.get(key);
  if (existing && overwrite !== true) throw fail("File already exists. Review the contents and explicitly approve overwrite to replace it.", 409);
  const options = {
    onlyIf: existing ? { etagMatches: existing.etag } : { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: cleanType + "; charset=utf-8" }
  };
  const stored = await files.put(key, content, options);
  if (!stored) throw fail("File changed during the write. No update was applied; read it again and retry.", 409);
  return { path: safePath, written: true, overwritten: Boolean(existing), size_bytes: size };
}

export async function applyWorkspacePatch({
  files, ownerId, path, oldText, newText, approved = false, dryRun = false
} = {}) {
  requireApproval(approved, "applying a workspace patch");
  const owner = cleanOwner(ownerId);
  const safePath = cleanPath(path);
  requireFiles(files, ["get", "put"]);
  if (typeof oldText !== "string" || !oldText.length || typeof newText !== "string" ||
      oldText.length > 50000 || newText.length > 50000) {
    throw fail("A patch needs non-empty old text and new text no longer than 50000 characters each.", 422);
  }
  const key = owner + "/" + safePath;
  const object = await files.get(key);
  if (!object) throw fail("Patch target not found in this workspace.", 404);
  const objectSize = Number(object.size);
  if (Number.isFinite(objectSize) && objectSize > MAX_TEXT_BYTES) throw fail("Patch target exceeds the one-megabyte limit.", 413);
  const type = String(object.httpMetadata?.contentType || "").split(";")[0].toLowerCase();
  if (type && !type.startsWith("text/") && !CONTENT_TYPES.has(type)) throw fail("Only text files can be patched.", 415);
  const current = await object.text();
  const first = current.indexOf(oldText);
  if (first < 0 || current.indexOf(oldText, first + oldText.length) >= 0) {
    throw fail("Patch text must match exactly one occurrence. No file changes were made.", 409);
  }
  const updated = current.slice(0, first) + newText + current.slice(first + oldText.length);
  const size = new TextEncoder().encode(updated).byteLength;
  if (size > MAX_TEXT_BYTES) throw fail("Patched file exceeds the one-megabyte limit.", 413);
  if (dryRun === true) return { path: safePath, applied: false, dry_run: true, preview: updated.slice(0, 12000) };
  const stored = await files.put(key, updated, {
    onlyIf: { etagMatches: object.etag },
    httpMetadata: object.httpMetadata || { contentType: "text/plain; charset=utf-8" }
  });
  if (!stored) throw fail("Patch target changed while the patch was being prepared. No update was applied.", 409);
  return { path: safePath, applied: true, size_bytes: size };
}

export async function generateWorkspaceImage({ ai, files, ownerId, prompt, approved = false } = {}) {
  requireApproval(approved, "image generation");
  const owner = cleanOwner(ownerId);
  requireFiles(files, ["put"]);
  if (!ai || typeof ai.run !== "function") throw fail("Cloudflare Workers AI is not configured.", 503);
  const cleanPrompt = typeof prompt === "string" ? prompt.trim() : "";
  if (cleanPrompt.length < 5 || cleanPrompt.length > 2048) throw fail("Image prompt must contain 5 to 2048 characters.", 422);
  let output;
  try {
    output = await ai.run("@cf/black-forest-labs/flux-1-schnell", { prompt: cleanPrompt, steps: 4 });
  } catch {
    throw fail("Cloudflare image generation could not be completed. Check Workers AI availability and usage limits.", 502);
  }
  if (typeof output?.image !== "string") throw fail("The image model returned no image.", 502);
  const bytes = decodeImageBase64(output.image);
  const path = "generated-images/" + crypto.randomUUID() + ".jpg";
  await files.put(owner + "/" + path, bytes, { httpMetadata: { contentType: "image/jpeg" } });
  return { image_path: path, mime_type: "image/jpeg", size_bytes: bytes.byteLength, model: "@cf/black-forest-labs/flux-1-schnell" };
}

export async function describeWorkspaceImage({ ai, imageBase64, mimeType = "image/jpeg", prompt } = {}) {
  if (!ai || typeof ai.run !== "function") throw fail("Cloudflare Workers AI is not configured.", 503);
  const allowedMime = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedMime.includes(mimeType)) throw fail("Use a JPEG, PNG or WebP image.", 415);
  const bytes = decodeImageBase64(imageBase64);
  const question = typeof prompt === "string" && prompt.trim()
    ? prompt.trim().slice(0, 1000)
    : "Describe this image and answer the user's question.";
  let output;
  try {
    output = await ai.run("@cf/moondream/moondream3.1-9B-A2B", {
      task: "query",
      image: "data:" + mimeType + ";base64," + bytesToBase64(bytes),
      question,
      reasoning: false,
      max_tokens: 1200
    });
  } catch {
    throw fail("Image understanding could not be completed. Check Workers AI availability and usage limits.", 502);
  }
  const description = output?.answer || output?.description || output?.response || output?.text;
  if (typeof description !== "string" || !description.trim()) throw fail("The vision model returned no description.", 502);
  return { description: description.trim().slice(0, 6000), model: "@cf/moondream/moondream3.1-9B-A2B" };
}

export function validateWorkspaceToolRequest(tool, args = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw fail("Tool arguments must be an object.", 422);
  if (tool === "file_access") {
    if (args.operation !== "write") throw fail("File tool actions may only create or update files; use the read-only file browser to list and read.", 422);
    const path = cleanPath(args.path);
    if (typeof args.content !== "string" || !args.content.length || args.content.length > 50_000) {
      throw fail("Workspace file content must contain 1 to 50000 characters.", 422);
    }
    const contentType = typeof args.contentType === "string" ? args.contentType : "text/plain";
    if (!CONTENT_TYPES.has(contentType.split(";")[0].trim().toLowerCase())) throw fail("Unsupported text file type.", 415);
    if (args.overwrite !== undefined && typeof args.overwrite !== "boolean") throw fail("Overwrite must be a boolean.", 422);
    return { operation: "write", path, content: args.content, contentType, overwrite: args.overwrite === true };
  }
  if (tool === "apply_patch") {
    const path = cleanPath(args.path);
    if (typeof args.oldText !== "string" || !args.oldText.length || args.oldText.length > 10000 ||
        typeof args.newText !== "string" || args.newText.length > 10000) {
      throw fail("A patch must include oldText and newText of no more than 10000 characters each.", 422);
    }
    if (args.dryRun !== undefined && typeof args.dryRun !== "boolean") throw fail("dryRun must be a boolean.", 422);
    return { path, oldText: args.oldText, newText: args.newText, dryRun: args.dryRun === true };
  }
  if (tool === "image_generation") {
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (prompt.length < 5 || prompt.length > 2048) throw fail("Image prompt must contain 5 to 2048 characters.", 422);
    return { prompt };
  }
  throw fail("This tool is not available for approval-based execution.", 403);
}

export async function executeApprovedWorkspaceTool({ tool, args, env, ownerId }) {
  if (tool === "file_access") {
    const clean = validateWorkspaceToolRequest(tool, args);
    return writeWorkspaceFile({
      files: env.FILES, ownerId, path: clean.path, content: clean.content,
      contentType: clean.contentType, overwrite: clean.overwrite, approved: true
    });
  }
  if (tool === "apply_patch") {
    const clean = validateWorkspaceToolRequest(tool, args);
    return applyWorkspacePatch({
      files: env.FILES, ownerId, path: clean.path, oldText: clean.oldText,
      newText: clean.newText, dryRun: clean.dryRun, approved: true
    });
  }
  if (tool === "image_generation") {
    const clean = validateWorkspaceToolRequest(tool, args);
    return generateWorkspaceImage({ ai: env.AI, files: env.FILES, ownerId, prompt: clean.prompt, approved: true });
  }
  throw fail("This tool is not available for approval-based execution.", 403);
}

export async function getWorkspaceImageAsset({ files, ownerId, path } = {}) {
  const owner = cleanOwner(ownerId);
  const safePath = cleanPath(path);
  if (!/^(generated-images|uploads)\/[a-zA-Z0-9._ -]+\.(?:jpe?g|png|webp)$/i.test(safePath)) {
    throw fail("Only workspace image assets can be served here.", 415);
  }
  requireFiles(files, ["get"]);
  const object = await files.get(owner + "/" + safePath);
  if (!object) throw fail("Image not found in this workspace.", 404);
  const contentType = String(object.httpMetadata?.contentType || "").toLowerCase().split(";")[0];
  if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) throw fail("Unsupported workspace image type.", 415);
  const size = Number(object.size);
  if (Number.isFinite(size) && size > MAX_IMAGE_BYTES) throw fail("Workspace image exceeds the five-megabyte serving limit.", 413);
  if (!object.body) throw fail("Workspace image data is unavailable.", 502);
  return { body: object.body, contentType, size: Number.isFinite(size) ? size : null };
}

const UPLOAD_TYPES = Object.freeze({
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  js: "application/javascript",
  ts: "text/plain",
  py: "text/plain",
  html: "text/html",
  css: "text/css",
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp"
});

export async function uploadWorkspaceFile({ files, ownerId, file } = {}) {
  const owner = cleanOwner(ownerId);
  requireFiles(files, ["put"]);
  if (!file || typeof file.name !== "string" || typeof file.arrayBuffer !== "function") {
    throw fail("Choose a file to upload.", 422);
  }
  const name = file.name.trim();
  if (!name || name.length > 240 || /[\\/\\\\\u0000-\u001f]/.test(name) || name === "." || name === "..") {
    throw fail("File name contains unsupported characters.", 422);
  }
  const extension = name.split(".").pop().toLowerCase();
  const contentType = UPLOAD_TYPES[extension];
  if (!contentType) throw fail("Supported uploads are text, Markdown, CSV, JSON, XML, JavaScript, TypeScript, Python, HTML, CSS, PDF, JPEG, PNG and WebP files.", 415);
  const size = Number(file.size);
  const maxSize = contentType.startsWith("image/") ? MAX_IMAGE_BYTES : 10 * 1024 * 1024;
  if (!Number.isFinite(size) || size <= 0 || size > maxSize) {
    throw fail(contentType.startsWith("image/")
      ? "Images must be no larger than five megabytes."
      : "Files must be no larger than ten megabytes.", 413);
  }
  if (file.type && file.type !== contentType &&
      !(contentType === "text/plain" && file.type.startsWith("text/"))) {
    throw fail("The selected file type does not match its file extension.", 415);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length || bytes.byteLength > maxSize) throw fail("File content is empty or exceeds the upload limit.", 413);
  const path = "uploads/" + name;
  const key = owner + "/" + path;
  const stored = await files.put(key, bytes, {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType }
  });
  if (!stored) throw fail("A file with this name already exists. Rename it before uploading; uploads never overwrite.", 409);
  return { path, uploaded: true, size_bytes: bytes.byteLength, content_type: contentType };
}

export async function getWorkspaceFileAsset({ files, ownerId, path } = {}) {
  const owner = cleanOwner(ownerId);
  const safePath = cleanPath(path);
  requireFiles(files, ["get"]);
  const object = await files.get(owner + "/" + safePath);
  if (!object) throw fail("File not found in this workspace.", 404);
  const contentType = String(object.httpMetadata?.contentType || "").toLowerCase().split(";")[0];
  if (!Object.values(UPLOAD_TYPES).includes(contentType) &&
      !CONTENT_TYPES.has(contentType)) {
    throw fail("This file type is not available for workspace download.", 415);
  }
  const size = Number(object.size);
  if (Number.isFinite(size) && size > 10 * 1024 * 1024) throw fail("Workspace file exceeds the ten-megabyte download limit.", 413);
  if (!object.body) throw fail("Workspace file data is unavailable.", 502);
  const filename = safePath.split("/").pop().replace(/[\\r\\n"]/g, "_");
  return { body: object.body, contentType, size: Number.isFinite(size) ? size : null, filename };
}
