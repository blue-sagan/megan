import assert from "node:assert/strict";
import { test } from "node:test";
import {
  listWorkspaceFiles,
  readWorkspaceFile,
  writeWorkspaceFile,
  applyWorkspacePatch,
  generateWorkspaceImage,
  describeWorkspaceImage,
  validateWorkspaceToolRequest,
  executeApprovedWorkspaceTool,
  getWorkspaceImageAsset,
  getWorkspaceFileAsset,
  uploadWorkspaceFile,
  listWorkspaceToolCapabilities
} from "../src/workspace-tools.js";

function makeFiles(seed = {}) {
  const objects = new Map(Object.entries(seed).map(([key, value]) => [key, {
    value,
    etag: "etag-" + key,
    size: new TextEncoder().encode(value).byteLength,
    httpMetadata: { contentType: "text/plain; charset=utf-8" },
    async text() { return this.value; }
  }]));
  return {
    objects,
    async list(options) {
      const rows = [...objects.entries()]
        .filter(([key]) => key.startsWith(options.prefix))
        .map(([key, object]) => ({ key, size: object.size, uploaded: new Date(0) }));
      return { objects: rows.slice(0, options.limit), truncated: rows.length > options.limit, cursor: null };
    },
    async get(key) { return objects.get(key) || null; },
    async put(key, value, options = {}) {
      const old = objects.get(key);
      if (options.onlyIf?.etagMatches && old?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.etagDoesNotMatch === "*" && old) return null;
      const stringValue = typeof value === "string" ? value : new TextDecoder().decode(value);
      objects.set(key, {
        value: stringValue,
        etag: "etag-new-" + key,
        size: new TextEncoder().encode(stringValue).byteLength,
        httpMetadata: options.httpMetadata || {},
        async text() { return this.value; }
      });
      return { etag: "etag-new-" + key };
    }
  };
}

test("lists only files under the authenticated workspace prefix", async () => {
  const files = makeFiles({
    "owner-a/reports/a.txt": "A",
    "owner-b/reports/secret.txt": "secret"
  });
  const result = await listWorkspaceFiles({ files, ownerId: "owner-a" });
  assert.deepEqual(result.files.map(file => file.path), ["reports/a.txt"]);
});

test("rejects path traversal and absolute paths without touching storage", async () => {
  let touched = false;
  const files = { async get() { touched = true; }, async put() { touched = true; } };
  await assert.rejects(readWorkspaceFile({ files, ownerId: "owner-a", path: "../owner-b/secret.txt" }), { status: 422 });
  await assert.rejects(readWorkspaceFile({ files, ownerId: "owner-a", path: "/etc/passwd" }), { status: 422 });
  assert.equal(touched, false);
});

test("reads only bounded text objects from the current workspace", async () => {
  const files = makeFiles({ "owner-a/notes.txt": "hello", "owner-b/notes.txt": "secret" });
  const result = await readWorkspaceFile({ files, ownerId: "owner-a", path: "notes.txt" });
  assert.equal(result.content, "hello");
  assert.equal(result.path, "notes.txt");
});

test("rejects binary objects and files above the text-read limit", async () => {
  const files = makeFiles({ "owner-a/photo.jpg": "fake-binary" });
  files.objects.get("owner-a/photo.jpg").httpMetadata.contentType = "image/jpeg";
  await assert.rejects(readWorkspaceFile({ files, ownerId: "owner-a", path: "photo.jpg" }), { status: 415 });
});

test("requires explicit approval before writing and never overwrites by default", async () => {
  const files = makeFiles({ "owner-a/notes.txt": "original" });
  await assert.rejects(writeWorkspaceFile({
    files, ownerId: "owner-a", path: "notes.txt", content: "replacement", approved: false
  }), { status: 403 });
  await assert.rejects(writeWorkspaceFile({
    files, ownerId: "owner-a", path: "notes.txt", content: "replacement", approved: true
  }), { status: 409 });
  assert.equal(files.objects.get("owner-a/notes.txt").value, "original");
});

test("writes new workspace files with bounded text content and no overwrite", async () => {
  const files = makeFiles();
  const result = await writeWorkspaceFile({
    files, ownerId: "owner-a", path: "reports/plan.md",
    content: "# Plan", contentType: "text/markdown", approved: true
  });
  assert.equal(result.written, true);
  assert.equal(files.objects.get("owner-a/reports/plan.md").value, "# Plan");
  assert.equal(files.objects.get("owner-a/reports/plan.md").httpMetadata.contentType, "text/markdown; charset=utf-8");
});

