import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const migrationsDir = join(repoRoot, "supabase/migrations");
const inventoryPath = join(repoRoot, "docs/live-migration-inventory.json");
const reportPath = join(repoRoot, "docs/migration-reconciliation.md");
const recoveryManifestPath = join(repoRoot, "docs/migration-source-recovery-manifest.json");
const recoveryManifest = JSON.parse(readFileSync(recoveryManifestPath, "utf8"));
const setupPath = join(repoRoot, "docs/execution-engine.md");
const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
const inventoryRows = inventory.rows;
const migrationFiles = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql"));

const DESKTOP_BASE = {
  version: "20261211101538",
  file: "20261211101538_megan_desktop_agent.sql",
  chars: 16270,
  md5: "0e2b232566b958c163dd00c4132570db",
};
const DESKTOP_UPGRADE = {
  version: "20261211102440",
  file: "20261211102440_megan_desktop_agent_upgrade.sql",
  chars: 18070,
  md5: "0054d8bb41eae7f63a83a426bdcdd8ed",
};
const COMPOSIO_PENDING = {
  version: "20261209232418",
  file: "20261209232418_megan_composio_pending_actions.sql",
  chars: 1459,
  md5: "8c6f0d38e6d4ad6a54a2800d2248c911",
};

function md5(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

function rowFor(version) {
  return inventoryRows.find((row) => row.version === version);
}

function duplicateTimestampVersions(names) {
  const counts = new Map();
  for (const name of names) {
    const version = name.match(/^(\d{14})_/)?.[1];
    if (version) counts.set(version, (counts.get(version) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([version]) => version).sort();
}

function sqlTokens(sql) {
  const tokens = [];
  let index = 0;
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];

    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (char === "-" && next === "-") {
      index += 2;
      while (index < sql.length && sql[index] !== "\n") index++;
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      let depth = 1;
      while (index < sql.length && depth > 0) {
        if (sql[index] === "/" && sql[index + 1] === "*") {
          depth++;
          index += 2;
        } else if (sql[index] === "*" && sql[index + 1] === "/") {
          depth--;
          index += 2;
        } else {
          index++;
        }
      }
      continue;
    }

    if (char === "$") {
      const delimiter = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)?.[0];
      if (delimiter) {
        const close = sql.indexOf(delimiter, index + delimiter.length);
        const bodyEnd = close < 0 ? sql.length : close;
        tokens.push("dollar-open:" + delimiter);
        tokens.push(...sqlTokens(sql.slice(index + delimiter.length, bodyEnd)));
        tokens.push("dollar-close:" + delimiter);
        index = close < 0 ? sql.length : close + delimiter.length;
        continue;
      }
    }

    if (char === "'" || char === '"') {
      const quote = char;
      let end = index + 1;
      while (end < sql.length) {
        if (sql[end] === quote) {
          if (sql[end + 1] === quote) {
            end += 2;
            continue;
          }
          end++;
          break;
        }
        if (sql[end] === "\\" && quote === "'" && end + 1 < sql.length) {
          end += 2;
          continue;
        }
        end++;
      }
      tokens.push((quote === "'" ? "string:" : "identifier:") + sql.slice(index, end));
      index = end;
      continue;
    }

    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < sql.length && /[A-Za-z0-9_$]/.test(sql[end])) end++;
      tokens.push(sql.slice(index, end).toLowerCase());
      index = end;
      continue;
    }

    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(next || ""))) {
      const number = sql.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/)?.[0];
      if (number) {
        tokens.push(number.toLowerCase());
        index += number.length;
        continue;
      }
    }

    const operators = ["->>", "#>>", "!~~*", "~~*", "!~~", "::", "->", "#>", "<=", ">=", "<>", "!=", "||", "&&", "@>", "<@", "=>", ":=", "!~*", "!~", "~*"];
    const operator = operators.find((candidate) => sql.startsWith(candidate, index));
    if (operator) {
      tokens.push(operator);
      index += operator.length;
      continue;
    }

    tokens.push(char);
    index++;
  }
  return tokens;
}

