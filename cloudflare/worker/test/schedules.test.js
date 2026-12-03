import assert from "node:assert/strict";
import { test } from "node:test";
import { validateScheduleInput, nextScheduleRun } from "../src/schedules.js";

test("accepts bounded read-only research schedules", () => {
  const result = validateScheduleInput({
    kind: "research_web",
    summary: "Monitor Cloudflare agent releases",
    details: "Look for official product and changelog updates.",
    interval_minutes: 120
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.kind, "research_web");
  assert.equal(result.value.interval_minutes, 120);
});

test("rejects schedules that could send, submit, purchase or execute commands", () => {
  for (const kind of ["send_message", "submit_form", "purchase_item", "run_command", "delete_file", "book_travel"]) {
    assert.equal(validateScheduleInput({
      kind, summary: "Run this task", interval_minutes: 120
    }).ok, false);
  }
});

test("rejects missing titles, excessive details and unsafe intervals", () => {
  assert.equal(validateScheduleInput({ kind: "research_web", summary: "x", interval_minutes: 120 }).ok, false);
  assert.equal(validateScheduleInput({ kind: "research_web", summary: "Monitor updates", details: "x".repeat(2001), interval_minutes: 120 }).ok, false);
  assert.equal(validateScheduleInput({ kind: "research_web", summary: "Monitor updates", interval_minutes: 15 }).ok, false);
  assert.equal(validateScheduleInput({ kind: "research_web", summary: "Monitor updates", interval_minutes: 20000 }).ok, false);
});

test("calculates next schedule time using the requested interval", () => {
  assert.equal(
    nextScheduleRun("2026-12-03T03:00:00.000Z", 60),
    "2026-12-03T04:00:00.000Z"
  );
  assert.equal(nextScheduleRun(Date.parse("2026-12-03T03:00:00.000Z"), 60), "2026-12-03T04:00:00.000Z");
  assert.throws(() => nextScheduleRun("not-a-date", 60), /valid timestamp/);
});
