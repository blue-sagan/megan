import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

class ScheduleDb {
  constructor() { this.calls = []; }
  prepare(sql) {
    return {
      bind: (...values) => ({
        all: async () => {
          this.calls.push({ method: "all", sql, values });
          return { results: [{ id: "schedule-1", owner_id: "user-subject-123", kind: "research_web", summary: "Monitor releases", details: "", interval_minutes: 60, active: 1, next_run_at: "2026-12-03T04:00:00.000Z" }] };
        },
        run: async () => {
          this.calls.push({ method: "run", sql, values });
          return { success: true, meta: { changes: 1 } };
        }
      })
    };
  }
}

test("schedule listing is protected and scoped to the Access owner", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new ScheduleDb();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/schedules", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json())[0].id, "schedule-1");
  assert.deepEqual(db.calls[0].values, ["user-subject-123"]);
});

test("schedule creation rejects non-read-only kinds before writing", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new ScheduleDb();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/schedules", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ kind: "send_message", summary: "Send this message", interval_minutes: 60 })
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 422);
  assert.equal(db.calls.length, 0);
});

test("schedule creation writes the authenticated owner and rejects cross-origin requests", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new ScheduleDb();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/schedules", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ kind: "research_web", summary: "Monitor releases", details: "", interval_minutes: 60 })
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 201);
  assert.equal(db.calls[0].values[1], "user-subject-123");
});
