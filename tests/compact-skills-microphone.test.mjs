import test from "node:test";
import assert from "node:assert/strict";
import { readMicrophonePreference, writeMicrophonePreference } from "../megan-command-center/src/utils/voicePreferences.js";
import { getFeaturedSkills } from "../megan-command-center/src/utils/featuredSkills.js";

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem(key) { return values.has(key) ? values.get(key) : null; }, setItem(key, value) { values.set(key, String(value)); } };
}

test("microphone defaults to enabled until the user explicitly turns it off", () => {
  const storage = createStorage();
  assert.equal(readMicrophonePreference("user-a", storage), true);
  writeMicrophonePreference("user-a", false, storage);
  assert.equal(readMicrophonePreference("user-a", storage), false);
  writeMicrophonePreference("user-a", true, storage);
  assert.equal(readMicrophonePreference("user-a", storage), true);
});

test("microphone preference is isolated per Megan account and storage failures default on", () => {
  const storage = createStorage();
  writeMicrophonePreference("user-a", false, storage);
  assert.equal(readMicrophonePreference("user-a", storage), false);
  assert.equal(readMicrophonePreference("user-b", storage), true);
  assert.equal(readMicrophonePreference("user-a", null), true);
  assert.equal(readMicrophonePreference("user-a", { getItem() { throw new Error("blocked"); } }), true);
});

test("featured skills include only enabled skills, rank core skills, and cap the list", () => {
  const skills = [
    { id: "1", name: "Random imported playbook", enabled: true },
    { id: "2", name: "Cloudflare Workers", enabled: true },
    { id: "3", name: "Security review", enabled: true },
    { id: "4", name: "Frontend design", enabled: true },
    { id: "5", name: "Supabase", enabled: true },
    { id: "6", name: "Web app testing", enabled: true },
    { id: "7", name: "Research", enabled: true },
    { id: "8", name: "Disabled skill", enabled: false }
  ];
  const featured = getFeaturedSkills(skills);
  assert.equal(featured.length, 6);
  assert.deepEqual(featured.slice(0, 3).map(skill => skill.name), ["Security review", "Cloudflare Workers", "Supabase"]);
  assert.ok(featured.every(skill => skill.enabled));
  assert.ok(!featured.some(skill => skill.name === "Disabled skill"));
});
