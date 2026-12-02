$ErrorActionPreference = "SilentlyContinue"
Write-Host "Melyqra AI - Windows hardware check" -ForegroundColor Cyan
Write-Host "This report omits serial numbers and device identifiers." -ForegroundColor DarkGray

$os = Get-CimInstance Win32_OperatingSystem
$computer = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpu = Get-CimInstance Win32_VideoController | Select-Object -First 2
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"

[pscustomobject]@{
    Windows = $os.Caption
    Version = $os.Version
    RAM_GB = [math]::Round($computer.TotalPhysicalMemory / 1GB, 1)
    CPU = $cpu.Name
    GPU = (($gpu | ForEach-Object { $_.Name }) -join "; ")
    Free_C_Drive_GB = [math]::Round($disk.FreeSpace / 1GB, 1)
    Python = (& python --version 2>&1 | Out-String).Trim()
    Ollama = ((Get-Command ollama -ErrorAction SilentlyContinue).Source)
} | Format-List
