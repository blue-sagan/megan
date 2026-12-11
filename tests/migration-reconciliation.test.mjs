import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const migrationsDir = new URL("../supabase/migrations/", import.meta.url);
const docsPath = new URL("../docs/migration-reconciliation.md", import.meta.url);
const setupPath = new URL("../docs/execution-engine.md", import.meta.url);
const upgradeFile = "20261211102440_megan_desktop_agent_upgrade.sql";
const formerUnversionedFile = "20261211193000_megan_desktop_agent.sql";
const appliedBaseVersion = "20261211101538";
const appliedBaseMd5 = "0e2b232566b958c163dd00c4132570db";
const appliedUpgradeMd5 = "0054d8bb41eae7f63a83a426bdcdd8ed";
const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql"));
const desktopFiles = files.filter((name) => name.includes("megan_desktop_agent"));

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

test("the verified desktop-agent upgrade SQL is tied to its applied version", () => {
  assert.ok(files.includes(upgradeFile), `expected ${upgradeFile}`);
  assert.ok(!files.includes(formerUnversionedFile), "superseded 20261211193000 name must be absent");
  assert.deepEqual(desktopFiles, [upgradeFile], "there must be one repository source for this upgrade SQL");

  const sql = readFileSync(new URL(upgradeFile, migrationsDir));
  assert.equal(sql.length, 18070, "byte count must match the recorded applied statement");
  assert.equal(md5(sql), appliedUpgradeMd5, "SQL must match version 20261211102440 in Supabase history");
});

test("the earlier applied migration is not mislabeled with the upgrade SQL", () => {
  const baseFile = `${appliedBaseVersion}_megan_desktop_agent.sql`;
  assert.ok(!files.includes(baseFile), "the base version source has not yet been restored");
  assert.notEqual(appliedBaseMd5, appliedUpgradeMd5);

  const report = readFileSync(docsPath, "utf8");
  assert.match(report, new RegExp(appliedBaseVersion));
  assert.match(report, new RegExp(appliedBaseMd5));
  assert.match(report, /Not yet restored to the repository/);
});

test("setup warns against replay and points at the checked-in agent script", () => {
  const docs = readFileSync(setupPath, "utf8");
  assert.match(docs, /Do not reapply them/);
  assert.match(docs, /not a complete\s+fresh-database migration baseline/);
  assert.match(docs, /\.\/device-agent\/MeganDeviceAgent\.ps1 -Install/);
  assert.match(docs, /\.\/device-agent\/MeganDeviceAgent\.ps1 -Uninstall/);
  assert.doesNotMatch(docs, /\.\/MeganDeviceAgent\.ps1/);
});
