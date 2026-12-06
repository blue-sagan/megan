import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const overview = await readFile(resolve(process.cwd(), "../../apps/web/views/overview.html"), "utf8");
const dashboard = await readFile(resolve(process.cwd(), "../../apps/web/dashboard.js"), "utf8");
const theme = await readFile(resolve(process.cwd(), "../../apps/web/jarvis-theme.css"), "utf8");
const voice = await readFile(resolve(process.cwd(), "../../apps/web/voice.js"), "utf8");

test("overview contains the requested command dashboard regions", () => {
  for (const id of ["dashboard-system", "dashboard-platforms", "dashboard-events", "dashboard-owner", "dashboard-alerts", "dashboard-core", "dashboard-waveform"]) {
    assert.match(overview, new RegExp('id="' + id + '"'));
  }
  for (const label of ["CPU", "RAM", "Network", "Connected platforms", "Upcoming events", "Account owner", "Alerts"]) {
    assert.ok(overview.toLowerCase().includes(label.toLowerCase()), "missing dashboard label: " + label);
  }
  assert.doesNotMatch(overview, /LLM STATUS|CONNECTED MODELS|ACTIVE WORKING MODELS|dashboard-model-count|dashboard-active-models|dashboard-provider-status/i);
});

test("dashboard uses live API-backed data and never invents desktop telemetry", () => {
  assert.match(dashboard, /\/api\/health/);
  assert.match(dashboard, /\/api\/ai\/providers/);
  assert.match(dashboard, /\/api\/integrations\/google\/calendar\/events/);
  assert.match(dashboard, /\/api\/desktop\/agents/);
  assert.match(dashboard, /telemetry_updated_at/);
  assert.match(dashboard, /cpu_percent/);
  assert.match(dashboard, /ram_percent/);
  assert.match(dashboard, /Unavailable/);
});

test("voice core supports the four requested states and speaking glow", () => {
  for (const state of ["standby", "listening", "thinking", "speaking"]) {
    assert.ok(overview.includes('data-core-state="' + state + '"') || dashboard.includes('"' + state + '"'), "missing state " + state);
  }
  assert.match(theme, /\.dashboard-core\.is-speaking/);
});


test("voice state returns to listening or standby after speech stops", () => {
  assert.match(voice, /normalized\.includes\("stopped speaking"\)/);
  assert.match(voice, /conversation active/);
});


test("dashboard follows the supplied Megan command-center composition", () => {
  for (const id of ["dashboard-clock", "dashboard-date", "dashboard-search", "dashboard-live-feed", "dashboard-agents", "dashboard-timeline", "dashboard-vitals"]) {
    assert.match(overview, new RegExp('id="' + id + '"'), "missing reference panel: " + id);
  }
  assert.ok(overview.includes("MEGAN</span><small>AI CORE"));
  assert.match(overview, /Talk to Megan/);
  assert.doesNotMatch(overview, /JARVIS/i);
  assert.match(theme, /\.reference-command-center/);
  assert.match(theme, /\.reference-core-sphere/);
  assert.doesNotMatch(overview, /RESOURCE MONITORS|MEMORY INSIGHTS|dashboard-memory/);
  assert.match(theme, /@media \(min-width: 921px\)[\s\S]*?\.main-content\s*\{[^}]*overflow-y: auto/s);
  assert.match(theme, /\.reference-command-center\s*\{[^}]*height: auto;[^}]*overflow: visible;/s);
  assert.match(theme, /\.reference-provider-list\s*\{\s*max-height: none;\s*overflow: visible;/);

});


test("listening waveform is driven by the real microphone analyser rather than CSS animation", () => {
  assert.match(voice, /getByteTimeDomainData\(samples\)/);
  assert.ok(!theme.includes('.reference-core-sphere-wrap[data-core-state="listening"] .reference-core-wave i{animation:'), "CSS animation must not override the real microphone analyser");
});
