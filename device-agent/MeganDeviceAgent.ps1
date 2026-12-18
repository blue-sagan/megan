# Megan Windows Desktop Agent
#
# A persistent, outbound-only desktop agent for Megan AI.
#
# Design guarantees:
#   * Outbound HTTPS only. No inbound port, no listener, no public exposure.
#   * The enrollment token is DPAPI-protected for the signed-in Windows user.
#   * Every action is validated against Megan's action catalogue before it runs.
#   * Sensitive actions are approved in Megan before the agent receives them.
#   * Never requests elevation, never disables security controls, never reads
#     credential stores, never deletes permanently (Recycle Bin only).
#
# Run:
#   powershell -NoProfile -File .\MeganDeviceAgent.ps1 -Install
#   powershell -NoProfile -File .\MeganDeviceAgent.ps1
#   powershell -NoProfile -File .\MeganDeviceAgent.ps1 -Uninstall
#   powershell -NoProfile -File .\MeganDeviceAgent.ps1 -Capabilities

param(
  [string]$BaseUrl = "https://megan.melyqratech.site",
  [string]$DeviceName = $env:COMPUTERNAME,
  [switch]$Install,
  [switch]$Uninstall,
  [switch]$Capabilities,
  [int]$PollSeconds = 5,
  [switch]$VerboseLog
)

$ErrorActionPreference = "Stop"
$AgentVersion = "2.1.4"
$StateDir = Join-Path $env:LOCALAPPDATA "MeganAgent"
$TokenFile = Join-Path $StateDir "device-token.dpapi"
$LogFile = Join-Path $StateDir "agent.log"
$TaskName = "Megan AI Device Agent"
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

# === Logging =================================================================
function Write-MeganLog([string]$Message, [string]$Level = "INFO") {
  try {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format "yyyy-MM-ddTHH:mm:ss"), $Level, $Message
    if ($VerboseLog -or $Level -ne "DEBUG") { [System.IO.File]::AppendAllText($LogFile, $line + "`r`n") }
    $info = Get-Item -LiteralPath $LogFile -ErrorAction SilentlyContinue
    if ($info -and $info.Length -gt 2MB) {
      $archive = Join-Path $StateDir "agent.log.1"
      Move-Item -LiteralPath $LogFile -Destination $archive -Force -ErrorAction SilentlyContinue
    }
  } catch { }
}

# === Uninstall ===============================================================
if ($Uninstall) {
  $agentTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($agentTask -and [string]$agentTask.State -eq "Running") {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  }
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  $talkTask = Get-ScheduledTask -TaskName "Megan AI Talk Shortcut" -ErrorAction SilentlyContinue
  if ($talkTask -and [string]$talkTask.State -eq "Running") {
    Stop-ScheduledTask -TaskName "Megan AI Talk Shortcut" -ErrorAction SilentlyContinue
  }
  Unregister-ScheduledTask -TaskName "Megan AI Talk Shortcut" -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Megan device agent and Talk shortcut startup tasks removed. The locally protected enrollment token was retained."
  Write-Host "Revoke the device in Megan to invalidate its server access."
  exit 0
}

# === Token handling ==========================================================
function Save-MeganToken([Security.SecureString]$SecureToken) {
  $ciphertext = ConvertFrom-SecureString -SecureString $SecureToken
  if ([string]::IsNullOrWhiteSpace($ciphertext) -or -not $ciphertext.StartsWith("01000000")) {
    throw "Windows could not protect the Megan enrollment token with DPAPI."
  }
  [System.IO.File]::WriteAllText($TokenFile, $ciphertext, [System.Text.Encoding]::ASCII)
}

function Read-MeganToken() {
  if (Test-Path $TokenFile) {
    $encrypted = (Get-Content -Raw $TokenFile).Trim()
    try {
      return ConvertTo-SecureString -String $encrypted -ErrorAction Stop
    } catch {
      $backup = "$TokenFile.invalid-$(Get-Date -Format yyyyMMddHHmmss)"
      Move-Item -LiteralPath $TokenFile -Destination $backup -Force
      Write-Warning "The locally saved token could not be decrypted. Its damaged ciphertext was backed up; paste the same unused enrollment token again."
    }
  }
  $secure = Read-Host "Paste the one-time Megan device enrollment token" -AsSecureString
  Save-MeganToken $secure
  return $secure
}

# === Capability reporting ====================================================
function Get-MeganPermissionScopes {
  # Everything below is user-level. The agent never requests administrator rights.
  return @(
    "system.info", "process.list", "process.control", "files.read", "files.create",
    "files.modify", "files.delete", "desktop.launch", "desktop.input", "desktop.capture",
    "desktop.clipboard", "desktop.windows", "desktop.media", "browser.open",
    "browser.automate", "software.install", "settings.system"
  )
}

function Get-MeganCapabilities {
  $battery = $null
  try {
    $battery = Get-CimInstance -ClassName Win32_Battery -ErrorAction Stop | Select-Object -First 1
  } catch { }
  $os = $null
  try { $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop } catch { }
  $osVersion = $null
  if ($os) { $osVersion = "$($os.Caption) $($os.Version)" } else { $osVersion = [Environment]::OSVersion.VersionString }
  $displayWidth = $null
  try { $displayWidth = (Get-CimInstance Win32_VideoController -ErrorAction Stop | Select-Object -First 1).CurrentHorizontalResolution } catch { }
  $displayCount = 1
  try { Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop; $displayCount = [System.Windows.Forms.Screen]::AllScreens.Count } catch { }
  return [ordered]@{
    agent_version = $AgentVersion
    permission_scopes = Get-MeganPermissionScopes
    capabilities = [ordered]@{
      clipboard = $true
      screenshot = $true
      keyboard_input = $true
      mouse_input = $true
      media_keys = $true
      ui_automation = $true
      multi_monitor = $true
      display_count = $displayCount
      talk_shortcut = $true
      winget = [bool](Get-Command winget -ErrorAction SilentlyContinue)
      recycle_bin_delete = [bool]("Microsoft.VisualBasic.FileIO.FileSystem" -as [type])
      session_id = [Diagnostics.Process]::GetCurrentProcess().SessionId
      has_battery = [bool]$battery
      display = $displayWidth
    }
    os_version = $osVersion
  }
}

if ($Capabilities) {
  Get-MeganCapabilities | ConvertTo-Json -Depth 6
  exit 0
}

# === Installation ============================================================
$secureToken = Read-MeganToken
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try { $Token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }

if ($Install) {
  $parsedBaseUrl = [uri]$BaseUrl
  if ($parsedBaseUrl.Scheme -ne "https") { throw "The Megan agent requires an HTTPS server URL." }
  if (-not $PSCommandPath) { throw "Run the agent from its saved .ps1 file before installing startup." }

  $scriptPath = (Resolve-Path -LiteralPath $PSCommandPath).Path
  $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $powerShellExe = (Get-Process -Id $PID).Path

  # A running task uses MultipleInstances=IgnoreNew. Stop the previous companion
  # before replacing its task definition, otherwise Start-ScheduledTask may leave
  # the old script process in control and silently ignore the updated launch.
  $existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($existingTask -and [string]$existingTask.State -eq "Running") {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    $stopDeadline = (Get-Date).AddSeconds(10)
    do {
      Start-Sleep -Milliseconds 200
      $existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    } while ($existingTask -and [string]$existingTask.State -eq "Running" -and (Get-Date) -lt $stopDeadline)
    if ($existingTask -and [string]$existingTask.State -eq "Running") {
      throw "The previous Megan device agent did not stop within 10 seconds. The replacement was not started."
    }
  }

  $taskArguments = '-NoProfile -WindowStyle Hidden -STA -File "{0}" -BaseUrl "{1}"' -f $scriptPath, $BaseUrl
  $taskAction = New-ScheduledTaskAction -Execute $powerShellExe -Argument $taskArguments
  $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
  $taskPrincipal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
  $taskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden

  Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $taskTrigger -Principal $taskPrincipal `
    -Settings $taskSettings -Description "Megan AI outbound-only Windows desktop agent." -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName

  # Install the separate global Talk shortcut in the same limited interactive session.
  $talkScriptPath = Join-Path (Split-Path $scriptPath -Parent) "MeganTalk.ps1"
  if (Test-Path -LiteralPath $talkScriptPath) {
    $talkTaskName = "Megan AI Talk Shortcut"
    $existingTalkTask = Get-ScheduledTask -TaskName $talkTaskName -ErrorAction SilentlyContinue
    if ($existingTalkTask -and [string]$existingTalkTask.State -eq "Running") {
      Stop-ScheduledTask -TaskName $talkTaskName -ErrorAction Stop
      $talkStopDeadline = (Get-Date).AddSeconds(10)
      do {
        Start-Sleep -Milliseconds 200
        $existingTalkTask = Get-ScheduledTask -TaskName $talkTaskName -ErrorAction SilentlyContinue
      } while ($existingTalkTask -and [string]$existingTalkTask.State -eq "Running" -and (Get-Date) -lt $talkStopDeadline)
      if ($existingTalkTask -and [string]$existingTalkTask.State -eq "Running") {
        throw "The previous Megan Talk shortcut did not stop within 10 seconds. The replacement was not started."
      }
    }
    $talkArguments = '-NoProfile -WindowStyle Hidden -File "{0}"' -f $talkScriptPath
    $talkAction = New-ScheduledTaskAction -Execute $powerShellExe -Argument $talkArguments
    $talkTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $talkPrincipal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
    $talkSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
      -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
    Register-ScheduledTask -TaskName $talkTaskName -Action $talkAction -Trigger $talkTrigger -Principal $talkPrincipal `
      -Settings $talkSettings -Description "Megan global voice shortcut; forwards a hotkey only to the signed-in Megan app." -Force | Out-Null
    Start-ScheduledTask -TaskName $talkTaskName
    Write-Host "Megan Talk shortcut installed: Ctrl+Alt+Space."
  } else {
    Write-Warning "MeganTalk.ps1 was not found beside the device agent. The desktop agent was installed without the global Talk shortcut."
  }

  Write-Host "Megan device agent $AgentVersion installed."
  Write-Host "It starts at your next sign-in and restarts automatically after unexpected exits."
  Write-Host "The task runs as your current Windows user with limited privileges. No administrator rights are used."
  exit 0
}

