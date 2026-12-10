import {useCallback, useEffect, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  History,
  Layout,
  Lock,
  Palette,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type {
  A2uiConfig,
  A2uiCustomPanel,
  A2uiDensity,
  A2uiFontScale,
  A2uiHeaderAction,
  A2uiIconName,
  A2uiOverviewSectionId,
  A2uiRadiusScale,
  A2uiSafeAction,
  A2uiThemeMode,
  A2uiWidget,
} from '@/shared/a2uiSchema';
import {useA2ui, type A2uiPromptRunResult} from '@/src/core/a2uiContext';
import {useAuth} from '@/src/core/authContext';
import {WORKSPACE_PALETTES} from '@/src/core/themePalette';
import {APP_MODULES} from '@/src/modules/appRegistry';

type DesignerTab = 'appearance' | 'layout' | 'components' | 'history';

interface ProviderModelOption {
  value: string;
  slotId: string;
  model: string;
  label: string;
}

const PROTECTED_MODULES = new Set(['ai-vault', 'self-evolve', 'security']);
const ICONS: A2uiIconName[] = [
  'sparkles',
  'rocket',
  'globe',
  'shield',
  'layers',
  'brain',
  'workflow',
  'radar',
  'mic',
  'plus',
  'zap',
  'compass',
];

const QUICK_PROMPT_SUGGESTIONS = [
  'Switch to dark emerald theme with rounded corners and add a Web Forge header button',
  'Add a KPI metric card titled "Daily AI Tasks" and a Launch Checklist widget',
  'Move sidebar to the right side with spacious layout and large font',
  'সাইডবার ডান দিকে দাও, ডার্ক বেগুনি থিম এবং একটি নোটিশ ব্যানার যোগ করো',
];

export function Layer1ControlPanel({
  onOpenSecurity,
  onOpenVault,
  onUiMutated,
  vaultRevision = 0,
}: {
  onOpenSecurity: () => void;
  onOpenVault?: () => void;
  onUiMutated?: () => void;
  vaultRevision?: number;
}) {
  const {authenticated, ownerLocked, getAuthHeaders} = useAuth();
  const {
    config,
    version,
    snapshots,
    saving,
    applyUiPatch,
    runUiPrompt,
    rollbackToSnapshot,
    resetUiToDefault,
  } = useA2ui();

  const [activeTab, setActiveTab] = useState<DesignerTab>('appearance');
  const [prompt, setPrompt] = useState('');
  const [selectedModelKey, setSelectedModelKey] = useState('auto');
  const [modelOptions, setModelOptions] = useState<ProviderModelOption[]>([]);
  const [previewResult, setPreviewResult] = useState<A2uiPromptRunResult | null>(null);
  const [lastPromptNote, setLastPromptNote] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Appearance local inputs (kept synced with config)
  const [accentInput, setAccentInput] = useState(config.appearance.accentOverride ?? '#1D4ED8');
  const [bgInput, setBgInput] = useState(config.appearance.bgOverride ?? '#0F172A');
  const [surfaceInput, setSurfaceInput] = useState(config.appearance.surfaceOverride ?? '#1E293B');
  const [headingInput, setHeadingInput] = useState(config.appearance.customHeading);
  const [subtitleInput, setSubtitleInput] = useState(config.appearance.heroSubtitle);

  // Header Action Builder state
  const [hdrLabel, setHdrLabel] = useState('Web Forge');
  const [hdrIcon, setHdrIcon] = useState<A2uiIconName>('globe');
  const [hdrVariant, setHdrVariant] = useState<'primary' | 'secondary' | 'outline'>('primary');
  const [hdrActionType, setHdrActionType] = useState<
    'navigate' | 'toggle-theme' | 'notify' | 'open-https-url'
  >('navigate');
  const [hdrTargetModule, setHdrTargetModule] = useState('web-forge');
  const [hdrActionPayload, setHdrActionPayload] = useState('https://github.com');

  // Overview Widget Builder state
  const [wgtKind, setWgtKind] = useState<A2uiWidget['kind']>('kpi-card');
  const [wgtTitle, setWgtTitle] = useState('Active Automations');
  const [wgtSubtitle, setWgtSubtitle] = useState('Real-time workflow executions');
  const [wgtValue, setWgtValue] = useState('12');
  const [wgtDelta, setWgtDelta] = useState('+4 today');
  const [wgtTone, setWgtTone] = useState<'info' | 'success' | 'warning'>('info');
  const [wgtTargetModule, setWgtTargetModule] = useState('ai-studio');

  // Custom Panel Builder state
  const [pnlTitle, setPnlTitle] = useState('Owner Quick Metrics');
  const [pnlPlacement, setPnlPlacement] = useState<'overview' | 'self-evolve' | 'both'>('overview');
  const [pnlMetricLabel, setPnlMetricLabel] = useState('Build Integrity');
  const [pnlMetricValue, setPnlMetricValue] = useState('100% Verified');

  useEffect(() => {
    setHeadingInput(config.appearance.customHeading);
    setSubtitleInput(config.appearance.heroSubtitle);
    if (config.appearance.accentOverride) setAccentInput(config.appearance.accentOverride);
    if (config.appearance.bgOverride) setBgInput(config.appearance.bgOverride);
    if (config.appearance.surfaceOverride) setSurfaceInput(config.appearance.surfaceOverride);
  }, [config]);

  const loadAvailableModels = useCallback(async () => {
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
      // Optional enhancement: prompt compiler still works via local fallback
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (authenticated || !ownerLocked) {
      void loadAvailableModels();
    }
  }, [authenticated, ownerLocked, vaultRevision, loadAvailableModels]);

  const getSelectedTarget = () => {
    if (selectedModelKey === 'auto') return undefined;
    const found = modelOptions.find((o) => o.value === selectedModelKey);
    return found ? {slotId: found.slotId, model: found.model, label: found.label} : undefined;
  };

  const handleRunPrompt = async (dryRun: boolean) => {
    if (!prompt.trim()) return;
    setPromptError(null);
    setLastPromptNote(null);
    try {
      const res = await runUiPrompt(prompt, {
        dryRun,
        target: getSelectedTarget(),
      });
      if (dryRun) {
        setPreviewResult(res);
      } else {
        setPreviewResult(null);
        setPrompt('');
        setLastPromptNote(
          `${res.mode === 'ai' ? 'Compiled by AI' : 'Compiled locally'} · ${res.summary}${
            res.fallbackNote ? ` (${res.fallbackNote})` : ''
          }`,
        );
        onUiMutated?.();
      }
    } catch (err) {
      setPromptError(err instanceof Error ? err.message : 'Unable to compile UI prompt.');
    }
  };

  const handleConfirmPreview = async () => {
    if (!previewResult?.previewConfig) return;
    const ok = await applyUiPatch(previewResult.previewConfig, previewResult.summary);
    if (ok) {
      setPreviewResult(null);
      setPrompt('');
      setLastPromptNote(`Applied preview: ${previewResult.summary}`);
      onUiMutated?.();
    }
  };

  const handlePatch = async (patch: unknown, summary: string) => {
    const ok = await applyUiPatch(patch, summary);
    if (ok) onUiMutated?.();
  };

  const handleAddHeaderButton = async () => {
    if (!hdrLabel.trim()) return;
    const action: A2uiSafeAction =
      hdrActionType === 'navigate'
        ? {type: 'navigate', targetModuleId: hdrTargetModule}
        : hdrActionType === 'toggle-theme'
          ? {type: 'toggle-theme'}
          : hdrActionType === 'open-https-url'
            ? {type: 'open-https-url', url: hdrActionPayload}
            : {type: 'notify', message: hdrActionPayload || `${hdrLabel.trim()} clicked`};

    const nextAction: A2uiHeaderAction = {
      id: `hdr-${Date.now().toString(36)}`,
      label: hdrLabel.trim().slice(0, 28),
      icon: hdrIcon,
      variant: hdrVariant,
      action,
    };

    await handlePatch(
      {addHeaderAction: nextAction},
      `Added header button "${nextAction.label}"`,
    );
  };

  const handleAddWidget = async () => {
    if (!wgtTitle.trim()) return;
    const newWidget: A2uiWidget = {
      id: `wgt-${Date.now().toString(36)}`,
      kind: wgtKind,
      title: wgtTitle.trim().slice(0, 70),
      subtitle: wgtSubtitle.trim() || undefined,
      value: wgtKind === 'kpi-card' ? wgtValue.trim() || 'Active' : undefined,
      delta: wgtKind === 'kpi-card' ? wgtDelta.trim() || undefined : undefined,
      tone: wgtTone,
      ctaLabel:
        wgtKind === 'action-card' || wgtKind === 'announcement-banner' ? 'Open Module' : undefined,
      action:
        wgtKind === 'action-card' || wgtKind === 'announcement-banner'
          ? {type: 'navigate', targetModuleId: wgtTargetModule}
          : undefined,
      items:
        wgtKind === 'checklist-card'
          ? [
              {id: 'chk-1', label: 'Review workspace setup', done: false},
              {id: 'chk-2', label: 'Verify active AI key vault', done: true},
            ]
          : undefined,
    };

    await handlePatch({addWidget: newWidget}, `Added ${wgtKind} "${newWidget.title}"`);
  };

  const handleAddPanel = async () => {
    if (!pnlTitle.trim()) return;
    const newPanel: A2uiCustomPanel = {
      id: `pnl-${Date.now().toString(36)}`,
      title: pnlTitle.trim().slice(0, 70),
      placement: pnlPlacement,
      fields: [
        {
          id: 'fld-1',
          type: 'metric',
          label: pnlMetricLabel.trim() || 'Status',
          value: pnlMetricValue.trim() || 'Online',
        },
        {
          id: 'fld-2',
          type: 'button',
          label: 'Open Self-Evolve',
          action: {type: 'navigate', targetModuleId: 'self-evolve'},
        },
      ],
    };
    await handlePatch({addPanel: newPanel}, `Added custom panel "${newPanel.title}"`);
  };

  const moveOverviewSection = async (index: number, direction: -1 | 1) => {
    const order: A2uiOverviewSectionId[] = [...config.layout.overviewOrder];
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= order.length) return;
    const temp = order[index];
    order[index] = order[targetIdx];
    order[targetIdx] = temp;
    await handlePatch({layout: {overviewOrder: order}}, 'Reordered Overview layout sections');
  };

  const toggleHiddenModule = async (moduleId: string) => {
    if (PROTECTED_MODULES.has(moduleId)) return;
    const hidden = new Set(config.layout.hiddenModules);
    if (hidden.has(moduleId)) {
      hidden.delete(moduleId);
    } else {
      hidden.add(moduleId);
    }
    await handlePatch(
      {layout: {hiddenModules: Array.from(hidden)}},
      `Updated navigation visibility for ${moduleId}`,
    );
  };

  return (
    <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k-border)] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k-accent)]">
            <Wand2 className="h-4 w-4" aria-hidden="true" />
            <span>Layer 1 · Declarative A2UI Designer (Instant &lt; 1s Mutation)</span>
          </div>
          <h2 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white">
            Live UI, Colors, Buttons &amp; Layout Studio
          </h2>
          <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
            Every mutation updates CSS tokens &amp; JSON slots immediately without reload and records
            an instant 1-click rollback snapshot. Active version:{' '}
            <span className="font-mono font-semibold text-[#111318] dark:text-white">v{version}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!confirmReset ? (
            <button
              type="button"
              disabled={!authenticated || saving}
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#474D59] hover:text-[#111318] disabled:opacity-45 dark:text-[#B4BCC8] dark:hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Factory Reset</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  await resetUiToDefault();
                  setConfirmReset(false);
                  onUiMutated?.();
                }}
                className="inline-flex min-h-[34px] items-center rounded-lg bg-[#DC2626] px-2.5 text-xs font-semibold text-white hover:bg-[#B91C1C]"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--k-border)] px-2.5 text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Strict Lock Notice */}
      {!authenticated && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs dark:border-[#78350F] dark:bg-[#451A03]/30">
          <div className="flex items-center gap-2.5 text-[#92400E] dark:text-[#FCD34D]">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Owner Lock Active:</strong> Unlock your Owner session to apply live UI
              changes, run prompt evolutions, or rollback versions.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSecurity}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
          >
            <span>Unlock Session</span>
          </button>
        </div>
      )}

      {/* Natural Language AI Prompt Evolver */}
      <div className="mt-4 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="layer1-prompt-input"
            className="flex items-center gap-1.5 text-xs font-semibold text-[#111318] dark:text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
            <span>Natural Language UI Evolver (AI + Instant Local Fallback)</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Compiler AI Model"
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
          id="layer1-prompt-input"
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder='e.g. "Switch to dark crimson theme, rounded corners, and add a KPI card for Active Tasks" or write in Bengali...'
          className="mt-2.5 w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3.5 py-2.5 text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
        />

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {QUICK_PROMPT_SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setPrompt(s)}
              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1 text-[11px] text-[#474D59] hover:border-[var(--k-accent)] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white"
            >
              {s}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!authenticated || saving || !prompt.trim()}
            onClick={() => void handleRunPrompt(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3.5 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-45 dark:text-white"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Preview Diff</span>
          </button>

          <button
            type="button"
            disabled={!authenticated || saving || !prompt.trim()}
            onClick={() => void handleRunPrompt(false)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-45"
          >
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? 'Applying...' : 'Apply Live (<1s)'}</span>
          </button>
        </div>

        {promptError && (
          <p className="mt-2.5 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5]">
            {promptError}
          </p>
        )}
        {lastPromptNote && (
          <p className="mt-2.5 text-xs font-medium text-[#15803D] dark:text-[#4ADE80]">
            {lastPromptNote}
          </p>
        )}

        {previewResult && (
          <div className="mt-3 rounded-xl border border-[var(--k-accent)] bg-[var(--k-surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">
                Dry-Run Diff Preview ({previewResult.mode === 'ai' ? 'AI Compiler' : 'Local Compiler'})
              </p>
              <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                {previewResult.summary}
              </span>
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-[#474D59] dark:text-[#B4BCC8]">
              {previewResult.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmPreview()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--k-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)]"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Confirm &amp; Apply</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewResult(null)}
                className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--k-border)] px-3 py-1.5 text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="mt-5 flex flex-wrap gap-2 border-b border-[var(--k-border)] pb-3">
        {(
          [
            {id: 'appearance', label: 'Appearance & Colors', icon: Palette},
            {id: 'layout', label: 'Layout & Visibility', icon: Layout},
            {id: 'components', label: 'Buttons & Widgets', icon: Sliders},
            {id: 'history', label: `History & Rollback (${snapshots.length})`, icon: History},
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                selected
                  ? 'bg-[var(--k-accent)] text-white'
                  : 'border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Appearance & Design Tokens */}
      {activeTab === 'appearance' && (
        <div className="mt-4 space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">Color Mode</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {(['system', 'light', 'dark'] as A2uiThemeMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={!authenticated || saving}
                    onClick={() =>
                      void handlePatch({appearance: {mode: m}}, `Set color mode to ${m}`)
                    }
                    className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors disabled:opacity-45 ${
                      config.appearance.mode === m
                        ? 'bg-[var(--k-accent)] text-white'
                        : 'border border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] dark:text-[#B4BCC8]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <p className="mt-4 text-xs font-semibold text-[#111318] dark:text-white">
                Base Theme Palette
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {WORKSPACE_PALETTES.map((pal) => {
                  const active = config.appearance.paletteId === pal.id;
                  return (
                    <button
                      key={pal.id}
                      type="button"
                      disabled={!authenticated || saving}
                      onClick={() =>
                        void handlePatch(
                          {appearance: {paletteId: pal.id}},
                          `Applied ${pal.label} palette`,
                        )
                      }
                      className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-medium disabled:opacity-45 ${
                        active
                          ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[#111318] dark:text-white'
                          : 'border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] dark:text-[#B4BCC8]'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{backgroundColor: pal.swatchHex}}
                      />
                      <span>{pal.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">
                Custom Hex Color Overrides
              </p>
              <div className="mt-2.5 space-y-2.5">
                {[
                  {
                    label: 'Accent / Buttons',
                    key: 'accentOverride' as const,
                    val: accentInput,
                    setVal: setAccentInput,
                    current: config.appearance.accentOverride,
                  },
                  {
                    label: 'Page Background',
                    key: 'bgOverride' as const,
                    val: bgInput,
                    setVal: setBgInput,
                    current: config.appearance.bgOverride,
                  },
                  {
                    label: 'Card Surface',
                    key: 'surfaceOverride' as const,
                    val: surfaceInput,
                    setVal: setSurfaceInput,
                    current: config.appearance.surfaceOverride,
                  },
                ].map((item) => (
                  <div key={item.key} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#474D59] dark:text-[#B4BCC8]">{item.label}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label={`${item.label} color picker`}
                        value={item.val}
                        onChange={(e) => item.setVal(e.target.value.toUpperCase())}
                        className="h-8 w-9 cursor-pointer rounded border border-[var(--k-border)] bg-transparent p-0.5"
                      />
                      <span className="w-16 font-mono text-[11px] text-[#111318] dark:text-white">
                        {item.current ?? 'auto'}
                      </span>
                      <button
                        type="button"
                        disabled={!authenticated || saving}
                        onClick={() =>
                          void handlePatch(
                            {appearance: {[item.key]: item.val}},
                            `Set ${item.label} to ${item.val}`,
                          )
                        }
                        className="min-h-[30px] rounded-md bg-[var(--k-accent)] px-2 text-[11px] font-semibold text-white disabled:opacity-45"
                      >
                        Apply
                      </button>
                      {item.current && (
                        <button
                          type="button"
                          disabled={!authenticated || saving}
                          onClick={() =>
                            void handlePatch(
                              {appearance: {[item.key]: null}},
                              `Cleared ${item.label} override`,
                            )
                          }
                          className="min-h-[30px] rounded-md border border-[var(--k-border)] px-2 text-[11px] text-[#525866] dark:text-[#9CA3AF]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">Corner Radius</p>
              <div className="mt-2 flex gap-1.5">
                {(['sharp', 'balanced', 'rounded'] as A2uiRadiusScale[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={!authenticated || saving}
                    onClick={() =>
                      void handlePatch(
                        {appearance: {borderRadiusScale: r}},
                        `Set corner radius to ${r}`,
                      )
                    }
                    className={`flex-1 min-h-[34px] rounded-lg text-xs font-medium capitalize disabled:opacity-45 ${
                      config.appearance.borderRadiusScale === r
                        ? 'bg-[var(--k-accent)] text-white'
                        : 'border border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] dark:text-[#B4BCC8]'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">Spacing Density</p>
              <div className="mt-2 flex gap-1.5">
                {(['compact', 'comfortable', 'spacious'] as A2uiDensity[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    disabled={!authenticated || saving}
                    onClick={() =>
                      void handlePatch({appearance: {density: d}}, `Set spacing density to ${d}`)
                    }
                    className={`flex-1 min-h-[34px] rounded-lg text-xs font-medium capitalize disabled:opacity-45 ${
                      config.appearance.density === d
                        ? 'bg-[var(--k-accent)] text-white'
                        : 'border border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] dark:text-[#B4BCC8]'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">Font Scale</p>
              <div className="mt-2 flex gap-1.5">
                {(['sm', 'md', 'lg'] as A2uiFontScale[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    disabled={!authenticated || saving}
                    onClick={() =>
                      void handlePatch({appearance: {fontScale: f}}, `Set typography scale to ${f}`)
                    }
                    className={`flex-1 min-h-[34px] rounded-lg text-xs font-medium uppercase disabled:opacity-45 ${
                      config.appearance.fontScale === f
                        ? 'bg-[var(--k-accent)] text-white'
                        : 'border border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] dark:text-[#B4BCC8]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">
              Custom Workspace Brand &amp; Overview Subtitle
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2">
              <input
                type="text"
                value={headingInput}
                onChange={(e) => setHeadingInput(e.target.value)}
                placeholder="Custom Brand Heading (default: Kestrel OS)"
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
              <input
                type="text"
                value={subtitleInput}
                onChange={(e) => setSubtitleInput(e.target.value)}
                placeholder="Custom Overview Hero Subtitle..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
            </div>
            <button
              type="button"
              disabled={!authenticated || saving}
              onClick={() =>
                void handlePatch(
                  {
                    appearance: {
                      customHeading: headingInput.trim(),
                      heroSubtitle: subtitleInput.trim(),
                    },
                  },
                  'Updated workspace heading & subtitle',
                )
              }
              className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
            >
              <span>Save Branding Copy</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Layout & Module Visibility */}
      {activeTab === 'layout' && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">
                Desktop Sidebar Position
              </p>
              <div className="mt-2.5 flex gap-2">
                {(['left', 'right'] as const).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    disabled={!authenticated || saving}
                    onClick={() =>
                      void handlePatch(
                        {layout: {sidebarPosition: pos}},
                        `Moved sidebar to ${pos}`,
                      )
                    }
                    className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold capitalize disabled:opacity-45 ${
                      config.layout.sidebarPosition === pos
                        ? 'bg-[var(--k-accent)] text-white'
                        : 'border border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] dark:text-[#B4BCC8]'
                    }`}
                  >
                    {pos} Side
                  </button>
                ))}
              </div>

              <label
                htmlFor="default-module-select"
                className="mt-4 block text-xs font-semibold text-[#111318] dark:text-white"
              >
                Default Landing Module (On Page Load)
              </label>
              <select
                id="default-module-select"
                disabled={!authenticated || saving}
                value={config.layout.defaultModule}
                onChange={(e) =>
                  void handlePatch(
                    {layout: {defaultModule: e.target.value}},
                    `Set startup module to ${e.target.value}`,
                  )
                }
                className="mt-2 min-h-[38px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              >
                {APP_MODULES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
              <p className="text-xs font-semibold text-[#111318] dark:text-white">
                Overview Page Section Order
              </p>
              <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                Reorder Hero Banner, Custom Widgets, and Quick Notes dynamically.
              </p>
              <ul className="mt-3 space-y-2">
                {config.layout.overviewOrder.map((sec, idx) => (
                  <li
                    key={sec}
                    className="flex items-center justify-between rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs"
                  >
                    <span className="font-medium capitalize text-[#111318] dark:text-white">
                      {idx + 1}. {sec.replace('-', ' ')}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!authenticated || saving || idx === 0}
                        onClick={() => void moveOverviewSection(idx, -1)}
                        aria-label={`Move ${sec} up`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--k-border)] disabled:opacity-35"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={
                          !authenticated ||
                          saving ||
                          idx === config.layout.overviewOrder.length - 1
                        }
                        onClick={() => void moveOverviewSection(idx, 1)}
                        aria-label={`Move ${sec} down`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--k-border)] disabled:opacity-35"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">
              Sidebar Module Visibility
            </p>
            <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              Hide modules you rarely use. Self-Evolve and Passkey Security are always protected.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {APP_MODULES.map((m) => {
                const isProtected = PROTECTED_MODULES.has(m.id);
                const isHidden = config.layout.hiddenModules.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!authenticated || saving || isProtected}
                    onClick={() => void toggleHiddenModule(m.id)}
                    className={`flex min-h-[40px] items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-60 ${
                      isHidden
                        ? 'border-[var(--k-border)] bg-[var(--k-surface)] text-[#6B7280] line-through'
                        : 'border-[var(--k-accent)]/40 bg-[var(--k-surface)] text-[#111318] dark:text-white'
                    }`}
                  >
                    <span>{m.label}</span>
                    <span className="font-mono text-[10px]">
                      {isProtected ? 'LOCKED ON' : isHidden ? 'HIDDEN' : 'VISIBLE'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Header Buttons, Widgets & Panels */}
      {activeTab === 'components' && (
        <div className="mt-4 space-y-5">
          {/* Header Button Builder */}
          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">
              1. Top App Bar Quick-Action Buttons ({config.slots.headerActions.length}/6)
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <input
                type="text"
                value={hdrLabel}
                onChange={(e) => setHdrLabel(e.target.value)}
                placeholder="Button label..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
              <select
                value={hdrIcon}
                onChange={(e) => setHdrIcon(e.target.value as A2uiIconName)}
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
              >
                {ICONS.map((ic) => (
                  <option key={ic} value={ic}>
                    Icon: {ic}
                  </option>
                ))}
              </select>
              <select
                value={hdrVariant}
                onChange={(e) =>
                  setHdrVariant(e.target.value as 'primary' | 'secondary' | 'outline')
                }
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
              >
                <option value="primary">Primary Accent</option>
                <option value="secondary">Surface Muted</option>
                <option value="outline">Accent Outline</option>
              </select>
              <select
                value={hdrActionType}
                onChange={(e) =>
                  setHdrActionType(
                    e.target.value as 'navigate' | 'toggle-theme' | 'notify' | 'open-https-url',
                  )
                }
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
              >
                <option value="navigate">Jump to Module</option>
                <option value="toggle-theme">Toggle Dark/Light</option>
                <option value="notify">Show Notification</option>
                <option value="open-https-url">Open HTTPS Link</option>
              </select>
              {hdrActionType === 'navigate' ? (
                <select
                  value={hdrTargetModule}
                  onChange={(e) => setHdrTargetModule(e.target.value)}
                  className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs text-[#111318] dark:text-white"
                >
                  {APP_MODULES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              ) : hdrActionType === 'toggle-theme' ? (
                <div className="flex items-center px-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Instant Dark/Light toggle
                </div>
              ) : (
                <input
                  type="text"
                  value={hdrActionPayload}
                  onChange={(e) => setHdrActionPayload(e.target.value)}
                  placeholder={hdrActionType === 'open-https-url' ? 'https://...' : 'Toast message'}
                  className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
                />
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!authenticated || saving || config.slots.headerActions.length >= 6}
                onClick={() => void handleAddHeaderButton()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Header Button</span>
              </button>
              {config.slots.headerActions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {config.slots.headerActions.map((act) => (
                    <span
                      key={act.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1 text-xs"
                    >
                      <span>{act.label}</span>
                      <button
                        type="button"
                        disabled={!authenticated || saving}
                        aria-label={`Remove ${act.label}`}
                        onClick={() =>
                          void handlePatch(
                            {removeHeaderActionId: act.id},
                            `Removed header button "${act.label}"`,
                          )
                        }
                        className="text-[#DC2626] hover:opacity-80 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Overview Widget Builder */}
          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">
              2. Overview Dashboard Widgets ({config.slots.overviewWidgets.length}/8)
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <select
                value={wgtKind}
                onChange={(e) => setWgtKind(e.target.value as A2uiWidget['kind'])}
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              >
                <option value="kpi-card">KPI Metric Card</option>
                <option value="action-card">Action Launch Card</option>
                <option value="announcement-banner">Announcement Banner</option>
                <option value="checklist-card">Interactive Checklist</option>
                <option value="note-capture">Quick Note Capture Box</option>
              </select>
              <input
                type="text"
                value={wgtTitle}
                onChange={(e) => setWgtTitle(e.target.value)}
                placeholder="Widget Title..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
              <input
                type="text"
                value={wgtSubtitle}
                onChange={(e) => setWgtSubtitle(e.target.value)}
                placeholder="Subtitle / Description..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
              {wgtKind === 'kpi-card' && (
                <>
                  <input
                    type="text"
                    value={wgtValue}
                    onChange={(e) => setWgtValue(e.target.value)}
                    placeholder="Metric Value (e.g. 99.9%)"
                    className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
                  />
                  <input
                    type="text"
                    value={wgtDelta}
                    onChange={(e) => setWgtDelta(e.target.value)}
                    placeholder="Delta Badge (e.g. +14%)"
                    className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
                  />
                </>
              )}
              {(wgtKind === 'action-card' || wgtKind === 'announcement-banner') && (
                <>
                  <select
                    value={wgtTargetModule}
                    onChange={(e) => setWgtTargetModule(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
                  >
                    {APP_MODULES.map((m) => (
                      <option key={m.id} value={m.id}>
                        Target: {m.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={wgtTone}
                    onChange={(e) => setWgtTone(e.target.value as 'info' | 'success' | 'warning')}
                    className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
                  >
                    <option value="info">Tone: Info</option>
                    <option value="success">Tone: Success</option>
                    <option value="warning">Tone: Warning</option>
                  </select>
                </>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!authenticated || saving || config.slots.overviewWidgets.length >= 8}
                onClick={() => void handleAddWidget()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Overview Widget</span>
              </button>
              {config.slots.overviewWidgets.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {config.slots.overviewWidgets.map((w) => (
                    <span
                      key={w.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1 text-xs"
                    >
                      <span>{w.title}</span>
                      <button
                        type="button"
                        disabled={!authenticated || saving}
                        aria-label={`Remove ${w.title}`}
                        onClick={() =>
                          void handlePatch({removeWidgetId: w.id}, `Removed widget "${w.title}"`)
                        }
                        className="text-[#DC2626] hover:opacity-80 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Custom Panels Builder */}
          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">
              3. Custom Declarative Panels ({config.slots.customPanels.length}/6)
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                value={pnlTitle}
                onChange={(e) => setPnlTitle(e.target.value)}
                placeholder="Panel title..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
              <select
                value={pnlPlacement}
                onChange={(e) =>
                  setPnlPlacement(e.target.value as 'overview' | 'self-evolve' | 'both')
                }
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              >
                <option value="overview">Show on Overview</option>
                <option value="self-evolve">Show on Self-Evolve</option>
                <option value="both">Show on Both</option>
              </select>
              <input
                type="text"
                value={pnlMetricLabel}
                onChange={(e) => setPnlMetricLabel(e.target.value)}
                placeholder="Row label..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
              <input
                type="text"
                value={pnlMetricValue}
                onChange={(e) => setPnlMetricValue(e.target.value)}
                placeholder="Row value..."
                className="min-h-[38px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 text-xs text-[#111318] dark:text-white"
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!authenticated || saving || config.slots.customPanels.length >= 6}
                onClick={() => void handleAddPanel()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Custom Panel</span>
              </button>
              {config.slots.customPanels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {config.slots.customPanels.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1 text-xs"
                    >
                      <span>{p.title}</span>
                      <button
                        type="button"
                        disabled={!authenticated || saving}
                        aria-label={`Remove ${p.title}`}
                        onClick={() =>
                          void handlePatch({removePanelId: p.id}, `Removed panel "${p.title}"`)
                        }
                        className="text-[#DC2626] hover:opacity-80 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Snapshot Timeline & 1-Click Rollback */}
      {activeTab === 'history' && (
        <div className="mt-4 space-y-2.5">
          {snapshots.length === 0 ? (
            <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-5 text-center text-xs text-[#525866] dark:text-[#9CA3AF]">
              No design mutations yet. Make any color, layout, button, or AI prompt update above
              to automatically capture versioned rollback snapshots.
            </div>
          ) : (
            snapshots.map((snap, idx) => {
              const isCurrent = idx === 0 && snap.version === version;
              return (
                <div
                  key={snap.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[var(--k-surface)] px-2 py-0.5 font-mono text-[11px] font-bold text-[#111318] dark:text-white">
                        v{snap.version}
                      </span>
                      <span className="text-xs font-semibold text-[#111318] dark:text-white">
                        {snap.summary}
                      </span>
                      {isCurrent && (
                        <span className="rounded-md bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#166534] dark:bg-[#052E16] dark:text-[#4ADE80]">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                      {new Date(snap.createdAt).toLocaleString()} · by {snap.createdBy} · palette:{' '}
                      {snap.config.appearance.paletteId} · mode: {snap.config.appearance.mode}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!authenticated || saving || isCurrent}
                    onClick={async () => {
                      const ok = await rollbackToSnapshot(snap.id);
                      if (ok) onUiMutated?.();
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-45 dark:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isCurrent ? 'Current' : 'Restore'}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
