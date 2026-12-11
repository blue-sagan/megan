import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildRecoveryManifest, makePlan, verifyChunks } from "../scripts/migration-source-recovery.mjs";

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

function exportFor(sql, chunkSizes) {
  const chars = [...sql];
  const bytes = Buffer.from(sql, "utf8");
  const row = { version: "20990101000000", name: "test_source", sql_chars: chars.length, live_md5: md5(bytes) };
  let offset = 0;
  const chunks = chunkSizes.map((size) => {
    const text = chars.slice(offset, offset + size).join("");
    const chunk = {
      original_chars: row.sql_chars,
      original_md5: row.live_md5,
      start_char: offset,
      chunk_char_length: [...text].length,
      chunk_b64: Buffer.from(text, "utf8").toString("base64"),
    };
    offset += size;
    return chunk;
  });
  return { row, input: { version: row.version, chunks } };
}

test("recovery planner emits individually bounded read-only queries with tracked zero-based ranges", () => {
  const row = { version: "20990101000000", name: "test_source", sql_chars: 7, live_md5: "0".repeat(32) };
  const plan = makePlan(row, 3);
  assert.equal(plan.read_only, true);
  assert.equal(plan.query_count, 3);
  assert.deepEqual(plan.queries.map(({ start_char, end_char }) => [start_char, end_char]), [[0, 3], [3, 6], [6, 7]]);
  assert.match(plan.queries[0].query, /substring\(statements\[1\] from 1 for 3\)/);
  assert.match(plan.queries[1].query, /substring\(statements\[1\] from 4 for 3\)/);
  assert.match(plan.queries[2].query, /where version = '20990101000000'/);
});

test("chunks reassemble byte-for-byte across UTF-8 characters and verify the live fingerprint", () => {
  const fixture = exportFor("SELECT 'naïve 🐙';\n", [9, 4, 5]);
  const result = verifyChunks(fixture.input, fixture.row);
  assert.equal(result.bytes.toString("utf8"), "SELECT 'naïve 🐙';\n");
  assert.equal(result.actualChars, fixture.row.sql_chars);
  assert.equal(result.actualMd5, fixture.row.live_md5);
  assert.equal(result.chunks.length, 3);
});

test("missing, overlapping, duplicate, malformed and fingerprint-mismatched chunks are rejected", () => {
  const fixture = exportFor("abcdef", [2, 2, 2]);
  assert.throws(() => verifyChunks({ ...fixture.input, chunks: fixture.input.chunks.slice(0, 2) }, fixture.row), /missing trailing chunk/);
  const overlap = structuredClone(fixture.input);
  overlap.chunks[1].start_char = 1;
  assert.throws(() => verifyChunks(overlap, fixture.row), /overlapping or duplicated/);
  const duplicate = structuredClone(fixture.input);
  duplicate.chunks[1].start_char = 0;
  assert.throws(() => verifyChunks(duplicate, fixture.row), /duplicate chunk start/);
  const malformed = structuredClone(fixture.input);
  malformed.chunks[0].chunk_b64 = "not base64!";
  assert.throws(() => verifyChunks(malformed, fixture.row), /invalid base64/);
  const wrongFingerprint = structuredClone(fixture.input);
  wrongFingerprint.chunks[0].chunk_b64 = Buffer.from("zz").toString("base64");
  assert.throws(() => verifyChunks(wrongFingerprint, fixture.row), /MD5 mismatch/);
});

test("recovery manifest accounts for all 65 records without marking gaps as recovered", () => {
  const manifest = buildRecoveryManifest();
  assert.equal(manifest.inventory_rows, 65);
  assert.equal(manifest.records.length, 65);
  assert.equal(new Set(manifest.records.map((record) => record.version)).size, 65);
  assert.deepEqual(manifest.recovery_counts, { exact_sources_verified: 23, exact_sources_unrecovered: 42 });
  assert.ok(manifest.records.filter((record) => record.source_status === "unrecovered").every((record) => record.blocker));
});

test("planner rejects unbounded chunk sizes", () => {
  const row = { version: "20990101000000", name: "test_source", sql_chars: 1, live_md5: "0".repeat(32) };
  assert.throws(() => makePlan(row, 10001), /chunk size must be an integer/);
});
