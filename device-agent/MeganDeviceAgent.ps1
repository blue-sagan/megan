# Megan Windows Device Agent (allow-listed actions only)
# Run from PowerShell 7 or Windows PowerShell 5.1. The enrollment token is DPAPI-protected
# for the current Windows user. This agent does NOT accept arbitrary shell/code from Megan.

param(
  [string]$BaseUrl = "https://megan.melyqratech.site",
  [string]$DeviceName = $env:COMPUTERNAME,
  [switch]$Install,
  [switch]$Uninstall
)
$ErrorActionPreference = "Stop"
$StateDir = Join-Path $env:LOCALAPPDATA "MeganAgent"
$TokenFile = Join-Path $StateDir "device-token.dpapi"
$TaskName = "Megan AI Device Agent"
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Megan device agent startup task removed. The locally protected enrollment token was retained."
  exit 0
}

function Save-MeganToken([Security.SecureString]$SecureToken) {
  $ciphertext = ConvertFrom-SecureString -SecureString $SecureToken
  if ([string]::IsNullOrWhiteSpace($ciphertext) -or -not $ciphertext.StartsWith("01000000")) {
    throw "Windows could not protect the Megan enrollment token with DPAPI."
  }
  [System.IO.File]::WriteAllText($TokenFile, $ciphertext, [System.Text.Encoding]::ASCII)
}

if (Test-Path $TokenFile) {
  $encrypted = (Get-Content -Raw $TokenFile).Trim()
  try {
    $secureToken = ConvertTo-SecureString -String $encrypted -ErrorAction Stop
  } catch {
    $backup = "$TokenFile.invalid-$(Get-Date -Format yyyyMMddHHmmss)"
    Move-Item -LiteralPath $TokenFile -Destination $backup -Force
    Write-Warning "The locally saved token could not be decrypted. Its damaged ciphertext was backed up; please paste the same unused enrollment token again."
    $secureToken = Read-Host "Paste the one-time Megan device enrollment token" -AsSecureString
    Save-MeganToken $secureToken
  }
} else {
  $secureToken = Read-Host "Paste the one-time Megan device enrollment token" -AsSecureString
  Save-MeganToken $secureToken
}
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

  $taskArguments = '-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -BaseUrl "{1}"' -f $scriptPath, $BaseUrl
  $taskAction = New-ScheduledTaskAction -Execute $powerShellExe -Argument $taskArguments
  $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
  $taskPrincipal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
  $taskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden

  Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $taskTrigger -Principal $taskPrincipal -Settings $taskSettings -Description "Megan AI outbound-only, allow-listed Windows device agent." -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName
  Write-Host "Megan device agent installed. It starts at your next sign-in and restarts automatically after unexpected exits."
  Write-Host "The task runs as your current Windows user with limited privileges."
  exit 0
}

function Invoke-MeganApi([string]$Path, [string]$Method = "GET", $Body = $null) {
  $headers = @{ Authorization = "Bearer $Token"; Accept = "application/json" }
  if ($null -ne $Body) {
    return Invoke-RestMethod -Uri ($BaseUrl.TrimEnd("/") + $Path) -Method $Method -Headers $headers -ContentType "application/json" -Body ($Body | ConvertTo-Json -Depth 8 -Compress)
  }
  return Invoke-RestMethod -Uri ($BaseUrl.TrimEnd("/") + $Path) -Method $Method -Headers $headers
}

function Get-MeganJobStatus([string]$JobId) {
  if ([string]::IsNullOrWhiteSpace($JobId)) { return "unavailable" }
  try {
    $status = Invoke-MeganApi ("/api/agent/jobs/" + [uri]::EscapeDataString($JobId) + "/status")
    return [string]$status.status
  } catch {
    # Fail closed: a running script must not continue when it cannot verify its device authorization or task state.
    return "unavailable"
  }
}

function Assert-MeganJobNotCancelled([string]$JobId) {
  if ([string]::IsNullOrWhiteSpace($JobId)) { throw "The running device task has no task ID; Megan stopped execution." }
  $status = Get-MeganJobStatus $JobId
  if ($status -eq "cancelled") { throw "Cancelled by the user from Megan Execution Center." }
  if ($status -ne "running") { throw "Megan could not verify that this task is still running (status: " + $status + "). Execution stopped safely." }
}