function validateInventory(snapshot, expectedCount = 66) {
  const errors = [];
  if (!snapshot.inventory_complete) errors.push("incomplete_inventory");
  if (snapshot.row_count !== expectedCount || snapshot.rows.length !== expectedCount) {
    errors.push("inventory_row_count_mismatch");
  }
  const versions = snapshot.rows.map((row) => row.version);
  if (new Set(versions).size !== versions.length) errors.push("duplicate_live_version");

  for (const row of snapshot.rows) {
    if (!row.version || !row.name || !row.live_md5 || !row.sql_chars || !row.source_recovery || !row.action) {
      errors.push(`incomplete_mapping:${row.version ?? "unknown"}`);
    }
    if (!row.repository_file) {
      if (row.repository_md5 !== null || row.content_match !== "missing") {
        errors.push(`missing_file_mapping_inconsistent:${row.version}`);
      }
      continue;
    }

    const filePath = join(repoRoot, row.repository_file);
    if (!existsSync(filePath)) {
      errors.push(`repository_file_missing:${row.version}`);
      continue;
    }
    const actualMd5 = md5(readFileSync(filePath));
    if (actualMd5 !== row.repository_md5) errors.push(`repository_fingerprint_mismatch:${row.version}`);
    const expectedMatch = actualMd5 === row.live_md5 ? "exact" : "mismatch";
    if (row.content_match !== expectedMatch) errors.push(`content_match_mismatch:${row.version}`);

    if (row.source_archive_file) {
      const archivePath = join(repoRoot, row.source_archive_file);
      if (!existsSync(archivePath)) errors.push(`source_archive_missing:${row.version}`);
      else {
        const archiveBytes = readFileSync(archivePath);
        if (md5(archiveBytes) !== row.source_archive_md5 || row.source_archive_md5 !== row.live_md5) {
          errors.push(`source_archive_fingerprint_mismatch:${row.version}`);
        }
        if (archiveBytes.length !== row.source_archive_bytes) errors.push(`source_archive_length_mismatch:${row.version}`);
      }
      if (row.repository_candidate_file) {
        const candidatePath = join(repoRoot, row.repository_candidate_file);
        if (!existsSync(candidatePath)) errors.push(`repository_candidate_missing:${row.version}`);
        else if (row.repository_candidate_md5 && md5(readFileSync(candidatePath)) !== row.repository_candidate_md5) {
          errors.push(`repository_candidate_fingerprint_mismatch:${row.version}`);
        }
      }
      if (!row.candidate_diff) errors.push(`candidate_diff_missing:${row.version}`);
    }
  }
  return errors;
}

test("the read-only live history snapshot is complete and every row is mapped", () => {
  assert.equal(inventory.project_ref, "izikbvbjndjviljentqs");
  assert.equal(inventory.inventory_complete, true);
  assert.equal(inventory.row_count, 66);
  assert.equal(inventoryRows.length, 66);
  assert.equal(new Set(inventoryRows.map((row) => row.version)).size, 66);
  assert.deepEqual(validateInventory(inventory), []);
  assert.ok(inventoryRows.every((row) => row.statement_count === 1));
  assert.ok(inventoryRows.every((row) => row.content_match === "exact" && /promoted the exact applied SQL/i.test(row.action)));

  const counts = Object.fromEntries(
    ["exact", "mismatch", "missing"].map((status) => [
      status,
      inventoryRows.filter((row) => row.content_match === status).length,
    ]),
  );
  assert.deepEqual(counts, { exact: 66, mismatch: 0, missing: 0 });
  assert.deepEqual(inventory.source_recovery_counts, {
    live_rows: 66,
    exact_repository_or_archive_sources: 66,
    exact_sources_still_unrecovered: 0,
    mismatch_candidate_rows_with_exact_archive: 23,
    mismatch_candidate_rows_without_exact_archive: 0,
    large_seed_rows_without_export: 0,
  });
  assert.equal(inventoryRows.filter((row) => row.source_archive_file).length, 66);
  assert.equal(
    inventoryRows.filter((row) => row.repository_candidate_file).length,
    recoveryManifest.records.filter((row) => row.repository_candidate?.path).length
  );
  assert.equal(inventory.repository_baseline_complete, true);
  assert.equal(inventory.repository_file_count, 66);
  assert.equal(inventory.active_migration_files, 66);
});

test("missing files, duplicate versions, and fingerprint drift are reported by the validator", () => {
  const partial = structuredClone(inventory);
  partial.inventory_complete = false;
  partial.rows = partial.rows.slice(0, -1);
  assert.ok(validateInventory(partial).includes("incomplete_inventory"));
  assert.ok(validateInventory(partial).includes("inventory_row_count_mismatch"));

  const duplicate = structuredClone(inventory);
  duplicate.rows.push(structuredClone(duplicate.rows[0]));
  assert.ok(validateInventory(duplicate).includes("duplicate_live_version"));
  assert.ok(validateInventory(duplicate).includes("inventory_row_count_mismatch"));

  const missingFile = structuredClone(inventory);
  const knownFileRow = missingFile.rows.find((row) => row.repository_file);
  knownFileRow.repository_file = "supabase/migrations/not-a-real-file.sql";
  assert.ok(validateInventory(missingFile).includes(`repository_file_missing:${knownFileRow.version}`));

  const badFingerprint = structuredClone(inventory);
  const exactRow = badFingerprint.rows.find((row) => row.content_match === "exact");
  exactRow.repository_md5 = "00000000000000000000000000000000";
  exactRow.content_match = "mismatch";
  assert.ok(validateInventory(badFingerprint).includes(`repository_fingerprint_mismatch:${exactRow.version}`));
  assert.ok(validateInventory(badFingerprint).includes(`content_match_mismatch:${exactRow.version}`));
});

