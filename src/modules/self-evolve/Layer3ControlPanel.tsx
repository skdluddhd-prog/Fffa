import {useCallback, useEffect, useState} from 'react';
import {
  GitBranch,
  Play,
  RotateCcw,
  CheckCircle2,
  XCircle,
  FileCode2,
  Sparkles,
  Lock,
  ExternalLink,
  Copy,
  Check,
  Terminal,
  ShieldCheck,
} from 'lucide-react';
import type {AstPipelineRunDTO, AstTargetScope} from '@/shared/layer3Schema';
import type {ConnectedSiteDTO} from '@/shared/connectedSiteSchema';
import {useAuth} from '@/src/core/authContext';

interface ProviderModelOption {
  value: string;
  slotId: string;
  model: string;
  label: string;
}

interface Layer3ControlPanelProps {
  onOpenSecurity: () => void;
  onOpenVault?: () => void;
  onEvolved?: () => void;
  vaultRevision: number;
  selectedExternalSiteId?: string | null;
}

const LAYER3_EXAMPLE_PROMPTS = [
  {
    label: 'New Release Status Card',
    prompt: 'Create a clean release changelog card React component under src/modules/evolve-features/',
  },
  {
    label: 'AST Theme Token Note',
    prompt: 'Add a new emerald slate theme preset constant to themePalette using TypeScript AST',
  },
];

