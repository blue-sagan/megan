import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isTalkShortcut, isEditableTalkTarget, TALK_SHORTCUT_LABEL } from "../megan-command-center/src/utils/voiceHotkey.js";

const app = readFileSync(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const orb = readFileSync(new URL("../megan-command-center/src/components/JarvisOrb.tsx", import.meta.url), "utf8");

test("Talk to Megan uses the Atticus Ctrl+Alt+Space shortcut", () => {
  assert.equal(TALK_SHORTCUT_LABEL, "Ctrl+Alt+Space");
  assert.equal(isTalkShortcut({ code: "Space", ctrlKey: true, altKey: true, repeat: false }), true);
  assert.equal(isTalkShortcut({ code: "Space", ctrlKey: true, shiftKey: true, repeat: false }), true);
  assert.equal(isTalkShortcut({ code: "Space", ctrlKey: true, altKey: false, repeat: false }), false);
  assert.equal(isTalkShortcut({ code: "Space", ctrlKey: true, altKey: true, repeat: true }), false);
});

test("Talk shortcut does not steal keystrokes from editable controls", () => {
  const input = { closest: selector => selector.includes("input") ? {} : null };
  const editor = { closest: selector => selector.includes("contenteditable") ? {} : null };
  const button = { closest: () => null };
  assert.equal(isEditableTalkTarget(input), true);
  assert.equal(isEditableTalkTarget(editor), true);
  assert.equal(isEditableTalkTarget(button), false);
});

test("Talk shortcut reaches the authenticated command-center iframe and toggles the existing microphone", () => {
  assert.match(app, /isTalkShortcut/);
  assert.match(app, /MEGAN_TALK_SHORTCUT/);
  assert.match(app, /event\.source !== window\.parent/);
  assert.match(app, /toggleListen\(\)/);
  assert.match(shell, /postMessage\(\{ type: "MEGAN_TALK_SHORTCUT" \}/);
  assert.match(orb, /Ctrl\+Alt\+Space/);
});