function Resolve-MeganUserPath([string]$RelativePath) {
  if ([string]::IsNullOrWhiteSpace($RelativePath) -or [IO.Path]::IsPathRooted($RelativePath) -or
      $RelativePath -match '(^|[\\/])\.\.([\\/]|$)' -or $RelativePath -match '[<>:"|?*]' -or $RelativePath.IndexOf([char]0) -ge 0) {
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
  $root = [IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd([char[]]@(92,47))
  return $Path.Substring($root.Length).TrimStart([char[]]@(92,47))
}

function Assert-MeganTextFileIsSafe([string]$Path) {
  if ($Path -match '(?i)(^|[\\/])(?:\.env[^\\/]*|[^\\/]*(?:secret|credential|token|id_rsa|private.?key|password)[^\\/]*)($|[\\/])') {
    throw "Megan will not read or write files that look like credential or secret stores."
  }
  $extension = [IO.Path]::GetExtension($Path).ToLowerInvariant()
  $allowed = @(".txt", ".md", ".csv", ".json", ".log", ".xml", ".yaml", ".yml", ".ini", ".ps1", ".js", ".ts", ".tsx", ".html", ".css", ".sql", ".py")
  if ($extension -notin $allowed) { throw "This file type is not in Megan's approved text-file list." }
}

function Initialize-MeganDesktopNative {
  if (-not ("MeganDesktopNative" -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MeganDesktopNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool ShowWindowAsync(IntPtr hWnd, int command);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern bool MessageBeep(uint beepType);
}
'@
  }
}

function Get-MeganTargetWindow($WindowArguments) {
  $expectedTitle = ([string]$WindowArguments.expected_title).Trim()
  if ([string]::IsNullOrWhiteSpace($expectedTitle) -or $expectedTitle.Length -gt 200) {
    throw "The expected visible window title is required."
  }
  $processId = $null
  if ($null -ne $WindowArguments.process_id -and -not [string]::IsNullOrWhiteSpace([string]$WindowArguments.process_id)) {
    $parsedProcessId = 0
    if (-not [int]::TryParse([string]$WindowArguments.process_id, [ref]$parsedProcessId) -or $parsedProcessId -le 0) {
      throw "The supplied process ID must be a positive integer."
    }
    $processId = $parsedProcessId
  }
  $matchingWindows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne [IntPtr]::Zero -and
    -not [string]::IsNullOrWhiteSpace([string]$_.MainWindowTitle) -and
    $_.MainWindowTitle.IndexOf($expectedTitle, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
    ($null -eq $processId -or $_.Id -eq $processId)
  })
  if ($matchingWindows.Count -eq 0) { throw "No visible window matched the expected title and process ID. Refresh list_windows and retry." }
  if ($matchingWindows.Count -gt 1) { throw "More than one visible window matches that title. Supply the process_id shown by list_windows." }
  $target = $matchingWindows[0]
  $target.Refresh()
  if ($target.MainWindowHandle -eq [IntPtr]::Zero -or $target.MainWindowTitle.IndexOf($expectedTitle, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
    throw "The requested window changed before the action began. Refresh list_windows and retry."
  }
  return $target
}

function Assert-MeganPointInsideWindow($TargetProcess, [int]$X, [int]$Y) {
  Initialize-MeganDesktopNative
  $rectangle = New-Object MeganDesktopNative+RECT
  if (-not [MeganDesktopNative]::GetWindowRect($TargetProcess.MainWindowHandle, [ref]$rectangle)) {
    throw "Windows could not verify the target application's window bounds."
  }
  if ($X -lt $rectangle.Left -or $X -ge $rectangle.Right -or $Y -lt $rectangle.Top -or $Y -ge $rectangle.Bottom) {
    throw "The requested point is outside the verified target window. No mouse input was sent."
  }
}

function Focus-MeganTargetWindow($TargetProcess) {
  Initialize-MeganDesktopNative
  $TargetProcess.Refresh()
  $handle = $TargetProcess.MainWindowHandle
  if ($handle -eq [IntPtr]::Zero) { throw "The target app no longer has a visible window." }
  [void][MeganDesktopNative]::SetForegroundWindow($handle)
  $focused = $false
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 50
    if ([MeganDesktopNative]::GetForegroundWindow() -eq $handle) { $focused = $true; break }
  }
  if (-not $focused) { throw "Windows did not grant focus to the requested app. No input was sent." }
  return $handle
}

function Get-MeganScreenCaptureDataUrl {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($bounds.Width -lt 1 -or $bounds.Height -lt 1) { throw "No interactive Windows desktop is available for screen capture." }
  $source = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
  $graphics = $null
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($source)
    $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $source.Size)
    $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
    if (-not $jpeg) { throw "Windows JPEG encoding is unavailable." }
    $scale = [Math]::Min(1.0, 1024.0 / [Math]::Max($source.Width, $source.Height))
    $width = [Math]::Max(320, [int][Math]::Floor($source.Width * $scale))
    $height = [Math]::Max(180, [int][Math]::Floor($source.Height * $scale))
    $bytes = $null
    for ($attempt = 0; $attempt -lt 7; $attempt++) {
      $target = [System.Drawing.Bitmap]::new($width, $height)
      $targetGraphics = $null
      $stream = [IO.MemoryStream]::new()
      $parameters = [System.Drawing.Imaging.EncoderParameters]::new(1)
      try {
        $targetGraphics = [System.Drawing.Graphics]::FromImage($target)
        $targetGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $targetGraphics.DrawImage($source, 0, 0, $width, $height)
        $quality = [long][Math]::Max(18, 42 - ($attempt * 4))
        $parameters.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, $quality)
        $target.Save($stream, $jpeg, $parameters)
        $bytes = $stream.ToArray()
      } finally {
        if ($targetGraphics) { $targetGraphics.Dispose() }
        $parameters.Dispose()
        $stream.Dispose()
        $target.Dispose()
      }
      if ($bytes.Length -le 18000) { break }
      $width = [Math]::Max(320, [int][Math]::Floor($width * 0.82))
      $height = [Math]::Max(180, [int][Math]::Floor($height * 0.82))
    }
    if (-not $bytes -or $bytes.Length -gt 18000) { throw "The screenshot could not be compressed to the secure 18 KB transfer limit." }
    $imageDataUrl = "data:image/jpeg;base64," + [Convert]::ToBase64String($bytes)
    $screenInfo = [ordered]@{
      left = [int]$bounds.Left
      top = [int]$bounds.Top
      width = [int]$bounds.Width
      height = [int]$bounds.Height
      image_width = [int]$width
      image_height = [int]$height
      coordinate_mapping = "desktop_x = left + round(image_x * width / image_width); desktop_y = top + round(image_y * height / image_height)"
    }
    return "MEGAN_SCREENSHOT_V1:" + (ConvertTo-Json -InputObject ([ordered]@{ data_url = $imageDataUrl; virtual_screen = $screenInfo }) -Compress -Depth 4)
  } finally {
    if ($graphics) { $graphics.Dispose() }
    $source.Dispose()
  }
}

