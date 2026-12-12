import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Eye,
  EyeOff,
  Power,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Layers,
} from 'lucide-react';
import {useAuth} from '@/src/core/authContext';

interface VaultPresetItem {
  presetId: string;
  provider: 'gemini' | 'anthropic' | 'openai-compatible';
  providerName: string;
  baseUrl: string | null;
  keyPlaceholder: string;
  notes: string;
}

export interface VaultKeyEntry {
  id: string;
  presetId: string;
  provider: 'gemini' | 'anthropic' | 'openai-compatible';
  providerName: string;
  label: string;
  baseUrl: string | null;
  defaultModels: Array<{id: string; label: string}>;
  maskedKey: string;
  enabled: boolean;
  decryptable: boolean;
  lastVerifiedOk: boolean;
  lastStatusMessage: string;
  createdAt: string;
  updatedAt: string;
}

interface ProviderVaultPanelProps {
  onVaultChanged?: () => void;
  onOpenSecurity?: () => void;
}

interface ClientKeyHint {
  presetId: string;
  label: string;
  detail: string;
  requiresBaseUrl: boolean;
}

export function detectClientKeyHint(rawKey: string, baseUrl: string): ClientKeyHint | null {
  const key = rawKey.trim();
  const url = baseUrl.trim();
  if (!key && !url) return null;

  if (url) {
    try {
      const host = new URL(url).hostname;
      return {
        presetId: 'custom',
        label: host,
        detail: `Custom HTTPS gateway (${host})`,
        requiresBaseUrl: false,
      };
    } catch {
      return {
        presetId: 'custom',
        label: 'Custom Endpoint',
        detail: 'Enter a valid public https:// URL',
        requiresBaseUrl: true,
      };
    }
  }

  if (/^AIza/i.test(key)) {
    return {
      presetId: 'gemini',
      label: 'Google Gemini',
      detail: 'Auto-detected AIza… key — Gemini models will load automatically',
      requiresBaseUrl: false,
    };
  }
  if (/^sk-ant-/i.test(key)) {
    return {
      presetId: 'anthropic',
      label: 'Anthropic Claude',
      detail: 'Auto-detected sk-ant-… key — Claude models will load automatically',
      requiresBaseUrl: false,
    };
  }
  if (/^sk-or-v1-/i.test(key)) {
    return {
      presetId: 'openrouter',
      label: 'OpenRouter',
      detail: 'Auto-detected sk-or-v1-… key — 100+ router models ready',
      requiresBaseUrl: false,
    };
  }
  if (/^gsk_/i.test(key)) {
    return {
      presetId: 'groq',
      label: 'Groq LPU',
      detail: 'Auto-detected gsk_… key — ultra-fast Groq models ready',
      requiresBaseUrl: false,
    };
  }
  if (/^xai-/i.test(key)) {
    return {
      presetId: 'xai',
      label: 'xAI Grok',
      detail: 'Auto-detected xai-… key — Grok models ready',
      requiresBaseUrl: false,
    };
  }
  if (/^pplx-/i.test(key)) {
    return {
      presetId: 'perplexity',
      label: 'Perplexity Sonar',
      detail: 'Auto-detected pplx-… key — web-grounded Sonar ready',
      requiresBaseUrl: false,
    };
  }
  if (/^csk-/i.test(key)) {
    return {
      presetId: 'cerebras',
      label: 'Cerebras',
      detail: 'Auto-detected csk-… key — wafer-scale fast inference',
      requiresBaseUrl: false,
    };
  }
  if (/^fw_/i.test(key)) {
    return {
      presetId: 'fireworks',
      label: 'Fireworks AI',
      detail: 'Auto-detected fw_… key — serverless open models',
      requiresBaseUrl: false,
    };
  }
  if (/^hf_/i.test(key)) {
    return {
      presetId: 'huggingface',
      label: 'Hugging Face',
      detail: 'Auto-detected hf_… key — HF Inference Router',
      requiresBaseUrl: false,
    };
  }
  if (/^nvapi-/i.test(key)) {
    return {
      presetId: 'nvidia',
      label: 'NVIDIA NIM',
      detail: 'Auto-detected nvapi-… key — NVIDIA NIM catalog',
      requiresBaseUrl: false,
    };
  }
  if (/^sk-(?:proj|svcacct|admin|None)-/i.test(key)) {
    return {
      presetId: 'openai',
      label: 'OpenAI',
      detail: 'Auto-detected sk-proj-… key — GPT & reasoning models ready',
      requiresBaseUrl: false,
    };
  }
  if (/^sk-/i.test(key)) {
    return {
      presetId: 'auto',
      label: 'OpenAI / DeepSeek / Qwen',
      detail: 'Server will automatically probe OpenAI, DeepSeek & compatible gateways on save',
      requiresBaseUrl: false,
    };
  }

  return {
    presetId: 'auto',
    label: 'Universal AI Key',
    detail: 'Auto-detects provider & loads available models',
    requiresBaseUrl: false,
  };
}

