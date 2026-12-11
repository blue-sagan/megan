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
  $taskArguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -BaseUrl "{1}"' -f $scriptPath, $BaseUrl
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

function Invoke-AllowListedAction($Job) {
  $args = $Job.arguments
  switch ($Job.action) {
    "get_system_info" {
      $os = Get-CimInstance Win32_OperatingSystem
      return [ordered]@{ computer = $env:COMPUTERNAME; os = $os.Caption; version = $os.Version; user = $env:USERNAME; uptime = ((Get-Date) - $os.LastBootUpTime).ToString() } | ConvertTo-Json -Depth 4
    }
    "get_disk_usage" {
      return Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace,@{n="UsedPercent";e={[math]::Round((1-($_.FreeSpace/$_.Size))*100,1)}} | ConvertTo-Json -Depth 4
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
      $engine = [PowerShell]::Create()
      try {
        $null = $engine.AddScript($script)
        $async = $engine.BeginInvoke()
        if (-not $async.AsyncWaitHandle.WaitOne([TimeSpan]::FromSeconds(120))) {
          $engine.Stop()
          throw "PowerShell task exceeded the 120-second execution limit."
        }
        $output = @($engine.EndInvoke($async) | ForEach-Object { [string]$_ })
        $errors = @($engine.Streams.Error | ForEach-Object { [string]$_ })
        $combined = @($output + $errors) -join "`n"
        if ([string]::IsNullOrWhiteSpace($combined)) { $combined = "PowerShell task completed with no output." }
        return $combined.Substring(0, [Math]::Min($combined.Length, 28000))
      } finally {
        $engine.Dispose()
      }
    }
    "open_app" {
      $applications = @{
        notepad = "notepad.exe"
        calculator = "calc.exe"
        file_explorer = "explorer.exe"
        edge = "msedge.exe"
        chrome = "chrome.exe"
        vscode = "code.exe"
      }
      $app = [string]$args.application
      if (-not $applications.ContainsKey($app)) { throw "Choose an approved application: notepad, calculator, file_explorer, edge, chrome, or vscode." }
      Start-Process -FilePath $applications[$app] -ErrorAction Stop
      return "Opened approved application: " + $app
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
        if ($job.action -notin @("get_system_info","get_disk_usage","get_processes","list_user_files","read_text_file","write_text_file","create_folder","copy_user_file","move_user_file","open_url","open_app","run_powershell")) { throw "Action is not allow-listed on this device." }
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
