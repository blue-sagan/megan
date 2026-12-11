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

function Invoke-AllowListedAction($Job) {
  $args = $Job.arguments
  switch ($Job.action) {
    "get_system_info" {
      return [ordered]@{ computer = $env:COMPUTERNAME; os = (Get-CimInstance Win32_OperatingSystem).Caption; version = (Get-CimInstance Win32_OperatingSystem).Version; user = $env:USERNAME; uptime = ((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToString() } | ConvertTo-Json -Depth 4
    }
    "get_disk_usage" {
      return Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace,@{n="UsedPercent";e={[math]::Round((1-($_.FreeSpace/$_.Size))*100,1)}} | ConvertTo-Json -Depth 4
    }
    "get_processes" {
      return Get-Process | Sort-Object CPU -Descending | Select-Object -First 25 Name,Id,CPU,WorkingSet64 | ConvertTo-Json -Depth 4
    }
    "list_user_files" {
      $relative = [string]$args.relative_path
      if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[\\/])\.\.([\\/]|$)') { throw "Path must stay inside the current user's profile." }
      $root = [IO.Path]::GetFullPath($env:USERPROFILE)
      $target = [IO.Path]::GetFullPath((Join-Path $root $relative))
      if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw "Path escapes the user profile." }
      return Get-ChildItem -LiteralPath $target -Force -ErrorAction Stop | Select-Object Name,Length,Mode,LastWriteTime | ConvertTo-Json -Depth 4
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
        if ($job.action -notin @("get_system_info","get_disk_usage","get_processes","list_user_files")) { throw "Action is not allow-listed on this device." }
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
