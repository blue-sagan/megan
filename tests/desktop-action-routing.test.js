import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCapabilityBrief,
  routeTask,
  selectBestDevice,
  suggestDeviceActions
} from "../src/desktop/router.js";

const staleDevice = {
  id: "device-stale",
  name: "Windows PC",
  status: "active",
  last_seen_at: "2020-01-01T00:00:00.000Z",
  permission_scopes: ["desktop.launch", "desktop.media"]
};

test("does not select an active device whose heartbeat is stale", () => {
  assert.equal(selectBestDevice([staleDevice]), null);
});

test("routes Spotify playback to the device-offline state when the PC is stale", () => {
  const decision = routeTask("Play music on Spotify", { devices: [staleDevice] });
  assert.equal(decision.surface, "device-offline");
  assert.match(decision.limitation, /online/i);
});

test("reports desktop execution unavailable when enrolled devices are offline", () => {
  const brief = buildCapabilityBrief({ devices: [staleDevice] });
  assert.match(brief, /unavailable/i);
  assert.doesNotMatch(brief, /WINDOWS DESKTOP EXECUTION: available\./);
});

test("opens Spotify before issuing the media playback command", () => {
  const actions = suggestDeviceActions("Play music on Spotify").map((item) => item.action);
  assert.deepEqual(actions.slice(0, 2), ["launch_app", "media_control"]);
});
