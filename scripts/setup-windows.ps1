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

$msvcFound = $false
foreach ($command in @(Get-Command link.exe -All -CommandType Application -ErrorAction SilentlyContinue)) {
    $item = Get-Item -LiteralPath $command.Source -ErrorAction SilentlyContinue
    if ($item -and $item.VersionInfo.CompanyName -match '^Microsoft' -and $item.VersionInfo.OriginalFilename -ieq 'link.exe') {
        $msvcFound = $true
    }
}
$programFilesX86 = [System.Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
if (-not $msvcFound -and $programFilesX86) {
    $vswhere = Join-Path $programFilesX86 "Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $vswhere) {
        $found = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find 'VC\Tools\MSVC\**\bin\Host*\*\link.exe' 2>$null
        if ($LASTEXITCODE -eq 0 -and $found) { $msvcFound = $true }
    }
}
if (-not $msvcFound) {
    throw 'OpenJarvis native runtime requires Visual Studio C++ Build Tools. Install with winget and the Microsoft.VisualStudio.Workload.VCTools workload.'
}

Write-Host "Installing OpenJarvis desktop/server runtime from the pinned source…" -ForegroundColor Cyan
uv sync --project (Join-Path $repoRoot "upstream/OpenJarvis") --extra desktop --group desktop-native
if ($LASTEXITCODE -ne 0) { throw "OpenJarvis runtime installation failed. Review the output and confirm the MSVC C++ workload is installed." }

Write-Host "Installing Cassie companion…" -ForegroundColor Cyan
uv sync --project "$repoRoot/companion" --extra dev
if ($LASTEXITCODE -ne 0) { throw "Cassie companion dependency installation failed." }

Write-Host ""
Write-Host "Setup complete." -ForegroundColor Green
Write-Host "Next: configure a local model engine, then run scripts/run-openjarvis.ps1 and scripts/run-companion.ps1."
