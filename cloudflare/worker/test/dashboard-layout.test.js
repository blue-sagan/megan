import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const overview = await readFile(resolve(process.cwd(), "../../apps/web/views/overview.html"), "utf8");
const dashboard = await readFile(resolve(process.cwd(), "../../apps/web/dashboard.js"), "utf8");
const theme = await readFile(resolve(process.cwd(), "../../apps/web/jarvis-theme.css"), "utf8");
const voice = await readFile(resolve(process.cwd(), "../../apps/web/voice.js"), "utf8");

test("overview is a minimal holographic Megan voice interface", () => {
  assert.match(overview, /class="megan-hologram-shell"/);
  assert.match(overview, /id="megan-hologram"/);
  assert.match(overview, /id="voice-toggle"/);
  assert.match(overview, /id="voice-status"/);
  assert.match(overview, /id="chat-form"/);
  assert.match(overview, /id="chat-input"/);
  assert.doesNotMatch(overview, /dashboard-vitals|dashboard-live-feed|dashboard-alerts|dashboard-agents|dashboard-timeline|dashboard-platforms|CONNECTED PLATFORMS|MISSION TIMELINE|SYSTEM VITALS|LIVE INTELLIGENCE|RESOURCE MONITORS|MEMORY INSIGHTS|LLM STATUS/i);
  assert.doesNotMatch(overview, /JARVIS/i);
});

test("hologram presentation hides dashboard chrome on the overview only", () => {
  assert.match(theme, /body:has\(\.megan-reference-view:not\(\[hidden\]\)\) \.sidebar/);
  assert.match(theme, /body:has\(\.megan-reference-view:not\(\[hidden\]\)\) \.topbar/);
  assert.match(theme, /body:has\(\.megan-reference-view:not\(\[hidden\]\)\) \.footer/);
  assert.match(theme, /\.megan-hologram-shell/);
  assert.match(theme, /\.megan-hologram-figure/);
  assert.match(theme, /\.megan-hologram-scanlines/);
  assert.match(theme, /\.megan-hologram-dock/);
});

test("hologram responds to standby, listening, thinking and speaking voice states", () => {
  for (const state of ["standby", "listening", "thinking", "speaking"]) {
    assert.ok(theme.includes('data-core-state="' + state + '"') || dashboard.includes('"' + state + '"'), "missing voice state " + state);
  }
  assert.match(dashboard, /megan:voice-state/);
  assert.match(dashboard, /dataset\.coreState/);
  assert.match(voice, /getByteTimeDomainData\(samples\)/);
});

test("voice interaction remains wired while its text controls stay visually unobtrusive", () => {
  assert.match(overview, /class="megan-hologram-dock"/);
  assert.match(overview, /class="reference-talk-button voice-launch"/);
  assert.match(overview, /id="voice-toggle"/);
  assert.match(overview, /class="megan-voice-accessory"/);
  assert.match(overview, /id="voice-stop"/);
  assert.match(overview, /id="voice-choice"/);
  assert.match(overview, /id="voice-language"/);
  assert.match(overview, /id="chat-form"/);
  assert.match(theme, /\.megan-voice-accessory/);
});
