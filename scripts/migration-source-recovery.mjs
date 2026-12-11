#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const inventoryPath = resolve(repoRoot, "docs/live-migration-inventory.json");
const recoveryManifestPath = resolve(repoRoot, "docs/migration-source-recovery-manifest.json");
const archiveRoot = resolve(repoRoot, "supabase/migration-source-archive/live-applied");
const DEFAULT_CHUNK_SIZE = 6000;

function fail(message) {
  console.error(`migration-source-recovery: ${message}`);
  process.exitCode = 1;
}

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

function inventory() {
  return JSON.parse(readFileSync(inventoryPath, "utf8"));
}

function recordFor(version) {
  const row = inventory().rows.find((entry) => entry.version === version);
  if (!row) throw new Error(`version not found in inventory: ${version}`);
  if (!/^\d{14}$/.test(row.version) || !/^[a-z0-9_]+$/.test(row.name)) {
    throw new Error(`unsafe version/name in inventory: ${version}`);
  }
  return row;
}

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function makePlan(row, chunkSize) {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 10000) {
    throw new Error("chunk size must be an integer from 1 through 10000 characters");
  }
  const queries = [];
  for (let offset = 0; offset < row.sql_chars; offset += chunkSize) {
    const length = Math.min(chunkSize, row.sql_chars - offset);
    const sqlStart = offset + 1; // PostgreSQL substring(text FROM n FOR m) is one-based.
    queries.push({
      start_char: offset, // Manifest offsets are zero-based, half-open ranges.
      end_char: offset + length,
      query: `select version, name, length(statements[1]) as original_chars, md5(statements[1]) as original_md5, ${offset}::integer as start_char, char_length(substring(statements[1] from ${sqlStart} for ${length})) as chunk_char_length, encode(convert_to(substring(statements[1] from ${sqlStart} for ${length}), 'UTF8'), 'base64') as chunk_b64 from supabase_migrations.schema_migrations where version = ${sqlLiteral(row.version)};`,
    });
  }
  return {
    read_only: true,
    project_ref: inventory().project_ref,
    version: row.version,
    name: row.name,
    original_chars: row.sql_chars,
    original_md5: row.live_md5,
    chunk_size_chars: chunkSize,
    query_count: queries.length,
    queries,
  };
}

function strictBase64(value, index) {
  if (typeof value !== "string") throw new Error(`chunk ${index}: chunk_b64 must be a string`);
  const normalized = value.replace(/\s+/g, "");
  if (!normalized || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(normalized)) {
    throw new Error(`chunk ${index}: invalid base64 payload`);
  }
  const bytes = Buffer.from(normalized, "base64");
  if (bytes.toString("base64") !== normalized) throw new Error(`chunk ${index}: non-canonical base64 payload`);
  return bytes;
}

function verifyChunks(input, row) {
  const chunks = Array.isArray(input) ? input : input?.chunks;
  if (!Array.isArray(chunks) || chunks.length === 0) throw new Error("input must contain a non-empty chunks array");
  if (!Array.isArray(input) && input.version !== row.version) throw new Error("input version does not match requested inventory row");

  const seenStarts = new Set();
  const decoded = chunks.map((chunk, index) => {
    const { start_char: start, chunk_char_length: length, original_chars: originalChars, original_md5: originalMd5 } = chunk;
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 1) {
      throw new Error(`chunk ${index}: invalid start_char or chunk_char_length`);
    }
    if (seenStarts.has(start)) throw new Error(`duplicate chunk start offset: ${start}`);
    seenStarts.add(start);
    if (originalChars !== row.sql_chars || originalMd5 !== row.live_md5) {
      throw new Error(`chunk ${index}: live row length/MD5 does not match inventory`);
    }
    const bytes = strictBase64(chunk.chunk_b64, index);
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error(`chunk ${index}: payload is not valid UTF-8`);
    }
    const actualChars = [...text].length;
    if (actualChars !== length) throw new Error(`chunk ${index}: declared ${length} chars, decoded ${actualChars}`);
    return { start, end: start + length, bytes };
  }).sort((a, b) => a.start - b.start);

  let cursor = 0;
  for (const chunk of decoded) {
    if (chunk.start < cursor) throw new Error(`overlapping or duplicated chunk range at ${chunk.start}`);
    if (chunk.start > cursor) throw new Error(`missing chunk range [${cursor}, ${chunk.start})`);
    cursor = chunk.end;
  }
  if (cursor !== row.sql_chars) throw new Error(`missing trailing chunk range [${cursor}, ${row.sql_chars})`);

  const bytes = Buffer.concat(decoded.map((chunk) => chunk.bytes));
  const sql = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const actualChars = [...sql].length;
  const actualMd5 = md5(bytes);
  if (actualChars !== row.sql_chars) throw new Error(`reassembled character count mismatch: ${actualChars} != ${row.sql_chars}`);
  if (actualMd5 !== row.live_md5) throw new Error(`reassembled MD5 mismatch: ${actualMd5} != ${row.live_md5}`);
  return { bytes, actualChars, actualMd5, chunks: decoded };
}