# === HTTP helpers ============================================================
$script:ConsecutiveFailures = 0
function Invoke-MeganApi([string]$Path, [string]$Method = "GET", $Body = $null) {
  $headers = @{ Authorization = "Bearer $Token"; Accept = "application/json"; "User-Agent" = "MeganAgent/$AgentVersion" }
  $uri = $BaseUrl.TrimEnd("/") + $Path
  if ($null -ne $Body) {
    return Invoke-RestMethod -Uri $uri -Method $Method -Headers $headers -ContentType "application/json" `
      -Body ($Body | ConvertTo-Json -Depth 10 -Compress) -TimeoutSec 45
  }
  return Invoke-RestMethod -Uri $uri -Method $Method -Headers $headers -TimeoutSec 45
}

# === Path safety =============================================================
function Resolve-MeganUserPath([string]$RelativePath) {
  if ([string]::IsNullOrWhiteSpace($RelativePath) -or [IO.Path]::IsPathRooted($RelativePath) -or
      $RelativePath -match '(^|[\\/])\.\.([\\/]|$)' -or $RelativePath -match '[<>:"|?*]' -or
      $RelativePath.IndexOf([char]0) -ge 0) {
    throw "Use a relative path inside your Windows user profile."
  }
  $root = [IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd('\', '/')
  $target = [IO.Path]::GetFullPath((Join-Path $root $RelativePath))
  if ($target -ne $root -and -not $target.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Path escapes the current user's profile."
  }
  $cursor = $target
  while ($cursor -and ($cursor -eq $root -or $cursor.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase))) {
    if (Test-Path -LiteralPath $cursor) {
      $item = Get-Item -LiteralPath $cursor -Force
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Paths through Windows symbolic links or reparse points are not allowed."
      }
    }
    if ($cursor -eq $root) { break }
    $cursor = [IO.Path]::GetDirectoryName($cursor)
  }
  return $target
}

function Get-MeganRelativePath([string]$Path) {
  $root = [IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd([char[]]@(92, 47))
  return $Path.Substring($root.Length).TrimStart([char[]]@(92, 47))
}

function Assert-MeganTextFileIsSafe([string]$Path) {
  if ($Path -match '(?i)(^|[\\/])(?:\.env[^\\/]*|[^\\/]*(?:secret|credential|token|id_rsa|private.?key|password)[^\\/]*)($|[\\/])') {
    throw "Megan will not read or write files that look like credential or secret stores."
  }
  $extension = [IO.Path]::GetExtension($Path).ToLowerInvariant()
  $allowed = @(".txt", ".md", ".csv", ".json", ".log", ".xml", ".yaml", ".yml", ".ini", ".ps1",
                ".js", ".ts", ".tsx", ".jsx", ".html", ".css", ".sql", ".py", ".sh", ".bat", ".toml",
                ".config", ".env.example")
  if ($extension -notin $allowed) { throw "This file type is not in Megan's approved text-file list." }
}

# === Win32 interop ==========================================================
if (-not ("Megan.Native" -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Megan {
  public static class Native {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    public static List<string[]> ListWindows() {
      List<string[]> found = new List<string[]>();
      EnumWindows(delegate(IntPtr handle, IntPtr state) {
        if (!IsWindowVisible(handle)) return true;
        StringBuilder buffer = new StringBuilder(512);
        GetWindowTextW(handle, buffer, 512);
        string title = buffer.ToString();
        if (title != null && title.Trim().Length > 0) {
          uint pid = 0;
          GetWindowThreadProcessId(handle, out pid);
          found.Add(new string[] { handle.ToInt64().ToString(), title, pid.ToString() });
        }
        return true;
      }, IntPtr.Zero);
      return found;
    }
  }
}
'@
}

$VK = @{
  MEDIA_PLAY_PAUSE = 0xB3; MEDIA_NEXT = 0xB0; MEDIA_PREV = 0xB1; MEDIA_STOP = 0xB2
  VOLUME_MUTE = 0xAD; VOLUME_DOWN = 0xAE; VOLUME_UP = 0xAF
  ENTER = 0x0D; TAB = 0x09; ESC = 0x1B; SPACE = 0x20; BACKSPACE = 0x08
}

function Invoke-MeganKey([byte]$VirtualKey) {
  [Megan.Native]::keybd_event($VirtualKey, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [Megan.Native]::keybd_event($VirtualKey, 0, 2, [UIntPtr]::Zero)
}

function Get-MeganWindows {
  $results = New-Object System.Collections.ArrayList
  foreach ($row in [Megan.Native]::ListWindows()) {
    [void]$results.Add([ordered]@{ handle = [long]$row[0]; title = $row[1]; process_id = [int]$row[2] })
  }
  return $results
}

function Focus-MeganWindow([string]$TitlePattern) {
  if ([string]::IsNullOrWhiteSpace($TitlePattern)) { return $false }
  $match = Get-MeganWindows | Where-Object { $_.title -like "*$TitlePattern*" } | Select-Object -First 1
  if (-not $match) { return $false }
  $handle = [IntPtr]$match.handle
  [void][Megan.Native]::ShowWindow($handle, 9)
  [void][Megan.Native]::SetForegroundWindow($handle)
  Start-Sleep -Milliseconds 250
  return $true
}

# Semantic UI control and monitor APIs adapted from the MIT-licensed Atticus
# Windows project. These expose only bounded UI Automation patterns and presets.
if (-not ("MeganWindowNative" -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MeganWindowNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);
}
'@
}

function Get-MeganUniqueWindow($Cfg) {
  $title = [string]$Cfg.title
  if ([string]::IsNullOrWhiteSpace($title) -or $title.Length -gt 200) { throw "A visible application window title is required." }
  $matches = @(Get-MeganWindows | Where-Object {
    $_.title.IndexOf($title, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
    ($null -eq $Cfg.process_id -or [int]$Cfg.process_id -eq 0 -or $_.process_id -eq [int]$Cfg.process_id)
  })
  if ($matches.Count -eq 0) { throw "No visible window matched the requested title and process ID." }
  if ($matches.Count -gt 1) { throw "More than one visible window matched. Supply the process_id from list_windows." }
  return $matches[0]
}

function Invoke-MeganListDisplays {
  Add-Type -AssemblyName System.Windows.Forms
  $screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{ Expression = { if ($_.Primary) { 0 } else { 1 } } })
  $rows = @()
  for ($index = 0; $index -lt $screens.Count; $index++) {
    $screen = $screens[$index]
    $bounds = $screen.Bounds
    $work = $screen.WorkingArea
    $rows += [ordered]@{
      display_index = $index
      display_name = $screen.DeviceName
      primary = [bool]$screen.Primary
      resolution = [ordered]@{ width = $bounds.Width; height = $bounds.Height }
      bounds = [ordered]@{ left = $bounds.Left; top = $bounds.Top; right = $bounds.Right; bottom = $bounds.Bottom }
      work_area = [ordered]@{ left = $work.Left; top = $work.Top; width = $work.Width; height = $work.Height }
    }
  }
  $lines = @($rows | ForEach-Object {
    "Display {0}: {1} ({2}) {3}x{4}, origin {5},{6}, primary={7}" -f
      ($_.display_index + 1), $_.display_name,
      $(if ($_.primary) { "Primary" } else { "Secondary" }),
      $_.resolution.width, $_.resolution.height,
      $_.bounds.left, $_.bounds.top, $_.primary
  })
  return [ordered]@{
    status = "completed"
    output = if ($lines.Count) { $lines -join [Environment]::NewLine } else { "No connected displays were detected." }
    evidence = [ordered]@{ displays = @($rows); count = $rows.Count; primary_first = $true }
  }
}

function Invoke-MeganMoveWindow($Cfg) {
  Add-Type -AssemblyName System.Windows.Forms
  $window = Get-MeganUniqueWindow $Cfg
  $screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{ Expression = { if ($_.Primary) { 0 } else { 1 } } })
  $index = if ($null -ne $Cfg.display_index) { [int]$Cfg.display_index } else { 0 }
  if ($index -lt 0 -or $index -ge $screens.Count) { throw "The requested display index is not available. This PC reports $($screens.Count) display(s)." }
  $screen = $screens[$index]
  $area = $screen.WorkingArea
  $handle = [IntPtr]$window.handle
  [void][Megan.Native]::ShowWindow($handle, 9)
  $placement = ([string]$Cfg.placement).ToLowerInvariant()
  switch ($placement) {
      "left" {
        $width = [Math]::Max(320, [int][Math]::Floor($area.Width / 2))
        $x = $area.Left; $y = $area.Top; $height = $area.Height
      }
      "right" {
        $x = $area.Left + [int][Math]::Floor($area.Width / 2)
        $width = $area.Width - [int][Math]::Floor($area.Width / 2)
        $y = $area.Top; $height = $area.Height
      }
      "center" {
        $width = [Math]::Max(400, [int][Math]::Round($area.Width * 0.8))
        $height = [Math]::Max(300, [int][Math]::Round($area.Height * 0.8))
        $x = $area.Left + [int][Math]::Floor(($area.Width - $width) / 2)
        $y = $area.Top + [int][Math]::Floor(($area.Height - $height) / 2)
      }
      "restore" {
        $width = [Math]::Max(400, [int][Math]::Round($area.Width * 0.8))
        $height = [Math]::Max(300, [int][Math]::Round($area.Height * 0.8))
        $x = $area.Left + [int][Math]::Floor(($area.Width - $width) / 2)
        $y = $area.Top + [int][Math]::Floor(($area.Height - $height) / 2)
      }
      "maximize" {
        $x = $area.Left; $y = $area.Top; $width = $area.Width; $height = $area.Height
      }
      default { throw "Unsupported window placement." }
    }
    $flags = [uint32](0x0004 -bor 0x0010 -bor 0x0040)
    if (-not [MeganWindowNative]::SetWindowPos($handle, [IntPtr]::Zero, $x, $y, $width, $height, $flags)) {
      throw "Windows could not position the requested application window."
    }
  $rect = New-Object MeganWindowNative+RECT
  if (-not [MeganWindowNative]::GetWindowRect($handle, [ref]$rect)) { throw "The new window position could not be verified." }
  $outputText = if ($placement -eq "restore") {
    "Restored and centered $($window.title) on display $($index + 1)."
  } else {
    "Placed $($window.title) on display $($index + 1) using the $placement layout."
  }
  return [ordered]@{
    status = "completed"
    output = $outputText
    evidence = [ordered]@{
      process_id = $window.process_id; window_title = $window.title
      display_index = $index
      display_name = $screen.DeviceName
      placement = $placement
      bounds = [ordered]@{ left = $rect.Left; top = $rect.Top; right = $rect.Right; bottom = $rect.Bottom }
      verified = $true
    }
  }
}

function Invoke-MeganUIAutomation($Cfg) {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $window = Get-MeganUniqueWindow $Cfg
  $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$window.handle)
  if (-not $root) { throw "Windows UI Automation could not inspect the requested application window." }
  $operation = ([string]$Cfg.operation).ToLowerInvariant()
  $limit = if ($Cfg.limit) { [Math]::Max(1, [Math]::Min(80, [int]$Cfg.limit)) } else { 50 }
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $visible = New-Object System.Collections.ArrayList
  $matches = New-Object System.Collections.ArrayList
  foreach ($element in $all) {
    try {
      $current = $element.Current
      if ($current.IsOffscreen) { continue }
      $controlName = [string]$current.ControlType.ProgrammaticName
      $controlName = $controlName -replace '^ControlType\.', ''
      $row = [ordered]@{
        name = [string]$current.Name
        automation_id = [string]$current.AutomationId
        control_type = $controlName
        enabled = [bool]$current.IsEnabled
      }
      if ($operation -eq "inspect") {
        if ($visible.Count -lt $limit -and ($row.name -or $row.automation_id)) { [void]$visible.Add($row) }
      } else {
        $nameMatches = -not [string]::IsNullOrWhiteSpace([string]$Cfg.element_name) -and
          [string]::Equals($row.name, [string]$Cfg.element_name, [StringComparison]::OrdinalIgnoreCase)
        $idMatches = -not [string]::IsNullOrWhiteSpace([string]$Cfg.automation_id) -and
          [string]::Equals($row.automation_id, [string]$Cfg.automation_id, [StringComparison]::OrdinalIgnoreCase)
        $typeMatches = [string]::IsNullOrWhiteSpace([string]$Cfg.control_type) -or
          [string]::Equals($row.control_type, [string]$Cfg.control_type, [StringComparison]::OrdinalIgnoreCase)
        $hasNameSelector = -not [string]::IsNullOrWhiteSpace([string]$Cfg.element_name)
        $hasIdSelector = -not [string]::IsNullOrWhiteSpace([string]$Cfg.automation_id)
        $selectorMatches = if ($hasNameSelector -and $hasIdSelector) {
          $nameMatches -and $idMatches
        } elseif ($hasNameSelector) {
          $nameMatches
        } else {
          $idMatches
        }
        if ($selectorMatches -and $typeMatches) { [void]$matches.Add($element) }
      }
    } catch { continue }
  }
  if ($operation -eq "inspect") {
    $lines = @($visible | ForEach-Object {
      "{0} | {1} | AutomationId={2} | Enabled={3}" -f $_.control_type, $_.name, $_.automation_id, $_.enabled
    })
    return [ordered]@{
      status = "completed"; output = ("Inspected " + $visible.Count + " visible control(s) in " + $window.title + "." + [Environment]::NewLine + ($lines -join [Environment]::NewLine))
      evidence = [ordered]@{ process_id = $window.process_id; window_title = $window.title; controls = @($visible); truncated = ($all.Count -gt $visible.Count) }
    }
  }
  if ($matches.Count -eq 0) { throw "No visible control matched the exact name or AutomationId selector." }
  if ($matches.Count -gt 1) { throw "More than one control matched. Add a control_type or use the exact AutomationId." }
  $target = $matches[0]
  if (-not $target.Current.IsEnabled) { throw "The matched application control is disabled." }
  if ($operation -eq "click") {
    $pattern = $null
    if (-not $target.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
      throw "The matched control does not expose a safe InvokePattern."
    }
    $pattern.Invoke()
    return [ordered]@{
      status = "completed"; output = "Invoked the verified $($target.Current.ControlType.ProgrammaticName) control '$($target.Current.Name)'."
      evidence = [ordered]@{ process_id = $window.process_id; window_title = $window.title; element_name = [string]$target.Current.Name; automation_id = [string]$target.Current.AutomationId; verified = $true }
    }
  }
  if ($operation -eq "toggle") {
    $pattern = $null
    if (-not $target.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
      throw "The matched control does not expose a safe TogglePattern."
    }
    $desiredState = ([string]$Cfg.value).ToLowerInvariant()
    if ($desiredState -and $desiredState -notin @("on", "off")) { throw "Toggle value must be on or off." }
    $currentState = $pattern.Current.ToggleState.ToString().ToLowerInvariant()
    if (-not $desiredState -or $currentState -ne $desiredState) { $pattern.Toggle() }
    $verifiedState = $pattern.Current.ToggleState.ToString().ToLowerInvariant()
    if ($desiredState -and $verifiedState -ne $desiredState) { throw "The application did not confirm the requested toggle state." }
    return [ordered]@{
      status = "completed"; output = "Set the '$($target.Current.Name)' control to $verifiedState."
      evidence = [ordered]@{ process_id = $window.process_id; window_title = $window.title; element_name = [string]$target.Current.Name; automation_id = [string]$target.Current.AutomationId; toggle_state = $verifiedState; verified = $true }
    }
  }
  if ($operation -eq "set_value") {
    $fieldSelector = ([string]$Cfg.element_name) + " " + ([string]$Cfg.automation_id) + " " + ([string]$target.Current.Name) + " " + ([string]$target.Current.AutomationId)
    if ($target.Current.IsPassword -or $fieldSelector -match '(?i)(password|passcode|secret|token|api[_ -]?key|one[- ]?time|otp|pin|credential)') {
      throw "Megan does not write password, credential, or one-time-code fields through UI Automation. Use secure sign-in or browser autofill."
    }
    $pattern = $null
    if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
      throw "The matched control does not expose a safe ValuePattern."
    }
    if ($pattern.Current.IsReadOnly) { throw "The matched field is read-only." }
    $value = [string]$Cfg.value
    if ($value.Length -gt 2000) { throw "UI Automation field values are limited to 2000 characters." }
    $pattern.SetValue($value)
    if ([string]$pattern.Current.Value -ne $value) { throw "The application did not confirm the requested field value." }
    return [ordered]@{
      status = "completed"; output = "Updated and verified the '$($target.Current.Name)' field."
      evidence = [ordered]@{ process_id = $window.process_id; window_title = $window.title; element_name = [string]$target.Current.Name; automation_id = [string]$target.Current.AutomationId; characters = $value.Length; verified = $true }
    }
  }
  throw "Unsupported UI Automation operation."
}

function Send-MeganText([string]$Text, [switch]$Submit) {
  Add-Type -AssemblyName System.Windows.Forms
  if ($Text.Length -gt 0) { [System.Windows.Forms.SendKeys]::SendWait($Text) }
  if ($Submit) { Invoke-MeganKey $VK.ENTER }
}

# === System media session inspection ========================================
# Reads the Windows Global System Media Transport Controls session so Megan can verify
# whether audio is actually playing instead of assuming a launched player is playing.
function Get-MeganMediaSession {
  $result = [ordered]@{
    available = $false; playing = $false; title = $null; artist = $null
    source_app = $null; status = "unknown"; session_count = 0
  }
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction Stop
    $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1"
    })[0]
    $operation = $managerType::RequestAsync()
    $task = $asTaskGeneric.MakeGenericMethod($managerType).Invoke($null, @($operation))
    $task.Wait(4000) | Out-Null
    $manager = $task.Result
    if (-not $manager) { return $result }
    $session = $manager.GetCurrentSession()
    $result.session_count = if ($session) { 1 } else { 0 }
    if (-not $session) { return $result }
    $result.available = $true
    $result.source_app = [string]$session.SourceAppUserModelId
    $info = $session.TryGetMediaPropertiesAsync()
    $infoTask = [System.WindowsRuntimeSystemExtensions]::AsTask($info)
    $infoTask.Wait(3000) | Out-Null
    $properties = $infoTask.Result
    if ($properties) {
      $result.title = [string]$properties.Title
      $result.artist = [string]$properties.Artist
    }
    $playback = $session.GetPlaybackInfo()
    if ($playback) {
      $result.playing = ([string]$playback.PlaybackStatus -eq "Playing")
      $result.status = [string]$playback.PlaybackStatus
    }
    return $result
  } catch {
    # Older Windows builds or a locked-down session: report unavailability honestly.
    $result.error = $_.Exception.Message
    return $result
  }
}

# === Action implementations =================================================
# Verify a launch by observing the process rather than trusting Start-Process.
function Get-MeganLaunchProbe([string]$ProcessName) {
  $probe = [ordered]@{ process_running = $false; process_name = $ProcessName; process_id = $null; window_title = $null }
  if ([string]::IsNullOrWhiteSpace($ProcessName)) { return $probe }
  $base = ($ProcessName -replace '\.exe$', '')
  for ($attempt = 0; $attempt -lt 8; $attempt++) {
    $process = Get-Process -Name $base -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if (-not $process) { $process = Get-Process -Name $base -ErrorAction SilentlyContinue | Select-Object -First 1 }
    if ($process) {
      $probe.process_running = $true
      $probe.process_id = $process.Id
      if (-not [string]::IsNullOrWhiteSpace([string]$process.MainWindowTitle)) { $probe.window_title = [string]$process.MainWindowTitle }
      if ($probe.window_title) { return $probe }
    }
    Start-Sleep -Milliseconds 700
  }
  return $probe
}

function Get-MeganSearchRoot([string]$RelativePath) {
  if ([string]::IsNullOrWhiteSpace($RelativePath)) { return (Resolve-MeganUserPath ".") }
  return (Resolve-MeganUserPath $RelativePath)
}

function Invoke-MeganScreenshot($Cfg) {
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms
  $primaryScreen = [System.Windows.Forms.Screen]::PrimaryScreen
  if (-not $primaryScreen) { throw "Windows did not report a primary display." }
  $bounds = $primaryScreen.Bounds
  $maxWidth = if ($Cfg.maximize_width) { [int]$Cfg.maximize_width } else { 1280 }
  $scale = [Math]::Min(1.0, $maxWidth / [double][Math]::Max(1, $bounds.Width))
  $width = [int][Math]::Round($bounds.Width * $scale)
  $height = [int][Math]::Round($bounds.Height * $scale)
  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $resized = New-Object System.Drawing.Bitmap $width, $height
    $rg = [System.Drawing.Graphics]::FromImage($resized)
    $rg.DrawImage($bitmap, 0, 0, $width, $height)
    $rg.Dispose()
    $stream = New-Object System.IO.MemoryStream
    $encoder = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
    $params = New-Object System.Drawing.Imaging.EncoderParameters 1
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]72)
    $resized.Save($stream, $encoder, $params)
    $bytes = $stream.ToArray()
    $stream.Dispose()
    $resized.Dispose()
    $dataUrl = "data:image/jpeg;base64," + [Convert]::ToBase64String($bytes)
    return [ordered]@{
      status = "completed"
      output = "Captured the primary screen at ${width}x${height}."
      artifacts = @([ordered]@{ type = "image"; mime = "image/jpeg"; data_url = $dataUrl })
      evidence = [ordered]@{ width = $width; height = $height; bytes = $bytes.Length }
    }
  } finally {
    $graphics.Dispose(); $bitmap.Dispose()
  }
}

function Invoke-MeganOrganizeFolder($Cfg) {
  $target = Resolve-MeganUserPath ([string]$Cfg.relative_path)
  if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw "The folder does not exist." }
  $apply = [bool]$Cfg.apply
  $categories = @{
    Images = @(".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".heic", ".tiff")
    Documents = @(".pdf", ".doc", ".docx", ".txt", ".md", ".rtf", ".odt", ".xls", ".xlsx", ".csv", ".ppt", ".pptx")
    Audio = @(".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".wma")
    Video = @(".mp4", ".mkv", ".avi", ".mov", ".wmv", ".webm")
    Archives = @(".zip", ".rar", ".7z", ".tar", ".gz", ".iso")
    Installers = @(".exe", ".msi", ".msix", ".appx")
  }
  $moves = New-Object System.Collections.ArrayList
  $files = Get-ChildItem -LiteralPath $target -File -ErrorAction Stop
  foreach ($file in $files) {
    $extension = $file.Extension.ToLowerInvariant()
    $category = $null
    foreach ($name in $categories.Keys) {
      if ($categories[$name] -contains $extension) { $category = $name; break }
    }
    if (-not $category) { continue }
    [void]$moves.Add([ordered]@{ file = $file.Name; category = $category })
  }
  if (-not $apply) {
    return [ordered]@{
      status = "completed"
      output = "Preview: " + $moves.Count + " file(s) in " + (Get-MeganRelativePath $target) + " would be sorted.`n" +
        (($moves | ForEach-Object { "  " + $_.file + " -> " + $_.category }) -join "`n")
      evidence = [ordered]@{ planned = $moves.Count; applied = $false }
    }
  }
  $moved = 0
  foreach ($move in $moves) {
    $destinationDir = Join-Path $target $move.category
    if (-not (Test-Path -LiteralPath $destinationDir)) { New-Item -ItemType Directory -Path $destinationDir -Force | Out-Null }
    $source = Join-Path $target $move.file
    $destination = Join-Path $destinationDir $move.file
    if (Test-Path -LiteralPath $destination) {
      $base = [IO.Path]::GetFileNameWithoutExtension($move.file)
      $extension = [IO.Path]::GetExtension($move.file)
      $destination = Join-Path $destinationDir ("{0}-{1}{2}" -f $base, (Get-Date -Format "HHmmss"), $extension)
    }
    Move-Item -LiteralPath $source -Destination $destination -ErrorAction Stop
    $moved++
  }
  return [ordered]@{
    status = "completed"
    output = "Organized " + (Get-MeganRelativePath $target) + ": moved " + $moved + " file(s) into category folders. Nothing was deleted."
    evidence = [ordered]@{ moved = $moved; applied = $true }
  }
}

