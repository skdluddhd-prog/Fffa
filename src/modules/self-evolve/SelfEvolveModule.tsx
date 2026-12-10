import {useCallback, useEffect, useState} from 'react';
import {
  Sparkles,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Layers,
  Cpu,
  GitBranch,
  RefreshCw,
  CheckCircle2,
  Database,
  LogOut,
  ArrowRight,
  Globe,
  KeyRound,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import {ProviderVaultPanel} from '@/src/components/ai/ProviderVaultPanel';
import {inspectBrowserPodRuntime} from '@/src/modules/system-hub/browserPodRunner';
import {Layer1ControlPanel} from '@/src/modules/self-evolve/Layer1ControlPanel';
import {A2uiCustomPanels} from '@/src/components/a2ui/A2uiRenderer';
import {Layer2ControlPanel} from '@/src/modules/self-evolve/Layer2ControlPanel';
import {Layer2PinnedSection} from '@/src/components/evolve/Layer2PinnedSection';
import {Layer3ControlPanel} from '@/src/modules/self-evolve/Layer3ControlPanel';
import {SiteFederationPanel} from '@/src/modules/self-evolve/SiteFederationPanel';

type SelfEvolveTab = 'overview' | 'layer1' | 'layer2' | 'layer3' | 'sites' | 'vault';

interface EvolveStatusPayload {
  phase: number;
  authenticated: boolean;
  authMethod: 'webauthn' | 'passcode' | null;
  ownerLocked: boolean;
  ownerClaimed: boolean;
  passcodeEnvConfigured: boolean;
  enrolledPasskeys: number;
  ownerEmail: string;
  persistence: {
    mode: string;
    neonConfigured: boolean;
    supabaseConfigured: boolean;
    sessionSecretPersistent: boolean;
  };
  aiProviders: {
    totalActiveSlots: number;
    envSlotCount: number;
    vaultStoredCount: number;
    vaultDecryptableCount: number;
  };
  layers: {
    layer1: {
      name: string;
      phaseTarget: string;
      ready: boolean;
      activeVersion: number;
      snapshotCount: number;
      updatedAt: string;
    };
    layer2: {
      name: string;
      phaseTarget: string;
      ready: boolean;
      moduleCount: number;
      runtimes: string[];
    };
    layer3: {
      name: string;
      phaseTarget: string;
      ready: boolean;
      runCount: number;
      connectedSites?: number;
      githubConfigured: boolean;
    };
  };
}

export function SelfEvolveModule({onNavigate}: AppModuleProps) {
  const {
    authenticated,
    authMethod,
    ownerLocked,
    user,
    token,
    getAuthHeaders,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<SelfEvolveTab>('overview');
  const [status, setStatus] = useState<EvolveStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<string | null>(null);
  const [pingBusy, setPingBusy] = useState(false);
  const [vaultRevision, setVaultRevision] = useState(0);
  const [selectedSiteForLayer3, setSelectedSiteForLayer3] = useState<string | null>(null);

  const [runtimeInfo] = useState(() => inspectBrowserPodRuntime());

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/evolve/status', {
        headers: getAuthHeaders(),
      });
      if (!resp.ok) {
        throw new Error(`Failed to read Self-Evolve status (${resp.status})`);
      }
      const data = (await resp.json()) as EvolveStatusPayload;
      setStatus(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Self-Evolve API.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadStatus();
  }, [authenticated, token, loadStatus]);

  const handleVerifyOwnerGate = async () => {
    setPingBusy(true);
    setErrorMsg(null);
    setPingResult(null);
    try {
      const resp = await fetch('/api/evolve/ping', {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        owner?: string;
        authMethod?: string;
        timestamp?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Gate verification rejected (${resp.status})`);
      }
      setPingResult(
        `Verified strict owner gate as ${data.owner} via ${data.authMethod} at ${new Date(
          data.timestamp ?? Date.now(),
        ).toLocaleTimeString()}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Owner gate check failed.');
    } finally {
      setPingBusy(false);
    }
  };

  const tabItems: Array<{id: SelfEvolveTab; label: string; badge?: string}> = [
    {id: 'overview', label: 'Overview'},
    {
      id: 'layer1',
      label: 'Layer 1 · Live UI',
      badge: `v${status?.layers.layer1.activeVersion ?? 1}`,
    },
    {
      id: 'layer2',
      label: 'Layer 2 · Sandbox',
      badge: `${status?.layers.layer2.moduleCount ?? 0}`,
    },
    {
      id: 'layer3',
      label: 'Layer 3 · AST & PR',
      badge: `${status?.layers.layer3.runCount ?? 0}`,
    },
    {
      id: 'sites',
      label: 'Connect Sites',
      badge: `${status?.layers.layer3.connectedSites ?? 0}`,
    },
    {
      id: 'vault',
      label: 'AI Key Vault',
      badge: `${status?.aiProviders.totalActiveSlots ?? 0}`,
    },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Control Plane Header */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>
                3-Layer Hybrid Self-Evolving Architecture · Instant UI + Sandbox + AST Pipeline
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-[#111318] dark:text-white sm:text-2xl">
              Self-Evolve Control Plane
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#474D59] dark:text-[#B4BCC8] sm:text-sm">
              Control live UI design, isolated sandboxed micro-apps, permanent AST code edits,
              external site bridges, and unlimited AI provider keys from clean organized tabs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {authenticated ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  Owner Unlocked · {user?.username} ({authMethod === 'passcode' ? 'Passcode' : 'Passkey'})
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('security')}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-xs font-semibold text-[#92400E] hover:bg-[#FEF3C7] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D] whitespace-nowrap"
              >
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <span>{ownerLocked ? 'Locked · Open Security' : 'Claim Owner Lock'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>

            {authenticated && (
              <>
                <button
                  type="button"
                  onClick={() => void handleVerifyOwnerGate()}
                  disabled={pingBusy}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-50 whitespace-nowrap"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{pingBusy ? 'Checking...' : 'Test Owner Gate'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs font-medium text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Lock</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Clean Workspace Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Self-Evolve layers and tools"
          className="mt-5 flex flex-wrap gap-1.5 border-t border-[var(--k-border)] pt-4"
        >
          {tabItems.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[var(--k-accent)] bg-[var(--k-accent)] text-white shadow-xs'
                    : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#474D59] hover:border-[var(--k-accent)] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[var(--k-surface)] text-[#525866] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {pingResult && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{pingResult}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
            {errorMsg}
          </div>
        )}
      </section>

      {activeTab === 'overview' && (
        <>
          {/* Infrastructure Telemetry */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs">
              <p className="flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Persistence Store</span>
              </p>
              <p className="mt-1.5 font-mono text-sm font-semibold text-[#111318] dark:text-white">
                {status?.persistence.mode ?? 'loading...'}
              </p>
              <p className="mt-0.5 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                Neon: {status?.persistence.neonConfigured ? 'On' : 'Local Fallback'} · Supabase:{' '}
                {status?.persistence.supabaseConfigured ? 'On' : 'Local Fallback'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('vault')}
              className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 text-left shadow-xs transition-colors hover:border-[var(--k-accent)]"
            >
              <p className="flex items-center gap-1.5 text-xs text-[var(--k-accent)]">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Providers Connected</span>
              </p>
              <p className="mt-1.5 font-mono text-sm font-semibold text-[#111318] dark:text-white tabular-nums">
                {status?.aiProviders.totalActiveSlots ?? 0} active slots
              </p>
              <p className="mt-0.5 text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                {status?.aiProviders.vaultStoredCount ?? 0} in Vault ·{' '}
                {status?.aiProviders.envSlotCount ?? 0} from Env
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('layer1')}
              className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 text-left shadow-xs transition-colors hover:border-[var(--k-accent)]"
            >
              <p className="flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Layer 1 Design Store</span>
              </p>
              <p className="mt-1.5 font-mono text-sm font-semibold text-[#111318] dark:text-white tabular-nums">
                v{status?.layers.layer1.activeVersion ?? 1} ·{' '}
                {status?.layers.layer1.snapshotCount ?? 0} snapshots
              </p>
              <p className="mt-0.5 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                Open Live UI Designer →
              </p>
            </button>

            <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs">
              <p className="flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Vault Key Encryption</span>
              </p>
              <p className="mt-1.5 font-mono text-sm font-semibold text-[#111318] dark:text-white">
                {status?.persistence.sessionSecretPersistent ? 'Persistent AES-GCM' : 'Process Key'}
              </p>
              <p className="mt-0.5 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                {status?.persistence.sessionSecretPersistent
                  ? 'SESSION_SECRET active across restarts'
                  : 'AES-256-GCM active'}
              </p>
            </div>
          </section>

          {/* 3-Layer + Federation Cards */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <article className="flex flex-col justify-between rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--k-accent)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="h-4 w-4" aria-hidden="true" />
                    <span>Layer 1 · Under 1 Second</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#15803D] dark:text-[#4ADE80]">
                    v{status?.layers.layer1.activeVersion ?? 1} Active
                  </span>
                </div>
                <h2 className="mt-2 font-display text-base font-semibold text-[#111318] dark:text-white">
                  A2UI Live Design &amp; Layout Store
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                  Change colors, themes, buttons, navigation placement, and overview widgets
                  instantly with zero page reload and 1-click rollback.
                </p>
              </div>
              <div className="mt-4 pt-3 border-t border-[var(--k-border)]">
                <button
                  type="button"
                  onClick={() => setActiveTab('layer1')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                >
                  <span>Open Layer 1 Studio</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="flex flex-col justify-between rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--k-accent)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Cpu className="h-4 w-4" aria-hidden="true" />
                    <span>Layer 2 · Isolated Runtime</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#15803D] dark:text-[#4ADE80]">
                    {status?.layers.layer2.moduleCount ?? 0} modules
                  </span>
                </div>
                <h2 className="mt-2 font-display text-base font-semibold text-[#111318] dark:text-white">
                  Zero-Risk Logic &amp; Micro-App Sandbox
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                  Generate and run calculators, converters, and custom workflows inside isolated Web
                  Workers {runtimeInfo.readyForMicroVm ? '/ Micro-VM ' : ''}and hardened{' '}
                  <span className="font-mono">node:vm</span> sandboxes.
                </p>
              </div>
              <div className="mt-4 pt-3 border-t border-[var(--k-border)]">
                <button
                  type="button"
                  onClick={() => setActiveTab('layer2')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                >
                  <span>Open Layer 2 Sandbox</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="flex flex-col justify-between rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--k-accent)]">
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="h-4 w-4" aria-hidden="true" />
                    <span>Layer 3 · Permanent Code</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#15803D] dark:text-[#4ADE80]">
                    {status?.layers.layer3.runCount ?? 0} runs
                  </span>
                </div>
                <h2 className="mt-2 font-display text-base font-semibold text-[#111318] dark:text-white">
                  AST Rewrite + GitHub PR &amp; Rollback
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                  Structural <span className="font-mono">ts-morph</span> TypeScript edits checked
                  with <span className="font-mono">tsc</span> &amp; Vite build, 1-click snapshot
                  rollback, and automated GitHub PR + Playwright E2E specs.
                </p>
              </div>
              <div className="mt-4 pt-3 border-t border-[var(--k-border)]">
                <button
                  type="button"
                  onClick={() => setActiveTab('layer3')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                >
                  <span>Open Layer 3 AST Pipeline</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="flex flex-col justify-between rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--k-accent)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Globe className="h-4 w-4" aria-hidden="true" />
                    <span>External Site Federation</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#15803D] dark:text-[#4ADE80]">
                    {status?.layers.layer3.connectedSites ?? 0} sites
                  </span>
                </div>
                <h2 className="mt-2 font-display text-base font-semibold text-[#111318] dark:text-white">
                  Connect &amp; Evolve Your Own Websites
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                  Verify ownership of any external site you own and control its live UI, embed
                  Layer 2 tools, or push AST GitHub Pull Requests from here.
                </p>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-4 pt-3 border-t border-[var(--k-border)]">
                <button
                  type="button"
                  onClick={() => setActiveTab('sites')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                >
                  <span>Manage Connected Sites</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('ai-vault')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#111318] hover:underline dark:text-white"
                >
                  <span>Full AI Key Vault</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>
          </section>

          <A2uiCustomPanels placement="self-evolve" onNavigate={onNavigate} />
          <Layer2PinnedSection
            placement="self-evolve"
            onOpenSecurity={() => onNavigate('security')}
          />
        </>
      )}

      {activeTab === 'layer1' && (
        <>
          <Layer1ControlPanel
            onOpenSecurity={() => onNavigate('security')}
            onOpenVault={() => setActiveTab('vault')}
            onUiMutated={() => void loadStatus()}
            vaultRevision={vaultRevision}
          />
          <A2uiCustomPanels placement="self-evolve" onNavigate={onNavigate} />
        </>
      )}

      {activeTab === 'layer2' && (
        <>
          <Layer2ControlPanel
            onOpenSecurity={() => onNavigate('security')}
            onOpenVault={() => setActiveTab('vault')}
            onModulesChanged={() => void loadStatus()}
            vaultRevision={vaultRevision}
          />
          <Layer2PinnedSection
            placement="self-evolve"
            onOpenSecurity={() => onNavigate('security')}
          />
        </>
      )}

      {activeTab === 'layer3' && (
        <Layer3ControlPanel
          onOpenSecurity={() => onNavigate('security')}
          onOpenVault={() => setActiveTab('vault')}
          onEvolved={() => void loadStatus()}
          vaultRevision={vaultRevision}
          selectedExternalSiteId={selectedSiteForLayer3}
        />
      )}

      {activeTab === 'sites' && (
        <SiteFederationPanel
          onOpenSecurity={() => onNavigate('security')}
          onSitesChanged={() => void loadStatus()}
          onUseSiteInLayer3={(siteId) => {
            setSelectedSiteForLayer3(siteId);
            setActiveTab('layer3');
          }}
        />
      )}

      {activeTab === 'vault' && (
        <ProviderVaultPanel
          onVaultChanged={() => {
            void loadStatus();
            setVaultRevision((r) => r + 1);
          }}
          onOpenSecurity={() => onNavigate('security')}
        />
      )}
    </div>
  );
}
