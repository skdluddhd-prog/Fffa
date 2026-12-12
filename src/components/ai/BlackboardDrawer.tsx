import {useState} from 'react';
import {
  X,
  ClipboardList,
  Terminal,
  Play,
  Trash2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type {
  BlackboardEntryKind,
  BlackboardSnapshot,
  OsToolDefinition,
  OsToolName,
} from '@/src/modules/ai-studio/types';

interface BlackboardDrawerProps {
  open: boolean;
  onClose: () => void;
  blackboard: BlackboardSnapshot | null;
  allBoards: BlackboardSnapshot[];
  tools: OsToolDefinition[];
  onSelectBoard: (missionId: string) => void;
  onClearBoard: (missionId?: string) => Promise<void>;
  onRunTool: (tool: OsToolName, input: string) => Promise<{
    ok: boolean;
    summary: string;
    output: string;
    durationMs: number;
  }>;
}

const KIND_FILTER_OPTIONS: Array<{id: 'all' | BlackboardEntryKind; label: string}> = [
  {id: 'all', label: 'All'},
  {id: 'tool_result', label: 'Tools'},
  {id: 'finding', label: 'Findings'},
  {id: 'risk', label: 'Risks'},
  {id: 'decision', label: 'Decisions'},
];

const KIND_LABEL: Record<BlackboardEntryKind, string> = {
  fact: 'Fact',
  finding: 'Finding',
  artifact: 'Artifact',
  risk: 'Risk Audit',
  tool_result: 'Tool Result',
  decision: 'Decision',
};

export function BlackboardDrawer({
  open,
  onClose,
  blackboard,
  allBoards,
  tools,
  onSelectBoard,
  onClearBoard,
  onRunTool,
}: BlackboardDrawerProps) {
  const [selectedTool, setSelectedTool] = useState<OsToolName>('run_sandbox_js');
  const [toolInput, setToolInput] = useState('2 ** 10 + 42');
  const [toolRunning, setToolRunning] = useState(false);
  const [toolResult, setToolResult] = useState<{
    ok: boolean;
    summary: string;
    output: string;
    durationMs: number;
  } | null>(null);
  const [kindFilter, setKindFilter] = useState<'all' | BlackboardEntryKind>('all');

  if (!open) return null;

  const activeToolDef = tools.find((t) => t.name === selectedTool) ?? tools[0];
  const entries = blackboard?.entries ?? [];
  const filteredEntries =
    kindFilter === 'all'
      ? entries
      : entries.filter((e) =>
          kindFilter === 'tool_result'
            ? e.kind === 'tool_result' || e.kind === 'artifact'
            : e.kind === kindFilter,
        );

  const handleExecuteTool = async () => {
    if (!toolInput.trim() || toolRunning) return;
    setToolRunning(true);
    try {
      const res = await onRunTool(selectedTool, toolInput.trim());
      setToolResult(res);
    } finally {
      setToolRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Shared Blackboard and OS Tools"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--k-border)] bg-[var(--k-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--k-border)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <ClipboardList className="h-4 w-4 shrink-0 text-[var(--k-accent)]" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="truncate font-display text-base font-semibold text-[#111318] dark:text-white">
                Shared Blackboard &amp; OS Tools
              </h2>
              <p className="truncate text-xs text-[#525866] dark:text-[#9CA3AF]">
                Live workspace scratch memory shared across all Swarm AIs &amp; sandboxed tools
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {blackboard && (
              <button
                type="button"
                onClick={() => void onClearBoard(blackboard.missionId)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#525866] hover:text-[#B91C1C] dark:text-[#B4BCC8] dark:hover:text-[#FCA5A5] whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Board</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Shared Blackboard"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--k-border)] text-[#111318] hover:bg-[var(--k-surface-muted)] dark:text-white shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {/* Interactive OS Tool Runner */}
          <section className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[var(--k-accent)]" aria-hidden="true" />
                <h3 className="text-xs font-semibold text-[#111318] dark:text-white">
                  Run OS Tool Directly into Blackboard
                </h3>
              </div>
              <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                {tools.length} active tools
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 items-end gap-2.5 sm:grid-cols-3">
              <div className="sm:col-span-1">
                <label
                  htmlFor="os-tool-select"
                  className="mb-1 block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]"
                >
                  Select Tool
                </label>
                <select
                  id="os-tool-select"
                  value={selectedTool}
                  onChange={(e) => {
                    const next = e.target.value as OsToolName;
                    setSelectedTool(next);
                    const def = tools.find((t) => t.name === next);
                    if (next === 'run_sandbox_js') setToolInput('2 ** 10 + 42');
                    else if (def) setToolInput('');
                  }}
                  className="min-h-[40px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                >
                  {tools.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="os-tool-input"
                  className="mb-1 block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]"
                >
                  Tool Input
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="os-tool-input"
                    type="text"
                    value={toolInput}
                    onChange={(e) => setToolInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleExecuteTool();
                      }
                    }}
                    placeholder={activeToolDef?.placeholder || 'Enter query, URL, or expression...'}
                    className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 font-mono text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={toolRunning || !toolInput.trim()}
                    onClick={() => void handleExecuteTool()}
                    style={{backgroundColor: 'var(--k-accent)'}}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{toolRunning ? 'Running...' : 'Run Tool'}</span>
                  </button>
                </div>
              </div>
            </div>

            {activeToolDef?.description && (
              <p className="mt-2 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                {activeToolDef.description}
              </p>
            )}

            {toolResult && (
              <div className="mt-3 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium">
                    {toolResult.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-[#DC2626]" aria-hidden="true" />
                    )}
                    <span className="text-[#111318] dark:text-white">{toolResult.summary}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                    {toolResult.durationMs}ms
                  </span>
                </div>
                <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-[#374151] dark:text-[#D1D5DB]">
                  {toolResult.output}
                </pre>
              </div>
            )}
          </section>

          {/* Mission Switcher (when multiple missions exist) */}
          {allBoards.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k-border)] pb-3">
              <label
                htmlFor="blackboard-mission-select"
                className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Mission Board
              </label>
              <select
                id="blackboard-mission-select"
                value={blackboard?.missionId ?? allBoards[0]?.missionId ?? ''}
                onChange={(e) => onSelectBoard(e.target.value)}
                className="min-h-[36px] max-w-sm rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1 text-xs text-[#111318] dark:text-white"
              >
                {allBoards.map((b) => (
                  <option key={b.missionId} value={b.missionId}>
                    {b.goal.slice(0, 56)} ({b.counts.total})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Shared Blackboard Feed */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#111318] dark:text-white">
                  Mission Blackboard Stream
                </h3>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  {blackboard
                    ? `${blackboard.goal.slice(0, 90)}${blackboard.goal.length > 90 ? '...' : ''}`
                    : 'Run a Swarm Think mission or execute any OS Tool above to populate shared state.'}
                </p>
              </div>

              {/* Filter Segmented Control */}
              <div
                role="group"
                aria-label="Filter blackboard entries"
                className="flex items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-1"
              >
                {KIND_FILTER_OPTIONS.map((opt) => {
                  const active = kindFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setKindFilter(opt.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[var(--k-surface)] text-[#111318] shadow-xs dark:text-white'
                          : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {blackboard && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-[var(--k-border)] py-2 font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                <span>Total: {blackboard.counts.total}</span>
                <span>·</span>
                <span>Facts &amp; Findings: {blackboard.counts.facts + blackboard.counts.findings}</span>
                <span>·</span>
                <span>Tools &amp; Artifacts: {blackboard.counts.toolResults + blackboard.counts.artifacts}</span>
                <span>·</span>
                <span>Risks: {blackboard.counts.risks}</span>
                <span>·</span>
                <span>Decisions: {blackboard.counts.decisions}</span>
              </div>
            )}

            {filteredEntries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/40 p-6 text-center text-xs text-[#525866] dark:text-[#9CA3AF]">
                No entries recorded yet for this filter. Ask Swarm Think a question or click{' '}
                <strong className="text-[#111318] dark:text-white">Run Tool</strong> above to test
                live OS tools directly.
              </div>
            ) : (
              <div className="divide-y divide-[var(--k-border)] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)]">
                {filteredEntries.map((entry) => (
                  <article key={entry.id} className="p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#111318] dark:text-white">
                          {entry.title}
                        </span>
                        <span aria-hidden="true" className="text-[#9CA3AF]">
                          ·
                        </span>
                        <span className="text-[11px] font-medium text-[var(--k-accent)]">
                          {KIND_LABEL[entry.kind]}
                        </span>
                        <span aria-hidden="true" className="text-[#9CA3AF]">
                          ·
                        </span>
                        <span className="truncate text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                          {entry.author}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums shrink-0">
                        {new Date(entry.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#374151] dark:text-[#D1D5DB]">
                      {entry.content}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