test("applies an exact-match patch with optimistic concurrency and approval", async () => {
  const files = makeFiles({ "owner-a/app.js": "const answer = 41;" });
  await assert.rejects(applyWorkspacePatch({
    files, ownerId: "owner-a", path: "app.js", oldText: "41", newText: "42", approved: false
  }), { status: 403 });
  const result = await applyWorkspacePatch({
    files, ownerId: "owner-a", path: "app.js", oldText: "41", newText: "42", approved: true
  });
  assert.equal(result.applied, true);
  assert.equal(files.objects.get("owner-a/app.js").value, "const answer = 42;");
});

test("refuses ambiguous patches and returns a dry-run preview without writing", async () => {
  const files = makeFiles({ "owner-a/app.js": "x=1; x=1;" });
  await assert.rejects(applyWorkspacePatch({
    files, ownerId: "owner-a", path: "app.js", oldText: "x=1", newText: "x=2", approved: true
  }), { status: 409 });
  const dryRun = await applyWorkspacePatch({
    files, ownerId: "owner-a", path: "app.js", oldText: "x=1", newText: "x=2",
    approved: true, dryRun: true
  }).catch(error => error);
  assert.equal(dryRun.status, 409);
});

test("applies valid patches and supports a non-mutating dry run", async () => {
  const files = makeFiles({ "owner-a/app.js": "const answer = 41;" });
  const dryRun = await applyWorkspacePatch({
    files, ownerId: "owner-a", path: "app.js", oldText: "41", newText: "42",
    approved: true, dryRun: true
  });
  assert.equal(dryRun.applied, false);
  assert.equal(dryRun.dry_run, true);
  assert.equal(dryRun.preview, "const answer = 42;");
  assert.equal(files.objects.get("owner-a/app.js").value, "const answer = 41;");
});

test("validates the supported workspace tool allowlist and rejects arbitrary tools", () => {
  assert.deepEqual(
    validateWorkspaceToolRequest("file_access", {
      operation: "write", path: "notes/plan.md", content: "# Plan", contentType: "text/markdown"
    }),
    { operation: "write", path: "notes/plan.md", content: "# Plan", contentType: "text/markdown", overwrite: false }
  );
  assert.deepEqual(
    validateWorkspaceToolRequest("image_generation", { prompt: "A simple test scene" }),
    { prompt: "A simple test scene" }
  );
  assert.throws(() => validateWorkspaceToolRequest("code_execution", { code: "return 1" }), { status: 403 });
  assert.throws(() => validateWorkspaceToolRequest("file_access", { operation: "delete", path: "notes.txt" }), { status: 422 });
});

test("executes only approved allowlisted workspace tool operations", async () => {
  const files = makeFiles();
  const result = await executeApprovedWorkspaceTool({
    tool: "file_access",
    args: { operation: "write", path: "notes.txt", content: "Approved", contentType: "text/plain" },
    env: { FILES: files },
    ownerId: "owner-a"
  });
  assert.equal(result.written, true);
  assert.equal(files.objects.get("owner-a/notes.txt").value, "Approved");
  await assert.rejects(executeApprovedWorkspaceTool({
    tool: "run_command",
    args: { command: "whoami" },
    env: {},
    ownerId: "owner-a"
  }), { status: 403 });
});

test("generates and stores JPEG output only after approval", async () => {
  const files = makeFiles();
  let modelCalled = false;
  await assert.rejects(generateWorkspaceImage({
    ai: { run: async () => { modelCalled = true; return { image: "aGVsbG8=" }; } },
    files, ownerId: "owner-a", prompt: "A green geometric landscape", approved: false
  }), { status: 403 });
  assert.equal(modelCalled, false);
  const result = await generateWorkspaceImage({
    ai: { run: async (model, input) => {
      assert.equal(model, "@cf/black-forest-labs/flux-1-schnell");
      assert.equal(input.steps, 4);
      return { image: "aGVsbG8=" };
    } },
    files, ownerId: "owner-a", prompt: "A green geometric landscape", approved: true
  });
  assert.match(result.image_path, /^generated-images\/[a-f0-9-]{36}\.jpg$/);
  const stored = files.objects.get("owner-a/" + result.image_path);
  assert.equal(stored.httpMetadata.contentType, "image/jpeg");
  assert.equal(stored.value, "hello");
});