function ConvertTo-MeganSendKey([string]$Key) {
  $normalized = $Key.ToUpperInvariant()
  $keyMap = @{
    ENTER = "{ENTER}"; ESC = "{ESC}"; TAB = "{TAB}"; SPACE = " "
    BACKSPACE = "{BACKSPACE}"; DELETE = "{DELETE}"; HOME = "{HOME}"
    END = "{END}"; PAGEUP = "{PGUP}"; PAGEDOWN = "{PGDN}"
    UP = "{UP}"; DOWN = "{DOWN}"; LEFT = "{LEFT}"; RIGHT = "{RIGHT}"
  }
  if ($keyMap.ContainsKey($normalized)) { return $keyMap[$normalized] }
  if ($normalized -match "^F([1-9]|1[0-2])$") { return "{" + $normalized + "}" }
  if ($normalized -match "^[A-Z0-9]$") { return $normalized.ToLowerInvariant() }
  throw "The requested keyboard key is not supported."
}

function Invoke-AllowListedAction($Job) {
  $args = $Job.arguments
  switch ($Job.action) {
    "desktop_sequence" {
      $steps = @($args.steps)
      $stepResults = @()
      for ($index = 0; $index -lt $steps.Count; $index++) {
        Assert-MeganJobNotCancelled ([string]$Job.id)
        $step = $steps[$index]
        $stepJob = [pscustomobject]@{ id = [string]$Job.id; action = [string]$step.action; arguments = $step.arguments }
        try {
          $stepResult = Invoke-AllowListedAction $stepJob
        } catch {
          $completedText = if ($stepResults.Count) { $stepResults -join [Environment]::NewLine } else { "No sequence steps completed." }
          throw ("Desktop sequence stopped at step " + ($index + 1) + " (" + [string]$step.action + "). Completed steps: " + $completedText + " Error: " + $_.Exception.Message)
        }
        if ($step.action -eq "capture_screen") {
          if ($index -ne ($steps.Count - 1)) { throw "A screen capture must be the final desktop sequence step." }
          return [string]$stepResult
        }
        $stepText = [string]$stepResult
        if ($stepText.Length -gt 500) { $stepText = $stepText.Substring(0, 500) + " [step output truncated]" }
        $stepResults += (($index + 1).ToString() + ". " + [string]$step.action + ": " + $stepText)
      }
      return ("Desktop sequence completed " + $steps.Count + " step(s)." + [Environment]::NewLine + ($stepResults -join [Environment]::NewLine))
    }
    "wait" {
      $deadline = (Get-Date).AddSeconds([int]$args.seconds)
      while ((Get-Date) -lt $deadline) {
        Assert-MeganJobNotCancelled ([string]$Job.id)
        Start-Sleep -Milliseconds 1000
      }
      Assert-MeganJobNotCancelled ([string]$Job.id)
      return ("Waited " + [string]$args.seconds + " second(s).")
    }
    "get_system_info" {
      $os = Get-CimInstance Win32_OperatingSystem
      return [ordered]@{ computer = $env:COMPUTERNAME; os = $os.Caption; version = $os.Version; user = $env:USERNAME; uptime = ((Get-Date) - $os.LastBootUpTime).ToString() } | ConvertTo-Json -Depth 4
    }
    "get_disk_usage" {
      return Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace,@{n="UsedPercent";e={[math]::Round((1-($_.FreeSpace/$_.Size))*100,1)}} | ConvertTo-Json -Depth 4
    }
    "get_network_status" {
      $networkAdapters = @()
      $activeAdapters = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq "Up" } | Select-Object -First 20)
      foreach ($adapter in $activeAdapters) {
        $configuration = Get-NetIPConfiguration -InterfaceIndex $adapter.ifIndex -ErrorAction SilentlyContinue
        $networkAdapters += [ordered]@{
          name = [string]$adapter.Name
          description = [string]$adapter.InterfaceDescription
          status = [string]$adapter.Status
          ipv4 = @($configuration.IPv4Address | ForEach-Object { [string]$_.IPAddress })
          default_gateway = @($configuration.IPv4DefaultGateway | ForEach-Object { [string]$_.NextHop })
          dns_servers = @($configuration.DNSServer.ServerAddresses | Select-Object -First 4)
        }
      }
      return ConvertTo-Json -InputObject @($networkAdapters) -Depth 5
    }
    "get_audio_status" {
      $endpoints = @()
      try {
        $endpoints = @(Get-PnpDevice -Class AudioEndpoint -ErrorAction Stop |
          Select-Object -First 30 @{n="name";e={$_.FriendlyName}},@{n="status";e={$_.Status}},@{n="present";e={$_.Present}})
      } catch {
        $endpoints = @(Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue |
          Select-Object -First 30 @{n="name";e={$_.Name}},@{n="status";e={$_.Status}},@{n="present";e={$true}})
      }
      $services = @(Get-Service -Name Audiosrv,AudioEndpointBuilder -ErrorAction SilentlyContinue |
        Select-Object Name,Status)
      return ConvertTo-Json -InputObject ([ordered]@{ audio_endpoints = $endpoints; audio_services = $services; note = "Device enumeration only; this does not prove that a microphone can capture audio or a speaker is audible." }) -Depth 5
    }
    "test_speaker" {
      Initialize-MeganDesktopNative
      $accepted = [MeganDesktopNative]::MessageBeep(0x00000040)
      if (-not $accepted) { throw "Windows did not accept the system speaker test tone request." }
      return "Windows accepted a system test tone request. Confirm that you can hear it; Megan cannot measure sound at your speakers."
    }
    "media_control" {
      Initialize-MeganDesktopNative
      $mediaKeys = @{
        play_pause = [byte]0xB3
        next = [byte]0xB0
        previous = [byte]0xB1
        volume_up = [byte]0xAF
        volume_down = [byte]0xAE
        mute = [byte]0xAD
      }
      $command = [string]$args.command
      if (-not $mediaKeys.ContainsKey($command)) { throw "Media command must be play_pause, next, previous, volume_up, volume_down, or mute." }
      $virtualKey = $mediaKeys[$command]
      [MeganDesktopNative]::keybd_event($virtualKey, 0, 0, [UIntPtr]::Zero)
      [MeganDesktopNative]::keybd_event($virtualKey, 0, 0x0002, [UIntPtr]::Zero)
      return ("Sent the Windows media command: " + $command + ". The active media application determines its effect.")
    }
    "get_processes" {
      return Get-Process | Sort-Object CPU -Descending | Select-Object -First 25 Name,Id,CPU,WorkingSet64 | ConvertTo-Json -Depth 4
    }
    "list_user_files" {
      $relative = if ($args.relative_path) { [string]$args.relative_path } else { "." }
      $target = Resolve-MeganUserPath $relative
      if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw "The requested folder does not exist." }
      return Get-ChildItem -LiteralPath $target -Force -ErrorAction Stop | Select-Object Name,Length,Mode,LastWriteTime | ConvertTo-Json -Depth 4
    }
    "read_text_file" {
      $target = Resolve-MeganUserPath ([string]$args.relative_path)
      Assert-MeganTextFileIsSafe $target
      if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "The requested file does not exist." }
      $item = Get-Item -LiteralPath $target
      if ($item.Length -gt 262144) { throw "Megan can read text files up to 256 KB per task." }
       $text = [IO.File]::ReadAllText($target)
      return $text.Substring(0, [Math]::Min($text.Length, 20000))
    }
    "write_text_file" {
      $target = Resolve-MeganUserPath ([string]$args.relative_path)
      Assert-MeganTextFileIsSafe $target
      $content = [string]$args.content
      if ($content.Length -gt 65536) { throw "Text content is limited to 64 KB per task." }
      $parent = [IO.Path]::GetDirectoryName($target)
      if (-not (Test-Path -LiteralPath $parent -PathType Container)) { throw "The destination folder must already exist." }
      if ((Test-Path -LiteralPath $target) -and -not [bool]$args.overwrite) { throw "The destination already exists. Set overwrite=true only when you intend to replace it." }
      [IO.File]::WriteAllText($target, $content, [Text.Encoding]::UTF8)
      return "Saved " + ((Get-MeganRelativePath $target))
    }
    "create_folder" {
      $target = Resolve-MeganUserPath ([string]$args.relative_path)
      if (Test-Path -LiteralPath $target) { throw "The folder or file already exists." }
      New-Item -ItemType Directory -Path $target -ErrorAction Stop | Out-Null
      return "Created folder " + ((Get-MeganRelativePath $target))
    }
    "copy_user_file" {
      $source = Resolve-MeganUserPath ([string]$args.source_relative_path)
      $destination = Resolve-MeganUserPath ([string]$args.destination_relative_path)
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "The source file does not exist." }
      if (Test-Path -LiteralPath $destination) {
        if (-not [bool]$args.overwrite) { throw "The destination already exists; set overwrite=true only when intended." }
      }
      $parent = [IO.Path]::GetDirectoryName($destination)
      if (-not (Test-Path -LiteralPath $parent -PathType Container)) { throw "The destination folder must already exist." }
      Copy-Item -LiteralPath $source -Destination $destination -Force:$([bool]$args.overwrite) -ErrorAction Stop
      return "Copied file to " + ((Get-MeganRelativePath $destination))
    }
    "move_user_file" {
      $source = Resolve-MeganUserPath ([string]$args.source_relative_path)
      $destination = Resolve-MeganUserPath ([string]$args.destination_relative_path)
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "The source file does not exist." }
      if (Test-Path -LiteralPath $destination) {
        if (-not [bool]$args.overwrite) { throw "The destination already exists; set overwrite=true only when intended." }
      }
      $parent = [IO.Path]::GetDirectoryName($destination)
      if (-not (Test-Path -LiteralPath $parent -PathType Container)) { throw "The destination folder must already exist." }
      Move-Item -LiteralPath $source -Destination $destination -Force:$([bool]$args.overwrite) -ErrorAction Stop
      return "Moved file to " + ((Get-MeganRelativePath $destination))
    }
    "open_url" {
      $uri = $null
      if (-not [Uri]::TryCreate([string]$args.url, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne "https" -or $uri.UserInfo) {
        throw "Only public HTTPS URLs can be opened."
      }
      Start-Process -FilePath $uri.AbsoluteUri -ErrorAction Stop
      return "Opened HTTPS page in the default browser."
    }
    "run_powershell" {
      $script = [string]$args.script
      if ([string]::IsNullOrWhiteSpace($script) -or $script.Length -gt 12000) { throw "PowerShell script must contain 1 to 12000 characters." }
      if ($script -match '(?i)-Verb\s+RunAs|Start-Process\s+.*-Verb\s+RunAs|(?:^|[;|&])\s*(?:format|diskpart)\b') { throw "Administrator elevation and destructive disk operations are blocked." }
      Assert-MeganJobNotCancelled ([string]$Job.id)
      $engine = [PowerShell]::Create()
      try {
        $null = $engine.AddScript($script)
        $async = $engine.BeginInvoke()
        $deadline = (Get-Date).AddSeconds(120)
        while (-not $async.IsCompleted -and (Get-Date) -lt $deadline) {
          if ($async.AsyncWaitHandle.WaitOne(2000)) { break }
          Assert-MeganJobNotCancelled ([string]$Job.id)
        }
        if (-not $async.IsCompleted) {
          $engine.Stop()
          throw "PowerShell task exceeded the 120-second execution limit."
        }
        Assert-MeganJobNotCancelled ([string]$Job.id)
        $output = @($engine.EndInvoke($async) | ForEach-Object { [string]$_ })
        $errors = @($engine.Streams.Error | ForEach-Object { [string]$_ })
        $combined = @($output + $errors) -join "`n"
        if ([string]::IsNullOrWhiteSpace($combined)) { $combined = "PowerShell task completed with no output." }
        return $combined.Substring(0, [Math]::Min($combined.Length, 28000))
      } finally {
        $engine.Dispose()
      }
    }
    "discover_applications" {
      $query = [string]$args.query
      $matches = @(Get-StartApps | Where-Object {
        [string]::IsNullOrWhiteSpace($query) -or $_.Name.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
      } | Sort-Object Name | Select-Object -First 80 Name,AppID)
      return ConvertTo-Json -InputObject $matches -Depth 4
    }
    "list_windows" {
      $windows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne [IntPtr]::Zero -and -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle)
      } | Sort-Object MainWindowTitle | Select-Object -First 80 @{n="process_id";e={$_.Id}},@{n="process_name";e={$_.ProcessName}},@{n="window_title";e={$_.MainWindowTitle}})
      return ConvertTo-Json -InputObject $windows -Depth 4
    }
    "open_app" {
      $app = ([string]$args.application).Trim()
      if ([string]::IsNullOrWhiteSpace($app) -or $app.Length -gt 120) { throw "Enter an installed Windows application name." }
      $legacyApplications = @{
        notepad = "notepad.exe"
        calculator = "calc.exe"
        file_explorer = "explorer.exe"
        edge = "msedge.exe"
        chrome = "chrome.exe"
        vscode = "code.exe"
      }
      $catalogueMatches = @(Get-StartApps | Where-Object { $_.Name.Equals($app, [StringComparison]::OrdinalIgnoreCase) })
      if ($catalogueMatches.Count -gt 1) { throw "More than one installed app has that exact name. Use a more specific name from application discovery." }
      if ($catalogueMatches.Count -eq 1 -and -not [string]::IsNullOrWhiteSpace([string]$catalogueMatches[0].AppID)) {
        Start-Process -FilePath (Join-Path $env:WINDIR "explorer.exe") -ArgumentList @("shell:AppsFolder\" + [string]$catalogueMatches[0].AppID) -ErrorAction Stop
        return ("Launch requested for installed application: " + $catalogueMatches[0].Name + ". Use list_windows to verify its visible window.")
      }
      $legacyKey = $app.ToLowerInvariant().Replace(" ", "_")
      if ($legacyApplications.ContainsKey($legacyKey)) {
        Start-Process -FilePath $legacyApplications[$legacyKey] -ErrorAction Stop
        return "Launch requested for approved application: " + $app + ". Use list_windows to verify its visible window."
      }
      throw "Application was not found in the Windows Start-app catalogue. Run discover_applications and use an exact installed app name."
    }
    "capture_screen" {
      return Get-MeganScreenCaptureDataUrl
    }
    "click_screen" {
      Add-Type -AssemblyName System.Windows.Forms
      $targetProcess = Get-MeganTargetWindow $args
      $handle = Focus-MeganTargetWindow $targetProcess
      $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $x = [int]$args.x
      $y = [int]$args.y
      if ($x -lt $bounds.Left -or $x -ge ($bounds.Left + $bounds.Width) -or $y -lt $bounds.Top -or $y -ge ($bounds.Top + $bounds.Height)) {
        throw "The requested mouse point is outside the current virtual desktop."
      }
      Assert-MeganPointInsideWindow $targetProcess $x $y
      if (-not [MeganDesktopNative]::SetCursorPos($x, $y)) { throw "Windows could not move the pointer to the requested screen point." }
      if ([MeganDesktopNative]::GetForegroundWindow() -ne $handle) { throw "The target window lost focus. No mouse click was sent." }
      $button = ([string]$args.button).ToLowerInvariant()
      if ([string]::IsNullOrWhiteSpace($button)) { $button = "left" }
      $flags = switch ($button) {
        "right" { @(0x0008, 0x0010) }
        "middle" { @(0x0020, 0x0040) }
        default { @(0x0002, 0x0004) }
      }
      $clicks = if ($args.clicks) { [int]$args.clicks } else { 1 }
      for ($index = 0; $index -lt $clicks; $index++) {
        [MeganDesktopNative]::mouse_event([uint32]$flags[0], 0, 0, 0, [UIntPtr]::Zero)
        [MeganDesktopNative]::mouse_event([uint32]$flags[1], 0, 0, 0, [UIntPtr]::Zero)
        if ($index -lt ($clicks - 1)) { Start-Sleep -Milliseconds 140 }
      }
      return ("Sent " + $button + " click at (" + $x + "," + $y + ") to the verified " + $targetProcess.ProcessName + " window.")
    }
    "press_key" {
      $targetProcess = Get-MeganTargetWindow $args
      $handle = Focus-MeganTargetWindow $targetProcess
      if ([MeganDesktopNative]::GetForegroundWindow() -ne $handle) { throw "The target window lost focus. No keyboard input was sent." }
      $prefix = ""
      foreach ($modifier in @($args.modifiers)) {
        switch ([string]$modifier.ToUpperInvariant()) {
          "CTRL" { $prefix += "^" }
          "ALT" { $prefix += "%" }
          "SHIFT" { $prefix += "+" }
          default { throw "The requested keyboard modifier is not supported." }
        }
      }
      $key = ConvertTo-MeganSendKey ([string]$args.key)
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.SendKeys]::SendWait($prefix + $key)
      return ("Sent the requested key chord to the verified " + $targetProcess.ProcessName + " window.")
    }
    "scroll_screen" {
      Add-Type -AssemblyName System.Windows.Forms
      $targetProcess = Get-MeganTargetWindow $args
      $handle = Focus-MeganTargetWindow $targetProcess
      $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $x = [int]$args.x
      $y = [int]$args.y
      if ($x -lt $bounds.Left -or $x -ge ($bounds.Left + $bounds.Width) -or $y -lt $bounds.Top -or $y -ge ($bounds.Top + $bounds.Height)) {
        throw "The requested scroll point is outside the current virtual desktop."
      }
      Assert-MeganPointInsideWindow $targetProcess $x $y
      if (-not [MeganDesktopNative]::SetCursorPos($x, $y)) { throw "Windows could not move the pointer to the requested scroll point." }
      if ([MeganDesktopNative]::GetForegroundWindow() -ne $handle) { throw "The target window lost focus. No scroll input was sent." }
      $delta = [int]$args.ticks * 120
      if ($args.direction -eq "down") { $delta = -$delta }
      $wheelData = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$delta), 0)
      [MeganDesktopNative]::mouse_event(0x0800, 0, 0, $wheelData, [UIntPtr]::Zero)
      return ("Scrolled " + [string]$args.direction + " " + [string]$args.ticks + " notch(es) in the verified " + $targetProcess.ProcessName + " window.")
    }
    "set_window_state" {
      $targetProcess = Get-MeganTargetWindow $args
      Initialize-MeganDesktopNative
      $handle = $targetProcess.MainWindowHandle
      $state = [string]$args.state
      $showCommand = switch ($state) { "minimize" { 6 } "maximize" { 3 } "restore" { 9 } default { throw "Window state must be minimize, maximize, or restore." } }
      [void][MeganDesktopNative]::ShowWindowAsync($handle, $showCommand)
      $verified = $false
      for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 50
        $isIconic = [MeganDesktopNative]::IsIconic($handle)
        $isZoomed = [MeganDesktopNative]::IsZoomed($handle)
        if (($state -eq "minimize" -and $isIconic) -or ($state -eq "maximize" -and $isZoomed) -or ($state -eq "restore" -and -not $isIconic -and -not $isZoomed)) { $verified = $true; break }
      }
      if (-not $verified) { throw "Windows did not confirm the requested window state change." }
      return ("Verified window state " + $state + " for " + $targetProcess.ProcessName + ".")
    }
    "close_window" {
      $targetProcess = Get-MeganTargetWindow $args
      Initialize-MeganDesktopNative
      $processId = $targetProcess.Id
      $handle = $targetProcess.MainWindowHandle
      if (-not [MeganDesktopNative]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) {
        throw "Windows did not accept the close request. The application was not force-terminated."
      }
      Start-Sleep -Milliseconds 700
      $remaining = Get-Process -Id $processId -ErrorAction SilentlyContinue
      if ($remaining) {
        $remaining.Refresh()
        if ($remaining.MainWindowHandle -ne [IntPtr]::Zero -and $remaining.MainWindowTitle.IndexOf([string]$args.expected_title, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
          throw "The close request was sent, but the app window remains visible. It may be waiting for an unsaved-changes decision; Megan did not force-terminate it."
        }
      }
      return ("Verified that the requested " + $targetProcess.ProcessName + " window is no longer visible. The process may remain in the background.")
    }
    "get_clipboard" {
      $clipboardText = Get-Clipboard -Raw -ErrorAction Stop
      if ($null -eq $clipboardText) { return "The Windows clipboard does not currently contain text." }
      if ($clipboardText.Length -gt 6000) { return $clipboardText.Substring(0, 6000) + [Environment]::NewLine + "[Clipboard text truncated at 6000 characters.]" }
      return $clipboardText
    }
    "set_clipboard" {
      $clipboardText = [string]$args.text
      if ([string]::IsNullOrWhiteSpace($clipboardText) -or $clipboardText.Length -gt 6000) { throw "Clipboard text must contain 1 to 6000 characters." }
      Set-Clipboard -Value $clipboardText -ErrorAction Stop
      $verified = Get-Clipboard -Raw -ErrorAction Stop
      if ($verified -cne $clipboardText) { throw "Windows did not verify the clipboard contents after writing." }
      return ("Verified " + $clipboardText.Length + " character(s) on the Windows text clipboard.")
    }
    "type_text_in_window" {
      $expectedTitle = ([string]$args.expected_title).Trim()
      $textToType = [string]$args.text
      if ([string]::IsNullOrWhiteSpace($expectedTitle) -or $expectedTitle.Length -gt 200) { throw "The expected visible window title is required." }
      if ([string]::IsNullOrWhiteSpace($textToType) -or $textToType.Length -gt 6000 -or $textToType -match '[\x00-\x08\x0B\x0C\x0E-\x1F]') { throw "Typing text must contain 1 to 6000 printable characters." }
      $processId = $null
      if ($null -ne $args.process_id -and -not [string]::IsNullOrWhiteSpace([string]$args.process_id)) {
        $parsedProcessId = 0
        if (-not [int]::TryParse([string]$args.process_id, [ref]$parsedProcessId) -or $parsedProcessId -le 0) { throw "The supplied process ID must be a positive integer." }
        $processId = $parsedProcessId
      }
      $matchingWindows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne [IntPtr]::Zero -and
        -not [string]::IsNullOrWhiteSpace([string]$_.MainWindowTitle) -and
        $_.MainWindowTitle.IndexOf($expectedTitle, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
        ($null -eq $processId -or $_.Id -eq $processId)
      })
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
      Initialize-MeganDesktopNative
      [void][MeganDesktopNative]::SetForegroundWindow($windowHandle)
      $focused = $false
      for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 50
        if ([MeganDesktopNative]::GetForegroundWindow() -eq $windowHandle) { $focused = $true; break }
      }
      if (-not $focused) { throw "Windows did not grant focus to the requested app. No keystrokes were sent." }
      Add-Type -AssemblyName System.Windows.Forms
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
      return ("Typed " + $textToType.Length + " character(s) into the verified window for process " + $processId + ".")
    }
    default { throw "Action is not allow-listed on this device." }
  }
}

