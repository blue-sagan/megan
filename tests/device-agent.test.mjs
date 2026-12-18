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
    "get_device_health", "install_application", "change_setting", "ui_automation", "move_window", "list_displays"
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
  assert.match(agent, /Never requests elevation/i);
  assert.doesNotMatch(agent, /-Verb\s+RunAs/i);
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


test("Windows agent discovers installed apps and visible windows", () => {
  assert.match(agent, /Get-StartApps/i);
  assert.match(agent, /"discover_applications"/i);
  assert.match(agent, /"list_windows"/i);
});

test("Windows agent launches catalogue apps and types only into a verified target window", () => {
  assert.match(agent, /"type_text_in_window"/i);
  assert.match(agent, /SetForegroundWindow/i);
  assert.match(agent, /GetForegroundWindow/i);
  assert.match(agent, /SendKeys]::SendWait/i);
  assert.match(agent, /expected_title/i);
  assert.match(agent, /process_id/i);
});


test("Windows text entry resolves one matching visible window and fails closed on ambiguity", () => {
  assert.match(agent, /matchingWindows/);
  assert.match(agent, /More than one visible window matches that title/i);
  assert.match(agent, /No visible window matched the expected title/i);
  assert.match(agent, /Windows did not grant focus to the requested app\. No keystrokes were sent/i);
});


test("reinstall stops and waits for the old scheduled agent before starting the replacement", () => {
  const installBlock = agent.slice(agent.indexOf("if ($Install) {"), agent.indexOf("\nfunction Invoke-MeganApi"));
  assert.match(installBlock, /Get-ScheduledTask/i);
  assert.match(installBlock, /Stop-ScheduledTask/i);
  assert.match(installBlock, /State\s*-eq\s*["']Running["']/i);
  assert.match(installBlock, /timed out|did not stop/i);
  const stopIndex = installBlock.indexOf("Stop-ScheduledTask");
  const registerIndex = installBlock.indexOf("Register-ScheduledTask");
  const startIndex = installBlock.indexOf("Start-ScheduledTask", registerIndex);
  assert.ok(stopIndex >= 0 && stopIndex < registerIndex);
  assert.ok(registerIndex >= 0 && startIndex > registerIndex);
});

test("uninstall stops and removes both per-user scheduled tasks", () => {
  const uninstallBlock = agent.slice(agent.indexOf("if ($Uninstall) {"), agent.indexOf("# === Token handling"));
  assert.match(uninstallBlock, /Stop-ScheduledTask -TaskName \$TaskName/);
  assert.match(uninstallBlock, /Stop-ScheduledTask -TaskName "Megan AI Talk Shortcut"/);
  assert.match(uninstallBlock, /Unregister-ScheduledTask -TaskName \$TaskName/);
  assert.match(uninstallBlock, /Unregister-ScheduledTask -TaskName "Megan AI Talk Shortcut"/);
});

test("Windows agent advertises the security-hardened release version", () => {
  assert.match(agent, /\$AgentVersion = "2\.1\.4"/);
  assert.doesNotMatch(agent, /ExecutionPolicy\s+Bypass/i);
});

test("scheduled Windows agent runs in STA mode so clipboard APIs are usable", () => {
  const installBlock = agent.slice(agent.indexOf("if ($Install) {"), agent.indexOf("\nfunction Invoke-MeganApi"));
  assert.match(installBlock, /-STA\b/i);
  assert.match(installBlock, /-NoProfile[^\n]*-STA[^\n]*-File/i);
  assert.match(agent, /\[System\.Windows\.Forms\.Clipboard\]::(?:GetText|SetText)/);
});


test("Windows agent cannot execute arbitrary remotely supplied PowerShell", () => {
  assert.doesNotMatch(agent, /function Invoke-MeganPowershell/);
  assert.doesNotMatch(agent, /\$engine\.AddScript\(/);
  assert.doesNotMatch(agent, /"run_powershell"/);
});


test("semantic UI Automation and monitor placement use bounded native APIs", () => {
  assert.match(agent, /function Invoke-MeganUIAutomation/);
  assert.match(agent, /Get-MeganUniqueWindow/);
  assert.match(agent, /AutomationElement/);
  assert.match(agent, /InvokePattern/);
  assert.match(agent, /ValuePattern/);
  assert.match(agent, /More than one control matched/);
  assert.match(agent, /SetWindowPos/);
  assert.match(agent, /Screen\]::AllScreens/);
  assert.match(agent, /"ui_automation"/);
  assert.match(agent, /"move_window"/);
});

test("global Talk shortcut is per-user, does not capture audio, and is removed on uninstall", () => {
  const talk = readFileSync(new URL("../device-agent/MeganTalk.ps1", import.meta.url), "utf8");
  assert.match(agent, /Megan AI Talk Shortcut/);
  assert.match(agent, /MeganTalk\.ps1/);
  assert.match(agent, /Unregister-ScheduledTask -TaskName "Megan AI Talk Shortcut"/);
  assert.match(talk, /RegisterHotKey/);
  assert.match(talk, /Ctrl\+Alt\+Space/);
  assert.match(talk, /Ctrl\+Shift\+Space/);
  assert.match(talk, /SetForegroundWindow/);
  assert.doesNotMatch(talk, /MediaRecorder|Whisper|SpeechRecognition|transcrib/i);
});

test("screenshot capture is limited to the primary display, not the entire virtual desktop", () => {
  assert.match(agent, /\[System\.Windows\.Forms\.Screen\]::PrimaryScreen/);
  assert.match(agent, /\$bounds = \$primaryScreen\.Bounds/);
  assert.doesNotMatch(agent, /SystemInformation\]::VirtualScreen/);
});