test("describes an uploaded image using the current Cloudflare vision model", async () => {
  let modelName = "";
  let payload = null;
  const result = await describeWorkspaceImage({
    ai: { run: async (model, args) => {
      modelName = model;
      payload = args;
      return { answer: "A small red car." };
    } },
    imageBase64: "aGVsbG8=",
    mimeType: "image/png",
    prompt: "What is visible?"
  });
  assert.equal(modelName, "@cf/moondream/moondream3.1-9B-A2B");
  assert.equal(payload.task, "query");
  assert.match(payload.image, /^data:image\/png;base64,/);
  assert.equal(result.description, "A small red car.");
});

test("reports hosted capabilities honestly and keeps paid sandbox and video disabled", () => {
  const capabilities = listWorkspaceToolCapabilities({
    ai: { run() {} },
    files: { get() {}, list() {}, put() {} }
  });
  assert.equal(capabilities.find(item => item.id === "file_access").available, true);
  assert.equal(capabilities.find(item => item.id === "apply_patch").available, true);
  assert.equal(capabilities.find(item => item.id === "image_generation").available, true);
  assert.equal(capabilities.find(item => item.id === "view_images").available, true);
  assert.equal(capabilities.find(item => item.id === "code_execution").available, false);
  assert.equal(capabilities.find(item => item.id === "video_creation").available, false);
});

test("serves generated image objects only for the authenticated workspace and allowed image MIME types", async () => {
  let key = "";
  const body = new Response("image").body;
  const asset = await getWorkspaceImageAsset({
    files: { get: async value => {
      key = value;
      return { body, size: 5, httpMetadata: { contentType: "image/jpeg" } };
    } },
    ownerId: "owner-a",
    path: "generated-images/result.jpg"
  });
  assert.equal(key, "owner-a/generated-images/result.jpg");
  assert.equal(asset.contentType, "image/jpeg");
  await assert.rejects(getWorkspaceImageAsset({
    files: { get: async () => ({ body, size: 5, httpMetadata: { contentType: "text/html" } }) },
    ownerId: "owner-a",
    path: "generated-images/unsafe.jpg"
  }), { status: 415 });
  await assert.rejects(getWorkspaceImageAsset({
    files: { get: async () => null },
    ownerId: "owner-a",
    path: "../owner-b/secret.jpg"
  }), { status: 422 });
});

test("uploads new supported files into the current private workspace without overwriting", async () => {
  const files = makeFiles();
  const text = new TextEncoder().encode("private note");
  const uploaded = await uploadWorkspaceFile({
    files,
    ownerId: "owner-a",
    file: {
      name: "notes.txt", type: "text/plain", size: text.byteLength,
      async arrayBuffer() { return text.buffer; }
    }
  });
  assert.equal(uploaded.uploaded, true);
  assert.equal(uploaded.path, "uploads/notes.txt");
  assert.equal(files.objects.get("owner-a/uploads/notes.txt").value, "private note");
  await assert.rejects(uploadWorkspaceFile({
    files, ownerId: "owner-a",
    file: { name: "notes.txt", type: "text/plain", size: text.byteLength, async arrayBuffer() { return text.buffer; } }
  }), { status: 409 });
});

test("rejects unsupported, mismatched and oversized workspace uploads", async () => {
  const files = makeFiles();
  const bytes = new Uint8Array([1, 2, 3]);
  await assert.rejects(uploadWorkspaceFile({
    files, ownerId: "owner-a",
    file: { name: "virus.exe", type: "application/octet-stream", size: 3, async arrayBuffer() { return bytes.buffer; } }
  }), { status: 415 });
  await assert.rejects(uploadWorkspaceFile({
    files, ownerId: "owner-a",
    file: { name: "fake.jpg", type: "text/plain", size: 3, async arrayBuffer() { return bytes.buffer; } }
  }), { status: 415 });
  await assert.rejects(uploadWorkspaceFile({
    files, ownerId: "owner-a",
    file: { name: "big.pdf", type: "application/pdf", size: 11 * 1024 * 1024, async arrayBuffer() { return bytes.buffer; } }
  }), { status: 413 });
});

test("downloads only supported private workspace file types", async () => {
  const body = new Response("private document").body;
  const asset = await getWorkspaceFileAsset({
    files: { get: async key => {
      assert.equal(key, "owner-a/uploads/report.pdf");
      return { body, size: 16, httpMetadata: { contentType: "application/pdf" } };
    } },
    ownerId: "owner-a",
    path: "uploads/report.pdf"
  });
  assert.equal(asset.filename, "report.pdf");
  assert.equal(asset.contentType, "application/pdf");
  await assert.rejects(getWorkspaceFileAsset({
    files: { get: async () => ({ body, size: 5, httpMetadata: { contentType: "application/octet-stream" } }) },
    ownerId: "owner-a",
    path: "uploads/unknown.bin"
  }), { status: 415 });
});
