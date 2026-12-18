# Megan Talk — global Windows shortcut for Megan's existing voice interface.
# Inspired by the MIT-licensed Atticus Windows hotkey workflow.
# This helper does not record audio, store transcripts, or execute commands.
# Ctrl+Alt+Space focuses Megan and forwards a private in-app Ctrl+Shift+Space toggle.

$ErrorActionPreference = "Stop"
$WorkspaceUrl = "https://megan.melyqratech.site/app"
$LogDir = Join-Path $env:LOCALAPPDATA "MeganAgent"
$LogFile = Join-Path $LogDir "talk-shortcut.log"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-TalkLog([string]$Message, [string]$Level = "INFO") {
  try {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format "yyyy-MM-ddTHH:mm:ss"), $Level, $Message
    [IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine)
    $item = Get-Item -LiteralPath $LogFile -ErrorAction SilentlyContinue
    if ($item -and $item.Length -gt 262144) {
      Move-Item -LiteralPath $LogFile -Destination ($LogFile + ".1") -Force
    }
  } catch { }
}

if (-not ("MeganTalkNative" -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MeganTalkNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG {
    public IntPtr hwnd;
    public uint message;
    public UIntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public POINT pt;
  }
  [DllImport("user32.dll", SetLastError=true)] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint virtualKey);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  [DllImport("user32.dll", SetLastError=true)] public static extern int GetMessage(out MSG message, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extraInfo);
}
'@
}

function Send-MeganToggle {
  $windows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessName -match '^(chrome|msedge|brave|firefox|opera|vivaldi)$' -and
    $_.MainWindowHandle -ne [IntPtr]::Zero -and
    -not [string]::IsNullOrWhiteSpace([string]$_.MainWindowTitle) -and
    $_.MainWindowTitle.IndexOf("Megan", [StringComparison]::OrdinalIgnoreCase) -ge 0
  })
  if ($windows.Count -eq 0) {
    Start-Process -FilePath $WorkspaceUrl -ErrorAction Stop
    Write-TalkLog "Opened Megan because no Megan browser window was already open."
    return
  }
  if ($windows.Count -gt 1) {
    $foreground = [MeganTalkNative]::GetForegroundWindow()
    $target = $windows | Where-Object { [IntPtr]$_.MainWindowHandle -eq $foreground } | Select-Object -First 1
    if (-not $target) {
      Write-TalkLog "Shortcut ignored because more than one Megan window is open and none is foreground." "WARN"
      return
    }
  } else {
    $target = $windows[0]
  }

  $target.Refresh()
  $handle = [IntPtr]$target.MainWindowHandle
  if ($handle -eq [IntPtr]::Zero -or $target.MainWindowTitle.IndexOf("Megan", [StringComparison]::OrdinalIgnoreCase) -lt 0) {
    Write-TalkLog "Shortcut ignored because the selected window no longer identifies as Megan." "WARN"
    return
  }
  [void][MeganTalkNative]::ShowWindow($handle, 9)
  if (-not [MeganTalkNative]::SetForegroundWindow($handle)) {
    Write-TalkLog "Windows did not allow Megan to take foreground focus." "WARN"
    return
  }
  Start-Sleep -Milliseconds 180

  # The registered Ctrl+Alt+Space combination is consumed by Windows.
  # Forward Ctrl+Shift+Space, which Megan's authenticated app handles internally.
  [MeganTalkNative]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero) # Ctrl down
  [MeganTalkNative]::keybd_event(0x10, 0, 0, [UIntPtr]::Zero) # Shift down
  [MeganTalkNative]::keybd_event(0x20, 0, 0, [UIntPtr]::Zero) # Space down
  Start-Sleep -Milliseconds 35
  [MeganTalkNative]::keybd_event(0x20, 0, 2, [UIntPtr]::Zero) # Space up
  [MeganTalkNative]::keybd_event(0x10, 0, 2, [UIntPtr]::Zero) # Shift up
  [MeganTalkNative]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero) # Ctrl up
  Write-TalkLog "Forwarded the Talk shortcut to the selected Megan window."
}

$hotkeyId = 0x4D47
$modControl = 0x0002
$modAlt = 0x0001
$modNoRepeat = 0x4000
$virtualSpace = 0x20
if (-not [MeganTalkNative]::RegisterHotKey([IntPtr]::Zero, $hotkeyId, ($modControl -bor $modAlt -bor $modNoRepeat), $virtualSpace)) {
  $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  Write-TalkLog "Could not register Ctrl+Alt+Space (Windows error $code)." "ERROR"
  throw "Megan could not register Ctrl+Alt+Space (Windows error $code). Another application may already own this shortcut."
}

Write-TalkLog "Global Talk shortcut registered (Ctrl+Alt+Space)."
try {
  while ($true) {
    $message = New-Object MeganTalkNative+MSG
    $result = [MeganTalkNative]::GetMessage([ref]$message, [IntPtr]::Zero, 0, 0)
    if ($result -le 0) { break }
    if ($message.message -eq 0x0312 -and $message.wParam.ToUInt64() -eq [uint64]$hotkeyId) {
      try { Send-MeganToggle }
      catch { Write-TalkLog $_.Exception.Message "ERROR" }
    }
  }
} finally {
  [void][MeganTalkNative]::UnregisterHotKey([IntPtr]::Zero, $hotkeyId)
  Write-TalkLog "Global Talk shortcut stopped."
}