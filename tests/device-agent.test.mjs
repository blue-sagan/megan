import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const agent = readFileSync(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");

test("DPAPI token ciphertext is trimmed before decryption to tolerate file terminators", () => {
  assert.match(agent, /Get-Content\s+-Raw\s+\$TokenFile\)\.Trim\(\)/i);
});

test("agent recovers from malformed DPAPI cache without losing the enrollment token", () => {
  assert.match(agent, /catch\s*\{[\s\S]*?Move-Item -LiteralPath \$TokenFile/i);
  assert.match(agent, /Read-Host "Paste the one-time Megan device enrollment token" -AsSecureString/i);
  assert.match(agent, /ConvertFrom-SecureString -SecureString \$SecureToken/i);
  assert.match(agent, /StartsWith\("01000000"\)/i);
});

test("Windows agent supports explicit per-user installation and uninstallation", () => {
  assert.match(agent, /\[switch\]\$Install/i);
  assert.match(agent, /\[switch\]\$Uninstall/i);
  assert.match(agent, /Register-ScheduledTask/i);
  assert.match(agent, /Unregister-ScheduledTask/i);
});

test("installed agent starts at user logon and restarts after an unexpected exit", () => {
  assert.match(agent, /New-ScheduledTaskTrigger\s+-AtLogOn/i);
  assert.match(agent, /-RestartCount\s+\d+/i);
  assert.match(agent, /Start-ScheduledTask/i);
  assert.match(agent, /-MultipleInstances\s+IgnoreNew/i);
});

test("scheduled agent runs with the current user's limited interactive identity", () => {
  assert.match(agent, /New-ScheduledTaskPrincipal/i);
  assert.match(agent, /-LogonType\s+Interactive/i);
  assert.match(agent, /-RunLevel\s+Limited/i);
});

test("device execution remains restricted to the reviewed action catalogue", () => {
  for (const action of ["get_system_info", "get_disk_usage", "get_processes", "list_user_files"]) {
    assert.match(agent, new RegExp('"' + action + '"'));
  }
  assert.match(agent, /Action is not allow-listed on this device/i);
  assert.match(agent, /default \{ throw "Action is not allow-listed on this device\." \}/i);
});

test("Windows agent implements the full desktop action surface", () => {
  for (const action of [
    "read_text_file", "write_text_file", "create_folder", "copy_user_file", "move_user_file",
    "open_url", "launch_app", "close_app", "list_windows", "focus_window", "browser_search",
    "browser_automate", "keyboard_input", "mouse_click", "media_control", "screenshot",
    "clipboard_read", "clipboard_write", "search_files", "organize_folder", "delete_file",
    "get_device_health", "run_powershell", "install_application", "change_setting"
  ]) {
    assert.match(agent, new RegExp('"' + action + '"'), action + " should be dispatched");
  }
});

test("agent confines every file operation to the signed-in user profile", () => {
  assert.match(agent, /GetFullPath/i);
  assert.match(agent, /StartsWith\(\$root \+ \[IO\.Path\]::DirectorySeparatorChar,\s*\[StringComparison\]::OrdinalIgnoreCase\)/i);
  assert.match(agent, /Path escapes the current user's profile/i);
  assert.match(agent, /ReparsePoint/i);
});

test("agent keeps destructive and privileged operations guarded", () => {
  assert.match(agent, /SendToRecycleBin/);
  assert.doesNotMatch(agent, /Remove-Item\s+-Recurse\s+-Force/);
  assert.match(agent, /Administrator elevation/i);
  assert.match(agent, /Set-MpPreference/);
  assert.match(agent, /blocked by the Megan agent/i);
  assert.match(agent, /-Verb\\s\+RunAs/i);
});

test("agent reports progress, heartbeats capabilities and survives reconnect", () => {
  assert.match(agent, /\/api\/agent\/heartbeat/);
  assert.match(agent, /\/api\/agent\/jobs/);
  assert.match(agent, /\/progress/);
  assert.match(agent, /\/result/);
  assert.match(agent, /permission_scopes/);
  assert.match(agent, /ConsecutiveFailures/);
  assert.match(agent, /while \(\$true\)/);
});
