import {useState} from 'react';
import {
  BrainCircuit,
  CheckSquare,
  Compass,
  ExternalLink,
  Globe,
  Layers,
  Mic,
  Plus,
  Radar,
  Rocket,
  ShieldCheck,
  Sparkles,
  Square,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type {
  A2uiCustomPanel,
  A2uiHeaderAction,
  A2uiIconName,
  A2uiSafeAction,
  A2uiWidget,
} from '@/shared/a2uiSchema';
import {useA2ui} from '@/src/core/a2uiContext';
import type {AppModuleId, ScratchpadNote} from '@/src/core/types';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';

export function A2uiIcon({
  icon,
  className = 'h-3.5 w-3.5 shrink-0',
}: {
  icon: A2uiIconName;
  className?: string;
}) {
  switch (icon) {
    case 'rocket':
      return <Rocket className={className} aria-hidden="true" />;
    case 'globe':
      return <Globe className={className} aria-hidden="true" />;
    case 'shield':
      return <ShieldCheck className={className} aria-hidden="true" />;
    case 'layers':
      return <Layers className={className} aria-hidden="true" />;
    case 'brain':
      return <BrainCircuit className={className} aria-hidden="true" />;
    case 'workflow':
      return <Workflow className={className} aria-hidden="true" />;
    case 'radar':
      return <Radar className={className} aria-hidden="true" />;
    case 'mic':
      return <Mic className={className} aria-hidden="true" />;
    case 'plus':
      return <Plus className={className} aria-hidden="true" />;
    case 'zap':
      return <Zap className={className} aria-hidden="true" />;
    case 'compass':
      return <Compass className={className} aria-hidden="true" />;
    case 'sparkles':
    default:
      return <Sparkles className={className} aria-hidden="true" />;
  }
}

function ActionTrigger({
  label,
  icon,
  variant = 'secondary',
  action,
  onNavigate,
  onOpenCommandPalette,
  compact = false,
}: {
  label: string;
  icon?: A2uiIconName;
  variant?: 'primary' | 'secondary' | 'outline';
  action: A2uiSafeAction;
  onNavigate: (moduleId: AppModuleId) => void;
  onOpenCommandPalette?: () => void;
  compact?: boolean;
}) {
  const {executeA2uiAction} = useA2ui();

  const variantClasses =
    variant === 'primary'
      ? 'bg-[var(--k-accent)] text-white hover:bg-[var(--k-accent-hover)] border border-transparent'
      : variant === 'outline'
        ? 'border border-[var(--k-accent)] bg-transparent text-[var(--k-accent)] hover:bg-[var(--k-accent-soft)] dark:text-[#60A5FA]'
        : 'border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] hover:border-[var(--k-accent)] dark:text-white';

  const baseClass = `inline-flex ${
    compact ? 'min-h-[34px] px-2.5 py-1 text-xs' : 'min-h-[38px] px-3 py-1.5 text-xs'
  } items-center gap-1.5 rounded-xl font-semibold transition-colors whitespace-nowrap shrink-0 ${variantClasses}`;

  if (action.type === 'open-https-url') {
    return (
      <a
        href={action.url}
        target="_blank"
        rel="noopener noreferrer"
        className={baseClass}
      >
        {icon && <A2uiIcon icon={icon} />}
        <span>{label}</span>
        <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={() => executeA2uiAction(action, {onNavigate, onOpenCommandPalette})}
      className={baseClass}
    >
      {icon && <A2uiIcon icon={icon} />}
      <span>{label}</span>
    </button>
  );
}

export function A2uiHeaderActions({
  actions,
  onNavigate,
  onOpenCommandPalette,
}: {
  actions: A2uiHeaderAction[];
  onNavigate: (moduleId: AppModuleId) => void;
  onOpenCommandPalette?: () => void;
}) {
  if (actions.length === 0) return null;

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
      {actions.map((item) => (
        <ActionTrigger
          key={item.id}
          label={item.label}
          icon={item.icon}
          variant={item.variant}
          action={item.action}
          onNavigate={onNavigate}
          onOpenCommandPalette={onOpenCommandPalette}
          compact
        />
      ))}
    </div>
  );
}

function NoteCaptureWidgetCard({
  widget,
  onNotesSaved,
}: {
  widget: A2uiWidget;
  onNotesSaved?: () => void;
}) {
  const {showToast} = useA2ui();
  const [text, setText] = useState('');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const current = loadNotes();
    const note: ScratchpadNote = {
      id: `note-${Date.now()}`,
      title: widget.title || 'Quick A2UI Note',
      content: text.trim(),
      pinned: false,
      updatedAt: new Date().toISOString(),
    };
    saveNotes([note, ...current]);
    setText('');
    showToast('Saved note to Scratchpad');
    onNotesSaved?.();
  };

  return (
    <article className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5">
      <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
        {widget.title}
      </h3>
      {widget.subtitle && (
        <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">{widget.subtitle}</p>
      )}
      <form onSubmit={handleSave} className="mt-3 flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type note & press Enter..."
          className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs text-[#111318] placeholder:text-[#8A94A6] dark:text-white"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[var(--k-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-45"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Save</span>
        </button>
      </form>
    </article>
  );
}

export function A2uiOverviewWidgets({
  onNavigate,
  onNotesSaved,
}: {
  onNavigate: (moduleId: AppModuleId) => void;
  onNotesSaved?: () => void;
}) {
  const {config, toggleChecklistItem} = useA2ui();
  const widgets = config.slots.overviewWidgets;
  if (widgets.length === 0) return null;

  return (
    <section aria-label="Custom workspace widgets" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {widgets.map((widget) => {
        if (widget.kind === 'announcement-banner') {
          const toneStyle =
            widget.tone === 'success'
              ? 'border-[#BBF7D0] bg-[#F0FDF4] dark:border-[#14532D] dark:bg-[#052E16]/35'
              : widget.tone === 'warning'
                ? 'border-[#FDE68A] bg-[#FFFBEB] dark:border-[#78350F] dark:bg-[#451A03]/30'
                : 'border-[var(--k-border)] bg-[var(--k-surface)]';
          return (
            <article
              key={widget.id}
              className={`md:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 shadow-xs sm:p-5 ${toneStyle}`}
            >
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                  {widget.title}
                </h3>
                {widget.subtitle && (
                  <p className="mt-1 text-xs leading-relaxed text-[#474D59] dark:text-[#B4BCC8] sm:text-sm">
                    {widget.subtitle}
                  </p>
                )}
              </div>
              {widget.action && (
                <ActionTrigger
                  label={widget.ctaLabel || 'Open'}
                  icon="sparkles"
                  variant="primary"
                  action={widget.action}
                  onNavigate={onNavigate}
                />
              )}
            </article>
          );
        }

        if (widget.kind === 'kpi-card') {
          return (
            <article
              key={widget.id}
              className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]">
                  {widget.title}
                </p>
                {widget.delta && (
                  <span className="rounded-md bg-[var(--k-accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--k-accent)] dark:text-white">
                    {widget.delta}
                  </span>
                )}
              </div>
              <p className="mt-2 font-display text-2xl font-bold tracking-tight text-[#111318] dark:text-white tabular-nums">
                {widget.value || 'Active'}
              </p>
              {widget.subtitle && (
                <p className="mt-1 text-xs text-[#6B7280] dark:text-[#9CA3AF]">{widget.subtitle}</p>
              )}
            </article>
          );
        }

        if (widget.kind === 'checklist-card') {
          const items = widget.items ?? [];
          const doneCount = items.filter((i) => i.done).length;
          return (
            <article
              key={widget.id}
              className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                  {widget.title}
                </h3>
                <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                  {doneCount}/{items.length}
                </span>
              </div>
              {widget.subtitle && (
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">{widget.subtitle}</p>
              )}
              <ul className="mt-3 space-y-2">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void toggleChecklistItem(widget.id, item.id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--k-surface-muted)]"
                    >
                      {item.done ? (
                        <CheckSquare
                          className="h-4 w-4 shrink-0 text-[var(--k-accent)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Square
                          className="h-4 w-4 shrink-0 text-[#6B7280] dark:text-[#9CA3AF]"
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className={
                          item.done
                            ? 'line-through text-[#6B7280] dark:text-[#9CA3AF]'
                            : 'text-[#111318] dark:text-white'
                        }
                      >
                        {item.label}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </article>
          );
        }

        if (widget.kind === 'note-capture') {
          return (
            <NoteCaptureWidgetCard
              key={widget.id}
              widget={widget}
              onNotesSaved={onNotesSaved}
            />
          );
        }

        // Default: action-card
        return (
          <article
            key={widget.id}
            className="flex flex-col justify-between rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5"
          >
            <div>
              <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                {widget.title}
              </h3>
              {widget.subtitle && (
                <p className="mt-1.5 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                  {widget.subtitle}
                </p>
              )}
            </div>
            {widget.action && (
              <div className="mt-4">
                <ActionTrigger
                  label={widget.ctaLabel || 'Launch'}
                  icon="rocket"
                  variant="secondary"
                  action={widget.action}
                  onNavigate={onNavigate}
                />
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function A2uiCustomPanels({
  placement,
  onNavigate,
}: {
  placement: 'overview' | 'self-evolve';
  onNavigate: (moduleId: AppModuleId) => void;
}) {
  const {config} = useA2ui();
  const panels: A2uiCustomPanel[] = config.slots.customPanels.filter(
    (p) => p.placement === 'both' || p.placement === placement,
  );
  if (panels.length === 0) return null;

  return (
    <section aria-label="Custom declarative panels" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {panels.map((panel) => (
        <article
          key={panel.id}
          className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5"
        >
          <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
            {panel.title}
          </h3>
          {panel.description && (
            <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">{panel.description}</p>
          )}
          <div className="mt-3 space-y-2.5">
            {panel.fields.map((field) => {
              if (field.type === 'divider') {
                return <hr key={field.id} className="border-[var(--k-border)]" />;
              }
              if (field.type === 'metric') {
                return (
                  <div
                    key={field.id}
                    className="flex items-center justify-between rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs"
                  >
                    <span className="text-[#525866] dark:text-[#9CA3AF]">{field.label}</span>
                    <span className="font-mono font-semibold text-[#111318] dark:text-white">
                      {field.value || '—'}
                    </span>
                  </div>
                );
              }
              if (field.type === 'button' && field.action) {
                return (
                  <div key={field.id}>
                    <ActionTrigger
                      label={field.label}
                      icon="zap"
                      variant="secondary"
                      action={field.action}
                      onNavigate={onNavigate}
                    />
                  </div>
                );
              }
              return (
                <p
                  key={field.id}
                  className="text-xs leading-relaxed text-[#474D59] dark:text-[#B4BCC8]"
                >
                  <strong className="text-[#111318] dark:text-white">{field.label}</strong>
                  {field.value ? `: ${field.value}` : ''}
                </p>
              );
            })}
          </div>
        </article>
      ))}
    </section>
  );
}

export function A2uiToastBanner() {
  const {activeToast, dismissToast} = useA2ui();
  if (!activeToast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-20 z-50 flex max-w-sm items-center gap-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-4 py-3 text-xs font-medium text-[#111318] shadow-xl dark:text-white lg:bottom-6"
    >
      <Sparkles className="h-4 w-4 shrink-0 text-[var(--k-accent)]" aria-hidden="true" />
      <span className="min-w-0 flex-1">{activeToast.message}</span>
      <button
        type="button"
        onClick={dismissToast}
        aria-label="Dismiss notification"
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[#6B7280] hover:bg-[var(--k-surface-muted)] hover:text-[#111318] dark:hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
