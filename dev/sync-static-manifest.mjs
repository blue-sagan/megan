import fs from "node:fs";
import path from "node:path";

const workerPath = "worker.js";
const src = fs.readFileSync(workerPath, "utf8");
const marker = "const STATIC_FILES = ";
const start = src.indexOf(marker) + marker.length;
let depth = 0, i = start, inStr = false, esc = false;
while (i < src.length) {
  const ch = src[i];
  if (inStr) {
    if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false;
  } else {
    if (ch === '"') inStr = true; else if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) break; }
  }
  i++;
}
const manifest = JSON.parse(src.slice(start, i + 1));

// Rebuild every entry from the repository files, honouring each entry's encoding.
const publicDir = "public";
for (const key of Object.keys(manifest)) {
  const filePath = path.join(publicDir, key.replace(/^\//, ""));
  if (!fs.existsSync(filePath)) { console.log("missing:", filePath); continue; }
  const bytes = fs.readFileSync(filePath);
  const entry = manifest[key];
  if (entry.encoding === "base64") {
    // Binary or deliberately-encoded asset: keep base64 of the exact bytes.
    entry.body = bytes.toString("base64");
  } else {
    entry.body = bytes.toString("utf8");
  }
  console.log("synced", key, "->", entry.encoding || "utf8", bytes.length, "bytes");
}

const json = JSON.stringify(manifest);
const out = src.slice(0, start) + json + src.slice(i + 1);
fs.writeFileSync(workerPath, out);
