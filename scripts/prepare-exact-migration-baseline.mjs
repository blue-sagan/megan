import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

export function buildExactMigrationBaseline({ repoRoot: root = repoRoot, outputDir }) {
  if (!outputDir) throw new Error("outputDir is required; never write a generated baseline over the repository migration directory.");

  const resolvedRoot = resolve(root);
  const resolvedOutput = resolve(outputDir);
  const activeMigrationDir = resolve(resolvedRoot, "supabase/migrations");
  if (resolvedOutput === activeMigrationDir) {
    throw new Error("Refusing to overwrite supabase/migrations; generate the baseline into a disposable directory.");
  }

  const manifestPath = join(resolvedRoot, "docs/migration-source-recovery-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.records) || manifest.records.length !== 66) {
    throw new Error("Expected the complete 66-row exact-source recovery manifest.");
  }

  mkdirSync(resolvedOutput, { recursive: true });
  const existingSql = readdirSync(resolvedOutput).filter((name) => name.endsWith(".sql"));
  if (existingSql.length) {
    throw new Error(`Output directory already contains SQL files: ${existingSql.join(", ")}`);
  }

  const seenVersions = new Set();
  const seenNames = new Set();
  const files = [];
  let totalBytes = 0;

  const records = [...manifest.records].sort((a, b) => a.version.localeCompare(b.version));
  for (const row of records) {
    if (!/^\d{14}$/.test(row.version || "")) {
      throw new Error(`Invalid migration version: ${row.version}`);
    }
    if (!/^[A-Za-z0-9_]+$/.test(row.name || "")) {
      throw new Error(`Unsafe migration name for ${row.version}: ${row.name}`);
    }
    if (seenVersions.has(row.version)) throw new Error(`Duplicate migration version: ${row.version}`);
    seenVersions.add(row.version);

    const filename = `${row.version}_${row.name}.sql`;
    if (seenNames.has(filename)) throw new Error(`Duplicate generated filename: ${filename}`);
    seenNames.add(filename);

    const sourceRelative = row.exact_source?.path;
    if (!sourceRelative) throw new Error(`Missing exact source path for ${row.version}`);
    const sourcePath = resolve(resolvedRoot, sourceRelative);
    if (!sourcePath.startsWith(resolvedRoot + sep) || !existsSync(sourcePath)) {
      throw new Error(`Exact source is missing or outside the repository for ${row.version}: ${sourceRelative}`);
    }

    const bytes = readFileSync(sourcePath);
    const sql = bytes.toString("utf8");
    const actualMd5 = md5(bytes);
    const actualChars = [...sql].length;
    const actualBytes = bytes.length;
    const expectedMd5 = row.live?.md5;
    const expectedChars = row.live?.chars;
    const expectedBytes = row.live?.bytes ?? row.exact_source?.bytes;

    if (actualMd5 !== expectedMd5 || actualMd5 !== row.exact_source?.md5) {
      throw new Error(`Exact-source MD5 mismatch for ${row.version}: ${actualMd5}`);
    }
    if (actualChars !== expectedChars || actualChars !== row.exact_source?.chars) {
      throw new Error(`Exact-source character-count mismatch for ${row.version}: ${actualChars}`);
    }
    if (expectedBytes !== undefined && actualBytes !== expectedBytes) {
      throw new Error(`Exact-source byte-count mismatch for ${row.version}: ${actualBytes}`);
    }

    const targetPath = join(resolvedOutput, filename);
    writeFileSync(targetPath, bytes, { flag: "wx" });
    files.push(filename);
    totalBytes += actualBytes;
  }

  return { count: files.length, totalBytes, files };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const outputIndex = process.argv.indexOf("--output-dir");
  const outputDir = outputIndex >= 0 ? process.argv[outputIndex + 1] : null;
  if (!outputDir) {
    throw new Error("Usage: node scripts/prepare-exact-migration-baseline.mjs --output-dir <disposable-directory>");
  }
  const summary = buildExactMigrationBaseline({ outputDir });
  process.stdout.write(JSON.stringify({
    count: summary.count,
    totalBytes: summary.totalBytes,
    first: summary.files[0],
    last: summary.files.at(-1)
  }) + "\n");
}
