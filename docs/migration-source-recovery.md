# Bounded live migration-source recovery

This utility is for forensic recovery only. It issues **read-only SELECT plans** against the existing migration history, treats every live version as a separate record, and writes SQL only after all chunk ranges are complete and the reconstructed UTF-8 bytes match the inventory's character length and MD5. It contains no credentials and does not execute migrations, change database state, or deploy.

## Workflow

1. Plan bounded reads for one inventory version:

   ```sh
   npm run migration:recover -- plan 20261209230825 --chunk-size 6000 > /tmp/recovery-plan.json
   ```

   The plan contains one independent read-only query per non-overlapping character range. The default is 6,000 characters per query; the accepted maximum is 10,000. Use the currently connected Supabase read-only query tool to execute each query for the inventory's project ref. Do not combine rows. Do not use output marked truncated.

2. Save the complete query results as one JSON export with this structure (the `chunk_b64` value may contain line breaks from PostgreSQL base64 formatting; whitespace inside base64 is ignored):

   ```json
   {
     "version": "20261209230825",
     "chunks": [
       {
         "original_chars": 208792,
         "original_md5": "<exact inventory MD5>",
         "start_char": 0,
         "chunk_char_length": 6000,
         "chunk_b64": "<base64 UTF-8 of exactly this substring>"
       }
     ]
   }
   ```

   Include every returned chunk, preserving the query's `start_char`, `chunk_char_length`, `original_chars`, and `original_md5`. A complete export has contiguous zero-based half-open ranges from `0` to `original_chars`. Do not trim, normalize newlines, reformat, or decode/re-encode SQL text.

3. Verify and archive only after all planned chunks are present:

   ```sh
   npm run migration:recover -- verify /tmp/seed-20261209230825.json
   ```

   Verification rejects missing, overlapping, duplicate-offset, invalid-base64, invalid-UTF-8, inconsistent-metadata, wrong-length, or wrong-MD5 chunks. Only then does it create `supabase/migration-source-archive/live-applied/{version}_{name}.sql`, update the inventory and `docs/migration-source-recovery-manifest.json`, and refuse to overwrite differing archived bytes. If a repository candidate exists, it remains untouched; its detailed SQL diff still requires review.

4. Refresh the all-65-row manifest after inventory/source changes:

   ```sh
   npm run migration:recover -- manifest
   ```

   The manifest distinguishes verified exact files from unresolved rows. It never infers missing SQL from a related candidate. A fingerprint mismatch is not accepted as source.

## Query semantics

The generated statement reads `statements[1]` from `supabase_migrations.schema_migrations` by exact version and returns the live row's length/MD5 alongside a base64 UTF-8 `substring`. PostgreSQL substring offsets are one-based; the export and manifest record zero-based offsets. Chunk boundaries are characters, not bytes, so UTF-8 sequences are not split. Final MD5 is calculated over the concatenated original UTF-8 bytes; the character count is Unicode code points, matching PostgreSQL `length(text)`.

The connector is the authorized transport; the local utility deliberately has no service key, database URL, credential prompt, or network client. Keep connector output and temporary export JSON outside Git. Never use this workflow to run recovered SQL against production.

## Current snapshot

The current inventory has 65 live rows: 23 exact source files and 42 unresolved rows (12 mismatched candidates without exact archives, plus 30 distinct seed statements). `docs/migration-source-recovery-manifest.json` accounts for all 65 and does not call the unresolved rows recovered. No fresh-install database has been tested because the historical source baseline is incomplete; any future test must use a confirmed disposable, separate project.
