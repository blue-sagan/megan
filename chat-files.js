export const CHAT_FILE_QUOTA_BYTES = 70 * 1024 * 1024;
export const CHAT_FILE_PART_BYTES = 16 * 1024 * 1024;
export const CHAT_FILE_BUCKET = "megan-chat-files";

function safeFileName(value) {
  const raw = String(value || "attachment").replace(/\\/g, "/");
  const basename = raw.split("/").filter(Boolean).pop() || "attachment";
  const clean = basename.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180);
  return clean || "attachment";
}

export function describeChatFile({ fileName, mimeType, sizeBytes }) {
  const size = Number(sizeBytes);
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new Error("Empty files cannot be attached to a chat.");
  }
  if (size > CHAT_FILE_QUOTA_BYTES) {
    throw new Error("A single chat attachment cannot exceed 70 MB.");
  }
  const type = String(mimeType || "").trim().toLowerCase().slice(0, 200) || "application/octet-stream";
  const name = safeFileName(fileName);
  const partCount = Math.ceil(size / CHAT_FILE_PART_BYTES);
  return {
    fileName: name,
    mimeType: type,
    sizeBytes: size,
    partCount
  };
}

export function chatFilePartSize(sizeBytes, partIndex) {
  const size = Number(sizeBytes);
  const index = Number(partIndex);
  if (!Number.isSafeInteger(size) || size <= 0 || size > CHAT_FILE_QUOTA_BYTES) {
    throw new Error("Invalid chat attachment size.");
  }
  const count = Math.ceil(size / CHAT_FILE_PART_BYTES);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new Error("Invalid chat attachment part index.");
  }
  return Math.min(CHAT_FILE_PART_BYTES, size - index * CHAT_FILE_PART_BYTES);
}

export function chatFileObjectPath(userId, fileId, partIndex) {
  const owner = String(userId || "");
  const id = String(fileId || "");
  if (!/^[0-9a-f-]{36}$/i.test(owner) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new Error("Invalid chat attachment owner or file id.");
  }
  if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex > 4) {
    throw new Error("Invalid chat attachment part index.");
  }
  return owner + "/" + id + "/" + String(partIndex).padStart(5, "0") + ".part";
}

export function chatFileObjectPaths(userId, fileId, partCount) {
  if (!Number.isInteger(partCount) || partCount < 1 || partCount > 5) {
    throw new Error("Invalid chat attachment part count.");
  }
  return Array.from({ length: partCount }, (_, index) => chatFileObjectPath(userId, fileId, index));
}

export function encodeStoragePath(path) {
  return String(path).split("/").map((part) => encodeURIComponent(part)).join("/");
}

export function formatChatFileBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10 * 1024 ? 1 : 0) + " KB";
  return (value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0) + " MB";
}
