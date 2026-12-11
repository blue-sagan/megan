/**
 * Pins the desktop-agent migration to the version actually recorded in
 * Supabase (project izikbvbjndjviljentqs).
 *
 * Supabase records `supabase_migrations.schema_migrations.version`, and the
 * repository filename is expected to match it. It drifted once — the file was
 * named after a later timestamp than the migration that was applied — so this
 * test fails if it drifts again.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

const MIGRATIONS_DIR = new URL("../supabase/migrations/", import.meta.url);
const APPLIED_VERSION = "20261211101538";
const APPLIED_NAME = "megan_desktop_agent";

const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql"));

test("the desktop-agent migration is named after the applied version", () => {
  const expected = APPLIED_VERSION + "_" + APPLIED_NAME + ".sql";
  assert.ok(files.includes(expected), "expected " + expected + " to exist");
  // The superseded filename must not linger: two copies would be applied twice.
  assert.ok(!files.includes("20261211193000_" + APPLIED_NAME + ".sql"),
    "the superseded 20261211193000 filename should be gone");
});

test("exactly one desktop-agent migration exists", () => {
  const matches = files.filter((name) => name.includes(APPLIED_NAME));
  assert.equal(matches.length, 1, "found: " + matches.join(", "));
});

test("the migration keeps its applied contents", () => {
  const sql = readFileSync(new URL(APPLIED_VERSION + "_" + APPLIED_NAME + ".sql", MIGRATIONS_DIR), "utf8");
  // Name matches, contents must still be the desktop-agent schema.
  assert.match(sql, /create table if not exists public\.megan_task_conversations/);
  assert.match(sql, /create table if not exists public\.megan_execution_steps/);
  assert.match(sql, /create table if not exists public\.megan_execution_approvals/);
  assert.match(sql, /alter table public\.megan_execution_jobs/);
  assert.match(sql, /alter table public\.megan_execution_devices/);
  assert.match(sql, /create or replace function public\.megan_claim_device_executions/);
  assert.match(sql, /create or replace function public\.megan_device_heartbeat/);
  // Additive only: applied production data must never be dropped by this file.
  assert.doesNotMatch(sql, /^\s*drop\s+table/mi);
  assert.doesNotMatch(sql, /^\s*truncate/mi);
  assert.doesNotMatch(sql, /^\s*delete\s+from/mi);
});

test("every migration filename uses a sortable numeric version prefix", () => {
  for (const name of files) {
    assert.match(name, /^\d{8,14}_[a-z0-9_]+\.sql$/, "unexpected migration name: " + name);
  }
});

test("the docs point at the applied migration filename", () => {
  const docs = readFileSync(new URL("../docs/execution-engine.md", import.meta.url), "utf8");
  assert.match(docs, new RegExp("supabase/migrations/" + APPLIED_VERSION + "_" + APPLIED_NAME + "\\.sql"));
  assert.doesNotMatch(docs, /20261211193000_megan_desktop_agent/);
});

test("the migration file is not empty and is parseable-sized", () => {
  const info = statSync(new URL(APPLIED_VERSION + "_" + APPLIED_NAME + ".sql", MIGRATIONS_DIR));
  assert.ok(info.size > 10_000, "migration looks truncated: " + info.size + " bytes");
  const sql = readFileSync(new URL(APPLIED_VERSION + "_" + APPLIED_NAME + ".sql", MIGRATIONS_DIR), "utf8");
  // Balanced statement terminators and no leftover conflict markers.
  assert.doesNotMatch(sql, /^(<{7}|={7}|>{7})/m);
  assert.ok(sql.split(";").length > 20, "too few statements");
});
