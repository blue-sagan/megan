import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  WORKSPACE_STORAGE_LIMIT_BYTES,
  WORKSPACE_FILE_PART_SIZE_BYTES,
  describeWorkspaceUpload,
  expectedWorkspacePartSize,
  workspacePartPath,
  buildWorkspacePartPaths
} from "../workspace-files.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(join(root, "supabase/migrations/20261210180000_megan_workspace_file_storage.sql"), "utf8");

test("workspace uploads accept arbitrary file types and default missing MIME types safely", () => {
  const document = describeWorkspaceUpload({ fileName: "financial report.pdf", mimeType: "application/pdf", sizeBytes: 1234 });
  const unknown = describeWorkspaceUpload({ fileName: "custom.payload", mimeType: "", sizeBytes: 1 });

  assert.equal(document.mimeType, "application/pdf");
  assert.equal(unknown.mimeType, "application/octet-stream");
  assert.equal(document.fileName, "financial report.pdf");
});

test("workspace storage enforces exactly 70 MiB per account and accepts files up to that quota", () => {
  const maximum = describeWorkspaceUpload({ fileName: "archive.bin", mimeType: "application/x-custom", sizeBytes: WORKSPACE_STORAGE_LIMIT_BYTES });
  assert.equal(maximum.sizeBytes, 70 * 1024 * 1024);
  assert.equal(maximum.partCount, Math.ceil(WORKSPACE_STORAGE_LIMIT_BYTES / WORKSPACE_FILE_PART_SIZE_BYTES));
  assert.throws(
    () => describeWorkspaceUpload({ fileName: "too-large.bin", mimeType: "application/octet-stream", sizeBytes: WORKSPACE_STORAGE_LIMIT_BYTES + 1 }),
    /70 MB/
  );
});

test("workspace uploads reject empty files and unsafe path-like filenames", () => {
  assert.throws(() => describeWorkspaceUpload({ fileName: "empty.txt", sizeBytes: 0 }), /empty/);
  const clean = describeWorkspaceUpload({ fileName: "../private\\secret.txt", mimeType: "text/plain", sizeBytes: 7 });
  assert.equal(clean.fileName.includes("/"), false);
  assert.equal(clean.fileName.includes("\\\\"), false);
});

test("workspace part sizes add up exactly to the original file size", () => {
  const file = describeWorkspaceUpload({ fileName: "video.mp4", mimeType: "video/mp4", sizeBytes: WORKSPACE_STORAGE_LIMIT_BYTES });
  const parts = Array.from({ length: file.partCount }, (_, index) => expectedWorkspacePartSize(file.sizeBytes, file.partCount, index));
  assert.ok(parts.every(size => size > 0 && size <= WORKSPACE_FILE_PART_SIZE_BYTES));
  assert.equal(parts.reduce((sum, size) => sum + size, 0), file.sizeBytes);
});

test("storage object paths are account-scoped and use bounded part indexes", () => {
  const user = "e8d3cb84-1d95-4d60-8f22-4f2b2a4a3d25";
  const file = "75f5c5f3-06f4-4c6c-a5b8-1af4a60e41c2";
  const paths = buildWorkspacePartPaths(user, file, 2);
  assert.deepEqual(paths, [
    user + "/" + file + "/00000.part",
    user + "/" + file + "/00001.part"
  ]);
  assert.equal(workspacePartPath(user, file, 0), paths[0]);
  assert.throws(() => workspacePartPath(user, file, -1), /part index/);
});

test("database migration creates private arbitrary-MIME storage and an atomic per-user quota", () => {
  assert.match(migration, /megan-workspace-files/);
  assert.match(migration, /allowed_mime_types\s*=\s*null/i);
  assert.match(migration, /73400320/);
  assert.match(migration, /for update/i);
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /megan_reserve_workspace_file/);
  assert.match(migration, /megan_complete_workspace_file/);
  assert.match(migration, /megan_begin_workspace_file_delete/);
  assert.match(migration, /megan_finish_workspace_file_delete/);
  assert.match(migration, /enable row level security/i);
});
