import {useCallback, useEffect, useState} from 'react';
import {
  Check,
  Code2,
  Cpu,
  Eye,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  Save,
  Server,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  SandboxExecutionOutput,
  SandboxInputField,
  SandboxModuleDTO,
  SandboxPinTarget,
  SandboxRuntime,
} from '@/shared/layer2Schema';
import {useAuth} from '@/src/core/authContext';
import {
  SandboxOutputView,
  SandboxWidgetRunner,
} from '@/src/components/evolve/SandboxWidgetRunner';
import {emitLayer2Updated} from '@/src/components/evolve/Layer2PinnedSection';

interface ProviderModelOption {
  value: string;
  slotId: string;
  model: string;
  label: string;
}

interface GeneratedDraftPayload {
  mode: 'ai' | 'local-template';
  usedTarget: {slotId: string; model: string; label?: string} | null;
  title: string;
  description: string;
  runtime: SandboxRuntime;
  inputSchema: SandboxInputField[];
  code: string;
  verification: SandboxExecutionOutput;
  fallbackNote?: string | null;
}

const MICRO_APP_IDEAS = [
  'Monthly Loan & EMI Planner with amortization breakdown',
  'Margin, Discount & Tax Pricing Simulator',
  'Smart Budget & Expense Allocation Splitter',
  'JSON & Text Payload Analyzer',
  'মাসিক খরচ ও বাজেট হিসাব করার একটি টুল বানাও',
];

