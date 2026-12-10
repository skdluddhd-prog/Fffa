import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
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
  Pencil,
  ChevronDown,
  ChevronUp,
  Sparkles,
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

function detectClientKeyHint(rawKey: string, baseUrl: string): ClientKeyHint | null {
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
      detail: 'Server will automatically probe OpenAI, DeepSeek, Qwen & OpenRouter on save',
      requiresBaseUrl: false,
    };
  }

  return {
    presetId: 'auto',
    label: 'Universal Auto-Probe',
    detail: 'Server will auto-detect provider (or add an HTTPS Base URL in Advanced for private gateways)',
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
    ownerClaimed,
    passcodeEnvConfigured,
    ownerEmail,
    token,
    getAuthHeaders,
    claimOwnerPasscode,
    loginWithPasscode,
  } = useAuth();

  const [presets, setPresets] = useState<VaultPresetItem[]>([]);
  const [keys, setKeys] = useState<VaultKeyEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Zero-friction Paste & Go primary input + collapsible advanced override
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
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

  // Inline key rotation & model editing
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [rotateDraft, setRotateDraft] = useState('');
  const [editingModelsId, setEditingModelsId] = useState<string | null>(null);
  const [editModelsDraft, setEditModelsDraft] = useState('');

  // Inline Owner Lock unlock/claim
  const [unlockEmail, setUnlockEmail] = useState('');
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockConfirm, setUnlockConfirm] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  useEffect(() => {
    if (ownerEmail && !unlockEmail) {
      setUnlockEmail(ownerEmail);
    }
  }, [ownerEmail, unlockEmail]);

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
      if (!authenticated) {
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
  }, [authLoading, authenticated, getAuthHeaders]);

  useEffect(() => {
    void loadVaultData();
  }, [authLoading, authenticated, token, loadVaultData]);

  const handleQuickUnlockOrClaim = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const cleanPass = unlockPasscode.trim();
    if (!cleanPass) return;

    const alreadyClaimed = ownerClaimed || passcodeEnvConfigured;
    if (!alreadyClaimed) {
      if (cleanPass.length < 8) {
        setErrorMsg('Master passcode must be at least 8 characters.');
        return;
      }
      if (cleanPass !== unlockConfirm.trim()) {
        setErrorMsg('Passcode confirmation did not match.');
        return;
      }
    }

    setUnlockBusy(true);
    try {
      const res = alreadyClaimed
        ? await loginWithPasscode({
            passcode: cleanPass,
            ownerEmail: unlockEmail.trim() || undefined,
          })
        : await claimOwnerPasscode({
            ownerEmail: unlockEmail.trim() || 'owner@kestrel.local',
            displayName: 'Workspace Owner',
            passcode: cleanPass,
          });
      if (!res.ok) {
        setErrorMsg(res.error || 'Owner verification failed.');
        return;
      }
      setUnlockPasscode('');
      setUnlockConfirm('');
      setNoticeMsg(
        alreadyClaimed
          ? 'Owner session unlocked. Paste any API key below.'
          : 'Owner Lock claimed! Paste any API key below to auto-connect.',
      );
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleAddKey = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const trimmedKey = apiKeyInput.trim();
    if (trimmedKey.length < 6) {
      setErrorMsg('Paste a valid API key (minimum 6 characters).');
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
          apiKey: trimmedKey,
          ...(baseUrlInput.trim() ? {baseUrl: baseUrlInput.trim()} : {}),
          ...(customModelsInput.trim() ? {customModels: customModelsInput.trim()} : {}),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        entry?: VaultKeyEntry;
        detectedBy?: string;
        error?: string;
      };
      if (!resp.ok || !data.entry) {
        throw new Error(data.error || `Failed to save API key (${resp.status})`);
      }

      setApiKeyInput('');
      setLabel('');
      setCustomProviderName('');
      setBaseUrlInput('');
      setCustomModelsInput('');
      setPresetId('auto');
      setNoticeMsg(
        data.entry.lastVerifiedOk
          ? `${data.entry.label} auto-detected (${data.detectedBy ?? data.entry.providerName}), encrypted & ready with ${data.entry.defaultModels.length} model${data.entry.defaultModels.length === 1 ? '' : 's'}.`
          : `${data.entry.label} encrypted & saved (${data.entry.lastStatusMessage}).`,
      );
      await loadVaultData();
      onVaultChanged?.();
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

  const handleRotateKeySubmit = async (id: string) => {
    if (rotateDraft.trim().length < 6) return;
    setBusyKeyId(id);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/ai/vault/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({newApiKey: rotateDraft.trim()}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        entry?: VaultKeyEntry;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to rotate API key.');
      }
      setRotatingId(null);
      setRotateDraft('');
      if (data.entry) {
        setNoticeMsg(`${data.entry.label} key updated: ${data.entry.lastStatusMessage}`);
      }
      await loadVaultData();
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rotate failed.');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleSaveModelsSubmit = async (id: string) => {
    setBusyKeyId(id);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/ai/vault/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({customModels: editModelsDraft}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        entry?: VaultKeyEntry;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to update custom models.');
      }
      setEditingModelsId(null);
      setEditModelsDraft('');
      setNoticeMsg('Model catalog updated for this key.');
      await loadVaultData();
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Model update failed.');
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

  const alreadyClaimed = ownerClaimed || passcodeEnvConfigured;

  return (
    <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k-border)] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k-accent)]">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            <span>1-Step Universal Unlimited AI Key Vault</span>
          </div>
          <h3 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white">
            Paste Any API Key — Auto-Detected &amp; Ready
          </h3>
          <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
            Just paste any key (unlimited Gemini, OpenAI, Claude, DeepSeek, Groq, OpenRouter, xAI,
            Perplexity, or any custom AI). Kestrel detects the provider and loads all models automatically.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-[#525866] dark:text-[#9CA3AF] tabular-nums">
          <span>{keys.length} stored</span>
          <span>·</span>
          <span>{keys.filter((k) => k.enabled && k.lastVerifiedOk).length} verified</span>
        </div>
      </div>

      {noticeMsg && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!authenticated ? (
        <div className="mt-4 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-4 dark:border-[#92400E]/60 dark:bg-[#451A03]/25">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {alreadyClaimed
                    ? 'Unlock Owner Session to Add or Manage Keys'
                    : 'Set Your Master Passcode Once to Save Unlimited AI Keys'}
                </span>
              </p>
              <p className="mt-1 text-xs text-[#78350F] dark:text-[#FDE68A]">
                {alreadyClaimed
                  ? 'Enter your Owner Passcode below (or unlock with Biometric Passkey in Security).'
                  : 'Create your Owner Passcode (min 8 chars) once so your API keys remain encrypted under your private lock.'}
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

          <form
            onSubmit={(e) => void handleQuickUnlockOrClaim(e)}
            className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-4"
          >
            {!alreadyClaimed && (
              <input
                type="email"
                value={unlockEmail}
                onChange={(e) => setUnlockEmail(e.target.value)}
                placeholder="Owner Email (you@example.com)"
                aria-label="Owner email"
                className="min-h-[42px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] dark:text-white"
              />
            )}
            <input
              type="password"
              value={unlockPasscode}
              onChange={(e) => setUnlockPasscode(e.target.value)}
              placeholder={
                alreadyClaimed ? 'Enter Owner Passcode...' : 'Create Passcode (min 8)...'
              }
              aria-label="Owner passcode"
              className={`min-h-[42px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white ${
                alreadyClaimed ? 'sm:col-span-3' : ''
              }`}
            />
            {!alreadyClaimed && (
              <input
                type="password"
                value={unlockConfirm}
                onChange={(e) => setUnlockConfirm(e.target.value)}
                placeholder="Confirm Passcode..."
                aria-label="Confirm passcode"
                className="min-h-[42px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white"
              />
            )}
            <button
              type="submit"
              disabled={unlockBusy || !unlockPasscode.trim()}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {unlockBusy
                  ? 'Verifying...'
                  : alreadyClaimed
                    ? 'Unlock Vault'
                    : 'Claim & Unlock'}
              </span>
            </button>
          </form>
        </div>
      ) : (
        <form onSubmit={(e) => void handleAddKey(e)} className="mt-4 space-y-3">
          {/* Primary 1-Step Paste & Save Row */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <input
                id="vault-apikey"
                type={showApiKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="Paste any API key here (AIza..., sk-proj-..., sk-ant-..., gsk_..., sk-or-v1-...)"
                aria-label="Paste any AI API key"
                className="min-h-[46px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] py-2.5 pr-10 pl-3.5 font-mono text-sm text-[#111318] placeholder:text-xs placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                className="absolute top-1/2 right-3 -translate-y-1/2 text-[#6B7280] hover:text-[#111318] dark:hover:text-white"
              >
                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || apiKeyInput.trim().length < 6}
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--k-accent)] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? 'Detecting & Connecting...' : 'Save & Auto-Detect'}</span>
            </button>
          </div>

          {/* Real-time Instant Auto-Detection Indicator + Advanced Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2 text-[#474D59] dark:text-[#B4BCC8]">
              {detectedHint ? (
                <>
                  <Sparkles
                    className="h-3.5 w-3.5 shrink-0 text-[var(--k-accent)]"
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-[#111318] dark:text-white">
                    {detectedHint.label}
                  </span>
                  <span className="truncate text-[#6B7280] dark:text-[#9CA3AF]">
                    — {detectedHint.detail}
                  </span>
                </>
              ) : (
                <span className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                  Supports unlimited keys per provider (add as many Gemini, OpenAI, Claude, or custom keys as you want).
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--k-accent)] hover:underline whitespace-nowrap shrink-0"
            >
              <span>{showAdvanced ? 'Hide Advanced' : 'Custom URL / Advanced'}</span>
              {showAdvanced ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Optional Collapsed Advanced Overrides */}
          {showAdvanced && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-3.5 sm:grid-cols-2 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <label
                  htmlFor="vault-preset"
                  className="block text-[11px] font-medium text-[#474D59] dark:text-[#B4BCC8]"
                >
                  Provider Override
                </label>
                <select
                  id="vault-preset"
                  value={presetId}
                  onChange={(e) => {
                    setPresetId(e.target.value);
                    if (e.target.value !== 'custom') setBaseUrlInput('');
                  }}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs font-medium text-[#111318] dark:text-white"
                >
                  <option value="auto">Auto-Detect from Key (Recommended)</option>
                  {presets.map((p) => (
                    <option key={p.presetId} value={p.presetId}>
                      {p.providerName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-4">
                <label
                  htmlFor="vault-base-url"
                  className="block text-[11px] font-medium text-[#474D59] dark:text-[#B4BCC8]"
                >
                  Custom HTTPS Base URL (optional)
                </label>
                <input
                  id="vault-base-url"
                  type="url"
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  placeholder="https://your-gateway.example.com/v1"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white"
                />
              </div>

              <div className="lg:col-span-4">
                <label
                  htmlFor="vault-label"
                  className="block text-[11px] font-medium text-[#474D59] dark:text-[#B4BCC8]"
                >
                  Custom Label (optional)
                </label>
                <input
                  id="vault-label"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Auto-named (e.g. Google Gemini #2)"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] dark:text-white"
                />
              </div>

              {presetId === 'custom' && (
                <>
                  <div className="lg:col-span-4">
                    <label
                      htmlFor="vault-custom-protocol"
                      className="block text-[11px] font-medium text-[#474D59] dark:text-[#B4BCC8]"
                    >
                      API Protocol
                    </label>
                    <select
                      id="vault-custom-protocol"
                      value={customProtocol}
                      onChange={(e) =>
                        setCustomProtocol(
                          e.target.value as 'openai-compatible' | 'anthropic' | 'gemini',
                        )
                      }
                      className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs font-medium text-[#111318] dark:text-white"
                    >
                      <option value="openai-compatible">OpenAI-Compatible (/v1)</option>
                      <option value="anthropic">Anthropic Messages Proxy</option>
                      <option value="gemini">Google Gemini Proxy</option>
                    </select>
                  </div>

                  <div className="lg:col-span-4">
                    <label
                      htmlFor="vault-custom-name"
                      className="block text-[11px] font-medium text-[#474D59] dark:text-[#B4BCC8]"
                    >
                      Custom Provider Name
                    </label>
                    <input
                      id="vault-custom-name"
                      type="text"
                      value={customProviderName}
                      onChange={(e) => setCustomProviderName(e.target.value)}
                      placeholder="e.g. LiteLLM / vLLM / DeepInfra"
                      className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] dark:text-white"
                    />
                  </div>
                </>
              )}

              <div className={presetId === 'custom' ? 'lg:col-span-4' : 'lg:col-span-12'}>
                <label
                  htmlFor="vault-custom-models"
                  className="block text-[11px] font-medium text-[#474D59] dark:text-[#B4BCC8]"
                >
                  Extra Model IDs (optional, comma-separated — live models are also auto-fetched)
                </label>
                <input
                  id="vault-custom-models"
                  type="text"
                  value={customModelsInput}
                  onChange={(e) => setCustomModelsInput(e.target.value)}
                  placeholder="e.g. gpt-4.1, deepseek-reasoner, claude-sonnet-4"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white"
                />
              </div>
            </div>
          )}
        </form>
      )}

      {/* Stored Vault Keys Table / List */}
      <div className="mt-6 border-t border-[var(--k-border)] pt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#111318] dark:text-white">
            Saved Encrypted Vault Keys
          </p>
          <button
            type="button"
            onClick={() => void loadVaultData()}
            disabled={loading}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--k-accent)] hover:underline disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh Vault</span>
          </button>
        </div>

        {keys.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-4 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            {authenticated
              ? 'No vault keys stored yet. Paste any API key above and Kestrel auto-detects the AI, fetches its models, and activates it everywhere.'
              : 'Unlock your Owner session above to inspect and manage encrypted vault keys.'}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--k-border)] rounded-xl border border-[var(--k-border)]">
            {keys.map((entry) => {
              const isBusy = busyKeyId === entry.id;
              const isRotating = rotatingId === entry.id;
              const isEditingModels = editingModelsId === entry.id;
              return (
                <li key={entry.id} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[#111318] dark:text-white">
                          {entry.label}
                        </span>
                        <span className="text-[#6B7280] dark:text-[#9CA3AF]">·</span>
                        <span className="font-mono text-[11px] text-[#525866] dark:text-[#B4BCC8]">
                          {entry.providerName}
                        </span>
                        <span className="text-[#6B7280] dark:text-[#9CA3AF]">·</span>
                        <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                          {entry.maskedKey}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                        {!entry.enabled ? (
                          <span className="text-[#6B7280] dark:text-[#9CA3AF]">
                            Paused (disabled in active AI slots)
                          </span>
                        ) : entry.lastVerifiedOk ? (
                          <span className="inline-flex items-center gap-1 font-medium text-[#15803D] dark:text-[#4ADE80]">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{entry.lastStatusMessage}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-[#B45309] dark:text-[#FBBF24]">
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{entry.lastStatusMessage}</span>
                          </span>
                        )}
                        {entry.baseUrl && (
                          <span className="truncate font-mono text-[#6B7280] dark:text-[#9CA3AF]">
                            · {entry.baseUrl}
                          </span>
                        )}
                      </div>
                    </div>

                    {authenticated && (
                      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleEnabled(entry)}
                          title={entry.enabled ? 'Pause key' : 'Enable key'}
                          className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            entry.enabled
                              ? 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] dark:text-white'
                              : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]'
                          }`}
                        >
                          <Power className="h-3 w-3" aria-hidden="true" />
                          <span>{entry.enabled ? 'Active' : 'Paused'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReverify(entry.id)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1 text-[11px] font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>Test</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingModelsId(isEditingModels ? null : entry.id);
                            setEditModelsDraft(
                              entry.defaultModels.map((m) => m.id).join(', '),
                            );
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1 text-[11px] font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {isEditingModels
                              ? 'Close'
                              : `Models (${entry.defaultModels.length})`}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRotatingId(isRotating ? null : entry.id);
                            setRotateDraft('');
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1 text-[11px] font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                        >
                          <span>{isRotating ? 'Cancel' : 'Update Key'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteKey(entry.id)}
                          aria-label={`Delete ${entry.label}`}
                          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg text-[#B91C1C] hover:bg-[#FEE2E2] dark:text-[#F87171] dark:hover:bg-[#7F1D1D]/25 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {isEditingModels && authenticated && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--k-border)] pt-2.5">
                      <input
                        type="text"
                        value={editModelsDraft}
                        onChange={(e) => setEditModelsDraft(e.target.value)}
                        placeholder="Comma-separated model IDs (e.g. gpt-4.1, deepseek-reasoner)"
                        className="min-h-[36px] min-w-[200px] flex-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveModelsSubmit(entry.id)}
                        className="min-h-[36px] rounded-lg bg-[var(--k-accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap"
                      >
                        Save Models
                      </button>
                    </div>
                  )}

                  {isRotating && authenticated && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--k-border)] pt-2.5">
                      <input
                        type="password"
                        value={rotateDraft}
                        onChange={(e) => setRotateDraft(e.target.value)}
                        placeholder={`Paste new API key for ${entry.label}...`}
                        className="min-h-[36px] min-w-[200px] flex-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 font-mono text-xs text-[#111318] dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={isBusy || rotateDraft.trim().length < 6}
                        onClick={() => void handleRotateKeySubmit(entry.id)}
                        className="min-h-[36px] rounded-lg bg-[var(--k-accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap"
                      >
                        Save &amp; Re-Verify
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
