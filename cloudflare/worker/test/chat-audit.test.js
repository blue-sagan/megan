import assert from "node:assert/strict";
import { test } from "node:test";
import { recordChatToolAccess } from "../src/chat-audit.js";

function fakeDb() {
  const writes = [];
  return {
    writes,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() { writes.push({ sql, values }); return { success: true }; }
          };
        }
      };
    }
  };
}

test("records only service names for requested private integration reads", async () => {
  const db = fakeDb();
  await recordChatToolAccess({
    db,
    ownerId: "tenant-1",
    services: ["github", "outlook", "github"],
    now: new Date("2026-12-05T15:00:00.000Z")
  });
  assert.equal(db.writes.length, 1);
  const write = db.writes[0];
  assert.match(write.sql, /INSERT INTO audit_events/);
  assert.equal(write.values[1], "tenant-1");
  assert.equal(write.values[2], "integration_context_requested");
  assert.deepEqual(JSON.parse(write.values[3]), { source: "chat", services: ["github", "outlook"] });
  assert.equal(write.values[4], "2026-12-05T15:00:00.000Z");
});

test("records public research without storing the search query", async () => {
  const db = fakeDb();
  await recordChatToolAccess({ db, ownerId: "tenant-2", publicResearch: true });
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].values[2], "public_research_requested");
  assert.deepEqual(JSON.parse(db.writes[0].values[3]), { source: "chat" });
});

test("does not write audit rows for ordinary chat", async () => {
  const db = fakeDb();
  await recordChatToolAccess({ db, ownerId: "tenant-3", services: [], publicResearch: false });
  assert.equal(db.writes.length, 0);
});

test("rejects unknown service names rather than logging arbitrary values", async () => {
  const db = fakeDb();
  await assert.rejects(
    recordChatToolAccess({ db, ownerId: "tenant-4", services: ["github", "secret-token"] }),
    /unsupported integration/
  );
  assert.equal(db.writes.length, 0);
});


test("labels private integration access initiated by an autonomous workflow", async () => {
  const db = fakeDb();
  await recordChatToolAccess({
    db,
    ownerId: "tenant-workflow",
    services: ["drive"],
    source: "workflow"
  });
  assert.equal(db.writes.length, 1);
  assert.deepEqual(JSON.parse(db.writes[0].values[3]), { source: "workflow", services: ["drive"] });
});

test("records workspace file-tool usage without storing file contents", async () => {
  const db = fakeDb();
  await recordChatToolAccess({
    db,
    ownerId: "tenant-files",
    services: ["workspace_files"],
    now: new Date("2026-12-06T20:00:00.000Z")
  });
  assert.equal(db.writes.length, 1);
  assert.deepEqual(JSON.parse(db.writes[0].values[3]), { source: "chat", services: ["workspace_files"] });
});
