import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildExactMigrationBaseline } from "../scripts/prepare-exact-migration-baseline.mjs";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifest = JSON.parse(readFileSync(join(repoRoot, "docs/migration-source-recovery-manifest.json"), "utf8"));

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

test("builds a 66-file baseline from exact applied SQL sources without modifying repository migrations", () => {
  const outputDir = mkdtempSync(join(tmpdir(), "megan-exact-migration-baseline-"));
  try {
    const summary = buildExactMigrationBaseline({ repoRoot, outputDir });
    const files = readdirSync(outputDir).filter((name) => name.endsWith(".sql")).sort();

    assert.equal(summary.count, 66);
    assert.equal(files.length, 66);
    assert.equal(new Set(files).size, 66);
    assert.deepEqual(files, manifest.records
      .map((row) => `${row.version}_${row.name}.sql`)
      .sort());

    for (const row of manifest.records) {
      const filename = `${row.version}_${row.name}.sql`;
      const bytes = readFileSync(join(outputDir, filename));
      const sql = bytes.toString("utf8");
      assert.equal(md5(bytes), row.live.md5, row.version);
      assert.equal([...sql].length, row.live.chars, row.version);
      assert.equal(bytes.length, row.live.bytes ?? row.exact_source.bytes ?? bytes.length, row.version);
    }

    const composio = readFileSync(join(outputDir, "20261209231905_megan_composio_sessions.sql"));
    assert.equal(composio.length, 843);
    assert.equal(composio[0], 0x0a);
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
  }
});

test("exact migration baseline pins the Supabase CLI to avoid mutable latest resolution", () => {
  const workflow = readFileSync(join(repoRoot, ".github/workflows/supabase-exact-baseline.yml"), "utf8");
  assert.match(workflow, /version: 3\.7\.0/);
  assert.doesNotMatch(workflow, /version: latest/);
});