function Invoke-MeganSearchFiles($Cfg) {
  $root = Get-MeganSearchRoot ([string]$Cfg.relative_path)
  $pattern = [string]$Cfg.query
  $limit = if ($Cfg.limit) { [int]$Cfg.limit } else { 40 }
  $results = Get-ChildItem -LiteralPath $root -Recurse -File -Filter ("*" + $pattern + "*") -ErrorAction SilentlyContinue |
    Select-Object -First $limit
  if (-not $results) {
    return [ordered]@{ status = "completed"; output = "No files matching '" + $pattern + "' were found."; evidence = [ordered]@{ matches = 0 } }
  }
  $lines = $results | ForEach-Object {
    "  " + (Get-MeganRelativePath $_.FullName) + "  (" + [math]::Round($_.Length / 1KB, 1) + " KB)"
  }
  return [ordered]@{
    status = "completed"
    output = "Found " + @($results).Count + " match(es):`n" + ($lines -join "`n")
    evidence = [ordered]@{ matches = @($results).Count; sample = @($results | Select-Object -First 10 | ForEach-Object { Get-MeganRelativePath $_.FullName }) }
  }
}

function Invoke-MeganMediaControl($Cfg) {
  $command = [string]$Cfg.command
  switch ($command) {
    "play_pause" { Invoke-MeganKey $VK.MEDIA_PLAY_PAUSE }
    "play" { Invoke-MeganKey $VK.MEDIA_PLAY_PAUSE }
    "pause" { Invoke-MeganKey $VK.MEDIA_PLAY_PAUSE }
    "next" { Invoke-MeganKey $VK.MEDIA_NEXT }
    "previous" { Invoke-MeganKey $VK.MEDIA_PREV }
    "stop" { Invoke-MeganKey $VK.MEDIA_STOP }
    "mute" { Invoke-MeganKey $VK.VOLUME_MUTE }
    "volume_up" {
      for ($i = 0; $i -lt 5; $i++) { Invoke-MeganKey $VK.VOLUME_UP }
    }
    "volume_down" {
      for ($i = 0; $i -lt 5; $i++) { Invoke-MeganKey $VK.VOLUME_DOWN }
    }
    "set_volume" {
      $level = if ($Cfg.level) { [int]$Cfg.level } else { 50 }
      for ($i = 0; $i -lt 50; $i++) { Invoke-MeganKey $VK.VOLUME_DOWN }
      $steps = [int][Math]::Round($level / 2)
      for ($i = 0; $i -lt $steps; $i++) { Invoke-MeganKey $VK.VOLUME_UP }
    }
    default { throw "Unsupported media command." }
  }
  Start-Sleep -Milliseconds 900
  $session = Get-MeganMediaSession
  $evidence = [ordered]@{ command = $command; media_session = $session }
  $verified = $false
  if ($command -eq "play" -or $command -eq "play_pause") { $verified = [bool]$session.playing }
  elseif ($command -eq "pause" -or $command -eq "stop") { $verified = ($session.available -and -not $session.playing) }
  $output = "Media command applied: " + $command
  if ($session.available) {
    if ($command -eq "play" -or $command -eq "play_pause") {
      if ($session.playing) {
        $label = $session.title
        if ($session.artist) { $label = $label + " - " + $session.artist }
        if ([string]::IsNullOrWhiteSpace($label)) { $label = "audio" }
        $output = "Playing now: " + $label
      } else {
        $output = "Sent play, but Windows reports the media session is " + $session.status + ", so playback is not confirmed."
      }
    }
  } else {
    $output = $output + " (Windows exposed no media session, so playback state is unverified)"
  }
  $evidence.verified = $verified
  return [ordered]@{ status = "completed"; output = $output; evidence = $evidence }
}

