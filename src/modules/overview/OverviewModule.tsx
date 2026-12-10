import {useEffect, useState, type ReactNode} from 'react';
import {ArrowRight, Plus, Pin, KeyRound, MessageSquare, Sparkles, ShieldCheck} from 'lucide-react';
import {ResilientImage} from '@/src/components/ui/ResilientImage';
import type {AppModuleProps, ScratchpadNote} from '@/src/core/types';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {useA2ui} from '@/src/core/a2uiContext';
import {A2uiCustomPanels, A2uiOverviewWidgets} from '@/src/components/a2ui/A2uiRenderer';
import {Layer2PinnedSection} from '@/src/components/evolve/Layer2PinnedSection';

export function OverviewModule({onNavigate}: AppModuleProps) {
  const {config} = useA2ui();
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

  const heroTitle = config.appearance.customHeading.trim() || 'Private Command Workspace';
  const heroSubtitle =
    config.appearance.heroSubtitle.trim() ||
    'Your personal modular application shell. Every feature you specify next plugs into the navigation as an isolated workspace module without altering existing tools.';

  const sectionMap: Record<'hero' | 'custom-widgets' | 'capture-notes', ReactNode> = {
    hero: (
      <section
        key="hero"
        className="overflow-hidden rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] shadow-xs"
      >
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-5 sm:p-6 md:p-8 lg:col-span-7">
            <div>
              <p className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]">
                {formattedDate}
              </p>
              <h1
                className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#111318] dark:text-white sm:text-3xl md:text-4xl"
                style={{textWrap: 'balance'}}
              >
                {heroTitle}
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#474D59] dark:text-[#B4BCC8]">
                {heroSubtitle}
              </p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onNavigate('ai-vault')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Key Vault</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('ai-studio')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Chat</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('self-evolve')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Self-Evolve</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('security')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Security</span>
              </button>
            </div>

            <div className="mt-6 grid grid-cols-3 divide-x divide-[var(--k-border)] border-t border-[var(--k-border)] pt-4 sm:mt-7 sm:pt-5">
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

          <div className="aspect-video w-full overflow-hidden border-t border-[var(--k-border)] bg-[#161920] lg:col-span-5 lg:aspect-auto lg:border-t-0 lg:border-l">
            <ResilientImage
              src="/src/assets/images/hero_studio_architecture_1796634853163.jpg"
              alt="Minimalist architectural desk and studio workspace"
              fallbackTitle={heroTitle}
              fallbackSubtitle="Private Modular Workspace"
              priority
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      </section>
    ),
    'custom-widgets': (
      <div key="custom-widgets" className="space-y-5">
        <A2uiOverviewWidgets
          onNavigate={onNavigate}
          onNotesSaved={() => setNotes(loadNotes())}
        />
        <A2uiCustomPanels placement="overview" onNavigate={onNavigate} />
        <Layer2PinnedSection
          placement="overview"
          onOpenSecurity={() => onNavigate('security')}
        />
      </div>
    ),
    'capture-notes': (
      <div key="capture-notes" className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-12">
        {/* Quick Capture Note Form */}
        <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
              Quick Capture
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('scratchpad')}
              className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-[var(--k-accent)] hover:underline whitespace-nowrap shrink-0"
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
                className="min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-base text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[var(--k-accent)] dark:text-white sm:text-sm"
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
                className="w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2.5 text-base text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[var(--k-accent)] dark:text-white sm:text-sm"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                {savedFeedback ? 'Saved locally' : 'Stored in browser storage'}
              </span>
              <button
                type="submit"
                disabled={!quickTitle.trim() && !quickContent.trim()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[var(--k-accent-hover)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save Note</span>
              </button>
            </div>
          </form>
        </section>

        {/* Recent Notes List */}
        <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-4 border-b border-[var(--k-border)] pb-4">
            <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
              Recent Notes
            </h2>
            <span className="font-mono text-xs text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
              {notes.length} total
            </span>
          </div>

          {recentNotes.length > 0 ? (
            <ul className="divide-y divide-[var(--k-border)]">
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
    ),
  };

  const hasCustomWidgets =
    config.slots.overviewWidgets.length > 0 ||
    config.slots.customPanels.some((p) => p.placement === 'overview' || p.placement === 'both');

  return (
    <div className="space-y-5 sm:space-y-8">
      {config.layout.overviewOrder.map((sec) => {
        if (sec === 'custom-widgets') {
          if (!hasCustomWidgets) {
            return (
              <Layer2PinnedSection
                key="custom-widgets"
                placement="overview"
                onOpenSecurity={() => onNavigate('security')}
              />
            );
          }
          return sectionMap['custom-widgets'];
        }
        return sectionMap[sec];
      })}
    </div>
  );
}
