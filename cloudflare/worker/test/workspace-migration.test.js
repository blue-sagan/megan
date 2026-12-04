import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("workspace invitations are tenant-scoped, email-bound, expiring and revocable", async () => {
  const migration = await readFile(new URL("../migrations/0009_workspace_invitations.sql", import.meta.url), "utf8");
  assert.match(migration, /tenant_id TEXT NOT NULL/);
  assert.match(migration, /email TEXT NOT NULL/);
  assert.match(migration, /role TEXT NOT NULL CHECK \(role IN \('member','viewer'\)\)/);
  assert.match(migration, /token_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /expires_at TEXT NOT NULL/);
  assert.match(migration, /accepted_at TEXT/);
  assert.match(migration, /revoked_at TEXT/);
  assert.match(migration, /FOREIGN KEY \(tenant_id\) REFERENCES tenants\(id\)/);
});

test("sessions require an active user, tenant and tenant membership", async () => {
  const source = await readFile(new URL("../src/session-auth.js", import.meta.url), "utf8");
  assert.match(source, /JOIN tenant_memberships m ON m\.tenant_id=s\.owner_id AND m\.user_id=s\.user_id AND m\.status='active'/);
  assert.match(source, /JOIN tenants t ON t\.id=s\.owner_id AND t\.status='active'/);
  assert.match(source, /JOIN users u ON u\.id=s\.user_id AND u\.status='active'/);
});
