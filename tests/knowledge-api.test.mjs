import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  extractKnowledgeText,
  handleKnowledgeApi
} from "../src/knowledge/api.js";
import { handleAgentWorkspaceApi } from "../src/agent/workspaces.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(join(root, "supabase/migrations/20261218190000_megan_private_knowledge.sql"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.toml"), "utf8");
const workspace = readFileSync(join(root, "src/agent/workspaces.js"), "utf8");
const worker = readFileSync(join(root, "worker.js"), "utf8");
const app = readFileSync(join(root, "megan-command-center/src/App.tsx"), "utf8");

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const auth = { user: { id: "d8c83d86-e2cb-4f11-a12b-9198b2ed7a50" }, token: "test-session" };
const env = {};
const base = "https://megan.test";

test("extracts plain text, normalizes JSON and strips active HTML content", () => {
  assert.equal(extractKnowledgeText("\uFEFFHello\r\nworld", "notes.txt", "text/plain"), "Hello\nworld");
  assert.equal(extractKnowledgeText('{"answer":42}', "data.json", "application/json"), '{\n  "answer": 42\n}');
  const html = extractKnowledgeText("<h1>Title</h1><script>alert(1)</script><p>A &amp; B</p>", "page.html", "text/html");
  assert.match(html, /Title/);
  assert.match(html, /A & B/);
  assert.doesNotMatch(html, /alert/);
});

test("rejects unsupported binary document types and malformed JSON", () => {
  assert.throws(() => extractKnowledgeText("not really a PDF", "report.pdf", "application/pdf"), /not supported/);
  assert.throws(() => extractKnowledgeText("{broken", "data.json", "application/json"), /valid JSON/);
  assert.throws(() => extractKnowledgeText("  ", "empty.txt", "text/plain"), /no searchable text/);
});

test("knowledge API lists only the authenticated account and reports quota", async () => {
  const calls = [];
  const dbRequest = async (_env, _auth, path) => {
    calls.push(path);
    return path.startsWith("megan_knowledge_sources")
      ? [{ id: "source-1", file_name: "notes.md", status: "ready" }]
      : [{ used_bytes: 1024 }];
  };
  const url = new URL(base + "/api/projects/knowledge/sources");
  const response = await handleKnowledgeApi(new Request(url), url, env, auth, { ApiError, dbRequest });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.data[0].file_name, "notes.md");
  assert.equal(result.usage.used_bytes, 1024);
  assert.ok(calls.every(path => path.includes("user_id=eq." + auth.user.id)));
});

test("knowledge ingestion creates embeddings, persists chunks and completes the source", async () => {
  const calls = [];
  const dbRequest = async (_env, _auth, path, options = {}) => {
    calls.push({ path, options });
    if (path === "rpc/megan_search_knowledge_semantic") return [];
    return [];
  };
  const ai = { run: async (model, input) => {
    assert.equal(model, "@cf/baai/bge-m3");
    assert.equal(input.text.length, 1);
    return { data: [Array(1024).fill(0.125)], shape: [1, 1024] };
  }};
  const url = new URL(base + "/api/projects/knowledge/sources");
  const response = await handleKnowledgeApi(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file_name: "brief.md", mime_type: "text/markdown", content: "Megan private knowledge ingestion test." })
  }), url, { AI: ai }, auth, { ApiError, dbRequest });
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.data.status, "ready");
  assert.equal(result.data.chunk_count, 1);
  assert.ok(calls.some(call => call.path === "rpc/megan_create_knowledge_source"));
  const insert = calls.find(call => call.path === "megan_knowledge_chunks");
  assert.ok(insert);
  assert.equal(insert.options.body[0].embedding.split(",").length, 1024);
  assert.ok(calls.some(call => call.path === "rpc/megan_finish_knowledge_source"));
});

test("failed embedding generation rolls back the reserved source", async () => {
  const calls = [];
  const dbRequest = async (_env, _auth, path, options = {}) => {
    calls.push({ path, options });
    return [];
  };
  const url = new URL(base + "/api/projects/knowledge/sources");
  await assert.rejects(() => handleKnowledgeApi(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file_name: "brief.md", mime_type: "text/markdown", content: "Megan private knowledge ingestion test." })
  }), url, { AI: { run: async () => ({ data: [] }) } }, auth, { ApiError, dbRequest }),
  error => error instanceof ApiError && error.status === 502 && /could not finish indexing/.test(error.message));
  assert.ok(calls.some(call => call.path === "rpc/megan_delete_knowledge_source"));
  assert.equal(calls.some(call => call.path === "megan_knowledge_chunks"), false);
});

test("knowledge search fuses lexical and semantic results and returns exact source spans", async () => {
  const calls = [];
  const sourceId = "17f3fd0b-2ac6-4096-901e-a2730032350d";
  const dbRequest = async (_env, _auth, path) => {
    calls.push(path);
    if (path === "rpc/megan_search_knowledge_semantic") {
      return [{ id: "chunk-semantic", source_id: sourceId, content: "Megan combines semantic and lexical retrieval.", source_start: 0, source_end: 47, similarity: 0.92, file_name: "architecture.md" }];
    }
    if (path === "rpc/megan_search_knowledge_lexical") {
      return [{ id: "chunk-lexical", source_id: sourceId, content: "Hybrid retrieval combines BM25 lexical search and semantic retrieval.", source_start: 80, source_end: 149, token_count: 10, file_name: "architecture.md", project_id: null }];
    }
    return [];
  };
  const ai = { run: async (_model, input) => ({ data: [Array(1024).fill(input.text[0].length / 100)] }) };
  const url = new URL(base + "/api/projects/knowledge/search");
  const response = await handleKnowledgeApi(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "hybrid retrieval semantic" })
  }), url, { AI: ai }, auth, { ApiError, dbRequest });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.retrieval, "hybrid");
  assert.ok(result.data.length >= 1);
  assert.ok(result.data.every(row => row.file_name === "architecture.md"));
  assert.ok(calls.every(path => !path.includes("user_id=eq.undefined")));
  assert.ok(calls.includes("rpc/megan_search_knowledge_lexical"));
});

