import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  FileCode2,
  FolderPlus,
  HelpCircle,
  Layers,
  NotebookPen,
  Radar,
  RefreshCw,
  Scale,
  SearchCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import type {AiProviderSlot, GroundingSource} from '@/src/modules/ai-studio/types';
import {MessageRenderer} from '@/src/modules/ai-studio/MessageRenderer';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {loadVaultDocuments, saveVaultDocuments} from '@/src/modules/second-brain/vaultStorage';
import type {VaultDocument} from '@/src/modules/second-brain/types';
import {
  createBlankResearchMission,
  createStarterResearchMission,
  loadResearchMissions,
  RESEARCH_STARTER_PRESETS,
  saveResearchMissions,
} from './researchStorage';
import type {
  AgentFinding,
  ClaimLedgerItem,
  FactCheckAudit,
  ResearchMission,
  ResearchPlan,
  ResearchSnapshotSummary,
} from './types';

type ResearchWorkspaceTab = 'dossier' | 'claims' | 'tracks' | 'sources';
type ClaimVerdictFilter = 'all' | 'verified' | 'contested' | 'needs-evidence';

function safeExternalUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return '#';
  } catch {
    return '#';
  }
}

export function ResearchWarRoomModule({onNavigate}: AppModuleProps) {
  const {authenticated, lockedByPasskey, token, getAuthHeaders} = useAuth();

  const [missions, setMissions] = useState<ResearchMission[]>(() => loadResearchMissions());
  const [activeMissionId, setActiveMissionId] = useState<string>(() => missions[0]?.id ?? '');

  const [providers, setProviders] = useState<AiProviderSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState('gemini-default');
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');

  const [workspaceTab, setWorkspaceTab] = useState<ResearchWorkspaceTab>('dossier');
  const [mobileView, setMobileView] = useState<'brief' | 'dossier'>('brief');
  const [claimFilter, setClaimFilter] = useState<ClaimVerdictFilter>('all');

  const [isRunning, setIsRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<string | null>(null);
  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Single-claim verifier
  const [claimCheckInput, setClaimCheckInput] = useState('');
  const [verifyingClaim, setVerifyingClaim] = useState(false);
  const [claimCheckResult, setClaimCheckResult] = useState<{
    verdict: ClaimLedgerItem['verdict'];
    analysis: string;
    sources: GroundingSource[];
  } | null>(null);
  const [claimCheckError, setClaimCheckError] = useState<string | null>(null);

  // Cloud Snapshots drawer
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<ResearchSnapshotSummary[]>([]);
  const [storageMode, setStorageMode] = useState('ephemeral-preview');

  const abortRef = useRef<AbortController | null>(null);

  const activeMission = useMemo(
    () =>
      missions.find((m) => m.id === activeMissionId) ??
      missions[0] ??
      createStarterResearchMission(),
    [missions, activeMissionId],
  );

  const updateMissions = useCallback((updater: (prev: ResearchMission[]) => ResearchMission[]) => {
    setMissions((prev) => {
      const next = updater(prev);
      saveResearchMissions(next);
      return next;
    });
  }, []);

  const updateActiveMission = useCallback(
    (patch: Partial<ResearchMission>) => {
      updateMissions((prev) =>
        prev.map((m) =>
          m.id === activeMission.id
            ? {...m, ...patch, updatedAt: new Date().toISOString()}
            : m,
        ),
      );
    },
    [activeMission.id, updateMissions],
  );

  const loadProviders = useCallback(async () => {
    try {
      const resp = await fetch('/api/ai/providers', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {providers?: AiProviderSlot[]};
      const list = data.providers ?? [];
      setProviders(list);
      const preferred = list.find((p) => p.verified) ?? list.find((p) => p.configured) ?? list[0];
      if (preferred && preferred.models.length > 0) {
        setSelectedSlotId((curr) =>
          list.some((p) => p.slotId === curr && p.configured) ? curr : preferred.slotId,
        );
        setSelectedModel((curr) =>
          preferred.models.some((m) => m.id === curr) ? curr : preferred.models[0].id,
        );
      }
    } catch {
      // Errors handled cleanly when running a mission
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadProviders();
  }, [authenticated, token, loadProviders]);

  const handleNewMission = () => {
    const fresh = createBlankResearchMission();
    updateMissions((prev) => [fresh, ...prev]);
    setActiveMissionId(fresh.id);
    setRunError(null);
    setWorkspaceTab('dossier');
  };

  const handleDeleteMission = () => {
    updateMissions((prev) => {
      const remaining = prev.filter((m) => m.id !== activeMission.id);
      if (remaining.length === 0) {
        const starter = createStarterResearchMission();
        setActiveMissionId(starter.id);
        return [starter];
      }
      setActiveMissionId(remaining[0].id);
      return remaining;
    });
  };

  const handleLaunchResearch = async () => {
    const topic = activeMission.topic.trim();
    if (!topic) {
      setRunError('Enter a research question, hypothesis, or comparison objective.');
      return;
    }
    if (lockedByPasskey && !authenticated) {
      setRunError('Workspace is protected by Passkey Security. Unlock it first.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setRunError(null);
    setActiveStage('planning');
    setStageMessage('Initializing autonomous research pipeline...');

    try {
      const vaultDocs = activeMission.includeVaultContext ? loadVaultDocuments() : [];
      const fallbackTargets = providers
        .filter((p) => p.verified && p.slotId !== selectedSlotId && p.models.length > 0)
        .map((p) => ({
          slotId: p.slotId,
          model: p.models[0].id,
          label: `${p.providerName} · ${p.models[0].label}`,
        }));

      const slot = providers.find((p) => p.slotId === selectedSlotId) ?? providers[0];

      const resp = await fetch('/api/research/run', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        signal: controller.signal,
        body: JSON.stringify({
          topic,
          depth: activeMission.depth,
          language: activeMission.language,
          includeVaultContext: activeMission.includeVaultContext,
          vaultDocuments: vaultDocs,
          primaryTarget: {
            slotId: selectedSlotId,
            model: selectedModel,
            label: slot ? `${slot.providerName} · ${selectedModel}` : selectedModel,
          },
          fallbackTargets,
        }),
      });

      if (!resp.ok || !resp.body) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || `Research mission failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      let latestPlan: ResearchPlan | null = null;
      const findingsList: AgentFinding[] = [];
      let latestFactCheck: FactCheckAudit | null = null;
      let latestMarkdown = '';
      let latestSources: GroundingSource[] = [];

      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const line = rawEvent.trim();
          if (!line.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(line.slice(6)) as {
              type: string;
              stage?: string;
              message?: string;
              plan?: ResearchPlan;
              result?: AgentFinding;
              audit?: FactCheckAudit;
              text?: string;
              sources?: GroundingSource[];
              error?: string;
            };

            if (evt.type === 'research_stage') {
              setActiveStage(evt.stage ?? null);
              setStageMessage(evt.message ?? null);
              if (evt.stage === 'planning') {
                updateActiveMission({
                  plan: null,
                  agentFindings: [],
                  factCheck: null,
                  dossierMarkdown: '',
                  sources: [],
                });
              }
            } else if (evt.type === 'research_plan' && evt.plan) {
              latestPlan = evt.plan;
              updateActiveMission({
                plan: evt.plan,
                agentFindings: [],
                factCheck: null,
                dossierMarkdown: '',
                sources: [],
                title:
                  activeMission.title === 'New Research Mission'
                    ? evt.plan.missionTitle
                    : activeMission.title,
              });
            } else if (evt.type === 'agent_done' && evt.result) {
              const existingIdx = findingsList.findIndex(
                (f) => f.angleId === evt.result!.angleId,
              );
              if (existingIdx >= 0) findingsList[existingIdx] = evt.result;
              else findingsList.push(evt.result);
              updateActiveMission({agentFindings: [...findingsList]});
            } else if (evt.type === 'fact_check' && evt.audit) {
              latestFactCheck = evt.audit;
              updateActiveMission({factCheck: evt.audit});
            } else if (evt.type === 'delta' && evt.text) {
              latestMarkdown += evt.text;
              updateActiveMission({dossierMarkdown: latestMarkdown});
            } else if (evt.type === 'sources' && Array.isArray(evt.sources)) {
              latestSources = evt.sources;
              updateActiveMission({sources: evt.sources});
            } else if (evt.type === 'error' && evt.error) {
              setRunError(evt.error);
            }
          } catch {
            // Ignore malformed SSE event
          }
        }
      }

      if (latestPlan || latestMarkdown) {
        updateActiveMission({
          plan: latestPlan,
          agentFindings: findingsList,
          factCheck: latestFactCheck,
          dossierMarkdown: latestMarkdown,
          sources: latestSources,
        });
        setMobileView('dossier');
      }
    } catch (err) {
      if ((err as {name?: string})?.name !== 'AbortError') {
        setRunError(err instanceof Error ? err.message : 'Research mission interrupted.');
      }
    } finally {
      setIsRunning(false);
      setActiveStage(null);
      abortRef.current = null;
    }
  };

  const handleVerifyClaim = async () => {
    const claim = claimCheckInput.trim();
    if (!claim || verifyingClaim) return;
    setVerifyingClaim(true);
    setClaimCheckError(null);
    setClaimCheckResult(null);

    try {
      const slot = providers.find((p) => p.slotId === selectedSlotId) ?? providers[0];
      const fallbackTargets = providers
        .filter((p) => p.verified && p.slotId !== selectedSlotId && p.models.length > 0)
        .map((p) => ({
          slotId: p.slotId,
          model: p.models[0].id,
          label: `${p.providerName} · ${p.models[0].label}`,
        }));

      const resp = await fetch('/api/research/verify-claim', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          claim,
          language: activeMission.language,
          primaryTarget: {
            slotId: selectedSlotId,
            model: selectedModel,
            label: slot ? `${slot.providerName} · ${selectedModel}` : selectedModel,
          },
          fallbackTargets,
        }),
      });
      const data = (await resp.json()) as {
        verdict?: ClaimLedgerItem['verdict'];
        analysis?: string;
        sources?: GroundingSource[];
        error?: string;
      };
      if (!resp.ok || !data.analysis) {
        throw new Error(data.error || 'Claim verification failed.');
      }
      setClaimCheckResult({
        verdict: data.verdict || 'needs-evidence',
        analysis: data.analysis,
        sources: data.sources ?? [],
      });
    } catch (err) {
      setClaimCheckError(err instanceof Error ? err.message : 'Verification error.');
    } finally {
      setVerifyingClaim(false);
    }
  };

  const handleSaveToSecondBrain = () => {
    if (!activeMission.dossierMarkdown.trim()) return;
    const docs = loadVaultDocuments();
    const now = new Date().toISOString();
    const claimsText = activeMission.factCheck?.claims.length
      ? `\n\nAudited Claims:\n${activeMission.factCheck.claims
          .map((c) => `- [${c.verdict.toUpperCase()}] ${c.claim} — ${c.rationale}`)
          .join('\n')}`
      : '';
    const newDoc: VaultDocument = {
      id: `research-${activeMission.id}`,
      title: `Research · ${activeMission.title}`,
      sourceType: 'research',
      sourceRef: `research:${activeMission.id}`,
      tags: ['research-dossier', activeMission.depth],
      content: `Objective: ${activeMission.topic}\n\n${activeMission.dossierMarkdown}${claimsText}`,
      createdAt: now,
      updatedAt: now,
    };
    const filtered = docs.filter((d) => d.id !== newDoc.id);
    saveVaultDocuments([newDoc, ...filtered]);
    setStatusNotice('Saved dossier into Second Brain Vault');
    window.setTimeout(() => setStatusNotice(null), 2600);
  };

  const handlePinToScratchpad = () => {
    if (!activeMission.dossierMarkdown.trim()) return;
    const notes = loadNotes();
    saveNotes([
      {
        id: `note-${Date.now()}`,
        title: `Research · ${activeMission.title}`,
        content: `${activeMission.topic}\n\n${activeMission.dossierMarkdown.slice(0, 6000)}`,
        pinned: true,
        updatedAt: new Date().toISOString(),
      },
      ...notes,
    ]);
    setStatusNotice('Pinned dossier to Scratchpad');
    window.setTimeout(() => setStatusNotice(null), 2400);
  };

  const handleExportMarkdown = () => {
    if (!activeMission.dossierMarkdown.trim()) return;
    const slug =
      activeMission.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'research-dossier';
    const fullMd = `# ${activeMission.title}\n\nTopic: ${activeMission.topic}\n\n${activeMission.dossierMarkdown}\n\n## Sources\n${activeMission.sources
      .map((s) => `- [${s.title}](${s.uri})`)
      .join('\n')}`;
    const blob = new Blob([fullMd], {type: 'text/markdown;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportHtml = async () => {
    if (!activeMission.dossierMarkdown.trim()) return;
    const resp = await fetch('/api/research/export-html', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
      body: JSON.stringify({
        title: activeMission.title,
        topic: activeMission.topic,
        dossierMarkdown: activeMission.dossierMarkdown,
        claims: activeMission.factCheck?.claims ?? [],
        sources: activeMission.sources,
      }),
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const slug =
      activeMission.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'research-dossier';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const fetchSnapshots = useCallback(async () => {
    setSnapshotsLoading(true);
    try {
      const resp = await fetch('/api/research/snapshots', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        mode: string;
        objects: ResearchSnapshotSummary[];
      };
      setStorageMode(data.mode || 'ephemeral-preview');
      setSnapshots(data.objects ?? []);
    } finally {
      setSnapshotsLoading(false);
    }
  }, [getAuthHeaders]);

  const handleSaveSnapshot = async () => {
    if (!activeMission.dossierMarkdown.trim()) return;
    setStatusNotice('Saving dossier snapshot...');
    const resp = await fetch('/api/research/snapshots', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
      body: JSON.stringify({mission: activeMission}),
    });
    if (resp.ok) {
      setStatusNotice('Dossier saved to Object Storage');
      if (snapshotsOpen) await fetchSnapshots();
      window.setTimeout(() => setStatusNotice(null), 2400);
    } else {
      setStatusNotice('Failed to save dossier snapshot');
    }
  };

  const handleRestoreSnapshot = async (key: string) => {
    const resp = await fetch(`/api/research/snapshots/load?key=${encodeURIComponent(key)}`, {
      headers: getAuthHeaders(),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as {mission?: ResearchMission};
    if (!data.mission) return;
    const restored: ResearchMission = {
      ...data.mission,
      id: `mission-${Date.now()}`,
      updatedAt: new Date().toISOString(),
    };
    updateMissions((prev) => [restored, ...prev]);
    setActiveMissionId(restored.id);
    setSnapshotsOpen(false);
    setStatusNotice('Dossier snapshot restored');
    window.setTimeout(() => setStatusNotice(null), 2200);
  };

  const handleDeleteSnapshot = async (key: string) => {
    const resp = await fetch(`/api/research/snapshots?key=${encodeURIComponent(key)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (resp.ok) await fetchSnapshots();
  };

  const filteredClaims = useMemo(() => {
    const all = activeMission.factCheck?.claims ?? [];
    if (claimFilter === 'all') return all;
    return all.filter((c) => c.verdict === claimFilter);
  }, [activeMission.factCheck, claimFilter]);

  const claimCounts = useMemo(() => {
    const all = activeMission.factCheck?.claims ?? [];
    return {
      total: all.length,
      verified: all.filter((c) => c.verdict === 'verified').length,
      contested: all.filter((c) => c.verdict === 'contested').length,
      needsEvidence: all.filter((c) => c.verdict === 'needs-evidence').length,
    };
  }, [activeMission.factCheck]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Header Bar */}
      <section className="space-y-4 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold tracking-tight text-[#111318] dark:text-white sm:text-xl">
              Research War Room
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
              <span className="font-mono tabular-nums">
                {activeMission.agentFindings.length} agent tracks
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{claimCounts.total} audited claims</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeMission.sources.length} sources
              </span>
              {statusNotice && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[var(--k-accent)] dark:text-[#60A5FA]">
                    {statusNotice}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !snapshotsOpen;
                setSnapshotsOpen(next);
                if (next) void fetchSnapshots();
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dossiers</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveSnapshot()}
              disabled={!activeMission.dossierMarkdown.trim()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Cloud</span>
            </button>

            <button
              type="button"
              onClick={handleSaveToSecondBrain}
              disabled={!activeMission.dossierMarkdown.trim()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Push to Vault</span>
            </button>

            <button
              type="button"
              onClick={handlePinToScratchpad}
              disabled={!activeMission.dossierMarkdown.trim()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pin Note</span>
            </button>

            <button
              type="button"
              onClick={handleExportMarkdown}
              disabled={!activeMission.dossierMarkdown.trim()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Markdown</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportHtml()}
              disabled={!activeMission.dossierMarkdown.trim()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>HTML Dossier</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-[#E4E7EC] pt-3.5 dark:border-[#1E2330]">
          <select
            aria-label="Select research mission"
            value={activeMission.id}
            onChange={(e) => {
              setActiveMissionId(e.target.value);
              setRunError(null);
            }}
            className="min-h-[40px] max-w-[260px] rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-sm font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
          >
            {missions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label="Mission title"
            value={activeMission.title}
            onChange={(e) => updateActiveMission({title: e.target.value})}
            className="min-h-[40px] min-w-[200px] flex-1 rounded-lg border border-[#D5DBE5] bg-white px-3 py-2 text-sm font-semibold text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
          />

          <button
            type="button"
            onClick={handleNewMission}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] bg-white px-3.5 py-2 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:bg-[#161A23] dark:text-white dark:hover:bg-[#1E2432] whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Mission</span>
          </button>

          <button
            type="button"
            onClick={handleDeleteMission}
            aria-label="Delete research mission"
            className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-lg border border-[#E4E7EC] text-[#525866] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:border-[#232938] dark:text-[#9CA3AF] shrink-0"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>

        {/* Cloud Dossiers Drawer */}
        {snapshotsOpen && (
          <div className="mt-4 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                  Saved Research Dossiers ({storageMode})
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchSnapshots()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3 py-1 text-xs font-medium text-[#111318] dark:border-[#232938] dark:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${snapshotsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotsOpen(false)}
                  aria-label="Close dossiers panel"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#525866] hover:bg-[#F3F4F6] dark:text-[#9CA3AF]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {snapshots.length > 0 ? (
              <ul className="mt-3 divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                {snapshots.map((snap) => (
                  <li
                    key={snap.key}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-medium text-[#111318] dark:text-white">
                        {snap.key.replace(/^research-dossiers\//, '')}
                      </p>
                      <p className="text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                        {Math.round(snap.sizeBytes / 1024)} KB ·{' '}
                        {new Date(snap.lastModified).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRestoreSnapshot(snap.key)}
                        className="inline-flex min-h-[34px] items-center rounded-md bg-[#111318] px-3 py-1 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF]"
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSnapshot(snap.key)}
                        aria-label={`Delete ${snap.key}`}
                        className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-md border border-[#E4E7EC] text-[#525866] hover:text-[#B91C1C] dark:border-[#232938] dark:text-[#9CA3AF]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-[#525866] dark:text-[#9CA3AF]">
                {snapshotsLoading ? 'Loading saved dossiers...' : 'No cloud dossiers saved yet.'}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Phone Focus Switcher */}
      <div
        role="tablist"
        aria-label="Research War Room phone focus"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 shadow-xs xl:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'brief'}
          onClick={() => setMobileView('brief')}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
            mobileView === 'brief'
              ? 'bg-[var(--k-accent)] text-white shadow-xs'
              : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
          }`}
        >
          <Radar className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Mission Brief</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'dossier'}
          onClick={() => setMobileView('dossier')}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
            mobileView === 'dossier'
              ? 'bg-[var(--k-accent)] text-white shadow-xs'
              : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
          }`}
        >
          <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Dossier &amp; Ledger</span>
        </button>
      </div>

      {/* Main Split: Left Mission Brief & Fact-Checker + Right Dossier Canvas */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Mission Brief & Controls */}
        <section
          className={`${
            mobileView === 'brief' ? 'block' : 'hidden xl:block'
          } space-y-5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5 xl:col-span-4`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                Investigation Brief
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('second-brain')}
                className="text-xs font-medium text-[#1E40AF] hover:underline dark:text-[#60A5FA]"
              >
                Second Brain
              </button>
            </div>

            <div
              role="group"
              aria-label="Research depth"
              className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1 dark:bg-[#0B0D11]"
            >
              <button
                type="button"
                onClick={() => updateActiveMission({depth: 'standard'})}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeMission.depth === 'standard'
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                }`}
              >
                Standard · 3 Tracks
              </button>
              <button
                type="button"
                onClick={() => updateActiveMission({depth: 'deep'})}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeMission.depth === 'deep'
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                }`}
              >
                Deep · 4 Tracks
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="research-topic-input"
              className="block text-xs font-semibold text-[#111318] dark:text-white"
            >
              Research Objective or Decision Question
            </label>
            <textarea
              id="research-topic-input"
              rows={4}
              value={activeMission.topic}
              onChange={(e) => updateActiveMission({topic: e.target.value})}
              placeholder="What do you want the multi-agent research team to investigate, compare, and stress-test?"
              className="mt-2 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3.5 py-2.5 text-sm text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
            />

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {RESEARCH_STARTER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    updateActiveMission({
                      topic: preset.topic,
                      depth: preset.depth,
                    })
                  }
                  className="min-h-[32px] rounded-md border border-[#E4E7EC] bg-[#F6F7F9] px-2.5 py-1 text-xs font-medium text-[#474D59] hover:border-[#1E40AF] hover:text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8] dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            {providers.length > 0 && (
              <div>
                <label
                  htmlFor="research-provider-select"
                  className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
                >
                  Lead AI Investigator
                </label>
                <select
                  id="research-provider-select"
                  value={`${selectedSlotId}::${selectedModel}`}
                  onChange={(e) => {
                    const [slot, model] = e.target.value.split('::');
                    if (slot && model) {
                      setSelectedSlotId(slot);
                      setSelectedModel(model);
                    }
                  }}
                  className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                >
                  {providers.map((slot) =>
                    slot.models.map((m) => (
                      <option key={`${slot.slotId}::${m.id}`} value={`${slot.slotId}::${m.id}`}>
                        {slot.providerName} · {m.label}
                        {slot.verified ? '' : slot.configured ? ' (Unverified)' : ' (Key Needed)'}
                      </option>
                    )),
                  )}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="research-language-select"
                className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Dossier Language
              </label>
              <select
                id="research-language-select"
                value={activeMission.language}
                onChange={(e) => updateActiveMission({language: e.target.value})}
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
              >
                <option value="English">English</option>
                <option value="Bengali (বাংলা)">Bengali (বাংলা)</option>
                <option value="Bilingual (English + Bengali)">Bilingual (English + Bengali)</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#474D59] dark:text-[#B4BCC8]">
              <input
                type="checkbox"
                checked={activeMission.includeVaultContext}
                onChange={(e) => updateActiveMission({includeVaultContext: e.target.checked})}
                className="h-4 w-4 rounded accent-[#1E40AF]"
              />
              <span>Cross-reference Second Brain Vault context</span>
            </label>
          </div>

          {isRunning ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#991B1B]"
            >
              <Square className="h-4 w-4" aria-hidden="true" />
              <span>Stop Research Pipeline</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleLaunchResearch()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#111318] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] dark:bg-[#1E40AF] dark:hover:bg-[#2563EB]"
            >
              <Radar className="h-4 w-4" aria-hidden="true" />
              <span>Launch Autonomous Research</span>
            </button>
          )}

          {isRunning && stageMessage && (
            <div className="rounded-lg border border-[#DBEAFE] bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/40 dark:text-[#BFDBFE]">
              <p className="font-semibold capitalize">{activeStage || 'running'} stage active</p>
              <p className="mt-1">{stageMessage}</p>
            </div>
          )}

          {runError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#2A1416] dark:text-[#FCA5A5]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Mission stopped</p>
                <p className="mt-0.5 leading-relaxed">{runError}</p>
              </div>
            </div>
          )}

          {/* Quick Single-Claim Live Fact-Checker */}
          <div className="space-y-2.5 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            <label
              htmlFor="single-claim-input"
              className="block text-xs font-semibold text-[#111318] dark:text-white"
            >
              Quick Claim Fact-Check
            </label>
            <div className="flex gap-2">
              <input
                id="single-claim-input"
                type="text"
                value={claimCheckInput}
                onChange={(e) => setClaimCheckInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleVerifyClaim();
                }}
                placeholder="Statement or stat to fact-check..."
                className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
              />
              <button
                type="button"
                disabled={!claimCheckInput.trim() || verifyingClaim}
                onClick={() => void handleVerifyClaim()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] disabled:opacity-40 dark:border-[#232938] dark:bg-[#161A23] dark:text-white whitespace-nowrap shrink-0"
              >
                <SearchCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{verifyingClaim ? 'Checking...' : 'Verify'}</span>
              </button>
            </div>
            {claimCheckError && (
              <p className="text-xs text-[#B91C1C] dark:text-[#F87171]">{claimCheckError}</p>
            )}
            {claimCheckResult && (
              <div className="rounded-lg border border-[#E4E7EC] bg-[#F8FAFC] p-3 text-xs dark:border-[#232938] dark:bg-[#0B0D11]">
                <p className="font-semibold uppercase text-[#1E40AF] dark:text-[#60A5FA]">
                  Verdict: {claimCheckResult.verdict}
                </p>
                <p className="mt-1 leading-relaxed text-[#111318] dark:text-[#D1D5DB]">
                  {claimCheckResult.analysis}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Executive Dossier, Claim Ledger, Agent Tracks, Sources */}
        <section
          className={`${
            mobileView === 'dossier' ? 'flex' : 'hidden xl:flex'
          } min-w-0 flex-col rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] shadow-xs xl:col-span-8`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--k-border)] px-3.5 py-3 sm:px-4">
            <div
              role="tablist"
              aria-label="Research War Room views"
              className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto rounded-xl bg-[var(--k-surface-muted)] p-1 sm:w-auto"
            >
              {(
                [
                  {id: 'dossier', label: 'Executive Dossier', icon: Sparkles},
                  {id: 'claims', label: 'Claim Ledger', icon: Scale},
                  {id: 'tracks', label: 'Agent Tracks', icon: Layers},
                  {id: 'sources', label: 'Verified Sources', icon: ExternalLink},
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = workspaceTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setWorkspaceTab(tab.id)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab 1: Executive Dossier */}
          {workspaceTab === 'dossier' && (
            <div className="space-y-5 p-6">
              {activeMission.plan && (
                <div className="rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] p-4 dark:border-[#232938] dark:bg-[#0B0D11]">
                  <p className="text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                    Core Investigation Thesis
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#111318] dark:text-white">
                    {activeMission.plan.hypothesis}
                  </p>
                </div>
              )}

              {claimCounts.total > 0 && (
                <div className="grid grid-cols-2 gap-4 border-y border-[#E4E7EC] py-3.5 sm:grid-cols-4 dark:border-[#1E2330]">
                  <div>
                    <p className="font-mono text-xl font-bold text-[#15803D] dark:text-[#4ADE80] tabular-nums">
                      {claimCounts.verified}
                    </p>
                    <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Verified Claims</p>
                  </div>
                  <div>
                    <p className="font-mono text-xl font-bold text-[#B45309] dark:text-[#FBBF24] tabular-nums">
                      {claimCounts.contested}
                    </p>
                    <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Contested</p>
                  </div>
                  <div>
                    <p className="font-mono text-xl font-bold text-[#111318] dark:text-white tabular-nums">
                      {claimCounts.needsEvidence}
                    </p>
                    <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Needs Evidence</p>
                  </div>
                  <div>
                    <p className="font-mono text-xl font-bold text-[#111318] dark:text-white tabular-nums">
                      {activeMission.sources.length}
                    </p>
                    <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Grounded URLs</p>
                  </div>
                </div>
              )}

              {activeMission.dossierMarkdown.trim() ? (
                <div className="text-[#111318] dark:text-[#E5E7EB]">
                  <MessageRenderer content={activeMission.dossierMarkdown} />
                </div>
              ) : (
                <div className="flex min-h-[420px] flex-col items-center justify-center rounded-lg border border-dashed border-[#CBD2DF] p-8 text-center dark:border-[#232938]">
                  <Radar className="h-8 w-8 text-[#6B7280]" aria-hidden="true" />
                  <h3 className="mt-3 font-display text-lg font-semibold text-[#111318] dark:text-white">
                    Autonomous Multi-Agent Research Lab
                  </h3>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                    Choose a preset topic or enter your own investigation brief on the left. Parallel agents search the live web, audit contradictions, and compile a verified dossier.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Claim Verification Ledger & Contradictions */}
          {workspaceTab === 'claims' && (
            <div className="space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                    Adversarial Claim Verification Ledger
                  </h3>
                  <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Every major claim extracted from investigator memos is stress-tested for contradictions and gaps.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3F4F6] p-1 dark:bg-[#0B0D11]">
                  {(
                    [
                      {id: 'all', label: `All (${claimCounts.total})`},
                      {id: 'verified', label: `Verified (${claimCounts.verified})`},
                      {id: 'contested', label: `Contested (${claimCounts.contested})`},
                      {id: 'needs-evidence', label: `Gap (${claimCounts.needsEvidence})`},
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setClaimFilter(f.id)}
                      className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        claimFilter === f.id
                          ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                          : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredClaims.length > 0 ? (
                <ul className="divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                  {filteredClaims.map((chk) => (
                    <li key={chk.id} className="space-y-1.5 px-4 py-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          {chk.verdict === 'verified' ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D] dark:text-[#4ADE80]" />
                          ) : chk.verdict === 'contested' ? (
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309] dark:text-[#FBBF24]" />
                          ) : (
                            <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#525866] dark:text-[#9CA3AF]" />
                          )}
                          <p className="text-sm font-medium text-[#111318] dark:text-white">
                            {chk.claim}
                          </p>
                        </div>
                        <span className="font-mono text-xs uppercase text-[#525866] dark:text-[#9CA3AF] whitespace-nowrap shrink-0">
                          {chk.verdict} · {chk.confidenceLabel}
                        </span>
                      </div>
                      <p className="pl-6 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                        {chk.rationale}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  No audited claims match this filter yet.
                </p>
              )}

              {activeMission.factCheck &&
                (activeMission.factCheck.contradictions.length > 0 ||
                  activeMission.factCheck.blindSpots.length > 0) && (
                  <div className="grid grid-cols-1 gap-4 border-t border-[#E4E7EC] pt-4 md:grid-cols-2 dark:border-[#1E2330]">
                    <div className="rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] p-4 dark:border-[#232938] dark:bg-[#0B0D11]">
                      <h4 className="text-xs font-semibold text-[#111318] dark:text-white">
                        Flagged Contradictions
                      </h4>
                      <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-[#525866] dark:text-[#9CA3AF]">
                        {activeMission.factCheck.contradictions.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] p-4 dark:border-[#232938] dark:bg-[#0B0D11]">
                      <h4 className="text-xs font-semibold text-[#111318] dark:text-white">
                        Evidence Blind Spots
                      </h4>
                      <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-[#525866] dark:text-[#9CA3AF]">
                        {activeMission.factCheck.blindSpots.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
            </div>
          )}

          {/* Tab 3: Parallel Agent Tracks */}
          {workspaceTab === 'tracks' && (
            <div className="space-y-4 p-6">
              <div>
                <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                  Parallel Sub-Agent Investigation Reports
                </h3>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Each agent independently investigates a distinct sub-question using live web grounding before fact-checking.
                </p>
              </div>

              {activeMission.agentFindings.length > 0 ? (
                <div className="space-y-4">
                  {activeMission.agentFindings.map((track) => (
                    <article
                      key={track.angleId}
                      className="rounded-lg border border-[#E4E7EC] bg-[#F8FAFC] p-4 dark:border-[#232938] dark:bg-[#0B0D11]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] pb-2.5 dark:border-[#1E2330]">
                        <div>
                          <h4 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                            {track.focusTitle}
                          </h4>
                          <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                            Query: {track.searchQuery}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                          {track.sources.length} sources · {track.ok ? 'completed' : 'error'}
                        </span>
                      </div>
                      <div className="mt-3 text-[#111318] dark:text-[#E5E7EB]">
                        <MessageRenderer content={track.findings} />
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Launch a research mission to inspect parallel investigator tracks.
                </p>
              )}
            </div>
          )}

          {/* Tab 4: Verified Bibliography & Sources */}
          {workspaceTab === 'sources' && (
            <div className="space-y-4 p-6">
              <div>
                <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                  Verified Grounding Bibliography ({activeMission.sources.length})
                </h3>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  External URLs retrieved from live web grounding across all investigator tracks.
                </p>
              </div>

              {activeMission.sources.length > 0 ? (
                <ul className="divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                  {activeMission.sources.map((src, idx) => (
                    <li key={src.uri} className="flex items-center justify-between gap-4 px-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#111318] dark:text-white">
                          [{idx + 1}] {src.title}
                        </p>
                        <p className="truncate font-mono text-xs text-[#525866] dark:text-[#9CA3AF]">
                          {src.uri}
                        </p>
                      </div>
                      <a
                        href={safeExternalUrl(src.uri)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3 py-1 text-xs font-medium text-[#1E40AF] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-[#60A5FA] whitespace-nowrap shrink-0"
                      >
                        <span>Open</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  No external grounding citations recorded for this mission yet.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