test("Composio sessions export preserves the exact 843-byte applied statement", () => {
  const row = rowFor("20261209231905");
  assert.equal(row.name, "megan_composio_sessions");
  assert.equal(row.sql_chars, 843);
  assert.equal(row.live_md5, "0a0dc9bd0bac8e7385c0642728c17fa3");
  const live = readFileSync(join(repoRoot, row.source_archive_file));
  assert.equal(live.length, 843);
  assert.equal(live[0], 0x0a, "the live statement's leading LF must be preserved");
  assert.equal([...live].filter((byte) => byte === 0x0a).length, 19);
  assert.equal(live.includes(0x0d), false);
  assert.equal(md5(live), row.live_md5);

  const active = readFileSync(join(repoRoot, row.repository_file));
  assert.equal(active.length, 843);
  assert.equal(md5(active), row.live_md5);

  const candidate = readFileSync(join(repoRoot, row.repository_candidate_file));
  assert.equal(candidate.length, 842);
  assert.notEqual(md5(candidate), row.live_md5);
  assert.notEqual(candidate[0], 0x0a);
});

test("desktop-agent sources use distinct applied versions, names, and exact fingerprints", () => {
  const basePath = join(migrationsDir, DESKTOP_BASE.file);
  const upgradePath = join(migrationsDir, DESKTOP_UPGRADE.file);
  assert.ok(existsSync(basePath));
  assert.ok(existsSync(upgradePath));
  assert.notEqual(DESKTOP_BASE.file, DESKTOP_UPGRADE.file);
  assert.notEqual(DESKTOP_BASE.md5, DESKTOP_UPGRADE.md5);
  assert.equal(readFileSync(basePath).length, DESKTOP_BASE.chars);
  assert.equal(md5(readFileSync(basePath)), DESKTOP_BASE.md5);
  assert.equal(readFileSync(upgradePath).length, DESKTOP_UPGRADE.chars);
  assert.equal(md5(readFileSync(upgradePath)), DESKTOP_UPGRADE.md5);
  assert.equal(rowFor(DESKTOP_BASE.version).repository_file, `supabase/migrations/${DESKTOP_BASE.file}`);
  assert.equal(rowFor(DESKTOP_UPGRADE.version).repository_file, `supabase/migrations/${DESKTOP_UPGRADE.file}`);

  assert.ok(!migrationFiles.includes("20261211193000_megan_desktop_agent.sql"));
  assert.ok(!migrationFiles.includes("20261211101538_megan_desktop_agent_upgrade.sql"));
  assert.deepEqual(
    migrationFiles.filter((name) => name.includes("megan_desktop_agent")).sort(),
    [DESKTOP_BASE.file, DESKTOP_UPGRADE.file].sort(),
  );
});

test("Composio pending-actions SQL was recovered from its applied row without changing the fingerprint", () => {
  const row = rowFor(COMPOSIO_PENDING.version);
  const bytes = readFileSync(join(migrationsDir, COMPOSIO_PENDING.file));
  assert.equal(row.name, "megan_composio_pending_actions");
  assert.equal(row.repository_file, `supabase/migrations/${COMPOSIO_PENDING.file}`);
  assert.equal(row.sql_chars, COMPOSIO_PENDING.chars);
  assert.equal(row.live_md5, COMPOSIO_PENDING.md5);
  assert.equal(bytes.length, COMPOSIO_PENDING.chars);
  assert.equal(md5(bytes), COMPOSIO_PENDING.md5);
});

test("all 30 platform-skill seed statements stay separate and have exact archived sources", () => {
  const seeds = inventoryRows.filter((row) => row.name.startsWith("seed_megan_platform_skills_"));
  assert.equal(seeds.length, 30);
  assert.ok(seeds.every((row) => row.content_match === "exact" && row.repository_file !== null));
  assert.ok(seeds.every((row) => row.source_archive_file && row.source_archive_md5 === row.live_md5 && row.source_archive_bytes > 0));
  assert.ok(seeds.every((row) => row.statement_count === 1 && row.sql_chars > 0 && /^[a-f0-9]{32}$/.test(row.live_md5)));
  for (const row of seeds) {
    const bytes = readFileSync(join(repoRoot, row.source_archive_file));
    assert.equal(md5(bytes), row.live_md5, `${row.version} archive must match its applied SQL MD5`);
    assert.equal(bytes.length, row.source_archive_bytes, `${row.version} archive byte length must match`);
  }
  assert.deepEqual(inventory.platform_seed_review, {
    record_count: 30,
    one_statement_rows: 30,
    platform_skill_insert_rows: 30,
    jsonb_recordset_rows: 30,
    conflict_update_rows: 30,
    min_sql_chars: 15606,
    max_sql_chars: 214086,
    total_sql_chars: 3665190,
    source_export_status: "all 30 distinct applied seed statements are archived and independently verified against each live row's character length, byte length, and MD5; no SQL was regenerated, consolidated, or replayed",
  });
  assert.equal(rowFor("20261209235945").name, "seed_provider_platform_skill_catalog");
  assert.equal(rowFor("20261209235945").content_match, "exact");
});

