import {useState} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  CheckCircle2,
  AlertCircle,
  Zap,
  ShieldCheck,
  Terminal,
  ClipboardList,
} from 'lucide-react';
import type {
  BlackboardSnapshot,
  SwarmConsensusSummary,
  SwarmCritiqueTrace,
  SwarmTaskTrace,
  SwarmToolTrace,
} from '@/src/modules/ai-studio/types';
import {MessageRenderer} from '@/src/modules/ai-studio/MessageRenderer';

interface SwarmTraceCardProps {
  phase?: string;
  statusMessage?: string;
  tasks?: SwarmTaskTrace[];
  critiques?: SwarmCritiqueTrace[];
  tools?: SwarmToolTrace[];
  consensus?: SwarmConsensusSummary;
  blackboard?: BlackboardSnapshot;
  onOpenBlackboard?: (board?: BlackboardSnapshot) => void;
}

const ROLE_LABEL: Record<SwarmTaskTrace['focus'], string> = {
  reasoning: 'Deep Reason',
  speed: 'Fast Draft',
  research: 'Web & Verify',
  audit: 'Risk Audit',
  coding: 'Architecture',
};

export function SwarmTraceCard({
  phase,
  statusMessage,
  tasks = [],
  critiques = [],
  tools = [],
  consensus,
  blackboard,
  onOpenBlackboard,
}: SwarmTraceCardProps) {
  const [expanded, setExpanded] = useState(false);

  const hasDetails = tasks.length > 0 || critiques.length > 0 || tools.length > 0;
  const completedCount = tasks.filter((t) => t.status === 'done').length;

  return (
    <div className="mb-4 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 font-medium text-[#111318] dark:text-white">
          {phase === 'racing' ? (
            <Zap
              className="h-3.5 w-3.5 shrink-0 text-[var(--k-accent)]"
              aria-hidden="true"
            />
          ) : (
            <Cpu
              className="h-3.5 w-3.5 shrink-0 text-[var(--k-accent)]"
              aria-hidden="true"
            />
          )}
          <span className="truncate">
            {statusMessage || 'Together Deep-Think Swarm'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {blackboard && onOpenBlackboard && (
            <button
              type="button"
              onClick={() => onOpenBlackboard(blackboard)}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#474D59] hover:text-[var(--k-accent)] dark:text-[#B4BCC8] dark:hover:text-[var(--k-accent)] tabular-nums whitespace-nowrap"
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{blackboard.counts.total} Board</span>
            </button>
          )}

          {consensus && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#15803D] dark:text-[#4ADE80] tabular-nums whitespace-nowrap">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{consensus.agreementScore}% Consensus</span>
            </span>
          )}

          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--k-accent)] hover:underline whitespace-nowrap shrink-0"
            >
              <span className="tabular-nums">
                {completedCount}/{tasks.length} Workers
                {tools.length > 0 ? ` · ${tools.length} Tools` : ''}
                {critiques.length > 0 ? ` · ${critiques.length} Audits` : ''}
              </span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Live OS Tools Execution Row */}
      {tools.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--k-border)] pt-2.5 text-[11px]">
          {tools.map((tool) => (
            <div
              key={tool.callId}
              className="inline-flex items-center gap-1.5 text-[#474D59] dark:text-[#B4BCC8]"
            >
              {tool.status === 'done' ? (
                <Terminal className="h-3 w-3 shrink-0 text-[#16A34A]" aria-hidden="true" />
              ) : tool.status === 'error' ? (
                <AlertCircle className="h-3 w-3 shrink-0 text-[#DC2626]" aria-hidden="true" />
              ) : (
                <Terminal className="h-3 w-3 shrink-0 text-[var(--k-accent)]" aria-hidden="true" />
              )}
              <span className="font-medium text-[#111318] dark:text-white">{tool.label}</span>
              {tool.summary && (
                <>
                  <span aria-hidden="true" className="text-[#9CA3AF]">
                    ·
                  </span>
                  <span className="max-w-[200px] truncate">{tool.summary}</span>
                </>
              )}
              {typeof tool.durationMs === 'number' && (
                <>
                  <span aria-hidden="true" className="text-[#9CA3AF]">
                    ·
                  </span>
                  <span className="font-mono text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                    {tool.durationMs}ms
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Compact Worker Progress Row */}
      {tasks.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--k-border)] pt-2.5 text-[11px]">
          {tasks.map((task) => (
            <div
              key={task.taskId}
              className="inline-flex items-center gap-1.5 text-[#474D59] dark:text-[#B4BCC8]"
            >
              {task.status === 'done' ? (
                <CheckCircle2
                  className="h-3 w-3 shrink-0 text-[#16A34A]"
                  aria-hidden="true"
                />
              ) : task.status === 'error' ? (
                <AlertCircle
                  className="h-3 w-3 shrink-0 text-[#DC2626]"
                  aria-hidden="true"
                />
              ) : (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--k-accent)] animate-pulse"
                  aria-hidden="true"
                />
              )}
              <span className="font-medium text-[#111318] dark:text-white">
                {task.providerName}
              </span>
              <span aria-hidden="true" className="text-[#9CA3AF]">
                ·
              </span>
              <span>{ROLE_LABEL[task.focus] ?? task.focus}</span>
              {typeof task.durationMs === 'number' && (
                <>
                  <span aria-hidden="true" className="text-[#9CA3AF]">
                    ·
                  </span>
                  <span className="font-mono text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                    {(task.durationMs / 1000).toFixed(1)}s
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Consensus Takeaways Strip */}
      {consensus &&
        (consensus.agreedPoints.length > 0 ||
          consensus.contestedPoints.length > 0) && (
          <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-[var(--k-border)] pt-2.5 text-[11px] sm:grid-cols-2">
            {consensus.agreedPoints.length > 0 && (
              <div className="text-[#374151] dark:text-[#D1D5DB]">
                <span className="font-semibold text-[#15803D] dark:text-[#4ADE80]">
                  Verified Agreement:{' '}
                </span>
                <span>{consensus.agreedPoints.join(' · ')}</span>
              </div>
            )}
            {consensus.contestedPoints.length > 0 && (
              <div className="text-[#374151] dark:text-[#D1D5DB]">
                <span className="font-semibold text-[#B45309] dark:text-[#FBBF24]">
                  Caveats Audited:{' '}
                </span>
                <span>{consensus.contestedPoints.join(' · ')}</span>
              </div>
            )}
          </div>
        )}

      {/* Expanded Workstream, OS Tools & Peer Cross-Critique Transcript */}
      {expanded && hasDetails && (
        <div className="mt-3 space-y-3 border-t border-[var(--k-border)] pt-3">
          {tools.map((tool) => (
            <div
              key={`detail-tool-${tool.callId}`}
              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-3 text-xs"
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-[#111318] dark:text-white">
                    OS Tool: {tool.label}
                  </span>
                  <span aria-hidden="true" className="text-[#9CA3AF]">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                    {tool.input}
                  </span>
                </div>
                {typeof tool.durationMs === 'number' && (
                  <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                    {tool.durationMs}ms
                  </span>
                )}
              </div>
              {tool.output && (
                <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-md bg-[var(--k-surface-muted)] p-2.5 font-mono text-[11px] text-[#374151] dark:text-[#D1D5DB]">
                  {tool.output}
                </pre>
              )}
            </div>
          ))}

          {tasks.map((task) => (
            <div
              key={`detail-${task.taskId}`}
              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-3 text-xs"
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-[#111318] dark:text-white">
                    {task.title}
                  </span>
                  <span aria-hidden="true" className="text-[#9CA3AF]">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                    {task.providerName} · {task.model}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                  {task.status === 'running'
                    ? 'Thinking...'
                    : typeof task.durationMs === 'number'
                      ? `${(task.durationMs / 1000).toFixed(2)}s`
                      : task.status}
                </span>
              </div>
              {task.output && (
                <div className="max-h-56 overflow-y-auto pr-1 text-[#374151] dark:text-[#D1D5DB]">
                  <MessageRenderer content={task.output} />
                </div>
              )}
            </div>
          ))}

          {critiques.map((c, idx) => (
            <div
              key={`critique-${c.criticSlotId}-${idx}`}
              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-3 text-xs"
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-[var(--k-accent)]">
                    Peer Cross-Critique: {c.criticLabel}
                  </span>
                  <span aria-hidden="true" className="text-[#9CA3AF]">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                    {c.criticModel}
                  </span>
                </div>
                {typeof c.durationMs === 'number' && (
                  <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                    {(c.durationMs / 1000).toFixed(2)}s
                  </span>
                )}
              </div>
              {c.critique && (
                <div className="max-h-56 overflow-y-auto pr-1 text-[#374151] dark:text-[#D1D5DB]">
                  <MessageRenderer content={c.critique} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
