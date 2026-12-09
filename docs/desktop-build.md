# Native Windows desktop build

Cassie pins the upstream OpenJarvis repository as a Git submodule at `upstream/OpenJarvis`. The native app is built from its Tauri 2 desktop frontend; the Cloudflare PWA remains the web dashboard.

## Build prerequisites

- Windows 10/11
- Git for Windows
- Node.js 22.22+ and npm 11.19+
- Rust toolchain with the MSVC target
- Visual Studio Build Tools with the C++ desktop workload
- WebView2 Runtime

## Build

From the Cassie repository root in PowerShell:

```powershell
.\scripts\build-desktop.ps1
```

The script initializes the pinned submodule, applies the Melyqra product name and bundle identity, disables the upstream OpenJarvis updater, generates Melyqra icons from the project SVG, installs the upstream frontend dependencies, and invokes the Tauri Windows bundler.

Build artifacts are written under:

```text
upstream/OpenJarvis/frontend/src-tauri/target/release/bundle/
```

The submodule's working tree is modified by the branding overlay and icon generation. Do not commit those changes inside the upstream submodule. The source remains pinned to the upstream commit recorded in the parent repository.

## Product composition

- **Native desktop:** upstream OpenJarvis Tauri application, rebranded as Melyqra Jarvis.
- **Local intelligence:** OpenJarvis Python/Rust runtime and configured local inference engine.
- **Cloud dashboard:** Cassie's Melyqra-branded Cloudflare Worker/PWA.
- **Companion bridge:** Cassie local FastAPI companion for additional approval-gated desktop capabilities.

The upstream app includes its own agent approval center, model selection, voice, memory, traces, dashboards, and settings. Cassie's companion adds a separate allowlisted set of local actions and does not expose shell execution. The upstream native app retains its own configurable agent tools and approval policy; review that policy before enabling code-execution capabilities.