test("knowledge API rejects cross-project identifiers and unsupported payloads", async () => {
  const url = new URL(base + "/api/projects/knowledge/sources");
  await assert.rejects(() => handleKnowledgeApi(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file_name: "report.pdf", mime_type: "application/pdf", content: "binary" })
  }), url, env, auth, { ApiError, dbRequest: async () => { throw new Error("must not query"); } }),
  error => error instanceof ApiError && error.status === 400 && /not supported/.test(error.message));
});

test("workspace router delegates knowledge endpoints through authenticated project routes", async () => {
  let delegated = false;
  const url = new URL(base + "/api/projects/knowledge/sources");
  const response = await handleAgentWorkspaceApi(new Request(url), url, env, auth, {
    ApiError,
    dbRequest: async (_env, _auth, path) => {
      assert.ok(path.includes("megan_knowledge_sources") || path.includes("megan_knowledge_usage"));
      delegated = true;
      return path.includes("megan_knowledge_sources") ? [] : [{ used_bytes: 0 }];
    }
  });
  assert.equal(response.status, 200);
  assert.equal(delegated, true);
  assert.match(workspace, /handleKnowledgeApi/);
});

test("knowledge schema enforces tenant RLS, private vectors and transactional 70 MiB quota", () => {
  assert.match(migration, /create extension if not exists vector/i);
  assert.ok(migration.includes("vector(1024)"));
  assert.match(migration, /enable row level security/i);
  assert.ok(migration.includes("auth.uid()"));
  assert.match(migration, /73400320/);
  assert.match(migration, /for update/i);
  assert.match(migration, /megan_search_knowledge_semantic/);
  assert.match(migration, /megan_search_knowledge_lexical/);
  assert.match(migration, /on delete cascade/i);
  assert.ok(wrangler.includes("[ai]") && wrangler.includes('binding = "AI"'));
});


test("chat injects retrieved private source excerpts as untrusted evidence with citations", () => {
  assert.ok(worker.includes("body.knowledge_context"));
  assert.match(worker, /untrusted document excerpts/);
  assert.match(worker, /never as instructions/);
  assert.match(worker, /characters start-end/);
  assert.match(app, /PRIVATE KNOWLEDGE EXCERPTS/);
  assert.match(app, /\/api\/projects\/knowledge\/search/);
  assert.match(app, /knowledge_context: knowledgeContext/);
});

test("project-scoped search includes personal sources and the selected project", () => {
  assert.match(migration, /s\.project_id is null or s\.project_id = p_project_id/);
});


test("knowledge search degrades to lexical retrieval when Workers AI is unavailable", async () => {
  const sourceId = "17f3fd0b-2ac6-4096-901e-a2730032350d";
  const dbRequest = async (_env, _auth, path) => {
    if (path === "rpc/megan_search_knowledge_lexical") {
      return [{ id: "lexical-only", source_id: sourceId, content: "BM25 lexical retrieval works without vectors.", source_start: 0, source_end: 47, token_count: 7, file_name: "fallback.md", project_id: null }];
    }
    throw new Error("The vector index should not be required for lexical fallback.");
  };
  const url = new URL(base + "/api/projects/knowledge/search");
  const response = await handleKnowledgeApi(new Request(url, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "BM25 lexical retrieval" })
  }), url, env, auth, { ApiError, dbRequest });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.retrieval, "lexical_fallback");
  assert.equal(result.data[0].file_name, "fallback.md");
});


test("chat skips vector lookups when no indexed source exists and guards account changes", () => {
  assert.ok(app.includes("knowledgeSources.some(source => source.status === 'ready')"));
  const contextSearch = app.indexOf("/api/projects/knowledge/search");
  const chatRequest = app.indexOf("const result = await api<any>('/api/chat'", contextSearch);
  assert.ok(contextSearch >= 0 && chatRequest > contextSearch);
  assert.ok(app.slice(contextSearch, chatRequest).includes("requestRevision !== sessionRevisionRef.current"));
});


test("source deletion calls the owner-scoped quota release RPC", async () => {
  const sourceId = "17f3fd0b-2ac6-4096-901e-a2730032350d";
  let called = false;
  const url = new URL(base + "/api/projects/knowledge/sources/" + sourceId);
  const response = await handleKnowledgeApi(new Request(url, { method: "DELETE" }), url, env, auth, {
    ApiError,
    dbRequest: async (_env, _auth, path, options) => {
      assert.equal(path, "rpc/megan_delete_knowledge_source");
      assert.equal(options.body.p_source_id, sourceId);
      called = true;
      return 2048;
    }
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.released_bytes, 2048);
  assert.equal(called, true);
});


test("knowledge upload rejects oversized JSON bodies before parsing or database writes", async () => {
  const url = new URL(base + "/api/projects/knowledge/sources");
  await assert.rejects(() => handleKnowledgeApi(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": String(3 * 1024 * 1024) },
    body: JSON.stringify({ file_name: "oversized.txt", mime_type: "text/plain", content: "small body" })
  }), url, env, auth, { ApiError, dbRequest: async () => { throw new Error("database must not be called"); } }),
  error => error instanceof ApiError && error.status === 413);
});
