# Bounded live migration-source recovery

This utility is for forensic recovery only. It issues **read-only SELECT plans** against the existing migration history, treats every live version as a separate record, and writes SQL only after all chunk ranges are complete and the reconstructed UTF-8 bytes match the inventory's character length and MD5. It contains no credentials and does not execute migrations, change database state, or deploy.

## Workflow

1. Plan bounded reads for one inventory version:

   ```sh
   npm run migration:recover -- plan 20261209230825 --chunk-size 6000 > /tmp/recovery-plan.json
   ```

   The plan contains one independent read-only query per non-overlapping character range. The default is 6,000 characters per query; the accepted maximum is 10,000. To resume only a missing range reported by `status`, add `--start-char N --end-char M`. Use the currently connected Supabase read-only query tool to execute each query for the inventory's project ref. Do not combine rows. Do not use output marked truncated. Queries return explicit start/end and original metadata, `chunk_char_length`, `chunk_byte_length`, a per-chunk `chunk_md5`, and base64 with PostgreSQL's line wrapping removed.

2. Save each query's single result row as an individual JSON file with the exact fields below. Do not retype or reformat the SQL payload. The connector result wrapper is JSON-escaped; copy the field value itself, not its surrounding JSON escapes. `chunk_b64` is returned as one line to avoid base64 line-wrap ambiguity:

   ```json
   {
     "version": "20261209230825",
     "chunks": [
       {
         "original_chars": 208792,
         "original_md5": "<exact inventory MD5>",
         "start_char": 0,
        "chunk_char_length": 6000,
        "chunk_byte_length": 6000,
        "chunk_md5": "<MD5 of exactly this substring>",
        "chunk_b64": "<base64 UTF-8 of exactly this substring>"
       }
     ]
   }
   ```

   Include every returned chunk, preserving the query's `start_char`, `chunk_char_length`, `original_chars`, and `original_md5`. A complete export has contiguous zero-based half-open ranges from `0` to `original_chars`. Do not trim, normalize newlines, reformat, or decode/re-encode SQL text.

3. Save each returned row immediately to a small JSON file and ingest it:

   ```sh
   npm run migration:recover -- ingest /tmp/chunk-000000.json
   npm run migration:recover -- status 20261209230825
   ```

   Ingest independently checks the row's version, live metadata, base64, UTF-8, character count, byte count, and range before saving it under the ignored `.migration-recovery-state/` directory. Re-ingesting the same range/payload is idempotent; a conflicting duplicate or overlap is rejected. State persists between runs. `status` reports exact missing ranges; plan just those gaps with `--start-char/--end-char` rather than re-fetching completed chunks.

4. Finalize only when status reports complete:

   ```sh
   npm run migration:recover -- finalize 20261209230825
   ```

   Finalization rejects gaps, overlaps, inconsistent metadata, or a final length/MD5 mismatch. Only then does it create `supabase/migration-source-archive/live-applied/{version}_{name}.sql`, update the inventory and `docs/migration-source-recovery-manifest.json`, and refuse to overwrite differing archived bytes. If a repository candidate exists, it remains untouched; its detailed SQL diff is recorded as pending review rather than silently treated as whitespace-only.

5. Refresh the all-66-row manifest after inventory/source changes:

   ```sh
   npm run migration:recover -- manifest
   ```

   The manifest distinguishes verified exact files from unresolved rows. It never infers missing SQL from a related candidate. A fingerprint mismatch is not accepted as source.

## Query semantics

The generated statement reads `statements[1]` from `supabase_migrations.schema_migrations` by exact version and returns the live row's length/MD5 alongside a base64 UTF-8 `substring`. PostgreSQL substring offsets are one-based; the export and manifest record zero-based offsets. Chunk boundaries are characters, not bytes, so UTF-8 sequences are not split. Final MD5 is calculated over the concatenated original UTF-8 bytes; the character count is Unicode code points, matching PostgreSQL `length(text)`.

The connector is the authorized transport; the local utility deliberately has no service key, database URL, credential prompt, or network client. Keep connector output and temporary export JSON outside Git. Never use this workflow to run recovered SQL against production.

## Diagnosis of the earlier `20261209231905` failed export

The live row is 843 PostgreSQL characters and 843 UTF-8 bytes; its MD5 is `0a0dc9bd0bac8e7385c0642728c17fa3`. It contains 19 LF bytes, zero CR bytes, and zero multibyte characters, so character and byte offsets coincide for this statement. Small read-only ranges `[0,32)`, `[400,432)`, and `[800,843)` returned exactly 32, 32, and 43 characters/bytes, respectively; base64 decoded locally to the same hex bytes returned by the database. Those individual responses were not truncated and were returned in their requested ranges.

The failed assembled export was a local transfer/transcription error, not evidence that the connector changed the SQL: the first requested 400-character chunk was declared as 400 characters by the query but decoded to 403 characters from the manually assembled base64. The same mismatch occurred for the second chunk, and final MD5 was never reached. The connector's JSON wrapper escapes its payload as JSON; PostgreSQL's default base64 output also line-wraps at 76 characters. Those line breaks are valid base64 whitespace, but they made hand-copying error-prone. The revised query removes PostgreSQL's base64 line wrapping and adds per-chunk byte length and MD5. The new resumable `ingest` command verifies each returned chunk before saving it, so a copy error is rejected immediately and can be retried without discarding valid prior chunks. No source was written from the failed export.

## Current snapshot

The current inventory has 66 live rows: all 66 exact sources are present in the active `supabase/migrations` directory and as canonical live-applied archives; all 30 large seed batches remain separate. The 32 pre-promotion active candidates are preserved byte-for-byte in the repository-candidates archive. The complete ordered baseline replayed successfully in a disposable local Supabase 17 stack, with CI verifying all 66 versions and exact fingerprints. No production migration or database write was performed.