export function Layer3ControlPanel({
  onOpenSecurity,
  onOpenVault,
  onEvolved,
  vaultRevision,
  selectedExternalSiteId,
}: Layer3ControlPanelProps) {
  const {authenticated, token, getAuthHeaders} = useAuth();

  const [scope, setScope] = useState<AstTargetScope>('local-self');
  const [siteId, setSiteId] = useState<string>('');
  const [sites, setSites] = useState<ConnectedSiteDTO[]>([]);
  const [runs, setRuns] = useState<AstPipelineRunDTO[]>([]);
  const [workspaceCount, setWorkspaceCount] = useState<number>(0);
  const [models, setModels] = useState<ProviderModelOption[]>([]);
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('auto');

  const [prompt, setPrompt] = useState('');
  const [verifyFullBuild, setVerifyFullBuild] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);
  const [previewRun, setPreviewRun] = useState<AstPipelineRunDTO | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedSpec, setCopiedSpec] = useState(false);

  useEffect(() => {
    if (selectedExternalSiteId) {
      setScope('github-repo');
      setSiteId(selectedExternalSiteId);
    }
  }, [selectedExternalSiteId]);

  const loadLayer3Data = useCallback(async () => {
    if (!authenticated) {
      setRuns([]);
      return;
    }
    try {
      const [runsRes, wsRes, sitesRes, modelsRes] = await Promise.all([
        fetch('/api/evolve/layer3/runs', {headers: getAuthHeaders()}),
        fetch('/api/evolve/layer3/workspace', {headers: getAuthHeaders()}),
        fetch('/api/evolve/sites', {headers: getAuthHeaders()}),
        fetch('/api/ai/providers', {headers: getAuthHeaders()}),
      ]);
      if (runsRes.ok) {
        const d = (await runsRes.json()) as {runs: AstPipelineRunDTO[]};
        setRuns(d.runs ?? []);
        if (!selectedRunId && d.runs?.[0]) setSelectedRunId(d.runs[0].id);
      }
      if (wsRes.ok) {
        const w = (await wsRes.json()) as {files: unknown[]};
        setWorkspaceCount(Array.isArray(w.files) ? w.files.length : 0);
      }
      if (sitesRes.ok) {
        const s = (await sitesRes.json()) as {sites: ConnectedSiteDTO[]};
        setSites((s.sites ?? []).filter((item) => Boolean(item.githubOwner && item.githubRepo)));
      }
      if (modelsRes.ok) {
        const pData = (await modelsRes.json()) as {
          providers?: Array<{
            slotId: string;
            label: string;
            configured: boolean;
            models?: Array<{id: string; label: string}>;
            defaultModels?: Array<{id: string; label: string}>;
          }>;
        };
        const opts: ProviderModelOption[] = [];
        for (const p of pData.providers ?? []) {
          if (!p.configured) continue;
          for (const m of p.models ?? p.defaultModels ?? []) {
            opts.push({
              value: `${p.slotId}::${m.id}`,
              slotId: p.slotId,
              model: m.id,
              label: `${p.label} · ${m.label}`,
            });
          }
        }
        setModels(opts);
      }
    } catch {
      // Non-fatal
    }
  }, [authenticated, getAuthHeaders, selectedRunId]);

  useEffect(() => {
    void loadLayer3Data();
  }, [authenticated, token, vaultRevision, loadLayer3Data]);

  const resolveModelTarget = () => {
    if (selectedTargetKey === 'auto') return undefined;
    const found = models.find((m) => m.value === selectedTargetKey);
    return found ? {slotId: found.slotId, model: found.model, label: found.label} : undefined;
  };

  const handlePlan = async (dryRun: boolean) => {
    if (!authenticated) {
      onOpenSecurity();
      return;
    }
    if (prompt.trim().length < 3) return;
    setPlanning(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/evolve/layer3/plan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          prompt: prompt.trim(),
          scope,
          siteId: scope === 'github-repo' && siteId ? siteId : undefined,
          target: resolveModelTarget(),
          dryRun,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        run?: AstPipelineRunDTO;
        runs?: AstPipelineRunDTO[];
        dryRun?: boolean;
        error?: string;
      };
      if (!resp.ok || !data.run) {
        throw new Error(data.error || `AST planning failed (${resp.status})`);
      }

      if (dryRun) {
        setPreviewRun(data.run);
        setStatusMsg(
          `Dry-Run AST preview ready (${data.run.diffs.length} file diff(s), syntax ${
            data.run.verification.astPassed ? 'PASSED' : 'FAILED'
          }).`,
        );
      } else {
        setPreviewRun(null);
        setRuns(data.runs ?? [data.run]);
        setSelectedRunId(data.run.id);
        setPrompt('');
        setStatusMsg(`AST plan "${data.run.id}" created & saved. Review diffs below to apply or open PR.`);
        onEvolved?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to plan AST change.');
    } finally {
      setPlanning(false);
    }
  };

  const handleApplyAndVerify = async (runId: string) => {
    setBusyRunId(runId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch(`/api/evolve/layer3/runs/${runId}/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({verifyBuild: verifyFullBuild}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        run?: AstPipelineRunDTO;
        runs?: AstPipelineRunDTO[];
        error?: string;
      };
      if (!resp.ok || !data.run) {
        throw new Error(data.error || 'Apply & verify failed.');
      }
      if (data.runs) setRuns(data.runs);
      setStatusMsg(
        data.ok
          ? `Applied & verified with TypeScript compiler in ${data.run.verification.durationMs}ms!`
          : 'Verification failed — automatic snapshot rollback restored every file cleanly.',
      );
      onEvolved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Apply failed.');
    } finally {
      setBusyRunId(null);
    }
  };

  const handleRollback = async (runId: string) => {
    setBusyRunId(runId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch(`/api/evolve/layer3/runs/${runId}/rollback`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        run?: AstPipelineRunDTO;
        runs?: AstPipelineRunDTO[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Rollback failed.');
      if (data.runs) setRuns(data.runs);
      setStatusMsg('1-Click Snapshot Rollback restored the workspace & passed tsc verification.');
      onEvolved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setBusyRunId(null);
    }
  };

  const handleOpenGithubPr = async (runId: string) => {
    setBusyRunId(runId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch(`/api/evolve/layer3/runs/${runId}/pr`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        github?: {prUrl?: string | null; prNumber?: number | null};
        runs?: AstPipelineRunDTO[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Failed to open GitHub Pull Request.');
      if (data.runs) setRuns(data.runs);
      setStatusMsg(
        `Opened GitHub PR #${data.github?.prNumber ?? ''} cleanly!`,
      );
      onEvolved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GitHub PR creation failed.');
    } finally {
      setBusyRunId(null);
    }
  };

  const activeRun = previewRun ?? runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  return (
    <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)]">
            <GitBranch className="h-4 w-4" aria-hidden="true" />
            <span>Layer 3 · Permanent Code (ts-morph AST + tsc + GitHub PR + 1-Click Rollback)</span>
          </div>
          <h2 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white sm:text-xl">
            AST Compiler &amp; Permanent Evolution Studio
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#474D59] dark:text-[#B4BCC8]">
            Plans multi-file TypeScript/React changes checked by the real <span className="font-mono">ts-morph</span> AST parser and{' '}
            <span className="font-mono">tsc --noEmit</span>, backed by automatic snapshot rollback
            and direct GitHub Pull Requests for this app or any connected repo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#525866] dark:text-[#9CA3AF]">
          <span className="rounded-md border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1">
            AST Index: {workspaceCount} files
          </span>
          <span className="rounded-md border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1">
            Runs: {runs.length}
          </span>
        </div>
      </div>

      {!authenticated && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <span className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Strict Owner Lock is required to plan, inspect diffs, apply TypeScript edits, or open GitHub PRs.</span>
          </span>
          <button
            type="button"
            onClick={onOpenSecurity}
            className="rounded-lg bg-[#92400E] px-3 py-1 font-semibold text-white hover:opacity-90"
          >
            Unlock Security
          </button>
        </div>
      )}

      {/* Target & Model Controls */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
            Evolution Target
          </label>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as AstTargetScope)}
            className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] dark:text-white"
          >
            <option value="local-self">This App (Local Workspace + Real tsc)</option>
            <option value="github-repo">External GitHub Repo (Remote PR)</option>
          </select>
        </div>

        {scope === 'github-repo' ? (
          <div>
            <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
              Connected GitHub Website
            </label>
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] dark:text-white"
            >
              <option value="">Env Default (GITHUB_REPO_OWNER / NAME)</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.githubOwner}/{s.githubRepo})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex items-end pb-1.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#474D59] dark:text-[#B4BCC8]">
              <input
                type="checkbox"
                checked={verifyFullBuild}
                onChange={(e) => setVerifyFullBuild(e.target.checked)}
                className="h-4 w-4 accent-[var(--k-accent)]"
              />
              <span>Also run full Vite production build check on Apply</span>
            </label>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
              AI Architect Model
            </label>
            {onOpenVault && models.length === 0 && (
              <button
                type="button"
                onClick={onOpenVault}
                className="text-[11px] font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
              >
                + Add AI Key
              </button>
            )}
          </div>
          <select
            value={selectedTargetKey}
            onChange={(e) => setSelectedTargetKey(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] dark:text-white"
          >
            <option value="auto">Auto Failover (Vault / Local AST Architect)</option>
            {models.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Prompt Input */}
      <div className="mt-3">
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe a permanent full-stack or UI code change (e.g. 'Create a clean release changelog card React component under src/modules/evolve-features/')..."
          className="w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2.5 text-xs text-[#111318] placeholder:text-[#6B7280] focus:border-[var(--k-accent)] focus:outline-none dark:text-white"
        />

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {LAYER3_EXAMPLE_PROMPTS.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => setPrompt(ex.prompt)}
                className="rounded-md border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1 text-[11px] text-[#474D59] hover:border-[var(--k-accent)] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white"
              >
                {ex.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={planning || prompt.trim().length < 3}
              onClick={() => void handlePlan(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white"
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{planning ? 'Analyzing AST...' : 'Dry-Run Diff'}</span>
            </button>

            <button
              type="button"
              disabled={planning || prompt.trim().length < 3}
              onClick={() => void handlePlan(false)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{planning ? 'Planning...' : 'Plan & Save AST Run'}</span>
            </button>
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div className="mt-4 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {/* History Selector + Active Run Diff Viewer */}
      {authenticated && (runs.length > 0 || previewRun) && (
        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--k-border)] pt-4 lg:grid-cols-12">
          {/* Left Run List */}
          <div className="space-y-2 lg:col-span-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
              AST Evolution Runs
            </p>
            {previewRun && (
              <button
                type="button"
                onClick={() => setPreviewRun(previewRun)}
                className="w-full rounded-lg border border-[var(--k-accent)] bg-[var(--k-accent-soft)] p-2.5 text-left text-xs"
              >
                <div className="font-semibold text-[#111318] dark:text-white">
                  Dry-Run Preview (Unsaved)
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                  {previewRun.prompt}
                </div>
              </button>
            )}
            {runs.slice(0, 8).map((r) => {
              const selected = !previewRun && activeRun?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setPreviewRun(null);
                    setSelectedRunId(r.id);
                  }}
                  className={`w-full rounded-lg border p-2.5 text-left text-xs transition-colors ${
                    selected
                      ? 'border-[var(--k-accent)] bg-[var(--k-surface-muted)]'
                      : 'border-[var(--k-border)] bg-[var(--k-surface)] hover:border-[var(--k-accent)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-[#111318] dark:text-white">
                      {r.targetLabel}
                    </span>
                    <span className="rounded bg-[var(--k-surface-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[#474D59] dark:text-[#B4BCC8]">
                      {r.status}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                    {r.prompt}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Diff & Action Inspector */}
          {activeRun && (
            <div className="space-y-3 lg:col-span-8">
              <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[var(--k-accent)]">
                        {activeRun.id}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-semibold bg-[#E0F2FE] text-[#0369A1] dark:bg-[#0C4A6E]/40 dark:text-[#38BDF8]">
                        {activeRun.status}
                      </span>
                      {activeRun.verification.astPassed ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] dark:text-[#4ADE80]">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ts-morph AST Pass
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#DC2626] dark:text-[#F87171]">
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          AST Error
                        </span>
                      )}
                      {activeRun.verification.typecheckPassed && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] dark:text-[#4ADE80]">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          tsc Verified
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-[#111318] dark:text-white">
                      {activeRun.planSummary}
                    </p>
                  </div>

                  {!previewRun && (
                    <div className="flex flex-wrap items-center gap-2">
                      {activeRun.targetScope === 'local-self' &&
                        activeRun.status !== 'verified' &&
                        activeRun.verification.astPassed && (
                          <button
                            type="button"
                            disabled={busyRunId === activeRun.id}
                            onClick={() => void handleApplyAndVerify(activeRun.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            <span>
                              {busyRunId === activeRun.id ? 'Checking tsc...' : 'Apply & tsc Verify'}
                            </span>
                          </button>
                        )}

                      {activeRun.targetScope === 'local-self' &&
                        (activeRun.status === 'verified' || activeRun.status === 'applied') && (
                          <button
                            type="button"
                            disabled={busyRunId === activeRun.id}
                            onClick={() => void handleRollback(activeRun.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-1.5 text-xs font-semibold text-[#991B1B] hover:opacity-90 disabled:opacity-50 dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            <span>1-Click Rollback</span>
                          </button>
                        )}

                      <button
                        type="button"
                        disabled={busyRunId === activeRun.id || !activeRun.verification.astPassed}
                        onClick={() => void handleOpenGithubPr(activeRun.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white"
                      >
                        <GitBranch className="h-3 w-3" aria-hidden="true" />
                        <span>Open GitHub PR</span>
                      </button>

                      {activeRun.github.prUrl && (
                        <a
                          href={activeRun.github.prUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--k-accent)] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          <span>PR #{activeRun.github.prNumber ?? ''}</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </div>

                {/* File Diffs */}
                <div className="mt-3 space-y-2.5">
                  {activeRun.diffs.map((d) => (
                    <div
                      key={d.path}
                      className="overflow-hidden rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k-border)] px-3 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[var(--k-surface-muted)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#474D59] dark:text-[#B4BCC8]">
                            {d.action}
                          </span>
                          <span className="font-mono font-semibold text-[#111318] dark:text-white">
                            {d.path}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span className="text-[#15803D] dark:text-[#4ADE80]">
                            +{d.astSummary.linesAdded}
                          </span>
                          <span className="text-[#DC2626] dark:text-[#F87171]">
                            -{d.astSummary.linesRemoved}
                          </span>
                          {d.astSummary.symbols.length > 0 && (
                            <span className="text-[#6B7280] dark:text-[#9CA3AF]">
                              exports: {d.astSummary.symbols.slice(0, 3).join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <pre className="max-h-60 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-[#1E293B] dark:text-[#E2E8F0]">
                        {d.unifiedDiff.split('\n').map((line, i) => {
                          const cls = line.startsWith('+')
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : line.startsWith('-')
                              ? 'text-[#DC2626] dark:text-[#F87171]'
                              : line.startsWith('@@')
                                ? 'text-[var(--k-accent)]'
                                : '';
                          return (
                            <div key={i} className={cls}>
                              {line}
                            </div>
                          );
                        })}
                      </pre>
                    </div>
                  ))}
                </div>

                {/* Compiler Log & Playwright Spec */}
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#525866] dark:text-[#9CA3AF]">
                      <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Compiler &amp; AST Log</span>
                    </div>
                    <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[#334155] dark:text-[#CBD5E1]">
                      {activeRun.verification.log}
                    </pre>
                  </div>

                  <div className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#525866] dark:text-[#9CA3AF]">
                      <span>Playwright E2E Spec</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (!navigator.clipboard) return;
                          void navigator.clipboard.writeText(activeRun.playwrightSpec).then(() => {
                            setCopiedSpec(true);
                            window.setTimeout(() => setCopiedSpec(false), 1800);
                          });
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--k-accent)] hover:underline"
                      >
                        {copiedSpec ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{copiedSpec ? 'Copied' : 'Copy Spec'}</span>
                      </button>
                    </div>
                    <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[#334155] dark:text-[#CBD5E1]">
                      {activeRun.playwrightSpec}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
