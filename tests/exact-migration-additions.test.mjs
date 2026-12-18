import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyExactMigrationBaseline } from "../scripts/verify-exact-migration-baseline.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "megan-migration-verify-"));
  const baselineDir = join(root, "baseline");
  const activeDir = join(root, "active");
  mkdirSync(baselineDir);
  mkdirSync(activeDir);
  const files = [
    ["20261209170134_base.sql", "select 1;\n"],
    ["20261211122152_artifacts.sql", "select 2;\n"]
  ];
  for (const [name, sql] of files) {
    writeFileSync(join(baselineDir, name), sql);
    writeFileSync(join(activeDir, name), sql);
  }
  return { root, baselineDir, activeDir };
}

test("accepts additive migrations after the byte-exact baseline", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.activeDir, "20261211132226_cloud_leases.sql"), "select 3;\n");
    const result = verifyExactMigrationBaseline(f);
    assert.equal(result.baselineCount, 2);
    assert.deepEqual(result.additions, ["20261211132226_cloud_leases.sql"]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects a missing or modified baseline migration", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.activeDir, "20261209170134_base.sql"), "select 9;\n");
    assert.throws(() => verifyExactMigrationBaseline(f), /does not match exact baseline/);
    writeFileSync(join(f.activeDir, "20261209170134_base.sql"), "select 1;\n");
    rmSync(join(f.activeDir, "20261211122152_artifacts.sql"));
    assert.throws(() => verifyExactMigrationBaseline(f), /missing baseline migration/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects additions that are not strictly newer than the baseline", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.activeDir, "20261211122151_too_early.sql"), "select 3;\n");
    assert.throws(() => verifyExactMigrationBaseline(f), /must be newer than baseline/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects duplicate migration version prefixes", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.activeDir, "20261211132226_cloud_leases.sql"), "select 3;\n");
    writeFileSync(join(f.activeDir, "20261211132226_another_migration.sql"), "select 4;\n");
    assert.throws(() => verifyExactMigrationBaseline(f), /duplicate migration version/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects additive SQL files without a timestamped migration name", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.activeDir, "bad-name.sql"), "select 3;\n");
    assert.throws(() => verifyExactMigrationBaseline(f), /Invalid migration filename/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
