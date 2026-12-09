# Megan Windows Device Agent (allow-listed actions only)
# Run from PowerShell 7 or Windows PowerShell 5.1. The enrollment token is DPAPI-protected
# for the current Windows user. This agent does NOT accept arbitrary shell/code from Megan.

param(
  [string]$BaseUrl = "https://megan.melyqratech.site",
  [string]$DeviceName = $env:COMPUTERNAME
)
$ErrorActionPreference = "Stop"
$StateDir = Join-Path $env:LOCALAPPDATA "MeganAgent"
$TokenFile = Join-Path $StateDir "device-token.dpapi"
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

if (-not (Test-Path $TokenFile)) {
  $secure = Read-Host "Paste the one-time Megan device enrollment token" -AsSecureString
  $secure | ConvertFrom-SecureString | Set-Content -Encoding ascii $TokenFile
}
$encrypted = Get-Content -Raw $TokenFile
$secureToken = ConvertTo-SecureString $encrypted
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try { $Token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }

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
