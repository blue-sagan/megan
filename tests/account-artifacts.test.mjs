import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARTIFACT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SERVICE_KEY = "service-role-test";
const ENV = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY
};

test("account deletion removes the user's private screenshot objects before deleting the identity", async (t) => {
  const objectPath = USER_ID + "/" + JOB_ID + "/" + ARTIFACT_ID + ".jpg";
  const state = { deletedObjects: [], deletedUser: false };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = (init.method || "GET").toUpperCase();
    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_chat_files") {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_execution_artifacts") {
      return new Response(JSON.stringify([{
        id: ARTIFACT_ID, job_id: JOB_ID, artifact_type: "screenshot", object_path: objectPath
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname.startsWith("/storage/v1/object/megan-execution-artifacts/")) {
      state.deletedObjects.push(decodeURIComponent(url.pathname.slice("/storage/v1/object/megan-execution-artifacts/".length)));
      return new Response(JSON.stringify({ message: "removed" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/admin/users/" + USER_ID && method === "DELETE") {
      state.deletedUser = true;
      return new Response(JSON.stringify({ id: USER_ID }), { status: 200 });
    }
    throw new Error("Unexpected account deletion request: " + url.toString());
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(new Request("https://megan.test/api/account", {
    method: "DELETE",
    headers: { authorization: "Bearer session-token", "content-type": "application/json" },
    body: JSON.stringify({ confirmation: "DELETE MY ACCOUNT" })
  }), ENV);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.deleted, true);
  assert.deepEqual(state.deletedObjects, [objectPath]);
  assert.equal(state.deletedUser, true);
});


test("account deletion stops before deleting the identity when screenshot ownership metadata is invalid", async (t) => {
  const foreignPath = "22222222-2222-4222-8222-222222222222/" + JOB_ID + "/" + ARTIFACT_ID + ".jpg";
  const state = { deletedObjects: [], deletedUser: false };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = (init.method || "GET").toUpperCase();
    if (url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_chat_files") return new Response("[]", { status: 200 });
    if (url.pathname === "/rest/v1/megan_execution_artifacts") {
      return new Response(JSON.stringify([{
        id: ARTIFACT_ID, job_id: JOB_ID, artifact_type: "screenshot", object_path: foreignPath
      }]), { status: 200 });
    }
    if (url.pathname.startsWith("/storage/v1/object/megan-execution-artifacts/")) {
      state.deletedObjects.push(url.pathname);
      return new Response("{}", { status: 200 });
    }
    if (url.pathname === "/auth/v1/admin/users/" + USER_ID && method === "DELETE") {
      state.deletedUser = true;
      return new Response(JSON.stringify({ id: USER_ID }), { status: 200 });
    }
    throw new Error("Unexpected account deletion request: " + url.toString());
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(new Request("https://megan.test/api/account", {
    method: "DELETE",
    headers: { authorization: "Bearer session-token", "content-type": "application/json" },
    body: JSON.stringify({ confirmation: "DELETE MY ACCOUNT" })
  }), ENV);
  assert.equal(response.status, 502);
  assert.deepEqual(state.deletedObjects, []);
  assert.equal(state.deletedUser, false);
});
