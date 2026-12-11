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
    assert.match(agent, new RegExp(action));
  }
  assert.match(agent, /Action is not allow-listed on this device/i);
  assert.doesNotMatch(agent, /Invoke-Expression|\biex\b|powershell\s+-command/i);
});

test("Windows agent implements reviewed file and desktop actions without arbitrary shell execution", () => {
  for (const action of ["read_text_file", "write_text_file", "create_folder", "copy_user_file", "move_user_file", "open_url", "open_app"]) {
    assert.match(agent, new RegExp('"' + action + '"'));
  }
  assert.match(agent, /GetFullPath/i);
  assert.match(agent, /StartsWith\(\$root \+ \[IO\.Path\]::DirectorySeparatorChar,\s*\[StringComparison\]::OrdinalIgnoreCase\)/i);
  assert.match(agent, /approved application/i);
  assert.doesNotMatch(agent, /Invoke-Expression|\biex\b|powershell\s+-command/i);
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


test("Windows agent captures a bounded JPEG screenshot for private vision review", () => {
  assert.match(agent, /"capture_screen"/i);
  assert.match(agent, /CopyFromScreen/i);
  assert.match(agent, /MEGAN_SCREENSHOT_V1:/i);
  assert.match(agent, /18000/);
});

test("Windows agent targets one verified visible window before mouse, keyboard or window changes", () => {
  for (const action of ["click_screen", "press_key", "scroll_screen", "set_window_state", "close_window"]) {
    assert.match(agent, new RegExp('"' + action + '"'));
  }
  assert.match(agent, /MeganDesktopNative/);
  assert.match(agent, /SetCursorPos/i);
  assert.match(agent, /GetForegroundWindow/i);
  assert.match(agent, /PostMessage/i);
  assert.match(agent, /ShowWindowAsync/i);
});

test("Windows clipboard operations stay text-only and bounded", () => {
  assert.match(agent, /"get_clipboard"/i);
  assert.match(agent, /"set_clipboard"/i);
  assert.match(agent, /Get-Clipboard/i);
  assert.match(agent, /Set-Clipboard/i);
  assert.match(agent, /clipboard.*6000|6000.*clipboard/i);
});


test("Windows agent executes native desktop sequences in order and stops on the first failed step", () => {
  assert.match(agent, /"desktop_sequence"/i);
  assert.match(agent, /Invoke-AllowListedAction \$stepJob/i);
  assert.match(agent, /Desktop sequence stopped at step/i);
  assert.match(agent, /"wait"/i);
});


test("Windows screenshot metadata includes the original virtual-screen bounds and resized image dimensions", () => {
  assert.match(agent, /MEGAN_SCREENSHOT_V1:/i);
  assert.match(agent, /virtual_screen/);
  assert.match(agent, /image_width/);
  assert.match(agent, /coordinate_mapping/);
});


test("Windows agent checks cancellation before and during waits and long PowerShell tasks", () => {
  assert.match(agent, /function Get-MeganJobStatus/i);
  assert.match(agent, /\/api\/agent\/jobs\//);
  assert.match(agent, /function Assert-MeganJobNotCancelled/i);
  assert.match(agent, /Cancelled by the user from Megan Execution Center/i);
  assert.match(agent, /status -ne "running"/i);
  assert.match(agent, /Execution stopped safely/i);
  assert.match(agent, /Assert-MeganJobNotCancelled \(\[string\]\$Job\.id\)/);
  assert.match(agent, /WaitOne\(2000\)/);
  assert.match(agent, /\$engine\.Stop\(\)/);
});


test("mouse and scroll coordinates must remain inside the verified target application's window", () => {
  assert.match(agent, /GetWindowRect/i);
  assert.match(agent, /function Assert-MeganPointInsideWindow/i);
  assert.match(agent, /Assert-MeganPointInsideWindow \$targetProcess \$x \$y/i);
  assert.match(agent, /outside the verified target window/i);
});

test("Windows network diagnostics return bounded interface configuration without hardware identifiers", () => {
  assert.match(agent, /"get_network_status"/i);
  assert.match(agent, /Get-NetAdapter -Physical/i);
  assert.match(agent, /Get-NetIPConfiguration/i);
  assert.doesNotMatch(agent, /PhysicalAddress\s*=/i);
  assert.doesNotMatch(agent, /WiFiPassword|WirelessKey/i);
});


test("Windows audio diagnostics enumerate devices without claiming capture or audibility", () => {
  assert.match(agent, /"get_audio_status"/i);
  assert.match(agent, /Get-PnpDevice -Class AudioEndpoint/i);
  assert.match(agent, /Audiosrv,AudioEndpointBuilder/i);
  assert.match(agent, /does not prove that a microphone can capture audio or a speaker is audible/i);
});

test("Windows media controls use bounded standard media and volume virtual keys", () => {
  assert.match(agent, /"media_control"/i);
  assert.match(agent, /play_pause = \[byte\]0xB3/i);
  assert.match(agent, /next = \[byte\]0xB0/i);
  assert.match(agent, /previous = \[byte\]0xB1/i);
  assert.match(agent, /volume_up = \[byte\]0xAF/i);
  assert.match(agent, /volume_down = \[byte\]0xAE/i);
  assert.match(agent, /mute = \[byte\]0xAD/i);
  assert.match(agent, /keybd_event/);
});

test("speaker testing reports an issued tone request instead of claiming the user heard it", () => {
  assert.match(agent, /"test_speaker"/i);
  assert.match(agent, /MessageBeep/i);
  assert.match(agent, /Confirm that you can hear it/i);
});