function atomicWriteNew(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) {
    const existing = readFileSync(path);
    if (!existing.equals(bytes)) throw new Error(`refusing to overwrite existing file with different bytes: ${path}`);
    return false;
  }
  const temporary = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(temporary, bytes, { flag: "wx" });
    renameSync(temporary, path);
  } catch (error) {
    if (existsSync(temporary)) unlinkSync(temporary);
    throw error;
  }
  return true;
}

function buildRecoveryManifest(previous = null) {
  const snapshot = inventory();
  const previousRows = new Map((previous?.records ?? []).map((entry) => [entry.version, entry]));
  const records = snapshot.rows.map((row) => {
    const prior = previousRows.get(row.version);
    let exactSource = null;
    let sourceStatus = "unrecovered";
    let verification = null;
    const archiveRelativePath = row.source_archive_file ?? `supabase/migration-source-archive/live-applied/${row.version}_${row.name}.sql`;
    const archivePath = resolve(repoRoot, archiveRelativePath);
    const candidatePath = row.repository_file ? resolve(repoRoot, row.repository_file) : null;

    if (existsSync(archivePath)) {
      const bytes = readFileSync(archivePath);
      const chars = [...new TextDecoder("utf-8", { fatal: true }).decode(bytes)].length;
      const digest = md5(bytes);
      if (digest !== row.live_md5 || chars !== row.sql_chars) {
        throw new Error(`inventory-referenced archive failed live fingerprint/length check: ${row.version}`);
      }
      exactSource = { path: archiveRelativePath, md5: digest, chars, bytes: bytes.length };
      sourceStatus = "exact-source-verified";
      verification = prior?.verification ?? {
        method: "existing independently fingerprint-verified archive",
        md5: digest,
        chars,
        candidate_diff: row.candidate_diff ?? null,
      };
    } else if (candidatePath && existsSync(candidatePath)) {
      const bytes = readFileSync(candidatePath);
      const chars = [...new TextDecoder("utf-8", { fatal: true }).decode(bytes)].length;
      const digest = md5(bytes);
      if (digest === row.live_md5 && chars === row.sql_chars) {
        exactSource = { path: row.repository_file, md5: digest, chars, bytes: bytes.length };
        sourceStatus = "exact-source-verified";
        verification = prior?.verification ?? { method: "repository candidate independently fingerprint-verified", md5: digest, chars };
      }
    }

    const record = {
      version: row.version,
      name: row.name,
      live: { chars: row.sql_chars, md5: row.live_md5 },
      source_status: sourceStatus,
      exact_source: exactSource,
      repository_candidate: row.repository_file ? {
        path: row.repository_file,
        md5: row.repository_md5,
        content_match: row.content_match,
      } : null,
      verification,
    };
    if (prior?.chunk_evidence) record.chunk_evidence = prior.chunk_evidence;
    if (sourceStatus !== "exact-source-verified") {
      record.blocker = row.repository_file
        ? "Candidate exists but does not match the live fingerprint; exact live SQL export has not been verified."
        : "No repository candidate or exact live SQL archive is present; exact live SQL export has not been verified.";
    }
    return record;
  });
  return {
    format: 1,
    project_ref: snapshot.project_ref,
    generated_at: new Date().toISOString(),
    inventory_rows: snapshot.row_count,
    recovery_counts: {
      exact_sources_verified: records.filter((record) => record.source_status === "exact-source-verified").length,
      exact_sources_unrecovered: records.filter((record) => record.source_status !== "exact-source-verified").length,
    },
    records,
  };
}

