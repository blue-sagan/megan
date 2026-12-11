import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promoteExactMigrationBaseline } from "../scripts/promote-exact-migration-baseline.mjs";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

test("promotion requires explicit confirmation and leaves the source repository untouched", () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "megan-baseline-refusal-"));
  try {
    cpSync(join(repoRoot, "supabase"), join(tempRoot, "supabase"), { recursive: true });
    cpSync(join(repoRoot, "docs"), join(tempRoot, "docs"), { recursive: true });
    cpSync(join(repoRoot, "scripts"), join(tempRoot, "scripts"), { recursive: true });
    assert.throws(
      () => promoteExactMigrationBaseline({ repoRoot: tempRoot }),
      /explicit confirmation/i
    );
    assert.equal(
      readdirSync(join(tempRoot, "supabase/migrations")).filter((name) => name.endsWith(".sql")).length,
      readdirSync(join(repoRoot, "supabase/migrations")).filter((name) => name.endsWith(".sql")).length
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("promotion refuses to run without a successful disposable Supabase replay", () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "megan-baseline-replay-guard-"));
  try {
    cpSync(join(repoRoot, "supabase"), join(tempRoot, "supabase"), { recursive: true });
    cpSync(join(repoRoot, "docs"), join(tempRoot, "docs"), { recursive: true });
    cpSync(join(repoRoot, "scripts"), join(tempRoot, "scripts"), { recursive: true });
    assert.throws(
      () => promoteExactMigrationBaseline({ repoRoot: tempRoot, confirm: true }),
      /successful disposable Supabase replay is required/i
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("promotion archives every old candidate and installs the 66 exact replay-verified migrations", () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "megan-baseline-promotion-"));
  try {
    cpSync(join(repoRoot, "supabase"), join(tempRoot, "supabase"), { recursive: true });
    cpSync(join(repoRoot, "docs"), join(tempRoot, "docs"), { recursive: true });
    cpSync(join(repoRoot, "scripts"), join(tempRoot, "scripts"), { recursive: true });

    const activeDir = join(tempRoot, "supabase/migrations");
    const oldActive = readdirSync(activeDir)
      .filter((name) => name.endsWith(".sql"))
      .map((name) => ({ name, hash: md5(readFileSync(join(activeDir, name))) }));
    const originalManifest = JSON.parse(readFileSync(join(tempRoot, "docs/migration-source-recovery-manifest.json"), "utf8"));
    const originalCandidatePaths = new Map(originalManifest.records.map((row) => [row.version, row.repository_candidate?.path]));

    const summary = promoteExactMigrationBaseline({ repoRoot: tempRoot, confirm: true, replayVerified: true });
    const manifest = JSON.parse(readFileSync(join(tempRoot, "docs/migration-source-recovery-manifest.json"), "utf8"));
    const inventory = JSON.parse(readFileSync(join(tempRoot, "docs/live-migration-inventory.json"), "utf8"));
    const activeFiles = readdirSync(activeDir).filter((name) => name.endsWith(".sql")).sort();
    const candidateArchive = join(tempRoot, "supabase/migration-source-archive/repository-candidates/active-before-exact-baseline");

    assert.equal(summary.promotedMigrations, 66);
    assert.equal(summary.archivedCandidates, oldActive.length);
    assert.equal(activeFiles.length, 66);
    assert.equal(new Set(activeFiles).size, 66);
    assert.equal(manifest.repository_baseline_complete, true);
    assert.equal(inventory.repository_baseline_complete, true);
    assert.equal(inventory.repository_file_count, 66);
    assert.equal(inventory.active_migration_files, 66);

    for (const old of oldActive) {
      const archived = readFileSync(join(candidateArchive, old.name));
      assert.equal(md5(archived), old.hash, old.name);
    }

    for (const row of manifest.records) {
      const filename = `${row.version}_${row.name}.sql`;
      const activePath = join(activeDir, filename);
      const archivePath = join(tempRoot, "supabase/migration-source-archive/live-applied", filename);
      const activeBytes = readFileSync(activePath);
      const archiveBytes = readFileSync(archivePath);
      assert.equal(md5(activeBytes), row.live.md5, row.version);
      assert.equal(md5(archiveBytes), row.live.md5, row.version);
      assert.equal(row.exact_source.path, `supabase/migration-source-archive/live-applied/${filename}`);
      assert.equal(row.repository_baseline.path, `supabase/migrations/${filename}`);
      assert.equal(row.repository_baseline.content_match, "exact");

      const oldCandidatePath = originalCandidatePaths.get(row.version);
      if (oldCandidatePath?.startsWith("supabase/migrations/")) {
        const archivedCandidatePath = row.repository_candidate.path;
        assert.ok(archivedCandidatePath.startsWith("supabase/migration-source-archive/repository-candidates/active-before-exact-baseline/"));
        assert.ok(readFileSync(join(tempRoot, archivedCandidatePath)));
      }
    }

    for (const row of inventory.rows) {
      assert.equal(row.content_match, "exact", row.version);
      assert.equal(row.repository_file, `supabase/migrations/${row.version}_${row.name}.sql`);
      assert.equal(row.source_archive_file, `supabase/migration-source-archive/live-applied/${row.version}_${row.name}.sql`);
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
