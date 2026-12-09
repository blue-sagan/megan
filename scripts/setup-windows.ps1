$ErrorActionPreference = "Stop"

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    throw "uv is required. Install it from https://docs.astral.sh/uv/ and reopen PowerShell."
}
if (-not (Get-Command py -ErrorAction SilentlyContinue)) {
    throw "Python 3.11–3.13 is required. Install Python 3.12 and reopen PowerShell."
}

$pythonList = py -0p
if (($pythonList -join "`n") -notmatch "3\.(11|12|13)") {
    throw "OpenJarvis requires Python 3.11, 3.12, or 3.13. Install Python 3.12."
}

Write-Host "Installing OpenJarvis local AI runtime…" -ForegroundColor Cyan
uv tool install "openjarvis[server]"

Write-Host "Installing Cassie companion…" -ForegroundColor Cyan
uv sync --project "$PSScriptRoot/../companion" --extra dev

Write-Host ""
Write-Host "Setup complete." -ForegroundColor Green
Write-Host "Next: start your local model engine, then run scripts/run-companion.ps1."