function writeManifest(manifest) {
  const temporary = `${recoveryManifestPath}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  renameSync(temporary, recoveryManifestPath);
}

function persistInventoryRecovery(row, verification, sourcePath) {
  const snapshot = inventory();
  const target = snapshot.rows.find((entry) => entry.version === row.version);
  if (!target || target.live_md5 !== verification.actualMd5 || target.sql_chars !== verification.actualChars) {
    throw new Error(`inventory changed or does not match verified source: ${row.version}`);
  }
  target.source_archive_file = sourcePath;
  target.source_archive_md5 = verification.actualMd5;
  target.source_recovery = `Exact live SQL archived at ${sourcePath}; archive MD5 and character length match the live row.`;
  target.action = "Preserve the applied historical SQL in the live-applied archive; keep any divergent candidate unchanged. Do not replay or consolidate versions.";
  if (target.repository_file && target.repository_md5 !== target.live_md5) {
    target.candidate_diff = `Candidate MD5 ${target.repository_md5} differs from live MD5 ${target.live_md5}; detailed SQL difference review remains pending.`;
  }
  const archivedMismatches = snapshot.rows.filter((entry) => entry.content_match === "mismatch" && entry.source_archive_md5 === entry.live_md5).length;
  const archivedSeeds = snapshot.rows.filter((entry) => entry.name.startsWith("seed_") && entry.source_archive_md5 === entry.live_md5).length;
  const exactSources = snapshot.rows.filter((entry) => entry.content_match === "exact" || entry.source_archive_md5 === entry.live_md5).length;
  snapshot.source_recovery_counts = {
    live_rows: snapshot.row_count,
    exact_repository_or_archive_sources: exactSources,
    exact_sources_still_unrecovered: snapshot.row_count - exactSources,
    mismatch_candidate_rows_with_exact_archive: archivedMismatches,
    mismatch_candidate_rows_without_exact_archive: snapshot.rows.filter((entry) => entry.content_match === "mismatch").length - archivedMismatches,
    large_seed_rows_without_export: snapshot.rows.filter((entry) => entry.name.startsWith("seed_")).length - archivedSeeds,
  };
  const temporary = `${inventoryPath}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: "wx" });
  renameSync(temporary, inventoryPath);
}

function saveManifest(row, verification, sourcePath) {
  const previous = existsSync(recoveryManifestPath)
    ? JSON.parse(readFileSync(recoveryManifestPath, "utf8"))
    : null;
  if (previous && (previous.project_ref !== inventory().project_ref || !Array.isArray(previous.records))) {
    throw new Error("recovery manifest is malformed or belongs to another project");
  }
  const manifest = buildRecoveryManifest(previous);
  const record = manifest.records.find((entry) => entry.version === row.version);
  if (!record || record.source_status !== "exact-source-verified" || record.exact_source.path !== sourcePath) {
    throw new Error(`verified source did not appear in generated manifest: ${row.version}`);
  }
  const evidence = {
    method: "read-only Supabase SELECT with independently verified base64 UTF-8 chunks",
    chunk_ranges: verification.chunks.map(({ start, end }) => [start, end]),
    chunk_count: verification.chunks.length,
    source_chars: verification.actualChars,
    source_bytes: verification.bytes.length,
    source_md5: verification.actualMd5,
  };
  if (record.chunk_evidence && JSON.stringify(record.chunk_evidence) !== JSON.stringify(evidence)) {
    throw new Error(`manifest already has different chunk evidence for ${row.version}; refusing to replace it`);
  }
  record.chunk_evidence = evidence;
  writeManifest(manifest);
}

