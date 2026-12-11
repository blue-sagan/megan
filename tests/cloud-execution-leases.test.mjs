import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/migrations/20261211132226_megan_cloud_execution_leases.sql", import.meta.url),
  "utf8"
);

test("cloud lease claim RPC requires a valid invocation UUID", () => {
  assert.match(migration, /p_lease_owner\s+text/i);
  assert.match(migration, /p_lease_owner\s*!~\s*'\^\[0-9a-fA-F\]/i);
  assert.match(migration, /A valid cloud execution lease owner UUID is required/i);
});

test("cloud lease claims are atomic and store a bounded twenty-minute lease", () => {
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /lease_owner\s*=\s*p_lease_owner/i);
  assert.match(migration, /lease_expires_at\s*=\s*now\(\)\s*\+\s*interval '20 minutes'/i);
  assert.match(migration, /attempts\s*=\s*attempts\s*\+\s*1/i);
});

test("only the Worker service role can claim cloud execution leases", () => {
  assert.match(migration, /revoke all on function public\.megan_claim_cloud_executions_with_lease\(text, integer\)[\s\S]*?from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.megan_claim_cloud_executions_with_lease\(text, integer\)[\s\S]*?to service_role/i);
});