export function Layer2ControlPanel({
  onOpenSecurity,
  onOpenVault,
  onModulesChanged,
  vaultRevision = 0,
}: {
  onOpenSecurity: () => void;
  onOpenVault?: () => void;
  onModulesChanged?: () => void;
  vaultRevision?: number;
}) {
  const {authenticated, ownerLocked, getAuthHeaders} = useAuth();

  const [modules, setModules] = useState<SandboxModuleDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [runtime, setRuntime] = useState<SandboxRuntime>('browser-worker');
  const [pinTo, setPinTo] = useState<SandboxPinTarget>('both');
  const [selectedModelKey, setSelectedModelKey] = useState('auto');
  const [modelOptions, setModelOptions] = useState<ProviderModelOption[]>([]);

  const [previewDraft, setPreviewDraft] = useState<GeneratedDraftPayload | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Per-module inline code editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCode, setEditCode] = useState('');
  const [adHocResult, setAdHocResult] = useState<SandboxExecutionOutput | null>(null);

  const loadModules = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/evolve/layer2/modules');
      if (resp.ok) {
        const data = (await resp.json()) as {modules?: SandboxModuleDTO[]};
        setModules(Array.isArray(data.modules) ? data.modules : []);
      }
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  const loadModels = useCallback(async () => {
    try {
      const resp = await fetch('/api/ai/providers', {
        headers: getAuthHeaders(),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        providers?: Array<{
          slotId: string;
          label: string;
          configured: boolean;
          models?: Array<{id: string; label: string}>;
          defaultModels?: Array<{id: string; label: string}>;
        }>;
      };
      const opts: ProviderModelOption[] = [];
      for (const slot of data.providers ?? []) {
        if (!slot.configured) continue;
        for (const m of slot.models ?? slot.defaultModels ?? []) {
          opts.push({
            value: `${slot.slotId}::${m.id}`,
            slotId: slot.slotId,
            model: m.id,
            label: `${slot.label} · ${m.label}`,
          });
        }
      }
      setModelOptions(opts);
    } catch {
      // Optional
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadModules();
  }, [loadModules]);

  useEffect(() => {
    if (authenticated || !ownerLocked) {
      void loadModels();
    }
  }, [authenticated, ownerLocked, vaultRevision, loadModels]);

  const notifyChange = (updatedModules?: SandboxModuleDTO[]) => {
    if (updatedModules) {
      setModules(updatedModules);
    }
    emitLayer2Updated();
    onModulesChanged?.();
  };

  const getSelectedTarget = () => {
    if (selectedModelKey === 'auto') return undefined;
    const found = modelOptions.find((o) => o.value === selectedModelKey);
    return found ? {slotId: found.slotId, model: found.model, label: found.label} : undefined;
  };

  const handleGenerate = async (dryRun: boolean) => {
    if (!prompt.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const resp = await fetch('/api/evolve/layer2/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          prompt: prompt.trim(),
          runtime,
          pinTo,
          dryRun,
          target: getSelectedTarget(),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        dryRun?: boolean;
        draft?: GeneratedDraftPayload;
        module?: SandboxModuleDTO;
        modules?: SandboxModuleDTO[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Generation failed (${resp.status})`);
      }
      if (dryRun && data.draft) {
        setPreviewDraft(data.draft);
      } else {
        setPreviewDraft(null);
        setPrompt('');
        notifyChange(data.modules);
        setStatusMessage(
          `Created & verified "${data.module?.title ?? 'Micro-App'}" (${
            data.draft?.mode === 'ai' ? 'AI Generated' : 'Verified Template'
          })${data.draft?.fallbackNote ? ` · ${data.draft.fallbackNote}` : ''}`,
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to generate sandbox app.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreview = async () => {
    if (!previewDraft) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const resp = await fetch('/api/evolve/layer2/modules', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          title: previewDraft.title,
          description: previewDraft.description,
          prompt: prompt.trim() || previewDraft.title,
          runtime: previewDraft.runtime,
          code: previewDraft.code,
          inputSchema: previewDraft.inputSchema,
          pinnedTo: pinTo,
          enabled: true,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        module?: SandboxModuleDTO;
        modules?: SandboxModuleDTO[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Failed to save micro-app (${resp.status})`);
      }
      setPreviewDraft(null);
      setPrompt('');
      notifyChange(data.modules);
      setStatusMessage(`Saved & pinned "${data.module?.title ?? 'Micro-App'}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePatchModule = async (
    id: string,
    patch: Partial<{
      title: string;
      runtime: SandboxRuntime;
      code: string;
      pinnedTo: SandboxPinTarget;
      enabled: boolean;
    }>,
    feedback?: string,
  ) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const resp = await fetch(`/api/evolve/layer2/modules/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify(patch),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        modules?: SandboxModuleDTO[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Update rejected (${resp.status})`);
      }
      notifyChange(data.modules);
      if (feedback) setStatusMessage(feedback);
      if (patch.code !== undefined) {
        setEditingId(null);
        setAdHocResult(null);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestAdHocServer = async () => {
    setBusy(true);
    setErrorMessage(null);
    setAdHocResult(null);
    try {
      const resp = await fetch('/api/evolve/layer2/run-ad-hoc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({code: editCode, input: {}}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        output?: SandboxExecutionOutput;
        error?: string;
      };
      if (!resp.ok && !data.output) {
        throw new Error(data.error || `Sandbox rejected code (${resp.status})`);
      }
      if (data.output) setAdHocResult(data.output);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteModule = async (mod: SandboxModuleDTO) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const resp = await fetch(`/api/evolve/layer2/modules/${mod.id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        modules?: SandboxModuleDTO[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Delete failed (${resp.status})`);
      }
      if (editingId === mod.id) setEditingId(null);
      notifyChange(data.modules);
      setStatusMessage(`Deleted "${mod.title}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k-border)] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k-accent)]">
            <Cpu className="h-4 w-4" aria-hidden="true" />
            <span>Layer 2 · Zero-Risk Isolated Logic &amp; Micro-App Sandbox</span>
          </div>
          <h2 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white">
            Isolated Micro-App Builder &amp; Dual Sandbox Runner
          </h2>
          <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
            Build calculators, analyzers, converters, and custom workflows in English or Bengali.
            Code executes inside an isolated Web Worker or hardened <span className="font-mono">node:vm</span>{' '}
            sandbox with zero access to cookies, DOM, Vault keys, or host filesystem.
          </p>
        </div>
        <span className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 font-mono text-xs font-semibold text-[#111318] dark:text-white tabular-nums">
          {modules.length} saved micro-apps
        </span>
      </div>

      {!authenticated && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs dark:border-[#78350F] dark:bg-[#451A03]/30">
          <div className="flex items-center gap-2.5 text-[#92400E] dark:text-[#FCD34D]">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Owner Lock Active:</strong> Unlock your Owner session to generate, edit,
              or run server-sandboxed micro-apps.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSecurity}
            className="inline-flex min-h-[34px] items-center rounded-lg bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
          >
            Unlock Session
          </button>
        </div>
      )}

      {/* Generator Box */}
      <div className="mt-4 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="layer2-prompt-input"
            className="flex items-center gap-1.5 text-xs font-semibold text-[#111318] dark:text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
            <span>Describe Any Custom Tool or Logic (AI + Instant Local Templates)</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Layer 2 AI Generator Model"
              value={selectedModelKey}
              onChange={(e) => setSelectedModelKey(e.target.value)}
              className="min-h-[34px] max-w-[260px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
            >
              <option value="auto">Auto (Best Configured Vault / Env Key)</option>
              {modelOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {onOpenVault && modelOptions.length === 0 && (
              <button
                type="button"
                onClick={onOpenVault}
                className="min-h-[34px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs font-semibold text-[var(--k-accent)] hover:border-[var(--k-accent)] dark:text-[#60A5FA] whitespace-nowrap"
              >
                + Add AI Key
              </button>
            )}
          </div>
        </div>

        <textarea
          id="layer2-prompt-input"
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder='e.g. "Build a Loan EMI calculator with amortization table" or "ব্যবসার লাভ-ক্ষতি ও ভ্যাট হিসাব করার টুল তৈরি করো"'
          className="mt-2.5 w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3.5 py-2.5 text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
        />

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {MICRO_APP_IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => setPrompt(idea)}
              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1 text-[11px] text-[#474D59] hover:border-[var(--k-accent)] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white"
            >
              {idea}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Sandbox Runtime"
              value={runtime}
              onChange={(e) => setRuntime(e.target.value as SandboxRuntime)}
              className="min-h-[36px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
            >
              <option value="browser-worker">Runtime: Browser Web Worker</option>
              <option value="server-sandbox">Runtime: Server node:vm Sandbox</option>
            </select>

            <select
              aria-label="Pin Target"
              value={pinTo}
              onChange={(e) => setPinTo(e.target.value as SandboxPinTarget)}
              className="min-h-[36px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
            >
              <option value="both">Pin: Overview &amp; Self-Evolve</option>
              <option value="overview">Pin: Overview Only</option>
              <option value="self-evolve">Pin: Self-Evolve Only</option>
              <option value="none">Do Not Pin (Library Only)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!authenticated || busy || !prompt.trim()}
              onClick={() => void handleGenerate(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3.5 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-45 dark:text-white"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Preview &amp; Auto-Test</span>
            </button>

            <button
              type="button"
              disabled={!authenticated || busy || !prompt.trim()}
              onClick={() => void handleGenerate(false)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{busy ? 'Generating...' : 'Generate & Pin'}</span>
            </button>
          </div>
        </div>

        {errorMessage && (
          <p className="mt-2.5 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5]">
            {errorMessage}
          </p>
        )}
        {statusMessage && (
          <p className="mt-2.5 text-xs font-medium text-[#15803D] dark:text-[#4ADE80]">
            {statusMessage}
          </p>
        )}

        {/* Dry-Run Draft Preview */}
        {previewDraft && (
          <div className="mt-4 rounded-xl border border-[var(--k-accent)] bg-[var(--k-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#111318] dark:text-white">
                  Preview: {previewDraft.title}
                </h3>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  {previewDraft.description}
                </p>
              </div>
              <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                {previewDraft.inputSchema.length} input field(s) ·{' '}
                {previewDraft.mode === 'ai' ? 'AI Draft' : 'Verified Template'}
              </span>
            </div>

            {previewDraft.fallbackNote && (
              <p className="mt-2 text-[11px] text-[#B45309] dark:text-[#FCD34D]">
                {previewDraft.fallbackNote}
              </p>
            )}

            <pre className="mt-3 max-h-44 overflow-auto rounded-lg border border-[var(--k-border)] bg-[#0B101B] p-3 font-mono text-[11px] text-[#E2E8F0]">
              {previewDraft.code}
            </pre>

            <SandboxOutputView output={previewDraft.verification} />

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSavePreview()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)]"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save &amp; Pin Micro-App</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewDraft(null)}
                className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--k-border)] px-3 py-1.5 text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Saved Sandbox Modules Library */}
      <div className="mt-5 space-y-4">
        {loading ? (
          <p className="py-4 text-center text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            Loading sandbox library...
          </p>
        ) : modules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)] p-5 text-center text-xs text-[#525866] dark:text-[#9CA3AF]">
            No sandbox micro-apps yet. Pick an example chip above or write any tool idea to create
            your first isolated app.
          </div>
        ) : (
          modules.map((mod) => {
            const isEditing = editingId === mod.id;
            return (
              <div
                key={mod.id}
                className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5 sm:p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        mod.enabled
                          ? 'bg-[#DCFCE7] text-[#166534] dark:bg-[#052E16] dark:text-[#4ADE80]'
                          : 'bg-[#E5E7EB] text-[#4B5563] dark:bg-[#1F2937] dark:text-[#9CA3AF]'
                      }`}
                    >
                      {mod.enabled ? 'ACTIVE' : 'PAUSED'}
                    </span>

                    <select
                      aria-label={`Runtime for ${mod.title}`}
                      disabled={!authenticated || busy}
                      value={mod.runtime}
                      onChange={(e) =>
                        void handlePatchModule(
                          mod.id,
                          {runtime: e.target.value as SandboxRuntime},
                          `Switched "${mod.title}" runtime to ${e.target.value}`,
                        )
                      }
                      className="min-h-[30px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2 text-[11px] text-[#111318] disabled:opacity-50 dark:text-white"
                    >
                      <option value="browser-worker">Browser Worker</option>
                      <option value="server-sandbox">Server node:vm</option>
                    </select>

                    <select
                      aria-label={`Pin target for ${mod.title}`}
                      disabled={!authenticated || busy}
                      value={mod.pinnedTo}
                      onChange={(e) =>
                        void handlePatchModule(
                          mod.id,
                          {pinnedTo: e.target.value as SandboxPinTarget},
                          `Updated pin target for "${mod.title}"`,
                        )
                      }
                      className="min-h-[30px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2 text-[11px] text-[#111318] disabled:opacity-50 dark:text-white"
                    >
                      <option value="none">Unpinned</option>
                      <option value="overview">Pin: Overview</option>
                      <option value="self-evolve">Pin: Self-Evolve</option>
                      <option value="both">Pin: Both</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!authenticated || busy}
                      onClick={() =>
                        void handlePatchModule(
                          mod.id,
                          {enabled: !mod.enabled},
                          `${mod.enabled ? 'Paused' : 'Enabled'} "${mod.title}"`,
                        )
                      }
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-[11px] font-medium text-[#111318] disabled:opacity-45 dark:text-white"
                    >
                      {mod.enabled ? (
                        <>
                          <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Resume</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                          setAdHocResult(null);
                        } else {
                          setEditingId(mod.id);
                          setEditTitle(mod.title);
                          setEditCode(mod.code);
                          setAdHocResult(null);
                        }
                      }}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-[11px] font-medium text-[#111318] dark:text-white"
                    >
                      <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isEditing ? 'Close Code' : 'Inspect / Edit'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!authenticated || busy}
                      aria-label={`Delete ${mod.title}`}
                      onClick={() => void handleDeleteModule(mod)}
                      className="inline-flex min-h-[30px] items-center justify-center rounded-lg border border-[#FCA5A5] bg-[var(--k-surface)] px-2 text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-45 dark:border-[#7F1D1D] dark:hover:bg-[#450A0A]/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <div className="mb-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="Edit module title"
                        className="min-h-[36px] flex-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 text-xs font-semibold text-[#111318] dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={!authenticated || busy}
                        onClick={() => void handleTestAdHocServer()}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 text-xs font-semibold text-[#111318] disabled:opacity-45 dark:text-white"
                      >
                        <Server className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Dry-Test Code</span>
                      </button>
                      <button
                        type="button"
                        disabled={!authenticated || busy}
                        onClick={() =>
                          void handlePatchModule(
                            mod.id,
                            {title: editTitle, code: editCode},
                            `Saved code changes for "${editTitle}"`,
                          )
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--k-accent)] px-3 text-xs font-semibold text-white disabled:opacity-45"
                      >
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save Code</span>
                      </button>
                    </div>
                    <textarea
                      rows={9}
                      value={editCode}
                      onChange={(e) => setEditCode(e.target.value)}
                      spellCheck={false}
                      aria-label="Edit sandbox function code"
                      className="mt-2.5 w-full rounded-xl border border-[var(--k-border)] bg-[#0B101B] p-3 font-mono text-xs text-[#E2E8F0]"
                    />
                    {adHocResult && <SandboxOutputView output={adHocResult} />}
                  </div>
                )}

                <SandboxWidgetRunner
                  moduleItem={mod}
                  onOpenSecurity={onOpenSecurity}
                  onExecuted={(updated) => {
                    setModules((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
                    emitLayer2Updated();
                  }}
                />
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