test("recently recovered candidates are checked with quote-preserving SQL tokenization", () => {
  const tokenIdentical = [
    "20261209172825", "20261209230639", "20261210004417",
    "20261210194627", "20261210194723", "20261210203408", "20261211061316",
  ];
  const materiallyDifferent = ["20261209170134", "20261209172620"];

  for (const version of tokenIdentical) {
    const row = rowFor(version);
    assert.ok(row.repository_candidate_file && row.source_archive_file, version);
    const candidate = sqlTokens(readFileSync(join(repoRoot, row.repository_candidate_file), "utf8"));
    const applied = sqlTokens(readFileSync(join(repoRoot, row.source_archive_file), "utf8"));
    assert.deepEqual(candidate, applied, version);

    const manifestRow = recoveryManifest.records.find((entry) => entry.version === version);
    assert.equal(manifestRow.verification.candidate_review, "token-identical");
    assert.match(manifestRow.verification.candidate_diff, /identical token sequences/i);
  }

  for (const version of materiallyDifferent) {
    const row = rowFor(version);
    assert.ok(row.repository_candidate_file && row.source_archive_file, version);
    const candidate = sqlTokens(readFileSync(join(repoRoot, row.repository_candidate_file), "utf8"));
    const applied = sqlTokens(readFileSync(join(repoRoot, row.source_archive_file), "utf8"));
    assert.notDeepEqual(candidate, applied, version);

    const manifestRow = recoveryManifest.records.find((entry) => entry.version === version);
    assert.equal(manifestRow.verification.candidate_review, "material-token-difference");
    assert.match(manifestRow.verification.candidate_diff, /substantive token differences/i);
  }
});

test("duplicate repository timestamp versions are quarantined with an explicit mapping", () => {
  assert.deepEqual(duplicateTimestampVersions(migrationFiles), []);
  assert.deepEqual(duplicateTimestampVersions(["20261210120000_a.sql", "20261210120000_b.sql"]), ["20261210120000"]);
  assert.deepEqual(inventory.filename_collisions_resolved.map((item) => item.version_prefix), ["20261210120000", "20261210150000"]);
  assert.ok(inventory.filename_collisions_resolved.every((item) => item.active_cli_migration === false));

  const archived = [
    "supabase/migration-source-archive/20261210120000_megan_memory_conversation_controls.sql",
    "supabase/migration-source-archive/20261210120000_megan_platform_skill_catalog.sql",
    "supabase/migration-source-archive/20261210150000_megan_voice_preferences.sql",
    "supabase/migration-source-archive/20261210150000_seed_community_specialist_skills.sql",
  ];
  for (const file of archived) {
    assert.ok(existsSync(join(repoRoot, file)), `${file} must remain preserved outside the CLI scan`);
    assert.ok(!migrationFiles.includes(file.split("/").at(-1)));
    const row = inventoryRows.find((entry) => entry.repository_candidate_file === file);
    assert.ok(row, `${file} must have a live-row candidate mapping`);
    assert.equal(md5(readFileSync(join(repoRoot, file))), row.repository_candidate_md5);
  }

  assert.equal(inventory.repository_baseline_complete, true);
  const report = readFileSync(reportPath, "utf8");
  assert.match(report, /Duplicate-prefix resolution map/);
  assert.match(report, /30 platform-skill seed records/);
  assert.match(report, /Composio pending-actions migration/);
  assert.match(report, /66-file exact migration baseline/i);
  assert.match(report, /replayed successfully in a disposable local Supabase/i);
});

test("setup distinguishes existing production from fresh databases and prevents replay", () => {
  const docs = readFileSync(setupPath, "utf8");
  assert.match(docs, /Do not reapply them/);
  assert.match(docs, /supabase db push/);
  assert.match(docs, /66-file exact migration baseline/);
  assert.match(docs, /disposable local Supabase replay/i);
  assert.match(docs, /production/);
  assert.match(docs, /\.\/device-agent\/MeganDeviceAgent\.ps1 -Install/);
  assert.match(docs, /\.\/device-agent\/MeganDeviceAgent\.ps1 -Uninstall/);
  assert.doesNotMatch(docs, /\.\/MeganDeviceAgent\.ps1/);
});
