import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEVICE_ACTIONS,
  resolveActionRisk,
  validateDeviceActionArguments
} from "../src/desktop/catalog.js";
import { suggestDeviceActions } from "../src/desktop/router.js";

const agent = readFileSync(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");

test("UI Automation exposes inspect, click and set-value through a bounded catalogue contract", () => {
  assert.ok(DEVICE_ACTIONS.ui_automation);
  assert.equal(DEVICE_ACTIONS.ui_automation.scope, "desktop.input");
  assert.equal(DEVICE_ACTIONS.ui_automation.risk, "sensitive");
  assert.deepEqual(validateDeviceActionArguments("ui_automation", {
    title: "Calculator", operation: "inspect"
  }).errors, []);
  assert.deepEqual(validateDeviceActionArguments("ui_automation", {
    title: "Calculator", operation: "click", element_name: "Equals", control_type: "Button"
  }).errors, []);
  assert.deepEqual(validateDeviceActionArguments("ui_automation", {
    title: "Notepad", operation: "set_value", automation_id: "TextBox", value: "hello"
  }).errors, []);
  assert.equal(validateDeviceActionArguments("ui_automation", {
    title: "Settings", operation: "toggle", element_name: "Wi-Fi", control_type: "checkbox", value: "off"
  }).ok, true);
  assert.equal(validateDeviceActionArguments("ui_automation", {
    title: "Browser", operation: "set_value", element_name: "Password", value: "not-shown"
  }).ok, false);
});

test("UI Automation rejects ambiguous selectors and unsupported operations", () => {
  assert.equal(validateDeviceActionArguments("ui_automation", {
    title: "Notepad", operation: "click"
  }).ok, false);
  assert.equal(validateDeviceActionArguments("ui_automation", {
    title: "Notepad", operation: "execute_script", element_name: "Run"
  }).ok, false);
  assert.equal(resolveActionRisk("ui_automation", { operation: "inspect" }), "sensitive");
});

test("display discovery is read-only and exposes monitor metadata to the planner", () => {
  assert.ok(DEVICE_ACTIONS.list_displays);
  assert.equal(resolveActionRisk("list_displays", {}), "routine");
  assert.ok(suggestDeviceActions("List my monitors").some(item => item.action === "list_displays"));
  assert.match(agent, /function Invoke-MeganListDisplays/);
  assert.match(agent, /"list_displays"/);
});

test("multi-monitor window placement has a constrained, approval-gated contract", () => {
  assert.ok(DEVICE_ACTIONS.move_window);
  assert.equal(DEVICE_ACTIONS.move_window.scope, "desktop.windows");
  assert.equal(resolveActionRisk("move_window", { placement: "left" }), "sensitive");
  assert.equal(validateDeviceActionArguments("move_window", {
    title: "Visual Studio Code", placement: "right", display_index: 1
  }).ok, true);
  assert.equal(validateDeviceActionArguments("move_window", {
    title: "Visual Studio Code", placement: "teleport", display_index: 1
  }).ok, false);
  assert.equal(validateDeviceActionArguments("move_window", {
    title: "Visual Studio Code", placement: "right", display_index: 99
  }).ok, false);
});

test("natural-language desktop routing discovers semantic controls and window placement", () => {
  const uiActions = suggestDeviceActions("Click the Save button in Notepad").map(item => item.action);
  assert.ok(uiActions.includes("ui_automation"));
  const moveActions = suggestDeviceActions("Move Chrome to the right side of my second monitor").map(item => item.action);
  assert.ok(moveActions.includes("move_window"));
});

test("Windows companion dispatches UI Automation and multi-monitor placement without shell execution", () => {
  assert.match(agent, /"ui_automation"/);
  assert.match(agent, /"move_window"/);
  assert.match(agent, /System\.Windows\.Automation\.AutomationElement/);
  assert.match(agent, /InvokePattern/);
  assert.match(agent, /ValuePattern/);
  assert.match(agent, /TogglePattern/);
  assert.match(agent, /Current\.IsPassword/);
  assert.match(agent, /does not write password, credential, or one-time-code fields/);
  assert.match(agent, /\[System\.Windows\.Forms\.Screen\]::AllScreens/);
  assert.match(agent, /SetWindowPos/);
  assert.doesNotMatch(agent, /function Invoke-MeganPowershell/);
  assert.doesNotMatch(agent, /"run_powershell"/);
});
