import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  CHAT_FILE_QUOTA_BYTES,
  CHAT_FILE_PART_BYTES,
  describeChatFile,
  chatFilePartSize,
  chatFileObjectPath,
  chatFileObjectPaths,
  encodeStoragePath
} from "../chat-files.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(join(root, "supabase/migrations/20261210180000_megan_chat_file_storage.sql"), "utf8");
const retentionMigration = readFileSync(join(root, "supabase/migrations/20261210190000_megan_keep_chat_file_in_chat.sql"), "utf8");
const workerSource = readFileSync(join(root, "worker.js"), "utf8");
const appSource = readFileSync(join(root, "megan-command-center/src/App.tsx"), "utf8");
const streamSource = readFileSync(join(root, "megan-command-center/src/components/AgenticStream.tsx"), "utf8");

test("chat attachments accept arbitrary file MIME types and safely default unknown types", () => {
  const pdf = describeChatFile({ fileName: "financial report.pdf", mimeType: "application/pdf", sizeBytes: 1234 });
  const unknown = describeChatFile({ fileName: "custom.payload", mimeType: "", sizeBytes: 1 });
  assert.equal(pdf.mimeType, "application/pdf");
  assert.equal(unknown.mimeType, "application/octet-stream");
  assert.equal(pdf.fileName, "financial report.pdf");
});

test("chat attachments allow files up to exactly the 70 MiB account quota", () => {
  const maximum = describeChatFile({ fileName: "archive.bin", mimeType: "application/x-custom", sizeBytes: CHAT_FILE_QUOTA_BYTES });
  assert.equal(maximum.sizeBytes, 70 * 1024 * 1024);
  assert.equal(maximum.partCount, Math.ceil(CHAT_FILE_QUOTA_BYTES / CHAT_FILE_PART_BYTES));
  assert.throws(
    () => describeChatFile({ fileName: "too-large.bin", mimeType: "application/octet-stream", sizeBytes: CHAT_FILE_QUOTA_BYTES + 1 }),
    /70 MB/
  );
});

test("chat attachment filenames are reduced to safe basenames and empty files are rejected", () => {
  assert.throws(() => describeChatFile({ fileName: "empty.txt", sizeBytes: 0 }), /empty/i);
  const safe = describeChatFile({ fileName: "../private\\secret.txt", mimeType: "text/plain", sizeBytes: 7 });
  assert.equal(safe.fileName.includes("/"), false);
  assert.equal(safe.fileName.includes("\\\\"), false);
});

test("chat attachment chunks never exceed the Supabase Free per-object limit and reassemble exactly", () => {
  const file = describeChatFile({ fileName: "video.mp4", mimeType: "video/mp4", sizeBytes: CHAT_FILE_QUOTA_BYTES });
  const parts = Array.from({ length: file.partCount }, (_, index) => chatFilePartSize(file.sizeBytes, index));
  assert.ok(parts.every(size => size > 0 && size <= CHAT_FILE_PART_BYTES));
  assert.equal(parts.reduce((sum, size) => sum + size, 0), file.sizeBytes);
});

test("chat attachment storage keys are private and scoped to the owner and file", () => {
  const user = "e8d3cb84-1d95-4d60-8f22-4f2b2a4a3d25";
  const file = "75f5c5f3-06f4-4c6c-a5b8-1af4a60e41c2";
  const paths = chatFileObjectPaths(user, file, 2);
  assert.deepEqual(paths, [
    user + "/" + file + "/00000.part",
    user + "/" + file + "/00001.part"
  ]);
  assert.equal(chatFileObjectPath(user, file, 0), paths[0]);
  assert.throws(() => chatFileObjectPath(user, file, -1), /part index/);
  assert.equal(encodeStoragePath(paths[0]), paths[0]);
});

test("chat attachments are stored in a private unrestricted-MIME bucket with a transactional account quota", () => {
  assert.match(migration, /megan-chat-files/);
  assert.match(migration, /allowed_mime_types\s*=\s*null/i);
  assert.match(migration, /73400320/);
  assert.match(migration, /for update/i);
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /megan_reserve_chat_file/);
  assert.match(migration, /megan_finish_chat_file/);
  assert.match(migration, /megan_delete_chat_file/);
  assert.match(migration, /megan_link_chat_files/);
  assert.match(retentionMigration, /megan_keep_chat_file/);
  assert.match(retentionMigration, /set expires_at = null/i);
  assert.match(migration, /interval '1 hour'/i);
  assert.match(migration, /message_id is null/i);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /storage\.foldername\(name\)/);
  assert.doesNotMatch(migration, /public\s*=\s*true/i);
});

test("chat API and UI keep attachments in their conversation and provide deletion/download routes", () => {
  assert.match(workerSource, /\/api\/chat-files/);
  assert.match(workerSource, /megan_reserve_chat_file/);
  assert.match(workerSource, /megan_finish_chat_file/);
  assert.match(workerSource, /megan_keep_chat_file/);
  assert.match(workerSource, /megan_delete_chat_file/);
  assert.match(workerSource, /expectedPaths/);
  assert.match(workerSource, /attachment-" \+ file.id/);
  assert.match(appSource, /pendingFiles/);
  assert.match(appSource, /\/keep/);
  assert.match(appSource, /file_ids/);
  assert.match(streamSource, /multiple/);
  assert.match(streamSource, /onDeleteAttachment/);
  assert.match(streamSource, /onDownloadAttachment/);
  assert.doesNotMatch(streamSource, /pendingImageName|onClearImage/);
});
