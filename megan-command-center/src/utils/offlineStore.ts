export type OfflineQueuedMessage = {
  id: string;
  text: string;
  conversationId: string | null;
  createdAt: string;
};

export type OfflineSnapshot = {
  queue: OfflineQueuedMessage[];
  threads: Array<{ id: string; title: string; updated_at: string; is_pinned?: boolean; folder_name?: string | null }>;
  memories: Array<{ id: string; content: string; category: string; importance: number; is_active?: boolean; created_at: string }>;
  conversations: Record<string, Array<{ id: string; sender: string; timestamp: string; content: string; routing?: string; appliedSkills?: string[] }>>;
};

const STORAGE_PREFIX = "megan.offline.v1.";

function storageKey(userId: string) {
  return STORAGE_PREFIX + encodeURIComponent(userId);
}

export function readOfflineSnapshot(userId: string): OfflineSnapshot {
  if (!userId || typeof window === "undefined") return { queue: [], threads: [], memories: [], conversations: {} };
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { queue: [], threads: [], memories: [], conversations: {} };
    const value = JSON.parse(raw);
    return {
      queue: Array.isArray(value.queue) ? value.queue.filter((item: any) => item && typeof item.id === "string" && typeof item.text === "string") : [],
      threads: Array.isArray(value.threads) ? value.threads.slice(0, 100) : [],
      memories: Array.isArray(value.memories) ? value.memories.slice(0, 100) : [],
      conversations: value.conversations && typeof value.conversations === "object" && !Array.isArray(value.conversations) ? value.conversations : {}
    };
  } catch {
    return { queue: [], threads: [], memories: [], conversations: {} };
  }
}

export function writeOfflineSnapshot(userId: string, patch: Partial<OfflineSnapshot>) {
  if (!userId || typeof window === "undefined") return;
  try {
    const current = readOfflineSnapshot(userId);
    const next = { ...current, ...patch };
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Offline persistence is best-effort; it must never block normal chat.
  }
}

export function enqueueOfflineMessage(userId: string, text: string, conversationId: string | null): OfflineQueuedMessage {
  const message: OfflineQueuedMessage = {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(36).slice(2),
    text: String(text || "").slice(0, 12000),
    conversationId,
    createdAt: new Date().toISOString()
  };
  const snapshot = readOfflineSnapshot(userId);
  writeOfflineSnapshot(userId, { queue: [...snapshot.queue, message].slice(-50) });
  return message;
}

export function removeOfflineMessage(userId: string, messageId: string) {
  const snapshot = readOfflineSnapshot(userId);
  writeOfflineSnapshot(userId, { queue: snapshot.queue.filter(item => item.id !== messageId) });
}

export function saveOfflineConversation(userId: string, conversationId: string, messages: OfflineSnapshot["conversations"][string]) {
  const snapshot = readOfflineSnapshot(userId);
  const conversations = { ...snapshot.conversations, [conversationId]: messages.slice(-30).map(message => ({
    ...message, content: String(message.content || "").slice(0, 3000)
  })) };
  const keys = Object.keys(conversations);
  for (const key of keys.slice(0, Math.max(0, keys.length - 20))) delete conversations[key];
  writeOfflineSnapshot(userId, { conversations });
}

export function clearOfflineSnapshot(userId: string) {
  if (!userId || typeof window === "undefined") return;
  try { window.localStorage.removeItem(storageKey(userId)); } catch { /* Ignore storage cleanup errors. */ }
}
