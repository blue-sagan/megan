export type MeganNote = { id: string; title: string; content: string; createdAt: number; updatedAt: number; pinned: boolean };
export const MAX_NOTES: number;
export const MAX_NOTE_TITLE: number;
export const MAX_NOTE_CONTENT: number;
export function normalizeNote(note: Partial<MeganNote>, now?: number): MeganNote;
export function sortNotes(notes: MeganNote[]): MeganNote[];
export function readNotes(storage: Pick<Storage, "getItem">, key: string): MeganNote[];
export function writeNotes(storage: Pick<Storage, "setItem">, key: string, notes: MeganNote[]): MeganNote[];
