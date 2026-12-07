import {useMemo, useState} from 'react';
import {Plus, Pin, Trash2, Search, Copy, Check} from 'lucide-react';
import type {AppModuleProps, ScratchpadNote} from '@/src/core/types';
import {loadNotes, saveNotes} from './notesStorage';

type NoteFilter = 'all' | 'pinned';

export function ScratchpadModule(_props: AppModuleProps) {
  const [notes, setNotes] = useState<ScratchpadNote[]>(() => loadNotes());
  const [selectedId, setSelectedId] = useState<string | null>(() => notes[0]?.id ?? null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes
      .filter((note) => (filter === 'pinned' ? note.pinned : true))
      .filter(
        (note) =>
          !q ||
          note.title.toLowerCase().includes(q) ||
          note.content.toLowerCase().includes(q),
      )
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [notes, searchQuery, filter]);

  const activeNote = notes.find((n) => n.id === selectedId) ?? filteredNotes[0] ?? null;

  const persist = (next: ScratchpadNote[]) => {
    setNotes(next);
    saveNotes(next);
  };

  const handleCreateNote = () => {
    const newNote: ScratchpadNote = {
      id: `note-${Date.now()}`,
      title: 'Untitled Note',
      content: '',
      pinned: false,
      updatedAt: new Date().toISOString(),
    };
    const next = [newNote, ...notes];
    persist(next);
    setSelectedId(newNote.id);
    setFilter('all');
  };

  const handleUpdateNote = (id: string, patch: Partial<Pick<ScratchpadNote, 'title' | 'content'>>) => {
    const next = notes.map((note) =>
      note.id === id
        ? {
            ...note,
            ...patch,
            updatedAt: new Date().toISOString(),
          }
        : note,
    );
    persist(next);
  };

  const handleTogglePin = (id: string) => {
    const next = notes.map((note) =>
      note.id === id ? {...note, pinned: !note.pinned} : note,
    );
    persist(next);
  };

  const handleDeleteNote = (id: string) => {
    const next = notes.filter((note) => note.id !== id);
    persist(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? null);
    }
  };

  const handleCopyNote = async (note: ScratchpadNote) => {
    try {
      const payload = note.title ? `# ${note.title}\n\n${note.content}` : note.content;
      await navigator.clipboard.writeText(payload);
      setCopiedId(note.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const wordCount = activeNote?.content.trim()
    ? activeNote.content.trim().split(/\s+/).length
    : 0;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318] dark:text-white md:text-3xl">
            Personal Scratchpad
          </h1>
          <p className="mt-1 text-sm text-[#525866] dark:text-[#9CA3AF]">
            Private local notes, drafts, and reference snippets stored directly in your browser.
          </p>
        </div>

        <button
          type="button"
          onClick={handleCreateNote}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1E40AF] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E3A8A] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Note</span>
        </button>
      </div>

      {/* Main Split Editor */}
      <div className="grid min-h-[540px] grid-cols-1 overflow-hidden rounded-xl border border-[#E4E7EC] bg-white dark:border-[#1E2330] dark:bg-[#11141B] lg:grid-cols-12">
        {/* Left List Column */}
        <div className="flex flex-col border-b border-[#E4E7EC] dark:border-[#1E2330] lg:col-span-4 lg:border-r lg:border-b-0">
          <div className="space-y-3 border-b border-[#E4E7EC] p-4 dark:border-[#1E2330]">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes..."
                className="w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] py-2 pr-3 pl-9 text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F6F7F9] p-1 dark:bg-[#0B0D11]">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === 'all'
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1A1F2B] dark:text-white'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                }`}
              >
                All Notes
              </button>
              <button
                type="button"
                onClick={() => setFilter('pinned')}
                className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === 'pinned'
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1A1F2B] dark:text-white'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                }`}
              >
                Pinned
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {filteredNotes.length > 0 ? (
              <ul className="divide-y divide-[#E4E7EC] dark:divide-[#1E2330]">
                {filteredNotes.map((note) => {
                  const isSelected = activeNote?.id === note.id;
                  return (
                    <li key={note.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(note.id)}
                        className={`w-full px-4 py-3.5 text-left transition-colors duration-150 ${
                          isSelected
                            ? 'bg-[#F3F5F9] dark:bg-[#161B26]'
                            : 'hover:bg-[#FAFBFD] dark:hover:bg-[#141821]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-[#111318] dark:text-white">
                            {note.title || 'Untitled Note'}
                          </span>
                          {note.pinned && (
                            <Pin
                              className="h-3.5 w-3.5 shrink-0 text-[#1E40AF] dark:text-[#60A5FA]"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <p className="mt-1 line-clamp-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                          {note.content || 'Empty note'}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                <p className="text-sm font-medium text-[#111318] dark:text-white">
                  {notes.length === 0 ? 'Your scratchpad is empty' : 'No matching notes'}
                </p>
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                  {notes.length === 0
                    ? 'Create a note to save thoughts, snippets, or plans.'
                    : 'Try clearing your search or switching filters.'}
                </p>
                {notes.length === 0 && (
                  <button
                    type="button"
                    onClick={handleCreateNote}
                    className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Create First Note</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Editor Pane */}
        <div className="flex flex-col lg:col-span-8">
          {activeNote ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E7EC] px-6 py-3.5 dark:border-[#1E2330]">
                <span className="font-mono text-xs text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                  Updated {new Date(activeNote.updatedAt).toLocaleString()} · {wordCount} words
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyNote(activeNote)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] px-3 py-1.5 text-xs font-medium text-[#474D59] transition-colors hover:text-[#111318] dark:border-[#232938] dark:text-[#B4BCC8] dark:hover:text-white whitespace-nowrap shrink-0"
                  >
                    {copiedId === activeNote.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTogglePin(activeNote.id)}
                    aria-pressed={activeNote.pinned}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeNote.pinned
                        ? 'border-[#1E40AF] bg-[#1E40AF]/10 text-[#1E40AF] dark:border-[#60A5FA] dark:bg-[#60A5FA]/15 dark:text-[#60A5FA]'
                        : 'border-[#E4E7EC] text-[#474D59] hover:text-[#111318] dark:border-[#232938] dark:text-[#B4BCC8] dark:hover:text-white'
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{activeNote.pinned ? 'Pinned' : 'Pin'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteNote(activeNote.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] px-3 py-1.5 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] dark:border-[#232938] dark:text-[#F87171] dark:hover:bg-[#7F1D1D]/25 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-1 flex-col p-6">
                <input
                  type="text"
                  value={activeNote.title}
                  onChange={(e) => handleUpdateNote(activeNote.id, {title: e.target.value})}
                  placeholder="Note title"
                  className="w-full bg-transparent font-display text-2xl font-semibold tracking-tight text-[#111318] placeholder:text-[#8A94A6] focus:outline-none dark:text-white"
                />
                <textarea
                  value={activeNote.content}
                  onChange={(e) => handleUpdateNote(activeNote.id, {content: e.target.value})}
                  placeholder="Start writing..."
                  className="mt-4 flex-1 resize-none bg-transparent text-sm leading-relaxed text-[#374151] placeholder:text-[#8A94A6] focus:outline-none dark:text-[#D1D5DB]"
                />
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <p className="font-display text-lg font-semibold text-[#111318] dark:text-white">
                Select or create a note
              </p>
              <p className="mt-1 max-w-sm text-sm text-[#525866] dark:text-[#9CA3AF]">
                Everything you write here stays private on your device.
              </p>
              <button
                type="button"
                onClick={handleCreateNote}
                className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1E40AF] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E3A8A] whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create Note</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
