import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const overview = await readFile(resolve(process.cwd(), "../../apps/web/views/overview.html"), "utf8");
const dashboard = await readFile(resolve(process.cwd(), "../../apps/web/dashboard.js"), "utf8");
const theme = await readFile(resolve(process.cwd(), "../../apps/web/jarvis-theme.css"), "utf8");

test("female hologram is the default and male hologram is selectable", () => {
  assert.match(overview, /data-avatar="female"/);
  assert.match(overview, /data-avatar-art="male"/);
  assert.match(overview, /id="hologram-avatar-menu"/);
  assert.match(overview, /data-avatar-choice="female"[^>]*aria-pressed="true"/);
  assert.match(overview, /data-avatar-choice="male"[^>]*aria-pressed="false"/);
});

test("avatar selection persists and updates the hologram without replacing the voice controls", () => {
  assert.match(dashboard, /megan-hologram-avatar/);
  assert.match(dashboard, /localStorage/);
  assert.match(dashboard, /data-avatar-choice/);
  assert.match(dashboard, /megan:avatar-change/);
  assert.match(overview, /id="voice-toggle"/);
  assert.match(overview, /id="chat-form"/);
});

test("avatar switcher stays discreet and holographic", () => {
  assert.match(theme, /\.megan-avatar-settings/);
  assert.match(theme, /\.megan-avatar-menu/);
  assert.match(theme, /\.megan-hologram-figure\[data-avatar="male"\]/);
  assert.match(theme, /prefers-reduced-motion/);
});

test("the two avatar choices render real image assets rather than inline SVG stand-ins", () => {
  assert.match(overview, /<img[^>]+data-avatar-art="female"[^>]+src="https:\/\/d2ol7oe51mr4n9\.cloudfront\.net/);
  assert.match(overview, /<img[^>]+data-avatar-art="male"[^>]+src="https:\/\/d2ol7oe51mr4n9\.cloudfront\.net/);
  assert.doesNotMatch(overview, /<svg class="megan-hologram-portrait/);
  assert.match(theme, /\.megan-hologram-image-female/);
  assert.match(theme, /\.megan-hologram-image-male/);
});
