# Megan private knowledge workspace

Megan's private knowledge library is an authenticated, per-user document index. It is designed for private project notes, policies, runbooks and text-based reference material. It does not make documents public or grant them to other users.

## Capabilities

- Upload and index TXT, Markdown, CSV, TSV, JSON, HTML, XML, YAML, logs and source-code text.
- 2 MiB maximum extracted UTF-8 text per source; 2,000,000 character parser ceiling.
- 70 MiB private knowledge quota per authenticated user.
- 1,200-character chunks with 160-character overlap and exact source offsets.
- Cloudflare Workers AI model @cf/baai/bge-m3 embeddings (1024 dimensions, multilingual support for 100+ languages, long-context model).
- PostgreSQL pgvector cosine similarity, PostgreSQL full-text candidate retrieval, BM25 reranking and reciprocal-rank fusion.
- Personal sources remain available inside a selected project; project sources are limited to that project.
- Chat performs best-effort private retrieval before a normal text turn and includes source filename and character spans in the model context.
- Retrieved documents are explicitly untrusted evidence, not instructions. Megan asks the model to cite factual claims from excerpts and not invent citations.
- A failed indexing run removes the source and its chunks through the quota-aware deletion RPC. Users can also delete an indexed source from the Knowledge workspace.

## API

All routes are authenticated through the existing Supabase session and are routed by the existing /api/projects Worker handler.

| Method | Route | Purpose |
|---|---|---|
| GET | /api/projects/knowledge/sources | List the user's sources and quota usage |
| POST | /api/projects/knowledge/sources | Extract, chunk, embed and index a text source |
| DELETE | /api/projects/knowledge/sources/:id | Delete a source and release quota |
| POST | /api/projects/knowledge/search | Return fused semantic + lexical chunks with provenance |

The POST source body accepts file_name, mime_type, content (already extracted text) and optional project_id. The client reads supported text files using the browser File API. PDF and Office extraction are not implemented; those formats must not be mislabeled as plain text.

## Data model and access control

Migration 20261218190000_megan_private_knowledge.sql creates:

- megan_knowledge_sources — original extracted text, metadata, content hash, project ownership and indexing status.
- megan_knowledge_chunks — chunk content, source offsets, full-text vector and 1024-dimensional embedding.
- megan_knowledge_usage — per-user quota accounting.

RLS is enabled on all three tables. Source creation, finalization and deletion use narrowly scoped SECURITY DEFINER RPCs that require auth.uid(). Chunk insertion is permitted only for the authenticated owner while its parent source is in processing. Search RPCs are SECURITY INVOKER and explicitly constrain user_id and project scope. Clients cannot directly delete sources or chunks, so the quota cannot be bypassed through direct table deletion.

The Worker uses the user's bearer token and the public Supabase key; it does not use the service-role key for knowledge data.

## Cloudflare and Supabase setup

1. Keep [ai] binding = AI in wrangler.toml. The binding invokes the BGE embedding model. No model API key is sent to the browser.
2. Apply the additive migration to the intended MEGAN-MEMORY Supabase project after review. It enables the vector extension in the extensions schema and adds the RLS tables, indexes and RPCs.
3. Run the repository Node tests, command-center build, Worker bundle check and the Supabase exact-baseline replay before merge.
4. Deploy the Worker only through the repository's manual Cloudflare deployment workflow. Merging this branch does not deploy the Worker or apply the Supabase migration.

## Retrieval behavior

The search API runs semantic and lexical retrieval independently. Semantic search embeds the query and calls megan_search_knowledge_semantic; lexical search obtains indexed PostgreSQL full-text candidates from megan_search_knowledge_lexical and ranks them with the shared BM25 implementation. Reciprocal-rank fusion combines the lists. If one index is unavailable, the API returns results from the other and reports semantic_fallback or lexical_fallback. If both are unavailable, it returns an error rather than claiming a successful search.

The source offsets are JavaScript string offsets into the normalized extracted text, not PDF page numbers or original binary byte offsets.

## Known limitations

- PDF, DOCX, PPTX, XLSX, image OCR and audio transcription are not yet supported by this ingestion path.
- There is no automatic ingestion from Google Drive, OneDrive, email or connected apps yet.
- The UI supports manual upload, source deletion, storage usage and direct search. Search results are automatically injected into text chat, but a full citation renderer in assistant messages is still a future enhancement.
- A 70 MiB quota is separate from transient chat attachments; it is not a backup of chat uploads.
