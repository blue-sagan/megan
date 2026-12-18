import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function migrationFiles(directory) {
  return readdirSync(directory).filter((name) => name.endsWith(".sql")).sort();
}

function parseVersion(filename) {
  const match = /^(\d{14})_[A-Za-z0-9_]+\.sql$/.exec(filename);
  if (!match) throw new Error(`Invalid migration filename: ${filename}`);
  return match[1];
}

export function verifyExactMigrationBaseline({ activeDir, baselineDir }) {
  if (!activeDir || !baselineDir) throw new Error("activeDir and baselineDir are required.");
  const active = resolve(activeDir);
  const baseline = resolve(baselineDir);
  const baselineFiles = migrationFiles(baseline);
  const activeFiles = migrationFiles(active);
  if (!baselineFiles.length) throw new Error("The generated exact migration baseline is empty.");

  const baselineNames = new Set(baselineFiles);
  const versions = new Set();
  for (const filename of baselineFiles) {
    const version = parseVersion(filename);
    if (versions.has(version)) throw new Error(`duplicate migration version: ${version}`);
    versions.add(version);
    const activePath = resolve(active, filename);
    try {
      const activeBytes = readFileSync(activePath);
      const baselineBytes = readFileSync(resolve(baseline, filename));
      if (!activeBytes.equals(baselineBytes)) {
        throw new Error(`Migration ${filename} does not match exact baseline bytes.`);
      }
    } catch (error) {
      if (error.code === "ENOENT") throw new Error(`missing baseline migration: ${filename}`);
      throw error;
    }
  }

  const lastBaselineVersion = parseVersion(baselineFiles.at(-1));
  const additions = activeFiles.filter((filename) => !baselineNames.has(filename));
  for (const filename of additions) {
    const version = parseVersion(filename);
    if (versions.has(version)) throw new Error(`duplicate migration version: ${version}`);
    if (version <= lastBaselineVersion) {
      throw new Error(`Additive migration ${filename} must be newer than baseline ${lastBaselineVersion}.`);
    }
    versions.add(version);
  }

  return { baselineCount: baselineFiles.length, additions };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const activeIndex = process.argv.indexOf("--active-dir");
  const baselineIndex = process.argv.indexOf("--baseline-dir");
  const activeDir = activeIndex >= 0 ? process.argv[activeIndex + 1] : null;
  const baselineDir = baselineIndex >= 0 ? process.argv[baselineIndex + 1] : null;
  const result = verifyExactMigrationBaseline({ activeDir, baselineDir });
  process.stdout.write(JSON.stringify(result) + "\n");
}
