import type {ScratchpadNote} from '@/src/core/types';

const STORAGE_KEY = 'kestrel_personal_scratchpad_v1';

export function loadNotes(): ScratchpadNote[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveNotes(notes: ScratchpadNote[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Ignore storage quota errors cleanly
  }
}