function Invoke-MeganChangeSetting($Cfg) {
  $setting = [string]$Cfg.setting
  $value = [string]$Cfg.value
  switch ($setting) {
    "volume" {
      $level = [Math]::Max(0, [Math]::Min(100, [int]$value))
      for ($i = 0; $i -lt 50; $i++) { Invoke-MeganKey $VK.VOLUME_DOWN }
      for ($i = 0; $i -lt [int][Math]::Round($level / 2); $i++) { Invoke-MeganKey $VK.VOLUME_UP }
      return [ordered]@{ status = "completed"; output = "System volume set to approximately $level%." }
    }
    "mute" {
      Invoke-MeganKey $VK.VOLUME_MUTE
      return [ordered]@{ status = "completed"; output = "Toggled system mute ($value)." }
    }
    "brightness" {
      $level = [Math]::Max(0, [Math]::Min(100, [int]$value))
      try {
        (Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop) |
          Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = 0; Brightness = [byte]$level } | Out-Null
        return [ordered]@{ status = "completed"; output = "Display brightness set to $level%." }
      } catch {
        throw "This display does not expose software brightness control. Use the monitor's physical buttons."
      }
    }
    "dark_mode" {
      $path = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"
      if (-not (Test-Path $path)) { New-Item -Path $path -Force | Out-Null }
      $numeric = if ($value -eq "off") { 0 } else { 1 }
      Set-ItemProperty -Path $path -Name AppsUseLightTheme -Value (1 - $numeric) -Type DWord
      Set-ItemProperty -Path $path -Name SystemUsesLightTheme -Value (1 - $numeric) -Type DWord
      return [ordered]@{ status = "completed"; output = "Dark mode set to $value for apps and Windows." }
    }
    "taskbar_autohide" {
      $path = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3"
      $settings = (Get-ItemProperty -Path $path -Name Settings -ErrorAction Stop).Settings
      $settings[8] = if ($value -eq "on") { $settings[8] -bor 0x01 } else { $settings[8] -band 0xFE }
      Set-ItemProperty -Path $path -Name Settings -Value $settings
      return [ordered]@{ status = "completed"; output = "Taskbar auto-hide set to $value. Sign out and back in to apply fully." }
    }
    default { throw "That Windows setting is not in Megan's permitted list." }
  }
}

