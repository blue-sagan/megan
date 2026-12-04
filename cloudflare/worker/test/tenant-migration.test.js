import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("backfills existing session user IDs from the Google subject, not the tenant ID", async () => {
  const migration = await readFile(new URL("../migrations/0008_multi_tenant.sql", import.meta.url), "utf8");
  assert.match(migration, /UPDATE\s+m3gan_sessions\s+SET\s+user_id\s*=\s*COALESCE\s*\(\s*\(\s*SELECT\s+google_sub\s+FROM\s+m3gan_google_accounts/i);
  assert.match(migration, /WHERE\s+owner_id\s*=\s*m3gan_sessions\.owner_id/i);
});
