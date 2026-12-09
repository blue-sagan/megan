$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "Git for Windows is required to fetch the pinned OpenJarvis source submodule."
}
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

Write-Host "Fetching pinned OpenJarvis desktop source…" -ForegroundColor Cyan
git -C $repoRoot submodule update --init --recursive
if ($LASTEXITCODE -ne 0) { throw "Could not initialize the OpenJarvis source submodule." }

Write-Host "Installing OpenJarvis local AI runtime…" -ForegroundColor Cyan
uv tool install --force --from (Join-Path $repoRoot "upstream/OpenJarvis") "OpenJarvis[server]"
if ($LASTEXITCODE -ne 0) { throw "OpenJarvis runtime installation failed." }

Write-Host "Installing Cassie companion…" -ForegroundColor Cyan
uv sync --project "$repoRoot/companion" --extra dev
if ($LASTEXITCODE -ne 0) { throw "Cassie companion dependency installation failed." }

Write-Host ""
Write-Host "Setup complete." -ForegroundColor Green
Write-Host "Next: start your local model engine, then run scripts/run-companion.ps1."
