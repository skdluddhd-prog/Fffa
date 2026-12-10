import {useEffect, useState} from 'react';
import {
  CheckCircle2,
  Cpu,
  Lock,
  Play,
  Server,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  buildDefaultInputValues,
  type SandboxExecutionOutput,
  type SandboxModuleDTO,
} from '@/shared/layer2Schema';
import {useAuth} from '@/src/core/authContext';
import {runInBrowserWorkerSandbox} from '@/src/modules/self-evolve/layer2WorkerRunner';

export function SandboxOutputView({output}: {output: SandboxExecutionOutput}) {
  const [showLogs, setShowLogs] = useState(false);

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span
          className={`inline-flex items-center gap-1 font-semibold ${
            output.ok
              ? 'text-[#15803D] dark:text-[#4ADE80]'
              : 'text-[#DC2626] dark:text-[#FCA5A5]'
          }`}
        >
          {output.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{output.ok ? 'Execution Succeeded' : 'Execution Failed'}</span>
        </span>
        <span className="font-mono text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
          {output.runtime} · {output.durationMs}ms
        </span>
      </div>

      {output.error && (
        <p className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          {output.error}
        </p>
      )}

      {output.summary && (
        <p className="text-xs font-medium leading-relaxed text-[#111318] dark:text-white">
          {output.summary}
        </p>
      )}

      {output.metrics && output.metrics.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {output.metrics.map((m, i) => (
            <div
              key={`${m.label}-${i}`}
              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-2"
            >
              <p className="truncate text-[10px] text-[#6B7280] dark:text-[#9CA3AF]">{m.label}</p>
              <p className="mt-0.5 truncate font-mono text-xs font-bold text-[#111318] dark:text-white tabular-nums">
                {m.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {output.table && output.table.rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)]">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-[var(--k-border)] bg-[var(--k-surface-muted)]">
                {output.table.columns.map((col) => (
                  <th
                    key={col}
                    className="px-2.5 py-1.5 font-semibold text-[#525866] dark:text-[#9CA3AF]"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--k-border)]">
              {output.table.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {output.table!.columns.map((col) => (
                    <td
                      key={col}
                      className="px-2.5 py-1.5 font-mono text-[#111318] dark:text-white tabular-nums"
                    >
                      {String(row[col] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {output.text && (
        <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5 font-mono text-[11px] text-[#111318] dark:text-[#E5E7EB]">
          {output.text}
        </pre>
      )}

      {output.logs.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
          >
            <Terminal className="h-3 w-3" aria-hidden="true" />
            <span>{showLogs ? 'Hide' : 'Show'} Console Logs ({output.logs.length})</span>
          </button>
          {showLogs && (
            <pre className="mt-1.5 max-h-32 overflow-auto rounded-lg border border-[var(--k-border)] bg-[#0B101B] p-2.5 font-mono text-[11px] text-[#93C5FD]">
              {output.logs.join('\n')}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function SandboxWidgetRunner({
  moduleItem,
  onExecuted,
  onOpenSecurity,
}: {
  moduleItem: SandboxModuleDTO;
  onExecuted?: (updated: SandboxModuleDTO) => void;
  onOpenSecurity?: () => void;
}) {
  const {authenticated, getAuthHeaders} = useAuth();
  const [values, setValues] = useState<Record<string, string | number | boolean>>(() =>
    buildDefaultInputValues(moduleItem.inputSchema),
  );
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<SandboxExecutionOutput | null>(moduleItem.lastOutput);
  const [runError, setRunError] = useState<string | null>(null);

  useEffect(() => {
    setValues(buildDefaultInputValues(moduleItem.inputSchema));
  }, [moduleItem.id, moduleItem.inputSchema]);

  useEffect(() => {
    setOutput(moduleItem.lastOutput);
  }, [moduleItem.lastOutput]);

  const handleRun = async () => {
    setRunning(true);
    setRunError(null);
    try {
      if (moduleItem.runtime === 'browser-worker') {
        const result = await runInBrowserWorkerSandbox(moduleItem.code, values);
        setOutput(result);
        if (authenticated) {
          const resp = await fetch(`/api/evolve/layer2/modules/${moduleItem.id}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              ...getAuthHeaders(),
            },
            body: JSON.stringify({lastOutput: result}),
          });
          if (resp.ok) {
            const data = (await resp.json()) as {module?: SandboxModuleDTO};
            if (data.module) onExecuted?.(data.module);
          }
        }
      } else {
        if (!authenticated) {
          setRunError('Unlock Owner session to run server-side sandbox modules.');
          return;
        }
        const resp = await fetch(`/api/evolve/layer2/modules/${moduleItem.id}/run`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({input: values}),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          output?: SandboxExecutionOutput;
          module?: SandboxModuleDTO;
          error?: string;
        };
        if (!resp.ok && !data.output) {
          throw new Error(data.error || `Server sandbox execution failed (${resp.status})`);
        }
        if (data.output) setOutput(data.output);
        if (data.module) onExecuted?.(data.module);
      }
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <article className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--k-accent)] dark:text-[#60A5FA]">
            {moduleItem.runtime === 'server-sandbox' ? (
              <Server className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {moduleItem.runtime === 'server-sandbox'
                ? 'Server node:vm Sandbox'
                : 'Browser Web Worker Sandbox'}
            </span>
          </div>
          <h3 className="mt-1 font-display text-base font-semibold text-[#111318] dark:text-white">
            {moduleItem.title}
          </h3>
          {moduleItem.description && (
            <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
              {moduleItem.description}
            </p>
          )}
        </div>

        <button
          type="button"
          disabled={!moduleItem.enabled || running}
          onClick={() => void handleRun()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-45 whitespace-nowrap shrink-0"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{running ? 'Running...' : 'Run'}</span>
        </button>
      </div>

      {moduleItem.inputSchema.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {moduleItem.inputSchema.map((field) => (
            <div
              key={field.name}
              className={field.type === 'textarea' ? 'sm:col-span-2' : undefined}
            >
              <label
                htmlFor={`${moduleItem.id}-${field.name}`}
                className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                {field.label}
              </label>

              {field.type === 'textarea' ? (
                <textarea
                  id={`${moduleItem.id}-${field.name}`}
                  rows={3}
                  value={String(values[field.name] ?? '')}
                  placeholder={field.placeholder}
                  onChange={(e) =>
                    setValues((prev) => ({...prev, [field.name]: e.target.value}))
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                />
              ) : field.type === 'select' ? (
                <select
                  id={`${moduleItem.id}-${field.name}`}
                  value={String(values[field.name] ?? '')}
                  onChange={(e) =>
                    setValues((prev) => ({...prev, [field.name]: e.target.value}))
                  }
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 text-xs text-[#111318] dark:text-white"
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.type === 'boolean' ? (
                <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-[#111318] dark:text-white">
                  <input
                    id={`${moduleItem.id}-${field.name}`}
                    type="checkbox"
                    checked={Boolean(values[field.name])}
                    onChange={(e) =>
                      setValues((prev) => ({...prev, [field.name]: e.target.checked}))
                    }
                    className="h-4 w-4 rounded accent-[var(--k-accent)]"
                  />
                  <span>Enabled</span>
                </label>
              ) : (
                <input
                  id={`${moduleItem.id}-${field.name}`}
                  type={field.type === 'number' ? 'number' : 'text'}
                  value={String(values[field.name] ?? '')}
                  placeholder={field.placeholder}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [field.name]:
                        field.type === 'number'
                          ? e.target.value === ''
                            ? ''
                            : Number(e.target.value)
                          : e.target.value,
                    }))
                  }
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 text-xs text-[#111318] dark:text-white"
                />
              )}
            </div>
          ))}
        </div>
      )}

      {runError && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <span className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{runError}</span>
          </span>
          {onOpenSecurity && (
            <button
              type="button"
              onClick={onOpenSecurity}
              className="rounded-lg bg-[#92400E] px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Unlock Session
            </button>
          )}
        </div>
      )}

      {output && <SandboxOutputView output={output} />}
    </article>
  );
}
