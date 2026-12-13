/**
 * Start the local development stack for end-to-end testing and the live preview.
 *
 *   1. dev/supabase-mock.mjs  — Supabase-compatible REST/RPC/Auth + scripted model
 *   2. wrangler dev           — the real Worker on http://0.0.0.0:8787
 *
 * Both are separate processes; this script supervises them and prints the URLs.
 * Development only: it never uses production credentials.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const children = [];
let shuttingDown = false;

function start(name, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...(options.env || {}) }
  });
  child.stdout.on("data", (chunk) => process.stdout.write("[" + name + "] " + chunk));
  child.stderr.on("data", (chunk) => process.stderr.write("[" + name + "] " + chunk));
  child.on("exit", (code) => {
    if (!shuttingDown) {
      console.error("[" + name + "] exited with code " + code);
      shutdown(code || 1);
    }
  });
  children.push(child);
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try { child.kill("SIGTERM"); } catch { /* already gone */ }
  }
  setTimeout(() => process.exit(code), 300);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

start("mock", process.execPath, [join(here, "supabase-mock.mjs")], {
  env: { MOCK_PORT: "8788" }
});

// Give the mock a moment, then start the Worker.
setTimeout(() => {
  start("worker", "npx", [
    "wrangler", "dev",
    "--config", "dev/wrangler.dev.toml",
    "--ip", "0.0.0.0",
    "--port", "8787",
    "--local"
  ]);
}, 600);
