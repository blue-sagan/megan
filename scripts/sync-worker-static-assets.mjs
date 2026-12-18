import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const publicRoot = join(repositoryRoot, "public");
const workerPath = join(repositoryRoot, "worker.js");
const marker = "const STATIC_FILES = ";
const workerSource = readFileSync(workerPath, "utf8");
const markerIndex = workerSource.indexOf(marker);
if (markerIndex < 0) throw new Error("Worker static asset manifest was not found.");
const jsonStart = markerIndex + marker.length;
const jsonEnd = workerSource.indexOf(";\n", jsonStart);
if (jsonEnd < 0) throw new Error("Worker static asset manifest terminator was not found.");
const staticFiles = JSON.parse(workerSource.slice(jsonStart, jsonEnd));

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".pdf": "application/pdf",
  ".zip": "application/zip"
};
const binaryExtensions = new Set([
  ".webp", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".wasm",
  ".woff", ".woff2", ".ttf", ".otf", ".mp4", ".mp3", ".pdf", ".zip"
]);

// worker.js embeds only root-level fallback assets. Nested command-center files
// are served by Wrangler's static-assets binding and must not inflate the Worker bundle.
const discovered = new Set();
for (const entry of readdirSync(publicRoot, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const fullPath = join(publicRoot, entry.name);
  const urlPath = "/" + entry.name;
  const extension = extname(entry.name).toLowerCase();
  const bytes = readFileSync(fullPath);
  const binary = binaryExtensions.has(extension);
  const prior = staticFiles[urlPath];
  staticFiles[urlPath] = {
    contentType: mimeTypes[extension] || prior?.contentType || "application/octet-stream",
    ...(binary ? { encoding: "base64" } : {}),
    body: binary ? bytes.toString("base64") : bytes.toString("utf8")
  };
  discovered.add(urlPath);
}

for (const urlPath of Object.keys(staticFiles)) {
  if (urlPath.slice(1).includes("/") || !discovered.has(urlPath)) delete staticFiles[urlPath];
}

const nextWorkerSource =
  workerSource.slice(0, jsonStart) +
  JSON.stringify(staticFiles) +
  workerSource.slice(jsonEnd);
writeFileSync(workerPath, nextWorkerSource, "utf8");
console.log(`Synchronized ${discovered.size} root public assets into worker.js; nested assets remain on the Wrangler static-assets binding.`);
