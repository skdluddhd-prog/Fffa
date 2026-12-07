import type {ScratchpadNote} from '@/src/core/types';

const STORAGE_KEY = 'kestrel_personal_scratchpad_v1';

function normalizeNote(raw: unknown): ScratchpadNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;
  return {
    id: item.id,
    title: typeof item.title === 'string' ? item.title : 'Untitled Note',
    content: typeof item.content === 'string' ? item.content : '',
    pinned: Boolean(item.pinned),
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt
        ? item.updatedAt
        : new Date().toISOString(),
  };
}

export function loadNotes(): ScratchpadNote[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeNote).filter((n): n is ScratchpadNote => n !== null);
  } catch {
    return [];
  }
}

export function saveNotes(notes: ScratchpadNote[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Ignore storage quota errors cleanly
  }
}
