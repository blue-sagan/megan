$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$project = Join-Path $repoRoot "upstream/OpenJarvis"

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    throw "uv is required. Run scripts/setup-windows.ps1 first."
}
if (-not (Test-Path (Join-Path $project "pyproject.toml"))) {
    throw "The pinned OpenJarvis source is missing. Run scripts/setup-windows.ps1 first."
}

Write-Host "Starting the local OpenJarvis API on its configured loopback address…" -ForegroundColor Cyan
Write-Host "Keep this PowerShell window open while using Jarvis."
uv run --project $project jarvis serve
if ($LASTEXITCODE -ne 0) {
    throw "OpenJarvis stopped with exit code $LASTEXITCODE."
}