Write-Host "Megan device agent connected. Press Ctrl+C to stop."
while ($true) {
  try {
    Invoke-MeganApi "/api/agent/heartbeat" "POST" @{} | Out-Null
    $response = Invoke-MeganApi "/api/agent/jobs"
    foreach ($job in @($response.data)) {
      try {
        if ($job.action -notin @("get_system_info","get_disk_usage","get_processes","get_network_status","get_audio_status","test_speaker","media_control","list_user_files","read_text_file","write_text_file","create_folder","copy_user_file","move_user_file","open_url","open_app","run_powershell","discover_applications","list_windows","type_text_in_window","capture_screen","click_screen","press_key","scroll_screen","set_window_state","close_window","get_clipboard","set_clipboard","desktop_sequence","wait")) { throw "Action is not allow-listed on this device." }
        Assert-MeganJobNotCancelled ([string]$job.id)
        $result = Invoke-AllowListedAction $job
        Invoke-MeganApi ("/api/agent/jobs/" + $job.id + "/result") "POST" @{ status = "completed"; result = [string]$result } | Out-Null
      } catch {
        Invoke-MeganApi ("/api/agent/jobs/" + $job.id + "/result") "POST" @{ status = "failed"; error = $_.Exception.Message } | Out-Null
      }
    }
  } catch {
    Write-Warning ("Megan connection issue: " + $_.Exception.Message)
  }
  Start-Sleep -Seconds 8
}
