import {useEffect, useState} from 'react';
import {ArrowRight, Plus, Pin} from 'lucide-react';
import {ResilientImage} from '@/src/components/ui/ResilientImage';
import type {AppModuleProps, ScratchpadNote} from '@/src/core/types';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';

export function OverviewModule({onNavigate}: AppModuleProps) {
  const [now, setNow] = useState(() => new Date());
  const [notes, setNotes] = useState<ScratchpadNote[]>(() => loadNotes());
  const [quickTitle, setQuickTitle] = useState('');
  const [quickContent, setQuickContent] = useState('');
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const pinnedNotes = notes.filter((n) => n.pinned);
  const recentNotes = notes.slice(0, 4);

  const handleQuickSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim() && !quickContent.trim()) return;

    const newNote: ScratchpadNote = {
      id: `note-${Date.now()}`,
      title: quickTitle.trim() || 'Untitled Note',
      content: quickContent.trim(),
      pinned: false,
      updatedAt: new Date().toISOString(),
    };

    const updated = [newNote, ...notes];
    setNotes(updated);
    saveNotes(updated);
    setQuickTitle('');
    setQuickContent('');
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 1800);
  };

  const formattedDate = now.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const formattedTime = now.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <div className="space-y-8">
      {/* Top Personal Command Banner */}
      <section className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white dark:border-[#1E2330] dark:bg-[#11141B]">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-6 md:p-8 lg:col-span-7">
            <div>
              <p className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]">
                {formattedDate}
              </p>
              <h1
                className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#111318] dark:text-white md:text-4xl"
                style={{textWrap: 'balance'}}
              >
                Private Command Workspace
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#474D59] dark:text-[#B4BCC8]">
                Your personal modular application shell. Every feature you specify next plugs into
                the sidebar as an isolated workspace module without altering existing tools.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-3 divide-x divide-[#E4E7EC] border-t border-[#E4E7EC] pt-5 dark:divide-[#1E2330] dark:border-[#1E2330]">
              <div className="pr-2 sm:pr-4">
                <p className="font-mono text-sm font-semibold text-[#111318] dark:text-white tabular-nums whitespace-nowrap sm:text-xl">
                  {formattedTime}
                </p>
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">Local Time</p>
              </div>
              <div className="px-2 sm:px-4">
                <p className="font-display text-base font-semibold text-[#111318] dark:text-white tabular-nums sm:text-xl">
                  {notes.length}
                </p>
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">Saved Notes</p>
              </div>
              <div className="pl-2 sm:pl-4">
                <p className="font-display text-base font-semibold text-[#111318] dark:text-white tabular-nums sm:text-xl">
                  {pinnedNotes.length}
                </p>
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">Pinned</p>
              </div>
            </div>
          </div>

          <div className="aspect-video w-full overflow-hidden border-t border-[#E4E7EC] bg-[#161920] dark:border-[#1E2330] lg:col-span-5 lg:aspect-auto lg:border-t-0 lg:border-l">
            <ResilientImage
              src="/src/assets/images/hero_studio_architecture_1796634853163.jpg"
              alt="Minimalist architectural desk and studio workspace"
              fallbackTitle="Kestrel OS"
              fallbackSubtitle="Private Modular Workspace"
              priority
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* Main Two-Column Workspace Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Quick Capture Note Form */}
        <section className="rounded-xl border border-[#E4E7EC] bg-white p-6 dark:border-[#1E2330] dark:bg-[#11141B] lg:col-span-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
              Quick Capture
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('scratchpad')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E40AF] hover:underline dark:text-[#60A5FA] whitespace-nowrap shrink-0"
            >
              <span>Open Scratchpad</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleQuickSave} className="mt-4 space-y-3">
            <div>
              <label htmlFor="quick-note-title" className="sr-only">
                Note Title
              </label>
              <input
                id="quick-note-title"
                type="text"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                placeholder="Note title..."
                className="w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3.5 py-2 text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="quick-note-body" className="sr-only">
                Note Content
              </label>
              <textarea
                id="quick-note-body"
                rows={4}
                value={quickContent}
                onChange={(e) => setQuickContent(e.target.value)}
                placeholder="Write down an idea, link, or feature reminder..."
                className="w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3.5 py-2 text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                {savedFeedback ? 'Saved locally' : 'Stored in browser storage'}
              </span>
              <button
                type="submit"
                disabled={!quickTitle.trim() && !quickContent.trim()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#1E40AF] dark:hover:bg-[#2563EB] whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save Note</span>
              </button>
            </div>
          </form>
        </section>

        {/* Recent Notes List */}
        <section className="rounded-xl border border-[#E4E7EC] bg-white p-6 dark:border-[#1E2330] dark:bg-[#11141B] lg:col-span-7">
          <div className="flex items-center justify-between gap-4 border-b border-[#E4E7EC] pb-4 dark:border-[#1E2330]">
            <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
              Recent Notes
            </h2>
            <span className="font-mono text-xs text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
              {notes.length} total
            </span>
          </div>

          {recentNotes.length > 0 ? (
            <ul className="divide-y divide-[#E4E7EC] dark:divide-[#1E2330]">
              {recentNotes.map((note) => (
                <li key={note.id} className="py-3.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('scratchpad')}
                    className="group flex w-full items-start justify-between gap-4 text-left"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {note.pinned && (
                          <Pin
                            className="h-3.5 w-3.5 shrink-0 text-[#1E40AF] dark:text-[#60A5FA]"
                            aria-hidden="true"
                          />
                        )}
                        <p className="truncate text-sm font-semibold text-[#111318] group-hover:text-[#1E40AF] dark:text-white dark:group-hover:text-[#60A5FA]">
                          {note.title}
                        </p>
                      </div>
                      {note.content && (
                        <p className="mt-1 line-clamp-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                          {note.content}
                        </p>
                      )}
                    </div>
                    <span className="font-mono text-xs text-[#6B7280] dark:text-[#7D8596] whitespace-nowrap shrink-0 tabular-nums">
                      {new Date(note.updatedAt).toLocaleDateString()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-[#111318] dark:text-white">
                No personal notes yet
              </p>
              <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                Use Quick Capture on the left or open Scratchpad to store your first note.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
