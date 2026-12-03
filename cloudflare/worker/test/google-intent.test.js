import assert from "node:assert/strict";
import { test } from "node:test";
import { detectGoogleContextRequest } from "../src/google-intent.js";

test("detects explicit requests to read Gmail inbox context", () => {
  assert.equal(detectGoogleContextRequest("Summarize my inbox").gmail, true);
  assert.equal(detectGoogleContextRequest("Show my unread emails").gmail, true);
  assert.equal(detectGoogleContextRequest("What arrived in Gmail?").gmail, true);
});

test("detects explicit requests to read calendar context", () => {
  assert.equal(detectGoogleContextRequest("What is on my calendar?").calendar, true);
  assert.equal(detectGoogleContextRequest("Show upcoming events").calendar, true);
  assert.equal(detectGoogleContextRequest("What meetings this week?").calendar, true);
});

test("does not read private Google data for unrelated requests", () => {
  assert.deepEqual(detectGoogleContextRequest("Help me draft an email to my supplier"), {
    gmail: false, calendar: false
  });
  assert.deepEqual(detectGoogleContextRequest("Explain how OAuth works"), {
    gmail: false, calendar: false
  });
});