function usage() {
  console.error(`Usage:
  node scripts/migration-source-recovery.mjs plan <14-digit-version> [--chunk-size 6000]
  node scripts/migration-source-recovery.mjs verify <chunk-export.json> [--version <14-digit-version>]
  node scripts/migration-source-recovery.mjs manifest

The plan command prints one read-only SQL query per bounded chunk for execution in the authorized Supabase connector.
The verify command accepts {"version":"...","chunks":[{"original_chars":N,"original_md5":"...","start_char":0,"chunk_char_length":N,"chunk_b64":"..."}]}; it writes only after complete coverage and matching inventory fingerprint.`);
}

function main(args) {
  const [command, value, ...options] = args;
  if (!command || command === "--help" || command === "-h") return usage();
  if (command === "plan") {
    if (!/^\d{14}$/.test(value ?? "")) throw new Error("plan requires a 14-digit live migration version");
    let chunkSize = DEFAULT_CHUNK_SIZE;
    for (let index = 0; index < options.length; index += 1) {
      if (options[index] === "--chunk-size") chunkSize = Number(options[++index]);
      else throw new Error(`unknown option: ${options[index]}`);
    }
    const row = recordFor(value);
    process.stdout.write(`${JSON.stringify(makePlan(row, chunkSize), null, 2)}\n`);
    return;
  }
  if (command === "manifest") {
    const manifest = buildRecoveryManifest(existsSync(recoveryManifestPath) ? JSON.parse(readFileSync(recoveryManifestPath, "utf8")) : null);
    writeManifest(manifest);
    process.stdout.write(`${JSON.stringify({ path: "docs/migration-source-recovery-manifest.json", ...manifest.recovery_counts }, null, 2)}\n`);
    return;
  }
  if (command === "verify") {
    if (!value) throw new Error("verify requires a JSON chunk-export path");
    let versionOption;
    for (let index = 0; index < options.length; index += 1) {
      if (options[index] === "--version") versionOption = options[++index];
      else throw new Error(`unknown option: ${options[index]}`);
    }
    const inputPath = resolve(value);
    const input = JSON.parse(readFileSync(inputPath, "utf8"));
    const version = versionOption ?? input.version;
    if (!/^\d{14}$/.test(version ?? "")) throw new Error("version missing; provide input.version or --version");
    const row = recordFor(version);
    const verification = verifyChunks(input, row);
    const target = resolve(archiveRoot, `${row.version}_${row.name}.sql`);
    const sourcePath = `supabase/migration-source-archive/live-applied/${basename(target)}`;
    const created = atomicWriteNew(target, verification.bytes);
    const previousInventory = readFileSync(inventoryPath);
    const previousManifest = existsSync(recoveryManifestPath) ? readFileSync(recoveryManifestPath) : null;
    try {
      persistInventoryRecovery(row, verification, sourcePath);
      saveManifest(row, verification, sourcePath);
    } catch (error) {
      if (created && existsSync(target)) unlinkSync(target);
      writeFileSync(inventoryPath, previousInventory);
      if (previousManifest) writeFileSync(recoveryManifestPath, previousManifest);
      else if (existsSync(recoveryManifestPath)) unlinkSync(recoveryManifestPath);
      throw error;
    }
    process.stdout.write(`${JSON.stringify({ verified: true, created, version: row.version, chars: verification.actualChars, bytes: verification.bytes.length, md5: verification.actualMd5, source_path: sourcePath, chunk_count: verification.chunks.length }, null, 2)}\n`);
    return;
  }
  throw new Error(`unknown command: ${command}`);
}

export { buildRecoveryManifest, makePlan, verifyChunks };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    fail(error.message);
  }
}
