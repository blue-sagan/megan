import {
  chunkDocument,
  tokenize,
  rankBm25,
  fuseRankedResults
} from "./hybrid-retrieval.js";

const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_CHARS = 2_000_000;
const MAX_CHUNKS_PER_SOURCE = 10000;
const EMBEDDING_MODEL = "@cf/baai/bge-m3";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set([
  "text/plain", "text/markdown", "text/csv", "text/tab-separated-values",
  "text/html", "text/xml", "application/json", "application/xml",
  "application/yaml", "text/yaml", "application/x-yaml"
]);
const ALLOWED_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "html", "htm", "xml",
  "yaml", "yml", "log", "sql", "js", "ts", "tsx", "jsx", "py", "rs",
  "go", "java", "css", "sh", "ps1"
]);

function fail(ApiError, status, message) {
  throw new ApiError(status, message);
}

function safeFileName(value) {
  const raw = String(value || "document.txt").replace(/\\/g, "/");
  const name = raw.split("/").filter(Boolean).pop() || "document.txt";
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180);
  return clean || "document.txt";
}

function decodeHtmlEntities(value) {
  return String(value).replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x[0-9a-f]+|#\d+);/gi, entity => {
    const key = entity.toLowerCase();
    const named = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'", "&nbsp;": " " };
    if (named[key] !== undefined) return named[key];
    const hex = key.match(/^&#x([0-9a-f]+);$/);
    const dec = key.match(/^&#(\d+);$/);
    const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : NaN;
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
}

export function extractKnowledgeText(content, fileName, mimeType) {
  const name = safeFileName(fileName);
  const mime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (!ALLOWED_TYPES.has(mime) && !ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error("This file type is not supported for knowledge indexing yet. Use TXT, Markdown, CSV, JSON, HTML, XML, YAML, logs or source-code text.");
  }
  let text = String(content ?? "").replace(/^\uFEFF/, "");
  if (mime === "text/html" || extension === "html" || extension === "htm") {
    text = text.replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\s*[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
    text = decodeHtmlEntities(text);
  } else if (mime === "application/json" || extension === "json") {
    try { text = JSON.stringify(JSON.parse(text), null, 2); }
    catch { throw new Error("The JSON document is not valid JSON."); }
  }
  text = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim();
  if (!text) throw new Error("This document contains no searchable text.");
  if (text.length > MAX_SOURCE_CHARS) throw new Error("Extracted text exceeds the 2,000,000 character indexing limit.");
  return text;
}

function utf8Bytes(value) {
  return new TextEncoder().encode(value);
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", utf8Bytes(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeEmbeddingResult(result, expectedCount) {
  const vectors = result?.data || result?.embeddings || result?.result?.data;
  if (!Array.isArray(vectors) || vectors.length !== expectedCount) {
    throw new Error("The embedding provider returned an incomplete vector batch.");
  }
  return vectors.map(vector => {
    if (!Array.isArray(vector) || vector.length !== 1024 || vector.some(value => !Number.isFinite(value))) {
      throw new Error("The embedding provider returned an invalid vector.");
    }
    return "[" + vector.join(",") + "]";
  });
}

async function embedTexts(env, texts) {
  if (!env.AI || typeof env.AI.run !== "function") {
    const error = new Error("Private knowledge embeddings are not configured. Enable the Cloudflare Workers AI binding for Megan.");
    error.status = 503;
    throw error;
  }
  const output = [];
  for (let offset = 0; offset < texts.length; offset += 32) {
    const batch = texts.slice(offset, offset + 32);
    const result = await env.AI.run(EMBEDDING_MODEL, { text: batch });
    output.push(...normalizeEmbeddingResult(result, batch.length));
  }
  return output;
}

async function readJsonLimited(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) {
    const error = new Error("A JSON request body is required.");
    error.status = 400;
    throw error;
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await reader.cancel();
    const error = new Error("Request body exceeds the allowed size.");
    error.status = 413;
    throw error;
  }
  const parts = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      const error = new Error("Request body exceeds the allowed size.");
      error.status = 413;
      throw error;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    const error = new Error("Send a valid JSON request body.");
    error.status = 400;
    throw error;
  }
}

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function validProjectFilter(value) {
  if (value === null || value === undefined || value === "") return null;
  const id = String(value);
  if (!UUID_RE.test(id)) throw new Error("Choose a valid project.");
  return id;
}

export async function handleKnowledgeApi(request, url, env, auth, deps) {
  const { ApiError, dbRequest } = deps;
  const userId = encodeURIComponent(auth.user.id);
  const path = url.pathname;

  if (path === "/api/projects/knowledge/sources" && request.method === "GET") {
    const rows = await dbRequest(env, auth,
      "megan_knowledge_sources?select=id,project_id,file_name,mime_type,byte_size,status,chunk_count,created_at,updated_at" +
      "&user_id=eq." + userId + "&order=created_at.desc&limit=200");
    const usageRows = await dbRequest(env, auth,
      "megan_knowledge_usage?select=used_bytes&user_id=eq." + userId + "&limit=1");
    return response({
      data: rows || [],
      usage: { used_bytes: Number(usageRows?.[0]?.used_bytes || 0), quota_bytes: 73400320 }
    });
  }

  if (path === "/api/projects/knowledge/sources" && request.method === "POST") {
    let body;
    try { body = await readJsonLimited(request, MAX_SOURCE_BYTES * 2 + 64 * 1024); }
    catch (error) { fail(ApiError, error?.status || 400, error.message || "Send a valid document upload request."); }
    let text, projectId;
    try {
      text = extractKnowledgeText(body?.content, body?.file_name, body?.mime_type);
      projectId = validProjectFilter(body?.project_id);
    } catch (error) {
      fail(ApiError, 400, error.message);
    }
    const bytes = utf8Bytes(text);
    if (bytes.byteLength > MAX_SOURCE_BYTES) fail(ApiError, 413, "A knowledge document cannot exceed 2 MiB of extracted UTF-8 text.");
    const chunks = chunkDocument(text, { maxChars: 1200, overlapChars: 160 });
    if (!chunks.length || chunks.length > MAX_CHUNKS_PER_SOURCE) fail(ApiError, 400, "This document cannot be divided into a safe number of searchable sections.");

    const sourceId = crypto.randomUUID();
    const fileName = safeFileName(body.file_name);
    const mimeType = String(body.mime_type || "text/plain").split(";")[0].trim().slice(0, 200) || "text/plain";
    const hash = await sha256Hex(text);
    await dbRequest(env, auth, "rpc/megan_create_knowledge_source", {
      method: "POST",
      body: {
        p_source_id: sourceId,
        p_file_name: fileName,
        p_mime_type: mimeType,
        p_content_text: text,
        p_byte_size: bytes.byteLength,
        p_content_sha256: hash,
        p_project_id: projectId
      }
    });

    try {
      const embeddings = await embedTexts(env, chunks.map(chunk => chunk.text));
      for (let offset = 0; offset < chunks.length; offset += 50) {
        const batch = chunks.slice(offset, offset + 50).map((chunk, index) => ({
          user_id: auth.user.id,
          source_id: sourceId,
          chunk_index: offset + index,
          content: chunk.text,
          source_start: chunk.start,
          source_end: chunk.end,
          token_count: tokenize(chunk.text).length,
          embedding: embeddings[offset + index]
        }));
        await dbRequest(env, auth, "megan_knowledge_chunks", {
          method: "POST", body: batch, prefer: "return=minimal"
        });
      }
      await dbRequest(env, auth, "rpc/megan_finish_knowledge_source", {
        method: "POST", body: { p_source_id: sourceId, p_chunk_count: chunks.length }
      });
      return response({
        data: {
          id: sourceId,
          file_name: fileName,
          mime_type: mimeType,
          byte_size: bytes.byteLength,
          status: "ready",
          chunk_count: chunks.length
        }
      }, 201);
    } catch (error) {
      try {
        await dbRequest(env, auth, "rpc/megan_delete_knowledge_source", {
          method: "POST", body: { p_source_id: sourceId }
        });
      } catch { /* Preserve the source row rather than hide a cleanup failure. */ }
      if (error?.status === 503) fail(ApiError, 503, error.message);
      fail(ApiError, 502, "Megan could not finish indexing this document. No partial index will be used.");
    }
  }

  const sourceMatch = path.match(/^\/api\/projects\/knowledge\/sources\/([0-9a-f-]{36})$/i);
  if (sourceMatch && request.method === "DELETE") {
    if (!UUID_RE.test(sourceMatch[1])) fail(ApiError, 400, "Invalid knowledge source ID.");
    const result = await dbRequest(env, auth, "rpc/megan_delete_knowledge_source", {
      method: "POST", body: { p_source_id: sourceMatch[1] }
    });
    return response({ ok: true, released_bytes: Number(result || 0) });
  }

  if (path === "/api/projects/knowledge/search" && request.method === "POST") {
    let body;
    try { body = await readJsonLimited(request, 16 * 1024); }
    catch (error) { fail(ApiError, error?.status || 400, error.message || "Send a valid knowledge search request."); }
    const query = String(body?.query || "").trim().slice(0, 2000);
    if (!query) fail(ApiError, 400, "Enter a question to search your knowledge.");
    let projectId;
    try { projectId = validProjectFilter(body?.project_id); }
    catch (error) { fail(ApiError, 400, error.message); }
    const limit = Math.min(20, Math.max(1, Number.isInteger(body?.limit) ? body.limit : 8));
    let semantic = [];
    let semanticUnavailable = false;
    try {
      const [queryEmbedding] = await embedTexts(env, [query]);
      semantic = await dbRequest(env, auth, "rpc/megan_search_knowledge_semantic", {
        method: "POST",
        body: { p_embedding: queryEmbedding, p_project_id: projectId, p_limit: Math.min(50, limit * 3) }
      }) || [];
    } catch {
      semanticUnavailable = true;
    }

    let lexicalRows = [];
    let lexicalUnavailable = false;
    try {
      lexicalRows = await dbRequest(env, auth, "rpc/megan_search_knowledge_lexical", {
        method: "POST",
        body: { p_query: query, p_project_id: projectId, p_limit: 100 }
      }) || [];
    } catch {
      lexicalUnavailable = true;
    }
    if (semanticUnavailable && lexicalUnavailable) {
      fail(ApiError, 502, "Megan could not reach either private knowledge retrieval index.");
    }
    const lexical = rankBm25(query, lexicalRows.map(row => ({ ...row, text: row.content })))
      .slice(0, Math.min(50, limit * 3));
    const sourceNames = new Map([...semantic, ...lexical].map(row => [
      row.source_id, { file_name: row.file_name, project_id: row.project_id }
    ]));
    const semanticWithSource = semantic.map(row => ({
      ...row, text: row.content, file_name: sourceNames.get(row.source_id)?.file_name || row.file_name
    }));
    const fused = fuseRankedResults(lexical, semanticWithSource).slice(0, limit);
    return response({
      data: fused.map(item => ({
        chunk_id: item.id,
        source_id: item.source_id,
        file_name: sourceNames.get(item.source_id)?.file_name || item.file_name || "Knowledge source",
        content: item.content,
        source_start: item.source_start,
        source_end: item.source_end,
        score: item.score,
        retrieval_sources: item.sources || []
      })),
      query,
      retrieval: semanticUnavailable ? "lexical_fallback" : lexicalUnavailable ? "semantic_fallback" : "hybrid",
      citations: fused.map(item => ({
        source_id: item.source_id,
        file_name: sourceNames.get(item.source_id)?.file_name || item.file_name || "Knowledge source",
        start: item.source_start,
        end: item.source_end,
        quote: item.content
      }))
    });
  }

  fail(ApiError, 404, "Knowledge workspace route not found.");
}
