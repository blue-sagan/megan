$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ApiDir = Join-Path $Root "services\api"
$Venv = Join-Path $Root ".venv"

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    throw "Python 3.11 or newer is required. Install it from https://www.python.org/downloads/windows/ and enable Add Python to PATH."
}

if (-not (Test-Path $Venv)) {
    Write-Host "Creating Melyqra virtual environment..." -ForegroundColor Cyan
    python -m venv $Venv
}

$Python = Join-Path $Venv "Scripts\python.exe"
Write-Host "Installing/updating Melyqra dependencies..." -ForegroundColor Cyan
& $Python -m pip install --upgrade pip
& $Python -m pip install -r (Join-Path $Root "requirements.txt")

Write-Host "Starting Melyqra AI at http://127.0.0.1:8765" -ForegroundColor Green
Write-Host "Keep this PowerShell window open. Press Ctrl+C to stop." -ForegroundColor Yellow
Push-Location $ApiDir
try {
    & $Python -m uvicorn app.main:app --host 127.0.0.1 --port 8765
}
finally {
    Pop-Location
}
