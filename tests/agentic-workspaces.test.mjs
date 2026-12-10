import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCronExpression,
  nextCronOccurrence,
  validateProjectPayload,
  validateRoutinePayload,
  handleAgentWorkspaceApi
} from "../src/agent/workspaces.js";

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const auth = { user: { id: "d8c83d86-e2cb-4f11-a12b-9198b2ed7a50" }, token: "test-session" };
const env = {};

test("cron parser supports lists, ranges, steps and weekday normalization", () => {
  const parsed = parseCronExpression("*/15 8-10 1,15 * 1-5");
  assert.deepEqual([...parsed.minute.values], [0, 15, 30, 45]);
  assert.deepEqual([...parsed.hour.values], [8, 9, 10]);
  assert.deepEqual([...parsed.day.values], [1, 15]);
  assert.deepEqual([...parsed.weekday.values], [1, 2, 3, 4, 5]);
  assert.deepEqual([...parseCronExpression("0 9 * * 7").weekday.values], [0]);
});

test("cron parser rejects invalid expressions and out-of-range values", () => {
  assert.throws(() => parseCronExpression("* * * *"), /five-field/);
  assert.throws(() => parseCronExpression("75 * * * *"), /outside its allowed range/);
  assert.throws(() => parseCronExpression("*/0 * * * *"), /step/);
});

test("next cron occurrence respects Africa/Nairobi local time", () => {
  const next = nextCronOccurrence("0 9 * * 1-5", "Africa/Nairobi", new Date("2026-12-11T05:15:00.000Z"));
  assert.equal(next, "2026-12-11T06:00:00.000Z");
});

test("next cron occurrence handles quarter-hour schedules and daylight-saving offsets", () => {
  assert.equal(
    nextCronOccurrence("*/15 * * * *", "UTC", new Date("2026-12-11T10:07:00.000Z")),
    "2026-12-11T10:15:00.000Z"
  );
  assert.equal(
    nextCronOccurrence("0 9 * * *", "Europe/London", new Date("2026-06-20T07:00:00.000Z")),
    "2026-06-20T08:00:00.000Z"
  );
});

test("project validation applies safe defaults and rejects unknown autonomy modes", () => {
  const project = validateProjectPayload({ name: "Website rebuild" });
  assert.equal(project.name, "Website rebuild");
  assert.equal(project.autonomy_mode, "copilot");
  assert.deepEqual(project.default_model_overrides, {});
  assert.deepEqual(project.active_skill_ids, []);
  assert.throws(() => validateProjectPayload({ name: "Unsafe", autonomy_mode: "unrestricted" }), /advisor, copilot, or autopilot/);
  assert.throws(() => validateProjectPayload({ name: "Bad", active_skill_ids: ["not-a-uuid"] }), /valid skill IDs/);
});

test("routine validation verifies timezone and computes the next cron occurrence", () => {
  const routine = validateRoutinePayload({
    name: "Morning briefing",
    cron_expr: "0 9 * * 1-5",
    timezone: "Africa/Nairobi",
    prompt: "Summarize my schedule and priority tasks."
  }, false, new Date("2026-12-11T05:15:00.000Z"));
  assert.equal(routine.is_enabled, true);
  assert.equal(routine.next_run_at, "2026-12-11T06:00:00.000Z");
  assert.throws(() => validateRoutinePayload({
    name: "Invalid",
    cron_expr: "0 9 * * *",
    timezone: "Mars/Olympus",
    prompt: "Run"
  }), /valid IANA time zone/);
});

test("disabling a routine clears its next due time", () => {
  const routine = validateRoutinePayload({
    is_enabled: false,
    existing_cron_expr: "0 9 * * *",
    existing_timezone: "UTC"
  }, true, new Date("2026-12-11T05:15:00.000Z"));
  assert.equal(routine.is_enabled, false);
  assert.equal(routine.next_run_at, null);
});

test("project API writes always scope data to the authenticated account", async () => {
  const calls = [];
  const dbRequest = async (_env, _auth, path, options = {}) => {
    calls.push({ path, options });
    return [{ id: "17f3fd0b-2ac6-4096-901e-a2730032350d", ...options.body }];
  };
  const response = await handleAgentWorkspaceApi(
    new Request("https://megan.test/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Client portal", autonomy_mode: "copilot" })
    }),
    new URL("https://megan.test/api/projects"),
    env,
    auth,
    { dbRequest, ApiError }
  );
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.body.user_id, auth.user.id);
  assert.equal(result.data.name, "Client portal");
});

test("agent run telemetry reads are scoped by authenticated user ID", async () => {
  const calls = [];
  const dbRequest = async (_env, _auth, path) => { calls.push(path); return []; };
  const response = await handleAgentWorkspaceApi(
    new Request("https://megan.test/api/agentic/runs"),
    new URL("https://megan.test/api/agentic/runs"),
    env,
    auth,
    { dbRequest, ApiError }
  );
  assert.equal(response.status, 200);
  assert.match(calls[0], /user_id=eq\.d8c83d86-e2cb-4f11-a12b-9198b2ed7a50/);
});
