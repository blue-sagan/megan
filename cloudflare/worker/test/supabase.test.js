import assert from "node:assert/strict";
import { test } from "node:test";
import {
  connectSupabase,
  disconnectSupabase,
  listSupabaseProjects,
  supabaseConnectionStatus
} from "../src/supabase.js";
import { decryptProviderSecret } from "../src/provider-vault.js";

const token = "sbp_fc_test_scoped_read_only_token_123456789";
const key = crypto.getRandomValues(new Uint8Array(32));

class SupabaseDatabase {
  constructor() { this.credential = null; this.statements = []; }
  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        db.statements.push({ sql, values: this.values });
        if (sql.includes("tenant_supabase_credentials")) return db.credential;
        return null;
      },
      async run() {
        db.statements.push({ sql, values: this.values });
        if (sql.includes("INSERT INTO tenant_supabase_credentials")) {
          db.credential = {
            tenant_id: this.values[0],
            encrypted_access_token: this.values[1],
            connected_at: this.values[2],
            updated_at: this.values[3],
            last_verified_at: this.values[4]
          };
        }
        if (sql.includes("DELETE FROM tenant_supabase_credentials")) db.credential = null;
        return { meta: { changes: 1 } };
      }
    };
  }
}

const projectsResponse = [{
  id: "project-id-1",
  ref: "abcdefghijklmnopqrst",
  organization_id: "legacy-org-id",
  organization_slug: "melyqra",
  name: "Megan backend",
  region: "ap-southeast-1",
  created_at: "2026-12-01T00:00:00Z",
  status: "ACTIVE_HEALTHY",
  database: {
    host: "db.example.supabase.co",
    version: "17.6.1",
    postgres_engine: "17",
    release_channel: "ga"
  },
  service_role_key: "must-never-be-returned"
}];

test("reports Supabase as disconnected until the active tenant has a credential", () => {
  assert.deepEqual(supabaseConnectionStatus(null), {
    configured: false, connected: false, mode: "read_only", last_verified_at: null
  });
  assert.equal(supabaseConnectionStatus({ encrypted_access_token: "cipher" }).connected, true);
});

test("verifies a scoped token against the fixed Supabase Management API before encrypting it", async () => {
  const db = new SupabaseDatabase();
  let request;
  const result = await connectSupabase({
    db, tenantId: "tenant-one", accessToken: token, encryptionKey: key,
    fetchImpl: async (url, init) => {
      request = { url: String(url), init };
      return Response.json(projectsResponse);
    }
  });
  assert.equal(request.url, "https://api.supabase.com/v1/projects");
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.redirect, "error");
  assert.equal(request.init.headers.Authorization, "Bearer " + token);
  assert.equal(db.credential.tenant_id, "tenant-one");
  assert.notEqual(db.credential.encrypted_access_token, token);
  assert.equal(await decryptProviderSecret(db.credential.encrypted_access_token, key), token);
  assert.deepEqual(result, { connected: true, mode: "read_only", projects_count: 1 });
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("lists bounded project metadata from only the selected tenant's encrypted credential", async () => {
  const db = new SupabaseDatabase();
  await connectSupabase({
    db, tenantId: "tenant-one", accessToken: token, encryptionKey: key,
    fetchImpl: async () => Response.json(projectsResponse)
  });
  let request;
  const result = await listSupabaseProjects({
    db, tenantId: "tenant-one", encryptionKey: key,
    fetchImpl: async (url, init) => {
      request = { url: String(url), init };
      return Response.json(projectsResponse);
    }
  });
  assert.equal(request.url, "https://api.supabase.com/v1/projects");
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.redirect, "error");
  assert.equal(request.init.headers.Authorization, "Bearer " + token);
  assert.deepEqual(result.projects, [{
    ref: "abcdefghijklmnopqrst",
    name: "Megan backend",
    organization: "melyqra",
    region: "ap-southeast-1",
    status: "ACTIVE_HEALTHY",
    created_at: "2026-12-01T00:00:00Z",
    database_version: "17.6.1",
    postgres_engine: "17"
  }]);
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.equal(JSON.stringify(result).includes("must-never-be-returned"), false);
});

test("rejects malformed tokens before making an outbound request", async () => {
  const db = new SupabaseDatabase();
  let called = false;
  await assert.rejects(() => connectSupabase({
    db, tenantId: "tenant-one", accessToken: "short", encryptionKey: key,
    fetchImpl: async () => { called = true; return Response.json(projectsResponse); }
  }), error => error.status === 422);
  assert.equal(called, false);
  assert.equal(db.credential, null);
});

test("does not store credentials when Supabase rejects authorization", async () => {
  const db = new SupabaseDatabase();
  await assert.rejects(() => connectSupabase({
    db, tenantId: "tenant-one", accessToken: token, encryptionKey: key,
    fetchImpl: async () => new Response("private token diagnostic", { status: 403 })
  }), error => error.status === 422 && !error.message.includes("private token diagnostic"));
  assert.equal(db.credential, null);
});

test("requires the active tenant's own credential and supports disconnect", async () => {
  const db = new SupabaseDatabase();
  await assert.rejects(() => listSupabaseProjects({
    db, tenantId: "tenant-two", encryptionKey: key,
    fetchImpl: async () => { throw new Error("must not call"); }
  }), error => error.status === 404);
  await connectSupabase({
    db, tenantId: "tenant-one", accessToken: token, encryptionKey: key,
    fetchImpl: async () => Response.json(projectsResponse)
  });
  const result = await disconnectSupabase({ db, tenantId: "tenant-one" });
  assert.deepEqual(result, { disconnected: true });
  assert.equal(db.credential, null);
});
