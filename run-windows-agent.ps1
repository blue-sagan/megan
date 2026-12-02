$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$VenvPython = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    throw "Start launch-local.ps1 first so the Python environment is installed."
}
Write-Host "Starting the Melyqra Windows companion. It only launches approved allowlisted apps." -ForegroundColor Cyan
& $VenvPython (Join-Path $Root "apps\windows-agent\companion.py") @args
