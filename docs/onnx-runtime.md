# ONNX runtime installation findings

Investigation date: 2026-12-11. No certificate validation was disabled.

## Runtime selected by the application

`kokoro-js@1.2.1` reaches `@huggingface/transformers@3.8.1`, which declares
`onnxruntime-node@1.21.0` and `onnxruntime-web` as backends. The command-center
TTS worker (`src/utils/kokoroTts.worker.ts`) explicitly constructs Kokoro with
`device: "wasm"` and runs in a browser worker. That selects
`onnxruntime-web`'s WebAssembly backend; the application is not requesting
CUDA or Node GPU inference.

Transformers.js' Node backend uses `onnxruntime-node` and defaults to the CPU
execution provider. The installed npm package includes the Linux x64 CPU
shared library and binding. A local smoke test created an 86-byte Add model,
requested `executionProviders: ['cpu']`, ran input `[3]`, and received output
`[5]`. This verifies that the packaged CPU fallback can execute on this Linux
sandbox; it does not validate a production GPU deployment.

## Why installation attempted the GPU download

`onnxruntime-node@1.21.0`'s postinstall script checks Linux x64. Unless told to
skip CUDA installation, it tries to add the optional CUDA execution-provider
libraries. If `nvcc` is absent, the package script assumes CUDA 12 and attempts
to download `onnxruntime-linux-x64-gpu-1.21.0.tgz` from GitHub. This behavior
is the package install script's default, not a device choice made by the
browser app. With ordinary TLS verification, that download failed in this
sandbox with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`.

`megan-command-center/.npmrc` now sets
`onnxruntime-node-install-cuda=skip`, the package's documented opt-out for that
optional CUDA provider. It does **not** omit the package, the bundled CPU
runtime, or the browser WebAssembly runtime. It does not weaken TLS checks.

## Verification

- `cd megan-command-center && npm config get onnxruntime-node-install-cuda` → `skip`.
- A clean `npm ci --foreground-scripts --no-audit --no-fund` completed using
  normal TLS verification; the ONNX postinstall ran and did not request the GPU
  archive.
- The CPU Add-model smoke test above passed using the bundled Node runtime.
- The production frontend build and Wrangler dry run are recorded separately
  in the migration reconciliation; neither implies production deployment.

If future server-side code needs CUDA, it must be an explicit environment
requirement with the matching CUDA/cuDNN runtime and a verified installation
path. Do not remove the skip setting without that validation.
