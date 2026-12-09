$ErrorActionPreference = "Stop"

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    throw "uv is required. Run scripts/setup-windows.ps1 first."
}

$token = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
$env:CASSIE_API_TOKEN = $token

Write-Host ""
Write-Host "CASSIE LOCAL ACCESS TOKEN (copy this into the Jarvis dashboard):" -ForegroundColor Yellow
Write-Host $token -ForegroundColor White
Write-Host ""
Write-Host "Starting local companion on 127.0.0.1:8766. Keep this window open." -ForegroundColor Cyan
Write-Host "Start OpenJarvis separately with: jarvis serve"
Write-Host "Do not change the host to 0.0.0.0 or expose port 8766."
uv run --project "$PSScriptRoot/../companion" uvicorn cassie_companion.app:app --host 127.0.0.1 --port 8766
