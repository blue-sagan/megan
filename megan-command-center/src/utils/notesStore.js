export const MAX_NOTES = 100;
export const MAX_NOTE_TITLE = 120;
export const MAX_NOTE_CONTENT = 50000;

export function normalizeNote(note, now = Date.now()) {
  const title = String(note?.title ?? "").trim().slice(0, MAX_NOTE_TITLE);
  const content = String(note?.content ?? "").slice(0, MAX_NOTE_CONTENT);
  if (!title) throw new Error("Give your note a title before saving.");
  if (!content.trim()) throw new Error("Add some note content before saving.");
  return { id: String(note?.id || (globalThis.crypto?.randomUUID?.() ?? "note-" + now)), title, content, createdAt: Number.isFinite(Number(note?.createdAt)) ? Number(note.createdAt) : now, updatedAt: now, pinned: Boolean(note?.pinned) };
}
export function sortNotes(notes) { return [...notes].sort((a,b) => Number(Boolean(b.pinned))-Number(Boolean(a.pinned)) || Number(b.updatedAt||0)-Number(a.updatedAt||0)); }
export function readNotes(storage,key) { try { const value=JSON.parse(storage.getItem(key)||"[]"); return Array.isArray(value)?sortNotes(value.filter(note=>note&&typeof note.id==="string"&&typeof note.title==="string"&&typeof note.content==="string").slice(0,MAX_NOTES)):[]; } catch { return []; } }
export function writeNotes(storage,key,notes) { if(!Array.isArray(notes)||notes.length>MAX_NOTES) throw new Error("Megan keeps up to 100 notes in this browser."); const safe=notes.map(note=>({id:String(note.id),title:String(note.title).slice(0,MAX_NOTE_TITLE),content:String(note.content).slice(0,MAX_NOTE_CONTENT),createdAt:Number(note.createdAt)||Date.now(),updatedAt:Number(note.updatedAt)||Date.now(),pinned:Boolean(note.pinned)})); storage.setItem(key,JSON.stringify(safe)); return sortNotes(safe); }
