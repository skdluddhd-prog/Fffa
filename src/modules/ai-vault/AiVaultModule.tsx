import {useCallback, useEffect, useState} from 'react';
import {
  KeyRound,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  Sparkles,
  ShieldCheck,
  Cpu,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import {ProviderVaultPanel} from '@/src/components/ai/ProviderVaultPanel';

interface LiveProviderSlot {
  slotId: string;
  label: string;
  provider: string;
  providerName: string;
  envVar: string;
  configured: boolean;
  verified: boolean;
  statusMessage: string;
  models: Array<{id: string; label: string; description?: string}>;
}

export function AiVaultModule({onNavigate}: AppModuleProps) {
  const {authenticated, loading: authLoading, lockedByPasskey, getAuthHeaders, token} = useAuth();
  const [providers, setProviders] = useState<LiveProviderSlot[]>([]);
  const [loading, setLoading] = useState(false);

  const loadLiveSlots = useCallback(
    async (forceRefresh = false) => {
      if (authLoading || (lockedByPasskey && !authenticated)) {
        setProviders([]);
        return;
      }
      setLoading(true);
      try {
        const url = forceRefresh ? '/api/ai/verify' : '/api/ai/providers';
        const resp = await fetch(url, {
          method: forceRefresh ? 'POST' : 'GET',
          headers: getAuthHeaders(),
        });
        if (!resp.ok) {
          setProviders([]);
          return;
        }
        const data = (await resp.json()) as {providers?: LiveProviderSlot[]};
        setProviders(data.providers ?? []);
      } finally {
        setLoading(false);
      }
    },
    [authLoading, lockedByPasskey, authenticated, getAuthHeaders],
  );

  useEffect(() => {
    void loadLiveSlots(false);
  }, [authenticated, authLoading, lockedByPasskey, token, loadLiveSlots]);

  const activeSlots = providers.filter((p) => p.configured);
  const verifiedSlots = activeSlots.filter((p) => p.verified);
  const totalModels = activeSlots.reduce((sum, p) => sum + (p.models?.length ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k-accent)]">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Universal Multi-AI Connection Hub</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#111318] dark:text-white">
              AI Key Vault
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[#474D59] dark:text-[#B4BCC8]">
              Connect unlimited API keys from Google Gemini, OpenAI, Anthropic Claude, DeepSeek,
              Groq, OpenRouter, xAI Grok, Perplexity, Mistral, or any custom AI endpoint. Every key
              becomes immediately selectable across all workspace tools.
            </p>
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('ai-studio')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] whitespace-nowrap"
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open AI Chat Studio</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('self-evolve')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Self-Evolve</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Security</span>
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[var(--k-border)] pt-4 sm:grid-cols-3">
          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-4 py-3">
            <p className="text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
              Active AI Slots
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-[#111318] dark:text-white tabular-nums">
              {activeSlots.length}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-4 py-3">
            <p className="text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
              Verified &amp; Ready
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-[#15803D] dark:text-[#4ADE80] tabular-nums">
              {verifiedSlots.length}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-4 py-3">
            <p className="text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
              Available Models
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-[#111318] dark:text-white tabular-nums">
              {totalModels}
            </p>
          </div>
        </div>
      </section>

      {/* Main Vault Editor */}
      <ProviderVaultPanel
        onVaultChanged={() => void loadLiveSlots(true)}
        onOpenSecurity={() => onNavigate('security')}
      />

      {/* Live Connected Routing Directory */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--k-border)] pb-4">
          <div className="flex min-w-0 items-center gap-2">
            <Cpu className="h-4 w-4 shrink-0 text-[var(--k-accent)]" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                Connected AI Providers &amp; Discovered Models
              </h2>
              <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                Live server routing table combined from Vault entries and environment keys.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadLiveSlots(true)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Testing Keys...' : 'Re-Test All Keys'}</span>
          </button>
        </div>

        {activeSlots.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-4 text-xs text-[#525866] dark:text-[#9CA3AF]">
            No active AI keys connected yet. Add any key in the form above to unlock AI Chat, Web
            Forge, Second Brain, Research War Room, Kestrel Flows, and Self-Evolve.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {activeSlots.map((slot) => (
              <article
                key={slot.slotId}
                className="min-w-0 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/65 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-[#111318] dark:text-white">
                      {slot.label}
                    </h3>
                    <p className="mt-0.5 font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                      {slot.providerName} · {slot.envVar}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                      slot.verified
                        ? 'bg-[#DCFCE7] text-[#15803D] dark:bg-[#052E16] dark:text-[#4ADE80]'
                        : 'bg-[#FEF3C7] text-[#B45309] dark:bg-[#451A03] dark:text-[#FBBF24]'
                    }`}
                  >
                    {slot.verified ? (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{slot.verified ? 'Ready' : 'Needs Attention'}</span>
                  </span>
                </div>

                <p className="mt-2 text-xs text-[#525866] dark:text-[#B4BCC8]">
                  {slot.statusMessage}
                </p>

                {slot.models.length > 0 && (
                  <p className="mt-2 truncate font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                    Models ({slot.models.length}):{' '}
                    {slot.models
                      .slice(0, 4)
                      .map((m) => m.id)
                      .join(', ')}
                    {slot.models.length > 4 ? ` +${slot.models.length - 4} more` : ''}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