function Invoke-MeganInstallApplication($Cfg) {
  $packageId = [string]$Cfg.package_id
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) { throw "winget is not available on this PC, so Megan cannot install software automatically." }
  $source = if ($Cfg.source) { [string]$Cfg.source } else { "winget" }
  $arguments = @("install", "--id", $packageId, "--exact", "--accept-package-agreements", "--accept-source-agreements", "--source", $source)
  if ($Cfg.silent -ne $false) { $arguments += "--silent" }
  $output = & $winget.Source @arguments 2>&1 | Out-String
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    # Fall back to a name search when the exact id does not resolve.
    $search = & $winget.Source search $packageId --accept-source-agreements 2>&1 | Out-String
    throw ("Installer exited with code {0}. Search result: {1}" -f $code, ($search.Substring(0, [Math]::Min(600, $search.Length))))
  }
  return [ordered]@{
    status = "completed"
    output = "Installed $packageId with winget.`n" + $output.Substring(0, [Math]::Min(4000, $output.Length))
    evidence = [ordered]@{ package_id = $packageId; exit_code = $code }
  }
}

# === Action dispatcher ======================================================
function Invoke-MeganAction([string]$Action, $Cfg) {
  if ($null -eq $Cfg) { $Cfg = @{} }
  switch ($Action) {
    "get_system_info" {
      $os = Get-CimInstance Win32_OperatingSystem
      return [ordered]@{
        status = "completed"
        output = ("{0} · {1} {2} · user {3} · uptime {4}" -f $env:COMPUTERNAME, $os.Caption, $os.Version, $env:USERNAME, ((Get-Date) - $os.LastBootUpTime).ToString("d' days 'hh' hours 'mm' minutes'"))
        evidence = [ordered]@{ computer = $env:COMPUTERNAME; os = $os.Caption; version = $os.Version; user = $env:USERNAME }
      }
    }
    "get_disk_usage" {
      $lines = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" |
        ForEach-Object { "{0} {1:N1} GB free of {2:N1} GB ({3}% used)" -f $_.DeviceID, ($_.FreeSpace / 1GB), ($_.Size / 1GB), [math]::Round((1 - ($_.FreeSpace / $_.Size)) * 100, 0) }
      return [ordered]@{ status = "completed"; output = ($lines -join "`n") }
    }
    "get_processes" {
      $limit = if ($Cfg.limit) { [int]$Cfg.limit } else { 25 }
      $rows = Get-Process | Sort-Object CPU -Descending | Select-Object -First $limit
      $lines = $rows | ForEach-Object { "{0} (PID {1}) · {2:N0} MB · {3:N1}s CPU" -f $_.ProcessName, $_.Id, ($_.WorkingSet64 / 1MB), [math]::Round($_.CPU, 1) }
      return [ordered]@{ status = "completed"; output = ($lines -join "`n") }
    }
    "get_device_health" {
      $caps = Get-MeganCapabilities
      $battery = try { (Get-CimInstance Win32_Battery -ErrorAction Stop | Select-Object -First 1) } catch { $null }
      $network = try { (Get-NetAdapter | Where-Object Status -eq "Up" | Select-Object -First 1).Name } catch { $null }
      $lines = @(
        "Agent version: $AgentVersion",
        "Session: interactive (id $($caps.capabilities.session_id))",
        "Permissions: " + ($caps.permission_scopes -join ", "),
        "Network adapter: " + ($(if ($network) { $network } else { "none detected" })),
        "Battery: " + ($(if ($battery) { "$($battery.EstimatedChargeRemaining)%" } else { "AC powered" })),
        "winget available: $($caps.capabilities.winget)"
      )
      return [ordered]@{ status = "completed"; output = ($lines -join "`n"); evidence = [ordered]@{ capabilities = $caps.capabilities } }
    }
    "list_user_files" {
      $relative = if ($Cfg.relative_path) { [string]$Cfg.relative_path } else { "." }
      $target = Resolve-MeganUserPath $relative
      if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw "The requested folder does not exist." }
      $items = Get-ChildItem -LiteralPath $target -Force -ErrorAction Stop | Select-Object -First 200
      $lines = $items | ForEach-Object {
        $kind = if ($_.PSIsContainer) { "DIR " } else { "{0,8:N1} KB " -f ($_.Length / 1KB) }
        $kind + $_.Name
      }
      return [ordered]@{ status = "completed"; output = ($lines -join "`n"); evidence = [ordered]@{ path = (Get-MeganRelativePath $target); count = @($items).Count } }
    }
    "search_files" { return Invoke-MeganSearchFiles $Cfg }
    "read_text_file" {
      $target = Resolve-MeganUserPath ([string]$Cfg.relative_path)
      Assert-MeganTextFileIsSafe $target
      if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "The requested file does not exist." }
      $item = Get-Item -LiteralPath $target
      if ($item.Length -gt 262144) { throw "Megan can read text files up to 256 KB per task." }
      $text = [IO.File]::ReadAllText($target)
      return [ordered]@{
        status = "completed"
        output = $text.Substring(0, [Math]::Min($text.Length, 20000))
        evidence = [ordered]@{ path = (Get-MeganRelativePath $target); bytes = $item.Length }
      }
    }
    "write_text_file" {
      $target = Resolve-MeganUserPath ([string]$Cfg.relative_path)
      Assert-MeganTextFileIsSafe $target
      $content = [string]$Cfg.content
      if ($content.Length -gt 65536) { throw "Text content is limited to 64 KB per task." }
      $parent = [IO.Path]::GetDirectoryName($target)
      if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
      }
      if ((Test-Path -LiteralPath $target) -and -not [bool]$Cfg.overwrite -and -not [bool]$Cfg.append) {
        throw "The destination already exists. Set overwrite=true only when you intend to replace it."
      }
      $encoding = New-Object System.Text.UTF8Encoding($false)
      if ([bool]$Cfg.append -and (Test-Path -LiteralPath $target)) {
        [IO.File]::AppendAllText($target, $content, $encoding)
      } else {
        [IO.File]::WriteAllText($target, $content, $encoding)
      }
      # Re-read the saved file from disk to verify persistence rather than assuming write success.
      $verifiedItem = Get-Item -LiteralPath $target -ErrorAction Stop
      $verifiedContent = [IO.File]::ReadAllText($target, $encoding)
      $verifiedRelative = Get-MeganRelativePath $target
      return [ordered]@{
        status = "completed"
        output = "Saved and verified " + $verifiedRelative + " (" + $verifiedContent.Length + " characters, " + $verifiedItem.Length + " bytes)"
        evidence = [ordered]@{
          path = $verifiedRelative
          exists = $true
          bytes = $verifiedItem.Length
          characters = $verifiedContent.Length
          verified = $true
        }
      }
    }
    "verify_download" {
      $relative = if ($Cfg.relative_path) { [string]$Cfg.relative_path } else { "Downloads" }
      $folder = Resolve-MeganUserPath $relative
      if (-not (Test-Path -LiteralPath $folder -PathType Container)) { throw "The download folder does not exist." }
      $pattern = if ($Cfg.filename_pattern) { [string]$Cfg.filename_pattern } else { "*" }
      if ($pattern.Contains("..")) { throw "The filename pattern cannot contain parent-directory segments." }
      $maxAgeMinutes = if ($Cfg.max_age_minutes) { [Math]::Max(1, [Math]::Min(10080, [int]$Cfg.max_age_minutes)) } else { 1440 }
      $cutoff = (Get-Date).AddMinutes(-$maxAgeMinutes)
      $matches = @(Get-ChildItem -LiteralPath $folder -File -Filter $pattern -ErrorAction Stop |
        Where-Object { $_.Length -gt 0 -and $_.LastWriteTime -ge $cutoff } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 10)
      if ($matches.Count -eq 0) {
        throw "No matching non-empty downloaded file was found in $relative within the last $maxAgeMinutes minute(s)."
      }
      $latest = $matches[0]
      $relPath = Get-MeganRelativePath $latest.FullName
      return [ordered]@{
        status = "completed"
        output = ("Verified downloaded file: " + $relPath + " (" + $latest.Length + " bytes, modified " + $latest.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss") + ")")
        evidence = [ordered]@{
          download = [ordered]@{
            exists = $true
            path = $relPath
            bytes = $latest.Length
            modified_at = $latest.LastWriteTimeUtc.ToString("o")
            match_count = $matches.Count
          }
        }
      }
    }
    "create_folder" {
      $target = Resolve-MeganUserPath ([string]$Cfg.relative_path)
      if (Test-Path -LiteralPath $target) { throw "The folder or file already exists." }
      New-Item -ItemType Directory -Path $target -ErrorAction Stop | Out-Null
      return [ordered]@{ status = "completed"; output = "Created folder " + (Get-MeganRelativePath $target) }
    }
    "copy_user_file" {
      $source = Resolve-MeganUserPath ([string]$Cfg.source_relative_path)
      $destination = Resolve-MeganUserPath ([string]$Cfg.destination_relative_path)
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "The source file does not exist." }
      if ((Test-Path -LiteralPath $destination) -and -not [bool]$Cfg.overwrite) { throw "The destination already exists; set overwrite=true only when intended." }
      $parent = [IO.Path]::GetDirectoryName($destination)
      if (-not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
      Copy-Item -LiteralPath $source -Destination $destination -Force:$([bool]$Cfg.overwrite) -ErrorAction Stop
      $copiedItem = Get-Item -LiteralPath $destination -ErrorAction Stop
      $copiedRel = Get-MeganRelativePath $destination
      return [ordered]@{
        status = "completed"
        output = ("Copied file to " + $copiedRel + " (" + $copiedItem.Length + " bytes)")
        evidence = [ordered]@{ path = $copiedRel; exists = $true; bytes = $copiedItem.Length; verified = $true }
      }
    }
    "move_user_file" {
      $source = Resolve-MeganUserPath ([string]$Cfg.source_relative_path)
      $destination = Resolve-MeganUserPath ([string]$Cfg.destination_relative_path)
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "The source file does not exist." }
      if ((Test-Path -LiteralPath $destination) -and -not [bool]$Cfg.overwrite) { throw "The destination already exists; set overwrite=true only when intended." }
      $parent = [IO.Path]::GetDirectoryName($destination)
      if (-not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
      Move-Item -LiteralPath $source -Destination $destination -Force:$([bool]$Cfg.overwrite) -ErrorAction Stop
      $movedItem = Get-Item -LiteralPath $destination -ErrorAction Stop
      $movedRel = Get-MeganRelativePath $destination
      return [ordered]@{
        status = "completed"
        output = ("Moved file to " + $movedRel + " (" + $movedItem.Length + " bytes)")
        evidence = [ordered]@{ path = $movedRel; exists = $true; bytes = $movedItem.Length; source_removed = (-not (Test-Path -LiteralPath $source)); verified = $true }
      }
    }
    "organize_folder" { return Invoke-MeganOrganizeFolder $Cfg }
    "delete_file" {
      $target = Resolve-MeganUserPath ([string]$Cfg.relative_path)
      if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "The requested file does not exist." }
      Add-Type -AssemblyName Microsoft.VisualBasic
      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
        $target,
        [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
        [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
      return [ordered]@{ status = "completed"; output = "Moved to the Recycle Bin: " + (Get-MeganRelativePath $target) }
    }
    "open_app" {
      # Resolve the exact Start-menu display name first so a friendly name such as
      # "Spotify" launches the installed app instead of failing at Start-Process.
      $app = ([string]$Cfg.application).Trim()
      if ([string]::IsNullOrWhiteSpace($app) -or $app.Length -gt 120) { throw "Enter an installed Windows application name." }
      $legacyApplications = @{
        notepad = "notepad.exe"; calculator = "calc.exe"; file_explorer = "explorer.exe"
        edge = "msedge.exe"; chrome = "chrome.exe"; vscode = "code.exe"
      }
      $catalogueMatches = @(Get-StartApps | Where-Object { $_.Name.Equals($app, [StringComparison]::OrdinalIgnoreCase) })
      if ($catalogueMatches.Count -gt 1) { throw "More than one installed app has that exact name. Use a more specific name from application discovery." }
      if ($catalogueMatches.Count -eq 1 -and -not [string]::IsNullOrWhiteSpace([string]$catalogueMatches[0].AppID)) {
        Start-Process -FilePath (Join-Path $env:WINDIR "explorer.exe") -ArgumentList @("shell:AppsFolder\" + [string]$catalogueMatches[0].AppID) -ErrorAction Stop
        # A Start-menu launch does not tell us the process name, so wait for a new window
        # whose title matches the application display name.
        $observed = $null
        for ($attempt = 0; $attempt -lt 10; $attempt++) {
          Start-Sleep -Milliseconds 700
          $observed = Get-MeganWindows | Where-Object { $_.title -like ("*" + $catalogueMatches[0].Name + "*") } | Select-Object -First 1
          if ($observed) { break }
        }
        $probe = [ordered]@{
          process_running = ($null -ne $observed)
          process_name = $catalogueMatches[0].Name
          process_id = $(if ($observed) { $observed.process_id } else { $null })
          window_title = $(if ($observed) { $observed.title } else { $null })
        }
        $outputText = "Launch requested for installed application: " + $catalogueMatches[0].Name + "."
        if ($observed) { $outputText = $outputText + " Confirmed its window opened." }
        else { $outputText = $outputText + " No window was observed yet, so the launch is unconfirmed." }
        return [ordered]@{
          status = "completed"
          output = $outputText
          evidence = [ordered]@{ application = $catalogueMatches[0].Name; app_id = [string]$catalogueMatches[0].AppID; launch = $probe }
        }
      }
      $legacyKey = $app.ToLowerInvariant().Replace(" ", "_")
      if ($legacyApplications.ContainsKey($legacyKey)) {
        Start-Process -FilePath $legacyApplications[$legacyKey] -ErrorAction Stop
        $probe = Get-MeganLaunchProbe $legacyApplications[$legacyKey]
        return [ordered]@{
          status = "completed"
          output = "Launch requested for approved application: " + $app + "."
          evidence = [ordered]@{ application = $app; launch = $probe }
        }
      }
      throw "Application was not found in the Windows Start-app catalogue. Run discover_applications and use an exact installed app name."
    }
    "launch_app" {
      $application = [string]$Cfg.application
      if ($application -match '^https://') {
        # A playback surface can be a web player (for example YouTube Music). Only HTTPS
        # is accepted, and the URL is passed as an argument rather than through a shell.
        Start-Process -FilePath $application -ErrorAction Stop
        Start-Sleep -Milliseconds 1500
        return [ordered]@{
          status = "completed"
          output = "Opened the web player in the default browser."
          evidence = [ordered]@{ url = $application; launch = [ordered]@{ process_running = $true; process_name = "browser" } }
        }
      }
      if ($application -notmatch '^[A-Za-z0-9 ._+-]+$') { throw "The application name contains unsupported characters." }
      $argumentsText = [string]$Cfg.arguments_text
      $launchedViaStore = $false
      try {
        if ($argumentsText) {
          Start-Process -FilePath $application -ArgumentList $argumentsText -ErrorAction Stop
        } else {
          Start-Process -FilePath $application -ErrorAction Stop
        }
      } catch {
        # Microsoft Store apps (e.g., Spotify) often have no PATH .exe and must launch via shell:AppsFolder.
        $friendly = ($application -replace '\.exe$', '').Trim()
        $storeMatch = @(Get-StartApps | Where-Object { $_.Name -like ("*" + $friendly + "*") -and -not [string]::IsNullOrWhiteSpace([string]$_.AppID) } | Select-Object -First 1)
        if ($storeMatch.Count -eq 1) {
          Start-Process -FilePath (Join-Path $env:WINDIR "explorer.exe") -ArgumentList @("shell:AppsFolder\" + [string]$storeMatch[0].AppID) -ErrorAction Stop
          $launchedViaStore = $true
        } else {
          throw
        }
      }
      Start-Sleep -Milliseconds 700
      $probe = Get-MeganLaunchProbe $application
      if (-not $probe.process_running -and $launchedViaStore) {
        $friendly = ($application -replace '\.exe$', '').Trim()
        $observed = Get-MeganWindows | Where-Object { $_.title -like ("*" + $friendly + "*") } | Select-Object -First 1
        if ($observed) {
          $probe = [ordered]@{ process_running = $true; process_name = $friendly; process_id = $observed.process_id; window_title = $observed.title }
        }
      }
      $outputText = "Launched $application"
      if ($probe.process_running) {
        $outputText = "Launched $application and confirmed the process is running"
        if ($probe.window_title) { $outputText = $outputText + " (" + $probe.window_title + ")" }
      } else {
        $outputText = "Start-Process accepted $application, but no running process was observed yet"
      }
      return [ordered]@{ status = "completed"; output = $outputText; evidence = [ordered]@{ launch = $probe } }
    }
    "close_app" {
      $processName = ([string]$Cfg.process_name) -replace '\.exe$', ''
      $processes = Get-Process -Name $processName -ErrorAction SilentlyContinue
      if (-not $processes) { throw "No running process named $processName was found." }
      $processes | ForEach-Object { $_.CloseMainWindow() | Out-Null }
      Start-Sleep -Milliseconds 600
      $remaining = Get-Process -Name $processName -ErrorAction SilentlyContinue
      return [ordered]@{ status = "completed"; output = "Requested a graceful close of $processName. Remaining windows: " + @($remaining).Count }
    }
    "list_windows" {
      $windows = Get-MeganWindows | Select-Object -First 60
      $lines = $windows | ForEach-Object { $_.title + "  [pid " + $_.process_id + "]" }
      return [ordered]@{ status = "completed"; output = ($lines -join "`n"); evidence = [ordered]@{ count = @($windows).Count } }
    }
    "focus_window" {
      if (-not (Focus-MeganWindow ([string]$Cfg.title))) { throw "No visible window matched that title." }
      return [ordered]@{ status = "completed"; output = "Focused the window matching '" + $Cfg.title + "'." }
    }
    "open_url" {
      $uri = $null
      if (-not [Uri]::TryCreate([string]$Cfg.url, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne "https" -or $uri.UserInfo) {
        throw "Only public HTTPS URLs can be opened."
      }
      Start-Process -FilePath $uri.AbsoluteUri -ErrorAction Stop
      return [ordered]@{ status = "completed"; output = "Opened the HTTPS page in the default browser." }
    }
    "browser_search" {
      $query = [System.Uri]::EscapeDataString([string]$Cfg.query)
      $browser = [string]$Cfg.browser
      $engine = ([string]$Cfg.engine).ToLowerInvariant()
      $url = switch ($engine) {
        "duckduckgo" { "https://duckduckgo.com/?q=" + $query }
        "bing" { "https://www.bing.com/search?q=" + $query }
        default { "https://www.google.com/search?q=" + $query }
      }
      $exe = $null
      if ($browser -eq "edge") { $exe = "msedge.exe" } elseif ($browser -eq "chrome") { $exe = "chrome.exe" }
      if ($exe) {
        try { Start-Process -FilePath $exe -ArgumentList @($url) -ErrorAction Stop }
        catch { Start-Process -FilePath $url -ErrorAction Stop }
      } else {
        Start-Process -FilePath $url -ErrorAction Stop
      }
      Start-Sleep -Milliseconds 1200
      return [ordered]@{ status = "completed"; output = "Opened a search for '" + $Cfg.query + "' in the browser." }
    }
    "browser_automate" {
      $targetUrl = [string]$Cfg.url
      if (-not [string]::IsNullOrWhiteSpace($targetUrl)) {
        $uri = $null
        if (-not [Uri]::TryCreate($targetUrl, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne "https" -or $uri.UserInfo) {
          throw "Only public HTTPS URLs can be automated."
        }
      }
      $browserAction = ([string]$Cfg.action).ToLowerInvariant()
      $cdpPort = if ($Cfg.cdp_port) { [int]$Cfg.cdp_port } else { 9222 }
      # Try structured Chromium DevTools Protocol (CDP) or Playwright when a structured DOM action is requested.
      if ($browserAction -in @("navigate", "read_dom", "fill_selector", "click_selector")) {
        $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
        if ($nodeCmd) {
          $cdpPayload = @{
            action = $browserAction
            url = $targetUrl
            selector = [string]$Cfg.selector
            value = [string]$Cfg.value
            cdpPort = $cdpPort
          } | ConvertTo-Json -Compress
          $env:MEGAN_BROWSER_TASK = $cdpPayload
          try {
            $script = @'
const payload = JSON.parse(process.env.MEGAN_BROWSER_TASK || "{}");
async function run() {
  const res = await fetch("http://127.0.0.1:" + (payload.cdpPort || 9222) + "/json/list");
  if (!res.ok) throw new Error("CDP_UNAVAILABLE");
  const pages = await res.json();
  const page = pages.find(p => p.type === "page" && p.webSocketDebuggerUrl) || pages[0];
  if (!page || !page.webSocketDebuggerUrl) throw new Error("CDP_NO_PAGE");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; setTimeout(() => err(new Error("CDP_TIMEOUT")), 5000); });
  let seq = 0;
  const send = (method, params = {}) => new Promise((ok, err) => {
    const id = ++seq;
    const onMsg = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id === id) { ws.removeEventListener("message", onMsg); msg.error ? err(new Error(msg.error.message)) : ok(msg.result); }
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send("Runtime.enable");
  if (payload.url) {
    await send("Page.enable");
    await send("Page.navigate", { url: payload.url });
    await new Promise(r => setTimeout(r, 1800));
  }
  let detail = {};
  if (payload.action === "read_dom" || payload.action === "navigate") {
    const r = await send("Runtime.evaluate", { expression: "JSON.stringify({ url: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 6000) })", returnByValue: true });
    detail = JSON.parse(r?.result?.value || "{}");
  } else if (payload.action === "click_selector") {
    const expr = "(() => { const el = document.querySelector(" + JSON.stringify(payload.selector) + "); if (!el) return 'NOT_FOUND'; el.click(); return 'CLICKED'; })()";
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
    if (r?.result?.value !== "CLICKED") throw new Error("Selector not found in page DOM.");
    detail = { clicked: payload.selector };
  } else if (payload.action === "fill_selector") {
    const expr = "(() => { const el = document.querySelector(" + JSON.stringify(payload.selector) + "); if (!el) return 'NOT_FOUND'; el.focus(); el.value = " + JSON.stringify(payload.value || "") + "; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return 'FILLED'; })()";
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
    if (r?.result?.value !== "FILLED") throw new Error("Selector not found in page DOM.");
    detail = { filled: payload.selector };
  }
  ws.close();
  console.log(JSON.stringify({ ok: true, detail }));
}
run().catch(e => { console.error(e.message); process.exit(2); });
'@
            $cdpOut = & $nodeCmd.Source -e $script 2>$null | Out-String
            if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($cdpOut)) {
              $parsed = $cdpOut | ConvertFrom-Json
              $domSummary = "Browser DOM automation (" + $browserAction + ") completed." + $(if ($parsed.detail.title) { " Page: " + $parsed.detail.title } else { "" })
              if ($parsed.detail.text) {
                $domText = [string]$parsed.detail.text
                $domSummary = $domSummary + "`n" + $domText.Substring(0, [Math]::Min(4000, $domText.Length))
              }
              return [ordered]@{
                status = "completed"
                output = $domSummary
                evidence = [ordered]@{ browser_dom = $parsed.detail }
              }
            }
          } finally {
            Remove-Item Env:MEGAN_BROWSER_TASK -ErrorAction SilentlyContinue
          }
        }
        if ($browserAction -eq "read_dom" -or $browserAction -eq "click_selector" -or $browserAction -eq "fill_selector") {
          throw "Structured DOM automation requires an active browser DevTools session on 127.0.0.1:$cdpPort (launch Edge/Chrome with --remote-debugging-port=$cdpPort)."
        }
      }
      if (-not [string]::IsNullOrWhiteSpace($targetUrl)) {
        Start-Process -FilePath $targetUrl -ErrorAction Stop
        Start-Sleep -Milliseconds 1200
      }
      if ($Cfg.title) {
        if (-not (Focus-MeganWindow ([string]$Cfg.title))) { throw "The requested browser window was not found." }
      }
      if ($Cfg.wait_ms) { Start-Sleep -Milliseconds ([Math]::Max(0, [Math]::Min(30000, [int]$Cfg.wait_ms))) }
      if (-not [string]::IsNullOrWhiteSpace([string]$Cfg.keys)) {
        Send-MeganText ([string]$Cfg.keys)
      }
      return [ordered]@{ status = "completed"; output = "Completed browser automation step." }
    }
    "keyboard_input" {
      if ($Cfg.title) {
        if (-not (Focus-MeganWindow ([string]$Cfg.title))) { throw "The requested window was not found." }
      }
      Add-Type -AssemblyName System.Windows.Forms
      Start-Sleep -Milliseconds 250
      [System.Windows.Forms.SendKeys]::SendWait([string]$Cfg.text)
      if ($Cfg.submit) { Invoke-MeganKey $VK.ENTER }
      $submitted = "not submitted"
      if ($Cfg.submit) { $submitted = "submitted" }
      return [ordered]@{ status = "completed"; output = "Typed into the active window (" + $submitted + ")." }
    }
    "mouse_click" {
      if ($Cfg.title) {
        if (-not (Focus-MeganWindow ([string]$Cfg.title))) { throw "The requested window was not found." }
        return [ordered]@{ status = "completed"; output = "Focused the requested window. No coordinates were supplied, so nothing was clicked." }
      }
      $x = if ($Cfg.x) { [int]$Cfg.x } else { 0 }
      $y = if ($Cfg.y) { [int]$Cfg.y } else { 0 }
      [void][Megan.Native]::SetCursorPos($x, $y)
      Start-Sleep -Milliseconds 120
      $flags = switch ([string]$Cfg.button) { "right" { 0x0008, 0x0010 } "middle" { 0x0020, 0x0040 } default { 0x0002, 0x0004 } }
      [Megan.Native]::mouse_event($flags[0], 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 60
      [Megan.Native]::mouse_event($flags[1], 0, 0, 0, [UIntPtr]::Zero)
      return [ordered]@{ status = "completed"; output = "Clicked at ($x, $y)." }
    }
    "discover_applications" {
      # Installed Start-menu applications, used to resolve an exact launch name.
      $query = [string]$Cfg.query
      $matches = @(Get-StartApps | Where-Object {
        [string]::IsNullOrWhiteSpace($query) -or $_.Name.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
      } | Sort-Object Name | Select-Object -First 80 Name, AppID)
      $lines = @($matches | ForEach-Object { $_.Name + "  [" + $_.AppID + "]" })
      return [ordered]@{
        status = "completed"
        output = ("Found " + $matches.Count + " installed application(s).`n" + ($lines -join "`n"))
        evidence = [ordered]@{ matches = $matches.Count; sample = @($matches | Select-Object -First 15) }
      }
    }
    "type_text_in_window" {
      $expectedTitle = ([string]$Cfg.expected_title).Trim()
      $textToType = [string]$Cfg.text
      if ([string]::IsNullOrWhiteSpace($expectedTitle) -or $expectedTitle.Length -gt 200) { throw "The expected visible window title is required." }
      if ([string]::IsNullOrWhiteSpace($textToType) -or $textToType.Length -gt 6000 -or $textToType -match '[\x00-\x08\x0B\x0C\x0E-\x1F]') { throw "Typing text must contain 1 to 6000 printable characters." }
      $processId = $null
      if ($null -ne $Cfg.process_id -and -not [string]::IsNullOrWhiteSpace([string]$Cfg.process_id)) {
        $parsedProcessId = 0
        if (-not [int]::TryParse([string]$Cfg.process_id, [ref]$parsedProcessId) -or $parsedProcessId -le 0) { throw "The supplied process ID must be a positive integer." }
        $processId = $parsedProcessId
      }
      $matchingWindows = @()
      for ($winAttempt = 0; $winAttempt -lt 8; $winAttempt++) {
        $matchingWindows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
          $_.MainWindowHandle -ne [IntPtr]::Zero -and
          -not [string]::IsNullOrWhiteSpace([string]$_.MainWindowTitle) -and
          $_.MainWindowTitle.IndexOf($expectedTitle, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
          ($null -eq $processId -or $_.Id -eq $processId)
        })
        if ($matchingWindows.Count -gt 0) { break }
        Start-Sleep -Milliseconds 400
      }
      if ($matchingWindows.Count -eq 0) { throw "No visible window matched the expected title and process ID. Refresh list_windows and retry." }
      if ($matchingWindows.Count -gt 1) { throw "More than one visible window matches that title. Supply the process_id shown by list_windows." }
      $targetProcess = $matchingWindows[0]
      $targetProcess.Refresh()
      $windowTitle = [string]$targetProcess.MainWindowTitle
      $windowHandle = $targetProcess.MainWindowHandle
      $processId = $targetProcess.Id
      if ($windowHandle -eq [IntPtr]::Zero -or [string]::IsNullOrWhiteSpace($windowTitle) -or $windowTitle.IndexOf($expectedTitle, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw "The requested process no longer has a visible window matching the expected title. Refresh list_windows and retry."
      }
      if (-not ("MeganDesktopNative" -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MeganDesktopNative {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
      }
      [void][MeganDesktopNative]::SetForegroundWindow($windowHandle)
      $focused = $false
      for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 50
        if ([MeganDesktopNative]::GetForegroundWindow() -eq $windowHandle) { $focused = $true; break }
      }
      if (-not $focused) { throw "Windows did not grant focus to the requested app. No keystrokes were sent." }
      Add-Type -AssemblyName System.Windows.Forms
      if (-not [string]::IsNullOrWhiteSpace([string]$Cfg.shortcut_before)) {
        $allowedShortcuts = @("^k", "^l", "^f", "^a", "^n", "^s", "^t")
        $shortcut = [string]$Cfg.shortcut_before
        if ($allowedShortcuts -notcontains $shortcut) { throw "Unsupported shortcut_before key sequence." }
        [System.Windows.Forms.SendKeys]::SendWait($shortcut)
        Start-Sleep -Milliseconds 250
      }
      $sendKeys = New-Object System.Text.StringBuilder
      foreach ($character in $textToType.ToCharArray()) {
        switch ([string]$character) {
          "`r" { }
          "`n" { [void]$sendKeys.Append("{ENTER}") }
          "`t" { [void]$sendKeys.Append("{TAB}") }
          "+" { [void]$sendKeys.Append("{+}") }
          "^" { [void]$sendKeys.Append("{^}") }
          "%" { [void]$sendKeys.Append("{%}") }
          "~" { [void]$sendKeys.Append("{~}") }
          "(" { [void]$sendKeys.Append("{(}") }
          ")" { [void]$sendKeys.Append("{)}") }
          "{" { [void]$sendKeys.Append("{{}") }
          "}" { [void]$sendKeys.Append("{}}") }
          default { [void]$sendKeys.Append([string]$character) }
        }
      }
      [System.Windows.Forms.SendKeys]::SendWait($sendKeys.ToString())
      if ([bool]$Cfg.submit) {
        Start-Sleep -Milliseconds 150
        [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
      }
      return [ordered]@{
        status = "completed"
        output = ("Typed " + $textToType.Length + " character(s) into the verified window for process " + $processId + ".")
        evidence = [ordered]@{ process_id = $processId; window_title = $windowTitle; characters = $textToType.Length; submitted = [bool]$Cfg.submit }
      }
    }
    "list_displays" { return Invoke-MeganListDisplays }
    "move_window" { return Invoke-MeganMoveWindow $Cfg }
    "ui_automation" { return Invoke-MeganUIAutomation $Cfg }
    "media_control" { return Invoke-MeganMediaControl $Cfg }
    "screenshot" { return Invoke-MeganScreenshot $Cfg }
    "clipboard_read" {
      Add-Type -AssemblyName System.Windows.Forms
      $limit = if ($Cfg.max_characters) { [Math]::Max(1, [Math]::Min(4000, [int]$Cfg.max_characters)) } else { 2000 }
      if (-not [System.Windows.Forms.Clipboard]::ContainsText()) { throw "The clipboard does not contain text." }
      $text = [System.Windows.Forms.Clipboard]::GetText()
      return [ordered]@{ status = "completed"; output = $text.Substring(0, [Math]::Min($text.Length, $limit)) }
    }
    "clipboard_write" {
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.Clipboard]::SetText([string]$Cfg.text)
      return [ordered]@{ status = "completed"; output = "Copied " + ([string]$Cfg.text).Length + " characters to the clipboard." }
    }
    "install_application" { return Invoke-MeganInstallApplication $Cfg }
    "change_setting" { return Invoke-MeganChangeSetting $Cfg }
    default { throw "Action is not allow-listed on this device." }
  }
}

# Hard allow-list mirror of the Worker catalogue. A job is only dispatched when its
# action appears here, so a compromised control plane cannot smuggle a new verb onto
# the device without a matching agent update.
$AllowedActions = @(
  "get_system_info", "get_disk_usage", "get_processes", "get_device_health",
  "list_user_files", "search_files", "read_text_file", "write_text_file", "verify_download",
  "create_folder", "copy_user_file", "move_user_file", "organize_folder", "delete_file",
  "launch_app", "open_app", "close_app", "list_windows", "focus_window", "list_displays", "move_window",
  "ui_automation", "open_url", "browser_search", "browser_automate",
  "keyboard_input", "type_text_in_window", "mouse_click", "media_control",
  "screenshot", "clipboard_read", "clipboard_write", "discover_applications",
  "install_application", "change_setting"
)

function Invoke-MeganPlan($Job) {
  $steps = @()
  if ($Job.plan -and @($Job.plan).Count -gt 0) {
    $steps = @($Job.plan)
  } elseif ($Job.arguments -and $Job.arguments.steps) {
    $steps = @($Job.arguments.steps)
  } else {
    $steps = @([ordered]@{ action = $Job.action; arguments = $Job.arguments })
  }
  if ($steps.Count -eq 0) { $steps = @([ordered]@{ action = $Job.action; arguments = $Job.arguments }) }

  $reports = New-Object System.Collections.ArrayList
  $index = 0
  $failure = $null
  $cancelled = $false
  $lastArtifacts = @()
  $mergedEvidence = @{}
  foreach ($step in $steps) {
    $action = [string]$step.action
    $actionArgs = if ($step.arguments) { $step.arguments } else { @{} }
    if ($AllowedActions -notcontains $action) {
      $failure = "Action is not allow-listed on this device."
      [void]$reports.Add([ordered]@{ action = $action; status = "failed"; error = $failure })
      break
    }
    try {
      $progResp = Invoke-MeganApi ("/api/agent/jobs/" + $Job.id + "/progress") "POST" @{
        step_index = $index; action = $action; status = "running"
      }
      if ($progResp -and $progResp.cancelled -eq $true) {
        $cancelled = $true
        [void]$reports.Add([ordered]@{ action = $action; status = "cancelled"; error = "Task was cancelled." })
        break
      }
    } catch {
      $errMsg = [string]$_.Exception.Message
      if ($errMsg -match 'cancelled|409') {
        $cancelled = $true
        [void]$reports.Add([ordered]@{ action = $action; status = "cancelled"; error = "Task was cancelled." })
        break
      }
      Write-MeganLog "Progress reporting failed for step $index : $errMsg" "DEBUG"
    }

    try {
      $result = Invoke-MeganAction $action $actionArgs
      $outputText = if ($result.output) { [string]$result.output } else { "" }
      if ($result.artifacts) { $lastArtifacts = @($result.artifacts) }
      [void]$reports.Add([ordered]@{ action = $action; status = "completed"; output = $outputText })
      $evidence = @{ step_index = $index }
      if ($result.evidence) { $evidence = $result.evidence }
      foreach ($key in $evidence.Keys) { $mergedEvidence[$key] = $evidence[$key] }
      try {
        Invoke-MeganApi ("/api/agent/jobs/" + $Job.id + "/progress") "POST" @{
          step_index = $index; action = $action; status = "completed";
          result = $outputText.Substring(0, [Math]::Min(8000, $outputText.Length)); evidence = $evidence
        } | Out-Null
      } catch { Write-MeganLog "Completion report failed for step $index" "DEBUG" }
    } catch {
      $message = $_.Exception.Message
      $failure = $message
      [void]$reports.Add([ordered]@{ action = $action; status = "failed"; error = $message })
      try {
        Invoke-MeganApi ("/api/agent/jobs/" + $Job.id + "/progress") "POST" @{
          step_index = $index; action = $action; status = "failed"; error = $message
        } | Out-Null
      } catch { }
      break
    }
    $index++
  }

  $summary = ($reports | ForEach-Object {
    $marker = if ($_.status -eq "completed") { "OK " } else { "ERR " }
    $marker + $_.action + ": " + ($(if ($_.output) { $_.output } else { $_.error })).Split("`n")[0]
  }) -join "`n"

  $finalStatus = "completed"
  if ($cancelled) { $finalStatus = "cancelled" }
  elseif ($failure) { $finalStatus = "failed" }
  $payload = @{
    status = $finalStatus
    result = $summary.Substring(0, [Math]::Min(28000, $summary.Length))
    step_index = [Math]::Max(0, $index)
  }
  if ($failure) { $payload.error = $failure }
  if ($lastArtifacts.Count -gt 0) { $payload.artifacts = $lastArtifacts }
  # Evidence for the control plane's outcome check (playback state, window titles,
  # written byte counts). Secrets are never placed here.
  $payload.evidence = $mergedEvidence
  return $payload
}

# === Main loop ==============================================================
Write-MeganLog "Megan desktop agent $AgentVersion starting (poll ${PollSeconds}s)."
Write-Host "Megan device agent $AgentVersion connected to $BaseUrl."
Write-Host "This agent only performs Megan-approved actions. Press Ctrl+C to stop."

while ($true) {
  try {
    $caps = Get-MeganCapabilities
    Invoke-MeganApi "/api/agent/heartbeat" "POST" @{
      agent_version = $AgentVersion
      permission_scopes = $caps.permission_scopes
      capabilities = $caps.capabilities
      device_name = $DeviceName
      os_version = $caps.os_version
    } | Out-Null
    $script:ConsecutiveFailures = 0

    $response = Invoke-MeganApi "/api/agent/jobs"
    foreach ($job in @($response.data)) {
      if ($null -eq $job) { continue }
      Write-MeganLog "Dispatching job $($job.id) action $($job.action)"
      try {
        $payload = Invoke-MeganPlan $job
        Invoke-MeganApi ("/api/agent/jobs/" + $job.id + "/result") "POST" $payload | Out-Null
        Write-MeganLog "Job $($job.id) finished: $($payload.status)"
      } catch {
        Write-MeganLog "Job $($job.id) crashed: $($_.Exception.Message)" "ERROR"
        try {
          Invoke-MeganApi ("/api/agent/jobs/" + $job.id + "/result") "POST" @{
            status = "failed"; error = $_.Exception.Message
          } | Out-Null
        } catch { }
      }
    }
  } catch {
    $script:ConsecutiveFailures++
    $delay = [Math]::Min(60, [Math]::Pow(2, [Math]::Min(5, $script:ConsecutiveFailures))) * 2
    Write-MeganLog ("Connection issue ($($script:ConsecutiveFailures)): " + $_.Exception.Message) "WARN"
    Write-Warning ("Megan connection issue: " + $_.Exception.Message)
    Start-Sleep -Seconds $delay
    continue
  }
  Start-Sleep -Seconds ([Math]::Max(2, $PollSeconds))
}
