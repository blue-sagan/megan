$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$upstream = Join-Path $repoRoot "upstream/OpenJarvis"
$frontend = Join-Path $upstream "frontend"
$tauriDir = Join-Path $frontend "src-tauri"
$tauriConfigPath = Join-Path $tauriDir "tauri.conf.json"
$brandIcon = Join-Path $repoRoot "web/icon.svg"

function Require-Command([string]$Name, [string]$Hint) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "$Name is required. $Hint"
    }
}

Require-Command "git" "Install Git for Windows."
Require-Command "node" "Install Node.js 22.22 or newer."
Require-Command "npm" "Install npm 11.19 or newer."
Require-Command "cargo" "Install Rust with the MSVC toolchain and Visual Studio C++ Build Tools."

$nodeVersion = (node --version).Trim().TrimStart("v")
$nodeMajor = [int]($nodeVersion.Split(".")[0])
$nodeMinor = [int]($nodeVersion.Split(".")[1])
if ($nodeMajor -lt 22 -or ($nodeMajor -eq 22 -and $nodeMinor -lt 22)) {
    throw "OpenJarvis desktop requires Node.js 22.22 or newer. Detected $nodeVersion."
}

$npmVersion = (npm --version).Trim()
$npmParts = $npmVersion.Split(".")
if ([int]$npmParts[0] -lt 11 -or ([int]$npmParts[0] -eq 11 -and [int]$npmParts[1] -lt 19)) {
    throw "OpenJarvis desktop requires npm 11.19 or newer. Detected $npmVersion."
}

Write-Host "Fetching pinned OpenJarvis source submodule…" -ForegroundColor Cyan
git -C $repoRoot submodule update --init --recursive
if ($LASTEXITCODE -ne 0) { throw "Could not initialize the OpenJarvis source submodule." }
if (-not (Test-Path (Join-Path $frontend "package.json"))) {
    throw "OpenJarvis frontend source was not found in the initialized submodule."
}

Write-Host "Applying Melyqra Jarvis desktop branding…" -ForegroundColor Cyan
$config = Get-Content $tauriConfigPath -Raw | ConvertFrom-Json
$config.productName = "Melyqra Jarvis"
$config.version = "0.1.0"
$config.identifier = "site.melyqratech.jarvis"
$config.app.windows[0].title = "Melyqra Jarvis"
$config.bundle.shortDescription = "Melyqra Tech personal AI assistant"
$config.bundle.longDescription = "Melyqra Jarvis is a local-first personal AI assistant built on the OpenJarvis framework, with voice, agents, memory, research, and approval-gated desktop actions."
$config.plugins.updater.active = $false
$config.plugins.updater.endpoints = @()
$config.plugins.'deep-link'.desktop.schemes = @("melyqra-jarvis")
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($tauriConfigPath, ($config | ConvertTo-Json -Depth 100), $utf8NoBom)

$indexPath = Join-Path $frontend "index.html"
$index = Get-Content $indexPath -Raw
$index = $index -replace '<meta name="description" content="OpenJarvis — on-device AI assistant" />', '<meta name="description" content="Melyqra Jarvis — your personal local-first AI assistant." />'
$index = $index -replace '<title>OpenJarvis</title>', '<title>Melyqra Jarvis</title>'
[System.IO.File]::WriteAllText($indexPath, $index, $utf8NoBom)

$capabilityPath = Join-Path $tauriDir "capabilities/default.json"
if (Test-Path $capabilityPath) {
    $capability = Get-Content $capabilityPath -Raw
    $capability = $capability -creplace "OpenJarvis Desktop", "Melyqra Jarvis Desktop"
    [System.IO.File]::WriteAllText($capabilityPath, $capability, $utf8NoBom)
}

$brandTargets = @(
    @{ Path = "src/components/SetupScreen.tsx"; Old = "`n            OpenJarvis`n"; New = "`n            Melyqra Jarvis`n" },
    @{ Path = "src/components/Layout.tsx"; Old = "Cannot reach OpenJarvis backend"; New = "Cannot reach local AI backend" },
    @{ Path = "src/pages/SettingsPage.tsx"; Old = "Choose how OpenJarvis looks"; New = "Choose how Melyqra Jarvis looks" },
    @{ Path = "src/pages/GetStartedPage.tsx"; Old = "`n        OpenJarvis`n"; New = "`n        Melyqra Jarvis`n" },
    @{ Path = "src/pages/GetStartedPage.tsx"; Old = "`n          OpenJarvis Desktop`n"; New = "`n          Melyqra Jarvis Desktop`n" }
)
foreach ($target in $brandTargets) {
    $path = Join-Path (Join-Path $frontend "src") $target.Path
    $source = Get-Content $path -Raw
    $branded = $source.Replace($target.Old, $target.New)
    if ($branded -cne $source) { [System.IO.File]::WriteAllText($path, $branded, $utf8NoBom) }
}
Write-Host "Installing upstream desktop dependencies…" -ForegroundColor Cyan
Push-Location $frontend
try {
    npm ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed." }

    Write-Host "Generating Melyqra application icons…" -ForegroundColor Cyan
    npm run tauri -- icon $brandIcon --output (Join-Path $tauriDir "icons")
    if ($LASTEXITCODE -ne 0) { throw "Tauri icon generation failed." }

    $env:VITE_OPENJARVIS_NO_UPDATER = "1"
    Write-Host "Building native Melyqra Jarvis installer…" -ForegroundColor Cyan
    npm run tauri -- build
    if ($LASTEXITCODE -ne 0) { throw "Tauri desktop build failed." }
}
finally {
    Remove-Item Env:VITE_OPENJARVIS_NO_UPDATER -ErrorAction SilentlyContinue
    Pop-Location
}

Write-Host ""
Write-Host "Melyqra Jarvis desktop build completed." -ForegroundColor Green
Write-Host "Installers are under: $tauriDir/target/release/bundle"
Write-Host "The upstream submodule working tree contains the local branding overlay; do not commit changes inside that submodule."
