import {useCallback, useEffect, useState} from 'react';
import {
  Globe,
  Plus,
  ShieldCheck,
  Search,
  Copy,
  Check,
  Trash2,
  GitBranch,
  Sparkles,
  Lock,
  ExternalLink,
  Code2,
} from 'lucide-react';
import type {ConnectedSiteDTO, SiteConnectionMode, SiteFramework} from '@/shared/connectedSiteSchema';
import type {SandboxModuleDTO} from '@/shared/layer2Schema';
import {useAuth} from '@/src/core/authContext';

interface SiteFederationPanelProps {
  onOpenSecurity: () => void;
  onSitesChanged?: () => void;
  onUseSiteInLayer3?: (siteId: string) => void;
}

export function SiteFederationPanel({
  onOpenSecurity,
  onSitesChanged,
  onUseSiteInLayer3,
}: SiteFederationPanelProps) {
  const {authenticated, token, getAuthHeaders} = useAuth();

  const [sites, setSites] = useState<ConnectedSiteDTO[]>([]);
  const [sandboxModules, setSandboxModules] = useState<SandboxModuleDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Add Website form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [framework, setFramework] = useState<SiteFramework>('react');
  const [connectionMode, setConnectionMode] = useState<SiteConnectionMode>('hybrid');
  const [githubRepo, setGithubRepo] = useState('');
  const [githubBranch, setGithubBranch] = useState('main');
  const [githubToken, setGithubToken] = useState('');
  const [creating, setCreating] = useState(false);

  // Per-site remote UI prompt state
  const [remotePromptBySite, setRemotePromptBySite] = useState<Record<string, string>>({});

  const loadSitesAndModules = useCallback(async () => {
    if (!authenticated) {
      setSites([]);
      return;
    }
    setLoading(true);
    try {
      const [sitesRes, modRes] = await Promise.all([
        fetch('/api/evolve/sites', {headers: getAuthHeaders()}),
        fetch('/api/evolve/layer2/modules', {headers: getAuthHeaders()}),
      ]);
      if (sitesRes.ok) {
        const sData = (await sitesRes.json()) as {sites: ConnectedSiteDTO[]};
        setSites(sData.sites ?? []);
      }
      if (modRes.ok) {
        const mData = (await modRes.json()) as {modules: SandboxModuleDTO[]};
        setSandboxModules(
          (mData.modules ?? []).filter((m) => m.runtime === 'browser-worker' && m.enabled),
        );
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [authenticated, getAuthHeaders]);

  useEffect(() => {
    void loadSitesAndModules();
  }, [authenticated, token, loadSitesAndModules]);

  const copyText = (key: string, text: string) => {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  const handleCreateSite = async () => {
    if (!authenticated) {
      onOpenSecurity();
      return;
    }
    setCreating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const resp = await fetch('/api/evolve/sites', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          name,
          siteUrl,
          framework,
          connectionMode,
          githubRepo,
          githubBranch,
          githubToken,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        site?: ConnectedSiteDTO;
        sites?: ConnectedSiteDTO[];
        error?: string;
      };
      if (!resp.ok || !data.site) {
        throw new Error(data.error || `Failed to connect website (${resp.status})`);
      }
      setSites(data.sites ?? []);
      setName('');
      setSiteUrl('');
      setGithubRepo('');
      setGithubToken('');
      setShowAddForm(false);
      setNoticeMsg(`Registered "${data.site.name}". Add the verify meta tag or connect its GitHub repo.`);
      onSitesChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register website.');
    } finally {
      setCreating(false);
    }
  };

  const handleInspect = async (siteId: string) => {
    setBusyId(siteId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const resp = await fetch(`/api/evolve/sites/${siteId}/inspect`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        sites?: ConnectedSiteDTO[];
        inspection?: {title: string; statusCode: number; hasVerifyMeta: boolean};
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Site inspection failed.');
      }
      if (data.sites) setSites(data.sites);
      setNoticeMsg(
        `Inspected "${data.inspection?.title}" (HTTP ${data.inspection?.statusCode})${
          data.inspection?.hasVerifyMeta ? ' · Owner Verified!' : ''
        }`,
      );
      onSitesChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to inspect site.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerify = async (siteId: string) => {
    setBusyId(siteId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const resp = await fetch(`/api/evolve/sites/${siteId}/verify`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        verified?: boolean;
        sites?: ConnectedSiteDTO[];
        error?: string;
      };
      if (!resp.ok || !data.verified) {
        throw new Error(data.error || 'Verification tag not detected yet.');
      }
      if (data.sites) setSites(data.sites);
      setNoticeMsg('Ownership verified! Live Bridge and GitHub Evolution are ready.');
      onSitesChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePinnedTool = async (site: ConnectedSiteDTO, modId: string) => {
    setBusyId(site.id);
    setErrorMsg(null);
    const has = site.pinnedModuleIds.includes(modId);
    const nextIds = has
      ? site.pinnedModuleIds.filter((x) => x !== modId)
      : [...site.pinnedModuleIds, modId];
    try {
      const resp = await fetch(`/api/evolve/sites/${site.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({pinnedModuleIds: nextIds}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        sites?: ConnectedSiteDTO[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Failed to update pinned tools.');
      if (data.sites) setSites(data.sites);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update tools.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoteEvolveUi = async (site: ConnectedSiteDTO) => {
    const prompt = (remotePromptBySite[site.id] ?? '').trim();
    if (prompt.length < 2) return;
    setBusyId(site.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const resp = await fetch(`/api/evolve/sites/${site.id}/evolve-ui`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({prompt}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        summary?: string;
        sites?: ConnectedSiteDTO[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Remote UI push failed.');
      if (data.sites) setSites(data.sites);
      setRemotePromptBySite((prev) => ({...prev, [site.id]: ''}));
      setNoticeMsg(`Pushed Live Bridge update to "${site.name}": ${data.summary}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Remote UI update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSite = async (siteId: string) => {
    setBusyId(siteId);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/evolve/sites/${siteId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {sites?: ConnectedSiteDTO[]};
      if (resp.ok && data.sites) {
        setSites(data.sites);
        onSitesChanged?.();
      }
    } finally {
      setBusyId(null);
    }
  };

  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)]">
            <Globe className="h-4 w-4" aria-hidden="true" />
            <span>External Website Federation · Live Bridge &amp; GitHub Repo Connector</span>
          </div>
          <h2 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white sm:text-xl">
            Connect Any Website You Own
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#474D59] dark:text-[#B4BCC8]">
            Link your existing React, Next.js, WordPress, Shopify, or static website to evolve it
            from here—either instantly via the 1-line Live Bridge script or permanently via Layer 3
            GitHub Pull Requests.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!authenticated) {
              onOpenSecurity();
              return;
            }
            setShowAddForm((v) => !v);
          }}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showAddForm ? 'Close Form' : 'Connect Website'}</span>
        </button>
      </div>

      {!authenticated && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <span className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Unlock Owner Lock to register external websites and encrypted GitHub tokens.</span>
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

      {showAddForm && authenticated && (
        <div className="mt-4 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                Website Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. My Shop / Portfolio"
                className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                Live Website URL (https://)
              </label>
              <input
                type="url"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://my-website.com"
                className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                  Stack
                </label>
                <select
                  value={framework}
                  onChange={(e) => setFramework(e.target.value as SiteFramework)}
                  className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-2 text-xs text-[#111318] dark:text-white"
                >
                  <option value="react">React / Vite</option>
                  <option value="nextjs">Next.js</option>
                  <option value="static-html">Static HTML</option>
                  <option value="wordpress">WordPress</option>
                  <option value="shopify">Shopify</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                  Mode
                </label>
                <select
                  value={connectionMode}
                  onChange={(e) => setConnectionMode(e.target.value as SiteConnectionMode)}
                  className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-2 text-xs text-[#111318] dark:text-white"
                >
                  <option value="hybrid">Hybrid (Both)</option>
                  <option value="live-bridge">Live Script Bridge</option>
                  <option value="github-repo">GitHub PR Only</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                GitHub Repo (optional · owner/repo)
              </label>
              <input
                type="text"
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
                placeholder="username/my-site-repo"
                className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                Default Branch
              </label>
              <input
                type="text"
                value={githubBranch}
                onChange={(e) => setGithubBranch(e.target.value)}
                placeholder="main"
                className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                GitHub Token (AES-GCM Encrypted Vault)
              </label>
              <input
                type="password"
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
                placeholder="ghp_... (optional)"
                className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] dark:text-white"
              />
            </div>
          </div>

          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              disabled={creating || !name.trim() || !siteUrl.trim()}
              onClick={() => void handleCreateSite()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{creating ? 'Connecting...' : 'Register Website'}</span>
            </button>
          </div>
        </div>
      )}

      {noticeMsg && (
        <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
          {noticeMsg}
        </div>
      )}

      {errorMsg && (
        <div className="mt-4 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {authenticated && (
        <div className="mt-4 space-y-3">
          {loading && sites.length === 0 ? (
            <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Loading connected sites...</p>
          ) : sites.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--k-border)] p-4 text-xs text-[#525866] dark:text-[#9CA3AF]">
              No external websites registered yet. Click <strong>Connect Website</strong> to attach
              any website via Live Bridge `<script />` or GitHub repository PRs.
            </div>
          ) : (
            sites.map((site) => {
              const metaSnippet = `<meta name="kestrel-owner-verify" content="${site.verificationToken}" />`;
              const bridgeSnippet = `<script src="${originUrl}/api/evolve/bridge/${site.id}/sdk.js" defer></script>`;
              const isBusy = busyId === site.id;

              return (
                <article
                  key={site.id}
                  className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                          {site.name}
                        </h3>
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            site.verified
                              ? 'bg-[#DCFCE7] text-[#166534] dark:bg-[#14532D]/50 dark:text-[#4ADE80]'
                              : 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#78350F]/40 dark:text-[#FCD34D]'
                          }`}
                        >
                          {site.verified ? 'Verified Owner' : 'Unverified'}
                        </span>
                        <span className="rounded border border-[var(--k-border)] px-2 py-0.5 font-mono text-[10px] text-[#525866] dark:text-[#9CA3AF]">
                          {site.framework}
                        </span>
                        {site.githubOwner && site.githubRepo && (
                          <span className="inline-flex items-center gap-1 rounded border border-[var(--k-border)] px-2 py-0.5 font-mono text-[10px] text-[#111318] dark:text-white">
                            <GitBranch className="h-3 w-3" aria-hidden="true" />
                            {site.githubOwner}/{site.githubRepo}@{site.githubBranch}
                            {site.githubTokenSet ? ' (PAT)' : ''}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
                        <a
                          href={site.siteUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                        >
                          <span>{site.siteUrl}</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                        {site.lastInspected && (
                          <span className="text-[11px]">
                            · Stack: {site.lastInspected.detectedStack.join(', ')} (HTTP{' '}
                            {site.lastInspected.statusCode})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleInspect(site.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white"
                      >
                        <Search className="h-3 w-3" aria-hidden="true" />
                        <span>Inspect Live</span>
                      </button>

                      {!site.verified && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerify(site.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-2.5 py-1.5 text-[11px] font-semibold text-[#166534] hover:opacity-90 disabled:opacity-50 dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]"
                        >
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Verify Tag</span>
                        </button>
                      )}

                      {site.githubOwner && site.githubRepo && onUseSiteInLayer3 && (
                        <button
                          type="button"
                          onClick={() => onUseSiteInLayer3(site.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--k-accent)] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[var(--k-accent-hover)]"
                        >
                          <GitBranch className="h-3 w-3" aria-hidden="true" />
                          <span>Evolve Repo (Layer 3)</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteSite(site.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2 py-1.5 text-[11px] text-[#DC2626] hover:bg-[#FEF2F2] dark:text-[#F87171] dark:hover:bg-[#450A0A]/30"
                        aria-label={`Disconnect ${site.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Connection Snippets */}
                  <div className="mt-3 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                    <div className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                        <span className="flex items-center gap-1">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Step 1: Verify Ownership (&lt;head&gt;)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(`meta-${site.id}`, metaSnippet)}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                        >
                          {copiedKey === `meta-${site.id}` ? (
                            <Check className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{copiedKey === `meta-${site.id}` ? 'Copied' : 'Copy Meta'}</span>
                        </button>
                      </div>
                      <code className="mt-1 block overflow-x-auto whitespace-nowrap font-mono text-[11px] text-[#111318] dark:text-[#E5E7EB]">
                        {metaSnippet}
                      </code>
                    </div>

                    <div className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]">
                        <span className="flex items-center gap-1">
                          <Code2 className="h-3 w-3" aria-hidden="true" />
                          <span>Step 2: 1-Line Live Evolution Bridge</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(`sdk-${site.id}`, bridgeSnippet)}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA]"
                        >
                          {copiedKey === `sdk-${site.id}` ? (
                            <Check className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{copiedKey === `sdk-${site.id}` ? 'Copied' : 'Copy Script'}</span>
                        </button>
                      </div>
                      <code className="mt-1 block overflow-x-auto whitespace-nowrap font-mono text-[11px] text-[#111318] dark:text-[#E5E7EB]">
                        {bridgeSnippet}
                      </code>
                    </div>
                  </div>

                  {/* Remote Layer 1 UI Push + Pinned Layer 2 Tools */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--k-border)] pt-3">
                    <input
                      type="text"
                      value={remotePromptBySite[site.id] ?? ''}
                      onChange={(e) =>
                        setRemotePromptBySite((prev) => ({...prev, [site.id]: e.target.value}))
                      }
                      placeholder={`Push instant UI/banner change to ${site.name} (e.g. Emerald accent + Flash sale banner)...`}
                      className="min-w-[220px] flex-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !(remotePromptBySite[site.id] ?? '').trim()}
                      onClick={() => void handleRemoteEvolveUi(site)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
                      <span>Push to Live Bridge</span>
                    </button>
                  </div>

                  {sandboxModules.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-[#525866] dark:text-[#9CA3AF]">
                        Pin Browser-Worker Tools to {site.name}:
                      </span>
                      {sandboxModules.map((mod) => {
                        const active = site.pinnedModuleIds.includes(mod.id);
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTogglePinnedTool(site, mod.id)}
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-[var(--k-accent)] bg-[var(--k-accent)] text-white'
                                : 'border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] hover:border-[var(--k-accent)] dark:text-[#B4BCC8]'
                            }`}
                          >
                            {active ? '✓ ' : '+ '}
                            {mod.title}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
