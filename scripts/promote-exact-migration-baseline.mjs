import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { buildExactMigrationBaseline } from "./prepare-exact-migration-baseline.mjs";

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export function promoteExactMigrationBaseline({ repoRoot = defaultRoot, confirm = false, replayVerified = false } = {}) {
  if (confirm !== true) {
    throw new Error("Explicit confirmation is required before promoting the exact migration baseline.");
  }
  if (replayVerified !== true) {
    throw new Error("A successful disposable Supabase replay is required before promoting the exact migration baseline.");
  }

  const root = resolve(repoRoot);
  const activeDir = join(root, "supabase/migrations");
  const archiveRoot = join(root, "supabase/migration-source-archive");
  const liveArchiveDir = join(archiveRoot, "live-applied");
  const candidateArchiveDir = join(archiveRoot, "repository-candidates/active-before-exact-baseline");
  const manifestPath = join(root, "docs/migration-source-recovery-manifest.json");
  const inventoryPath = join(root, "docs/live-migration-inventory.json");

  if (!existsSync(activeDir) || !existsSync(manifestPath) || !existsSync(inventoryPath)) {
    throw new Error("The repository is missing its active migrations directory or recovery inventories.");
  }
  if (existsSync(candidateArchiveDir) && readdirSync(candidateArchiveDir).length > 0) {
    throw new Error("The active-before-exact-baseline candidate archive already contains files; refusing to overwrite it.");
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
  if (!Array.isArray(manifest.records) || manifest.records.length !== 66 ||
      !Array.isArray(inventory.rows) || inventory.rows.length !== 66) {
    throw new Error("Both migration inventories must contain exactly 66 rows.");
  }

  const oldActiveFiles = readdirSync(activeDir).filter((name) => name.endsWith(".sql")).sort();
  const oldCandidateMap = new Map();
  const tempRoot = mkdtempSync(join(tmpdir(), "megan-promote-exact-baseline-"));
  const generatedDir = join(tempRoot, "migrations");

  try {
    const generated = buildExactMigrationBaseline({ repoRoot: root, outputDir: generatedDir });
    if (generated.count !== 66) throw new Error(`Expected 66 generated migrations, got ${generated.count}`);

    mkdirSync(candidateArchiveDir, { recursive: true });
    for (const filename of oldActiveFiles) {
      const source = join(activeDir, filename);
      const archived = join(candidateArchiveDir, filename);
      copyFileSync(source, archived);
      oldCandidateMap.set(`supabase/migrations/${filename}`, `supabase/migration-source-archive/repository-candidates/active-before-exact-baseline/${filename}`);
    }

    mkdirSync(liveArchiveDir, { recursive: true });
    const manifestByVersion = new Map(manifest.records.map((row) => [row.version, row]));
    const inventoryByVersion = new Map(inventory.rows.map((row) => [row.version, row]));
    const baselineReplay = {
      status: "passed",
      method: "Supabase CLI local stack: supabase start, supabase db reset --local, supabase migration list --local",
      migration_count: 66,
      database_major_version: 17,
      workflow: "Supabase exact migration baseline",
      production_touched: false
    };

    for (const filename of generated.files) {
      const [version, ...nameParts] = filename.replace(/\.sql$/, "").split("_");
      const name = nameParts.join("_");
      const manifestRow = manifestByVersion.get(version);
      const inventoryRow = inventoryByVersion.get(version);
      if (!manifestRow || !inventoryRow || manifestRow.name !== name || inventoryRow.name !== name) {
        throw new Error(`Generated migration has no matching inventory row: ${filename}`);
      }

      const bytes = readFileSync(join(generatedDir, filename));
      const sql = bytes.toString("utf8");
      const checksum = md5(bytes);
      const chars = [...sql].length;
      if (checksum !== manifestRow.live.md5 || checksum !== manifestRow.exact_source.md5 ||
          chars !== manifestRow.live.chars || chars !== manifestRow.exact_source.chars) {
        throw new Error(`Exact-source fingerprint changed during promotion: ${filename}`);
      }

      const archiveRelative = `supabase/migration-source-archive/live-applied/${filename}`;
      const archivePath = join(root, archiveRelative);
      if (existsSync(archivePath)) {
        const existing = readFileSync(archivePath);
        if (md5(existing) !== checksum) {
          throw new Error(`Canonical live-source archive already exists with different bytes: ${filename}`);
        }
      } else {
        writeFileSync(archivePath, bytes, { flag: "wx" });
      }

      const activeRelative = `supabase/migrations/${filename}`;
      manifestRow.live.bytes = bytes.length;
      manifestRow.exact_source = {
        ...manifestRow.exact_source,
        path: archiveRelative,
        md5: checksum,
        chars,
        bytes: bytes.length
      };
      manifestRow.repository_baseline = {
        path: activeRelative,
        md5: checksum,
        chars,
        bytes: bytes.length,
        content_match: "exact"
      };

      if (manifestRow.repository_candidate?.path && oldCandidateMap.has(manifestRow.repository_candidate.path)) {
        const originalPath = manifestRow.repository_candidate.path;
        manifestRow.repository_candidate = {
          ...manifestRow.repository_candidate,
          original_path: originalPath,
          path: oldCandidateMap.get(originalPath)
        };
      }

      inventoryRow.repository_file = activeRelative;
      inventoryRow.repository_md5 = checksum;
      inventoryRow.content_match = "exact";
      inventoryRow.repository_candidate_file = manifestRow.repository_candidate?.path || null;
      inventoryRow.repository_candidate_md5 = manifestRow.repository_candidate?.md5 || null;
      inventoryRow.repository_candidate_content_match = manifestRow.repository_candidate?.content_match || null;
      inventoryRow.source_archive_file = archiveRelative;
      inventoryRow.source_archive_md5 = checksum;
      inventoryRow.source_archive_bytes = bytes.length;
      inventoryRow.sql_bytes = bytes.length;
      inventoryRow.source_recovery = `Exact applied SQL is preserved at ${archiveRelative}; the active baseline copy has matching MD5, character count, and byte count.`;
      inventoryRow.action = `Promoted the exact applied SQL into the active 66-file baseline after a successful disposable Supabase replay. Original repository candidate: ${inventoryRow.repository_candidate_file || "none"}.`;
      inventoryRow.candidate_diff = manifestRow.verification?.candidate_diff || inventoryRow.candidate_diff || "No divergent repository candidate was recorded.";
    }

    for (const filename of oldActiveFiles) {
      rmSync(join(activeDir, filename));
    }
    for (const filename of generated.files) {
      copyFileSync(join(generatedDir, filename), join(activeDir, filename));
    }

    manifest.repository_baseline_complete = true;
    manifest.repository_baseline = baselineReplay;
    inventory.repository_baseline_complete = true;
    inventory.repository_file_count = 66;
    inventory.active_migration_files = 66;
    inventory.repository_baseline = baselineReplay;

    writeJson(manifestPath, manifest);
    writeJson(inventoryPath, inventory);

    return {
      promotedMigrations: generated.count,
      archivedCandidates: oldActiveFiles.length,
      exactSourceArchives: generated.count,
      totalBytes: generated.totalBytes,
      activeDirectory: "supabase/migrations",
      candidateArchive: "supabase/migration-source-archive/repository-candidates/active-before-exact-baseline"
    };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const confirmed = process.argv.includes("--confirm");
  const replayVerified = process.argv.includes("--replay-verified");
  const result = promoteExactMigrationBaseline({ confirm: confirmed, replayVerified });
  process.stdout.write(JSON.stringify(result) + "\n");
}