export function ProviderVaultPanel({
  onVaultChanged,
  onOpenSecurity,
}: ProviderVaultPanelProps) {
  const {
    authenticated,
    loading: authLoading,
    lockedByPasskey,
    token,
    getAuthHeaders,
    loginWithPasscode,
  } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);

  const [presets, setPresets] = useState<VaultPresetItem[]>([]);
  const [keys, setKeys] = useState<VaultKeyEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Zero-friction 1-step "Paste & Go" primary input
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [multiKeyMode, setMultiKeyMode] = useState(false);
  const [multiKeyText, setMultiKeyText] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [presetId, setPresetId] = useState('auto');
  const [customProtocol, setCustomProtocol] = useState<'openai-compatible' | 'anthropic' | 'gemini'>(
    'openai-compatible',
  );
  const [label, setLabel] = useState('');
  const [customProviderName, setCustomProviderName] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [customModelsInput, setCustomModelsInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [expandedModelKeyId, setExpandedModelKeyId] = useState<string | null>(null);

  // Unlock form ONLY when owner deliberately enabled Passkey/Passcode lock
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  const isLockedOut = !authLoading && lockedByPasskey && !authenticated;

  const detectedHint = useMemo(
    () => (presetId === 'auto' ? detectClientKeyHint(apiKeyInput, baseUrlInput) : null),
    [presetId, apiKeyInput, baseUrlInput],
  );

  const loadVaultData = useCallback(async () => {
    if (authLoading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = getAuthHeaders();
      const presetsResp = await fetch('/api/ai/vault/presets', {headers});
      if (presetsResp.ok) {
        const pData = (await presetsResp.json()) as {presets?: VaultPresetItem[]};
        setPresets(pData.presets ?? []);
      }
      if (lockedByPasskey && !authenticated) {
        setKeys([]);
        return;
      }
      const vaultResp = await fetch('/api/ai/vault', {headers});
      if (vaultResp.ok) {
        const vData = (await vaultResp.json()) as {keys?: VaultKeyEntry[]};
        setKeys(vData.keys ?? []);
      } else if (vaultResp.status === 401) {
        setKeys([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach AI Key Vault.');
    } finally {
      setLoading(false);
    }
  }, [authLoading, lockedByPasskey, authenticated, getAuthHeaders]);

  useEffect(() => {
    void loadVaultData();
  }, [authLoading, lockedByPasskey, authenticated, token, loadVaultData]);

  const handleQuickUnlock = async (e: FormEvent) => {
    e.preventDefault();
    const cleanPass = unlockPasscode.trim();
    if (!cleanPass) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setUnlockBusy(true);
    try {
      const res = await loginWithPasscode({passcode: cleanPass});
      if (!res.ok) {
        setErrorMsg(res.error || 'Passcode verification failed.');
        return;
      }
      setUnlockPasscode('');
      setNoticeMsg('Owner session unlocked.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleAddKey = async (e?: FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);

    const rawToSubmit = multiKeyMode ? multiKeyText.trim() : apiKeyInput.trim();
    if (!rawToSubmit || rawToSubmit.length < 6) {
      setErrorMsg('Paste an API key (minimum 6 characters).');
      return;
    }

    if (
      presetId === 'custom' &&
      customProtocol === 'openai-compatible' &&
      !baseUrlInput.trim()
    ) {
      setErrorMsg('Custom OpenAI-compatible endpoints require an HTTPS Base URL.');
      return;
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/ai/vault', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          presetId,
          ...(presetId === 'custom' ? {providerKind: customProtocol} : {}),
          ...(label.trim() ? {label: label.trim()} : {}),
          ...(presetId === 'custom' && customProviderName.trim()
            ? {providerName: customProviderName.trim()}
            : {}),
          apiKey: rawToSubmit,
          ...(baseUrlInput.trim() ? {baseUrl: baseUrlInput.trim()} : {}),
          ...(customModelsInput.trim() ? {customModels: customModelsInput.trim()} : {}),
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        entry?: VaultKeyEntry;
        entries?: VaultKeyEntry[];
        addedCount?: number;
        error?: string;
      };

      if (!resp.ok || (!data.entry && (!data.entries || data.entries.length === 0))) {
        throw new Error(data.error || `Failed to save API key (${resp.status})`);
      }

      setApiKeyInput('');
      setMultiKeyText('');
      setLabel('');
      setCustomProviderName('');
      setBaseUrlInput('');
      setCustomModelsInput('');
      setPresetId('auto');

      const count = data.addedCount ?? (data.entries ? data.entries.length : 1);
      const mainEntry = data.entry ?? data.entries?.[0];
      if (count > 1) {
        setNoticeMsg(`${count} API keys auto-detected and connected.`);
      } else if (mainEntry) {
        setNoticeMsg(
          mainEntry.lastVerifiedOk
            ? `${mainEntry.label} auto-detected & connected — ${mainEntry.defaultModels.length} models ready.`
            : `${mainEntry.label} saved to Vault (${mainEntry.lastStatusMessage}).`,
        );
      }

      await loadVaultData();
      onVaultChanged?.();
      inputRef.current?.focus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save key.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleEnabled = async (entry: VaultKeyEntry) => {
    setBusyKeyId(entry.id);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/ai/vault/${encodeURIComponent(entry.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({enabled: !entry.enabled}),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Unable to update key state.');
      }
      await loadVaultData();
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleReverify = async (id: string) => {
    setBusyKeyId(id);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/ai/vault/${encodeURIComponent(id)}/verify`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        entry?: VaultKeyEntry;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Verification failed.');
      }
      if (data.entry) {
        setNoticeMsg(`${data.entry.label}: ${data.entry.lastStatusMessage}`);
      }
      await loadVaultData();
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteKey = async (id: string) => {
    setBusyKeyId(id);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/ai/vault/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Failed to delete vault key.');
      }
      setNoticeMsg('Vault key removed.');
      await loadVaultData();
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyKeyId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k-border)] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k-accent)]">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            <span>1-Step Universal AI Key Vault</span>
          </div>
          <h3 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white">
            Paste Any API Key — Auto-Detected &amp; Ready
          </h3>
          <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
            Paste any key (unlimited Gemini, OpenAI, Claude, DeepSeek, Groq, OpenRouter, or custom).
            Kestrel detects the AI and loads models automatically.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-[#525866] dark:text-[#9CA3AF] tabular-nums">
          <span className="font-semibold text-[#111318] dark:text-white">{keys.length} stored</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#15803D] dark:text-[#4ADE80]">
            {keys.filter((k) => k.enabled && k.lastVerifiedOk).length} verified
          </span>
        </div>
      </div>

      {noticeMsg && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{noticeMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100 whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100 whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {isLockedOut ? (
        <div className="mt-4 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-4 dark:border-[#92400E]/60 dark:bg-[#451A03]/25">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Workspace Locked — Unlock Owner Session to Manage Keys</span>
              </p>
              <p className="mt-1 text-xs text-[#78350F] dark:text-[#FDE68A]">
                Enter your Owner Passcode or unlock via Passkey Security.
              </p>
            </div>
            {onOpenSecurity && (
              <button
                type="button"
                onClick={onOpenSecurity}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#D97706]/40 bg-[var(--k-surface)] px-3 py-1.5 text-xs font-semibold text-[#92400E] hover:border-[#B45309] dark:text-[#FCD34D] whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Passkey Options</span>
              </button>
            )}
          </div>
          <form onSubmit={(e) => void handleQuickUnlock(e)} className="mt-3 flex flex-wrap gap-2">
            <input
              type="password"
              value={unlockPasscode}
              onChange={(e) => setUnlockPasscode(e.target.value)}
              placeholder="Enter Owner Passcode..."
              aria-label="Owner passcode"
              className="min-h-[42px] flex-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white"
            />
            <button
              type="submit"
              disabled={unlockBusy || !unlockPasscode.trim()}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{unlockBusy ? 'Verifying...' : 'Unlock Vault'}</span>
            </button>
          </form>
        </div>
      ) : (
        <form onSubmit={(e) => void handleAddKey(e)} className="mt-4 space-y-3">
          {!multiKeyMode ? (
            <div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <input
                    ref={inputRef}
                    id="vault-apikey"
                    type={showApiKey ? 'text' : 'password'}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="Paste any API key here (AIza..., sk-proj..., sk-ant..., gsk_..., sk-or-v1-...)"
                    aria-label="Paste any AI API key"
                    className="w-full min-h-[46px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/70 px-4 pr-11 font-mono text-xs text-[#111318] focus:border-[var(--k-accent)] focus:bg-[var(--k-surface)] focus:outline-none dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#525866] hover:text-[#111318] dark:hover:text-white"
                    aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                  >
                    {showApiKey ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={submitting || apiKeyInput.trim().length < 6}
                  aria-label="Add API key"
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--k-accent)] px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4 shrink-0 stroke-[2.5]" aria-hidden="true" />
                  <span>{submitting ? 'Connecting...' : 'Add Key'}</span>
                </button>
              </div>

              {detectedHint && apiKeyInput.trim() && (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-[var(--k-accent)]/20 bg-[var(--k-accent)]/5 px-3 py-1.5 text-xs text-[var(--k-accent)]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-semibold whitespace-nowrap">{detectedHint.label}</span>
                  <span className="text-[#525866] dark:text-[#9CA3AF]">— {detectedHint.detail}</span>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label
                htmlFor="multi-key-input"
                className="mb-1 block text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Paste unlimited API keys (one per line or separated by commas)
              </label>
              <textarea
                id="multi-key-input"
                rows={4}
                value={multiKeyText}
                onChange={(e) => setMultiKeyText(e.target.value)}
                placeholder={`AIzaSyFirstGeminiKey...\nAIzaSySecondGeminiKey...\nsk-proj-OpenAIKey...\nsk-ant-ClaudeKey...`}
                className="w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/70 p-3 font-mono text-xs text-[#111318] focus:border-[var(--k-accent)] focus:bg-[var(--k-surface)] focus:outline-none dark:text-white"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={submitting || multiKeyText.trim().length < 6}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--k-accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4 shrink-0 stroke-[2.5]" aria-hidden="true" />
                  <span>{submitting ? 'Connecting All...' : 'Add All Keys'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMultiKeyMode(false);
                  inputRef.current?.focus();
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
                <span>Add Another Key</span>
              </button>

              <button
                type="button"
                onClick={() => setMultiKeyMode(!multiKeyMode)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 font-medium text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{multiKeyMode ? 'Single Key Box' : 'Paste Multiple Keys'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="inline-flex min-h-[36px] items-center gap-1 text-xs text-[#525866] hover:text-[var(--k-accent)] dark:text-[#9CA3AF] whitespace-nowrap shrink-0"
            >
              <span>Custom URL / Advanced</span>
              {showAdvanced ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {showAdvanced && (
            <div className="mt-3 space-y-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/40 p-4">
              <p className="text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                Optional overrides for custom HTTPS endpoints (Ollama, LiteLLM, vLLM) or manual labels.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                    Provider Override
                  </label>
                  <select
                    value={presetId}
                    onChange={(e) => setPresetId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                  >
                    <option value="auto">Auto-Detect from Key (Recommended)</option>
                    {presets.map((p) => (
                      <option key={p.presetId} value={p.presetId}>
                        {p.providerName}
                      </option>
                    ))}
                  </select>
                </div>

                {presetId === 'custom' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                        API Protocol
                      </label>
                      <select
                        value={customProtocol}
                        onChange={(e) =>
                          setCustomProtocol(
                            e.target.value as 'openai-compatible' | 'anthropic' | 'gemini',
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                      >
                        <option value="openai-compatible">OpenAI-Compatible (/v1/chat/completions)</option>
                        <option value="anthropic">Anthropic Messages API</option>
                        <option value="gemini">Google Gemini API</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                        Custom Provider Name
                      </label>
                      <input
                        type="text"
                        value={customProviderName}
                        onChange={(e) => setCustomProviderName(e.target.value)}
                        placeholder="e.g. Internal Gateway"
                        className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                    Custom HTTPS Base URL
                  </label>
                  <input
                    type="url"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder="https://your-gateway.example.com/v1"
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                    Custom Label
                  </label>
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Auto-named (e.g. Google Gemini #2)"
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                    Extra Model IDs (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={customModelsInput}
                    onChange={(e) => setCustomModelsInput(e.target.value)}
                    placeholder="e.g. gpt-4.1, deepseek-reasoner, claude-sonnet-4"
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
                  />
                </div>
              </div>
            </div>
          )}
        </form>
      )}

      {/* Saved Keys List */}
      <div className="mt-6 border-t border-[var(--k-border)] pt-5">
        <div className="flex items-center justify-between pb-3">
          <div className="flex items-center gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
            <h4 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
              Connected API Keys ({keys.length})
            </h4>
            <span aria-hidden="true">·</span>
            <span>Unlimited slots ready</span>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadVaultData()}
            className="inline-flex items-center gap-1 text-xs text-[#525866] hover:text-[var(--k-accent)] dark:text-[#9CA3AF] whitespace-nowrap"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {keys.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/50 p-4 text-xs text-[#525866] dark:text-[#9CA3AF]">
            No keys connected yet. Paste any API key above and click &quot;+ Add Key&quot; — it will immediately detect the AI, load all models, and unlock chat.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--k-border)] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/40">
            {keys.map((k) => (
              <li key={k.id} className="p-3.5 transition-colors hover:bg-[var(--k-surface-muted)]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-[#111318] dark:text-white">
                        {k.label}
                      </span>
                      <span aria-hidden="true" className="text-[#9CA3AF]">·</span>
                      <span className="text-[#525866] dark:text-[#9CA3AF]">{k.providerName}</span>
                      <span aria-hidden="true" className="text-[#9CA3AF]">·</span>
                      <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                        {k.maskedKey}
                      </span>
                      <span aria-hidden="true" className="text-[#9CA3AF]">·</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          k.lastVerifiedOk
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#B45309] dark:text-[#FCD34D]'
                        }`}
                      >
                        {k.lastVerifiedOk ? 'Verified & Ready' : 'Saved'}
                      </span>
                    </div>

                    <p className="mt-1 truncate text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                      {k.lastStatusMessage}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedModelKeyId(expandedModelKeyId === k.id ? null : k.id)
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap"
                    >
                      Models ({k.defaultModels.length})
                    </button>

                    <button
                      type="button"
                      disabled={busyKeyId === k.id}
                      onClick={() => void handleReverify(k.id)}
                      title="Re-test key"
                      aria-label={`Re-test ${k.label}`}
                      className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${busyKeyId === k.id ? 'animate-spin' : ''}`}
                      />
                    </button>

                    <button
                      type="button"
                      disabled={busyKeyId === k.id}
                      onClick={() => void handleToggleEnabled(k)}
                      title={k.enabled ? 'Disable key' : 'Enable key'}
                      aria-label={k.enabled ? `Disable ${k.label}` : `Enable ${k.label}`}
                      className={`rounded-lg border p-1.5 ${
                        k.enabled
                          ? 'border-[#86EFAC] bg-[#F0FDF4] text-[#15803D] dark:border-[#14532D] dark:bg-[#052E16] dark:text-[#4ADE80]'
                          : 'border-[var(--k-border)] bg-[var(--k-surface)] text-[#9CA3AF]'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={busyKeyId === k.id}
                      onClick={() => void handleDeleteKey(k.id)}
                      title="Delete key"
                      aria-label={`Delete ${k.label}`}
                      className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 text-[#EF4444] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {expandedModelKeyId === k.id && (
                  <div className="mt-2.5 border-t border-[var(--k-border)] pt-2">
                    <p className="text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                      Models: {k.defaultModels.map((m) => m.label || m.id).join(' · ')}
                    </p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
