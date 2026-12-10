import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  AlertCircle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  Download,
  FileCode2,
  GitBranch,
  NotebookPen,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Send,
  Square,
  Trash2,
  Upload,
  Webhook,
  Workflow,
  X,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import type {AiProviderSlot} from '@/src/modules/ai-studio/types';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {loadVaultDocuments, saveVaultDocuments} from '@/src/modules/second-brain/vaultStorage';
import {
  createBlankProject,
  loadForgeProjects,
  saveForgeProjects,
} from '@/src/modules/web-forge/forgeStorage';
import {FlowCanvas} from './FlowCanvas';
import {
  createBlankFlow,
  createStarterFlows,
  loadFlowRuns,
  loadFlows,
  normalizeWorkflow,
  saveFlowRuns,
  saveFlows,
} from './flowStorage';
import type {
  FlowNode,
  FlowNodeType,
  FlowRunRecord,
  FlowSnapshotSummary,
  NodeRuntimeState,
  WorkflowDefinition,
} from './types';

interface PaletteItem {
  type: FlowNodeType;
  label: string;
  hint: string;
}

const NODE_PALETTE: PaletteItem[] = [
  {type: 'trigger', label: 'Trigger', hint: 'Workflow payload input'},
  {type: 'vault-rag', label: 'Second Brain RAG', hint: 'Hybrid vault retrieval'},
  {type: 'ai-agent', label: 'AI Agent', hint: 'Prompt & model router'},
  {type: 'research-audit', label: 'Claim Audit', hint: 'Fact-check with sources'},
  {type: 'condition', label: 'Condition Gate', hint: 'Branch or block downstream'},
  {type: 'transform', label: 'Transform', hint: 'Markdown / JSON / bullets'},
  {type: 'webhook', label: 'Public Webhook', hint: 'SSRF-guarded POST/PUT'},
  {type: 'output-sink', label: 'Output Sink', hint: 'Vault / Note / Forge / File'},
];

function createNodeByType(type: FlowNodeType, index: number): FlowNode {
  const id = `n_${type.replace(/[^a-z]/g, '')}_${Date.now().toString(36).slice(-4)}`;
  const x = 60 + ((index % 3) * 260);
  const y = 60 + Math.floor(index / 3) * 160;
  const labelMap: Record<FlowNodeType, string> = {
    trigger: 'Trigger Input',
    'vault-rag': 'Search Second Brain',
    'ai-agent': 'AI Specialist',
    'research-audit': 'Claim Fact Audit',
    condition: 'Quality Gate',
    transform: 'Format Transform',
    webhook: 'Webhook Dispatch',
    'output-sink': 'Workspace Sink',
  };
  const defaultConfig: FlowNode['config'] =
    type === 'vault-rag'
      ? {queryTemplate: '{{prev}}', topK: 4}
      : type === 'ai-agent'
        ? {slotId: 'gemini-default', thinkingLevel: 'HIGH', promptTemplate: '{{prev}}'}
        : type === 'research-audit'
          ? {claimTemplate: '{{prev}}', language: 'English'}
          : type === 'condition'
            ? {conditionOp: 'min-length', conditionValue: '40'}
            : type === 'transform'
              ? {transformMode: 'markdown-brief'}
              : type === 'webhook'
                ? {webhookMethod: 'POST', webhookUrl: ''}
                : type === 'output-sink'
                  ? {sinkTarget: 'vault', sinkTitleTemplate: 'Flow Output: {{input}}'}
                  : {};

  return {id, type, label: labelMap[type], x, y, config: defaultConfig};
}

function paletteIcon(type: FlowNodeType) {
  switch (type) {
    case 'trigger':
      return <Play className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'vault-rag':
      return <BrainCircuit className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'ai-agent':
      return <Cpu className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'research-audit':
      return <Radar className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'condition':
      return <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'transform':
      return <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'webhook':
      return <Webhook className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'output-sink':
      return <Send className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

export function FlowsModule({onNavigate}: AppModuleProps) {
  const {authenticated, lockedByPasskey, getAuthHeaders} = useAuth();

  const [flows, setFlows] = useState<WorkflowDefinition[]>(() => loadFlows());
  const [activeFlowId, setActiveFlowId] = useState<string>(() => flows[0]?.id ?? '');
  const [runHistory, setRunHistory] = useState<FlowRunRecord[]>(() => loadFlowRuns());

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => flows[0]?.nodes[0]?.id ?? null,
  );
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);

  const [providers, setProviders] = useState<AiProviderSlot[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [runtimeByNode, setRuntimeByNode] = useState<Record<string, NodeRuntimeState>>({});
  const [flowError, setFlowError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lastSinkDispatch, setLastSinkDispatch] = useState<{
    target: 'vault' | 'scratchpad' | 'forge' | 'download';
    title: string;
  } | null>(null);

  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [nextRunCountdownSec, setNextRunCountdownSec] = useState<number | null>(null);

  const [webhookTesting, setWebhookTesting] = useState(false);
  const [webhookTestResult, setWebhookTestResult] = useState<string | null>(null);

  const [cloudDrawerOpen, setCloudDrawerOpen] = useState(false);
  const [mobileView, setMobileView] = useState<'canvas' | 'inspector'>('canvas');
  const [cloudSnapshots, setCloudSnapshots] = useState<FlowSnapshotSummary[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const activeFlow = useMemo(
    () => flows.find((f) => f.id === activeFlowId) ?? flows[0],
    [flows, activeFlowId],
  );

  const selectedNode = useMemo(
    () => activeFlow?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeFlow, selectedNodeId],
  );

  useEffect(() => {
    saveFlows(flows);
  }, [flows]);

  useEffect(() => {
    saveFlowRuns(runHistory);
  }, [runHistory]);

  useEffect(() => {
    if (activeFlow && !activeFlow.nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(activeFlow.nodes[0]?.id ?? null);
    }
  }, [activeFlow, selectedNodeId]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/ai/providers', {headers: getAuthHeaders()})
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as {providers?: AiProviderSlot[]};
        if (mounted && Array.isArray(data.providers)) {
          setProviders(data.providers);
        }
      })
      .catch(() => {
        // Non-blocking provider list fetch
      });
    return () => {
      mounted = false;
    };
  }, [getAuthHeaders]);

  const updateActiveFlow = useCallback(
    (updater: (prev: WorkflowDefinition) => WorkflowDefinition) => {
      if (!activeFlow) return;
      setFlows((prev) =>
        prev.map((f) =>
          f.id === activeFlow.id
            ? {...updater(f), updatedAt: new Date().toISOString()}
            : f,
        ),
      );
    },
    [activeFlow],
  );

  const dispatchSinkOutput = useCallback(
    (sink: {
      target: 'vault' | 'scratchpad' | 'forge' | 'download';
      title: string;
      content: string;
    }) => {
      const now = new Date().toISOString();
      if (sink.target === 'vault') {
        const docs = loadVaultDocuments();
        const docId = `vault-flow-${Date.now().toString(36)}`;
        saveVaultDocuments([
          {
            id: docId,
            title: sink.title,
            sourceType: 'note',
            tags: ['flow-output', 'automation'],
            content: sink.content,
            createdAt: now,
            updatedAt: now,
          },
          ...docs,
        ]);
      } else if (sink.target === 'scratchpad') {
        const notes = loadNotes();
        saveNotes([
          {
            id: `note-flow-${Date.now().toString(36)}`,
            title: sink.title,
            content: sink.content,
            pinned: true,
            updatedAt: now,
          },
          ...notes,
        ]);
      } else if (sink.target === 'forge') {
        const projects = loadForgeProjects();
        const draft = createBlankProject();
        draft.title = sink.title.slice(0, 80);
        draft.prompt = sink.content.slice(0, 8000);
        saveForgeProjects([draft, ...projects]);
      } else if (sink.target === 'download') {
        const blob = new Blob([`# ${sink.title}\n\n${sink.content}\n`], {
          type: 'text/markdown;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${sink.title.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40) || 'flow-output'}.md`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setLastSinkDispatch({target: sink.target, title: sink.title});
    },
    [],
  );

  const handleRunFlow = useCallback(async () => {
    if (!activeFlow || isRunning) return;
    if (lockedByPasskey && !authenticated) {
      setFlowError('Workspace is locked. Unlock Passkey Security before running workflows.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setFlowError(null);
    setStatusNotice(null);
    setLastSinkDispatch(null);

    const initMap: Record<string, NodeRuntimeState> = {};
    for (const n of activeFlow.nodes) {
      initMap[n.id] = {status: 'idle', output: ''};
    }
    setRuntimeByNode(initMap);

    const vaultDocuments = loadVaultDocuments().map((d) => ({
      id: d.id,
      title: d.title,
      sourceType: d.sourceType,
      tags: d.tags,
      content: d.content,
    }));

    const configuredSlots = providers.filter((p) => p.configured);
    const fallbackTargets = configuredSlots.slice(1, 4).map((p) => ({
      slotId: p.slotId,
      model: p.models[0]?.id ?? 'gemini-4-hydrogen',
      label: p.providerName,
    }));

    let lastOutput = '';
    let completedCount = 0;
    let totalDurationMs = 0;
    let runErr: string | undefined;

    try {
      const resp = await fetch('/api/flows/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        signal: controller.signal,
        body: JSON.stringify({
          flowName: activeFlow.name,
          nodes: activeFlow.nodes,
          edges: activeFlow.edges,
          triggerInput: activeFlow.triggerInput,
          vaultDocuments,
          fallbackTargets,
        }),
      });

      if (!resp.ok || !resp.body) {
        const errBody = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || `Workflow request failed (${resp.status}).`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() ?? '';

        for (const chunk of chunks) {
          const line = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!line) continue;
          const payload = JSON.parse(line.slice(6)) as {
            type: string;
            nodeId?: string;
            text?: string;
            output?: string;
            status?: 'completed' | 'failed' | 'skipped';
            durationMs?: number;
            passedBranch?: boolean;
            sinkAction?: {
              target: 'vault' | 'scratchpad' | 'forge' | 'download';
              title: string;
              content: string;
            };
            error?: string;
            completedCount?: number;
            totalDurationMs?: number;
          };

          if (payload.type === 'node_start' && payload.nodeId) {
            setRuntimeByNode((prev) => ({
              ...prev,
              [payload.nodeId!]: {
                status: 'running',
                output: '',
              },
            }));
          } else if (payload.type === 'node_delta' && payload.nodeId && payload.text) {
            setRuntimeByNode((prev) => {
              const existing = prev[payload.nodeId!] ?? {status: 'running', output: ''};
              return {
                ...prev,
                [payload.nodeId!]: {
                  ...existing,
                  status: 'running',
                  output: existing.output + payload.text,
                },
              };
            });
          } else if (payload.type === 'node_done' && payload.nodeId) {
            const outText = payload.output ?? '';
            if (payload.status === 'completed' && outText) {
              lastOutput = outText;
            }
            if (payload.status === 'failed' && payload.error) {
              runErr = payload.error;
            }
            setRuntimeByNode((prev) => ({
              ...prev,
              [payload.nodeId!]: {
                status: payload.status ?? 'completed',
                output: outText,
                durationMs: payload.durationMs,
                error: payload.error,
                passedBranch: payload.passedBranch,
              },
            }));
            if (payload.sinkAction && payload.status === 'completed') {
              dispatchSinkOutput(payload.sinkAction);
            }
          } else if (payload.type === 'node_skipped' && payload.nodeId) {
            setRuntimeByNode((prev) => ({
              ...prev,
              [payload.nodeId!]: {
                status: 'skipped',
                output: payload.output ?? 'Skipped upstream condition.',
              },
            }));
          } else if (payload.type === 'flow_complete') {
            completedCount = payload.completedCount ?? 0;
            totalDurationMs = payload.totalDurationMs ?? 0;
          } else if (payload.type === 'error') {
            runErr = payload.error || 'Workflow error';
            setFlowError(runErr);
          }
        }
      }

      if (!runErr) {
        setStatusNotice(
          `Completed ${completedCount}/${activeFlow.nodes.length} nodes in ${totalDurationMs}ms.`,
        );
      }

      setRunHistory((prev) => [
        {
          id: `run-${Date.now()}`,
          flowId: activeFlow.id,
          flowName: activeFlow.name,
          startedAt: new Date().toISOString(),
          totalDurationMs,
          completedCount,
          nodeCount: activeFlow.nodes.length,
          finalOutput: lastOutput.slice(0, 2000),
          error: runErr,
        },
        ...prev.slice(0, 19),
      ]);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Workflow run failed.';
        setFlowError(msg);
      }
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  }, [
    activeFlow,
    authenticated,
    dispatchSinkOutput,
    getAuthHeaders,
    isRunning,
    lockedByPasskey,
    providers,
  ]);

  // Real interval scheduler while module is active
  useEffect(() => {
    const mins = activeFlow?.scheduleMinutes ?? 0;
    if (!scheduleEnabled || mins <= 0) {
      setNextRunCountdownSec(null);
      return;
    }
    let remaining = mins * 60;
    setNextRunCountdownSec(remaining);
    const timer = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        remaining = mins * 60;
        void handleRunFlow();
      }
      setNextRunCountdownSec(remaining);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scheduleEnabled, activeFlow?.scheduleMinutes, handleRunFlow]);

  const handleAddNode = (type: FlowNodeType) => {
    if (!activeFlow) return;
    const node = createNodeByType(type, activeFlow.nodes.length);
    updateActiveFlow((prev) => ({
      ...prev,
      nodes: [...prev.nodes, node],
    }));
    setSelectedNodeId(node.id);
    setStatusNotice(`Added ${node.label} node.`);
  };

  const handleDeleteNode = (nodeId: string) => {
    if (!activeFlow || activeFlow.nodes.length <= 1) {
      setFlowError('Workflow must keep at least one node.');
      return;
    }
    updateActiveFlow((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      edges: prev.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    }));
    if (connectSourceId === nodeId) setConnectSourceId(null);
  };

  const handleCompleteConnect = (toId: string) => {
    if (!activeFlow || !connectSourceId || connectSourceId === toId) {
      setConnectSourceId(null);
      return;
    }
    const exists = activeFlow.edges.some(
      (e) => e.from === connectSourceId && e.to === toId,
    );
    if (!exists) {
      updateActiveFlow((prev) => ({
        ...prev,
        edges: [
          ...prev.edges,
          {id: `e_${Date.now().toString(36)}`, from: connectSourceId, to: toId},
        ],
      }));
      setStatusNotice('Connected workflow edge.');
    }
    setConnectSourceId(null);
  };

  const handleCreateNewFlow = () => {
    const fresh = createBlankFlow();
    setFlows((prev) => [fresh, ...prev]);
    setActiveFlowId(fresh.id);
    setSelectedNodeId(fresh.nodes[0]?.id ?? null);
    setRuntimeByNode({});
    setFlowError(null);
    setStatusNotice('Created new blank workflow.');
  };

  const handleDeleteFlow = () => {
    if (!activeFlow) return;
    const remaining = flows.filter((f) => f.id !== activeFlow.id);
    const nextList = remaining.length > 0 ? remaining : createStarterFlows();
    setFlows(nextList);
    setActiveFlowId(nextList[0].id);
    setRuntimeByNode({});
    setStatusNotice('Removed workflow.');
  };

  const handleExportFlowJson = () => {
    if (!activeFlow) return;
    const blob = new Blob([JSON.stringify(activeFlow, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeFlow.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40) || 'kestrel-flow'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFlowJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const normalized = normalizeWorkflow(parsed);
      if (!normalized) {
        throw new Error('Invalid Kestrel workflow JSON format.');
      }
      normalized.id = `flow-${Date.now()}`;
      setFlows((prev) => [normalized, ...prev]);
      setActiveFlowId(normalized.id);
      setStatusNotice(`Imported workflow "${normalized.name}".`);
      setFlowError(null);
    } catch (err) {
      setFlowError(err instanceof Error ? err.message : 'Unable to import JSON workflow.');
    }
  };

  const handleTestWebhook = async () => {
    if (!selectedNode || selectedNode.type !== 'webhook') return;
    setWebhookTesting(true);
    setWebhookTestResult(null);
    try {
      const resp = await fetch('/api/flows/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          url: selectedNode.config.webhookUrl || '',
          method: selectedNode.config.webhookMethod || 'POST',
          payload: {
            source: 'kestrel-flows-test',
            flow: activeFlow?.name,
            input: activeFlow?.triggerInput,
          },
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        status?: number;
        error?: string;
        responsePreview?: string;
      };
      if (!resp.ok) {
        setWebhookTestResult(`Blocked / Error: ${data.error || `HTTP ${resp.status}`}`);
      } else {
        setWebhookTestResult(`HTTP ${data.status} OK · ${data.responsePreview?.slice(0, 120) || ''}`);
      }
    } catch (err) {
      setWebhookTestResult(err instanceof Error ? err.message : 'Webhook test failed.');
    } finally {
      setWebhookTesting(false);
    }
  };

  const refreshCloudSnapshots = useCallback(async () => {
    setCloudLoading(true);
    try {
      const resp = await fetch('/api/flows/snapshots', {headers: getAuthHeaders()});
      const data = (await resp.json()) as {objects?: FlowSnapshotSummary[]; error?: string};
      if (!resp.ok) throw new Error(data.error || 'Unable to list cloud workflows.');
      setCloudSnapshots(data.objects ?? []);
    } catch (err) {
      setFlowError(err instanceof Error ? err.message : 'Unable to load cloud workflows.');
    } finally {
      setCloudLoading(false);
    }
  }, [getAuthHeaders]);

  const handleSaveCloudSnapshot = async () => {
    if (!activeFlow) return;
    setCloudBusy(true);
    try {
      const resp = await fetch('/api/flows/snapshots', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({flow: activeFlow}),
      });
      const data = (await resp.json()) as {error?: string; mode?: string};
      if (!resp.ok) throw new Error(data.error || 'Failed to save cloud workflow.');
      setStatusNotice(`Saved "${activeFlow.name}" to Cloud Storage (${data.mode || 'object'}).`);
      if (cloudDrawerOpen) await refreshCloudSnapshots();
    } catch (err) {
      setFlowError(err instanceof Error ? err.message : 'Failed to save cloud workflow.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleLoadCloudSnapshot = async (key: string) => {
    setCloudBusy(true);
    try {
      const resp = await fetch(`/api/flows/snapshots/load?key=${encodeURIComponent(key)}`, {
        headers: getAuthHeaders(),
      });
      const data = (await resp.json()) as {flow?: unknown; error?: string};
      if (!resp.ok) throw new Error(data.error || 'Unable to load workflow snapshot.');
      const normalized = normalizeWorkflow(data.flow);
      if (!normalized) throw new Error('Snapshot payload is corrupted.');
      normalized.id = `flow-${Date.now()}`;
      setFlows((prev) => [normalized, ...prev]);
      setActiveFlowId(normalized.id);
      setCloudDrawerOpen(false);
      setStatusNotice(`Loaded "${normalized.name}" from Cloud Storage.`);
    } catch (err) {
      setFlowError(err instanceof Error ? err.message : 'Unable to load cloud workflow.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleDeleteCloudSnapshot = async (key: string) => {
    setCloudBusy(true);
    try {
      await fetch(`/api/flows/snapshots?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      await refreshCloudSnapshots();
    } catch (err) {
      setFlowError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setCloudBusy(false);
    }
  };

  const selectedRuntime = selectedNode ? runtimeByNode[selectedNode.id] : undefined;

  return (
    <section aria-label="Kestrel Flows" className="space-y-4 sm:space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col gap-3.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Workflow className="h-5 w-5 text-[var(--k-accent)] dark:text-[#60A5FA]" aria-hidden="true" />
            <h1 className="font-display text-lg font-bold tracking-tight text-[#111318] dark:text-white sm:text-xl">
              Kestrel Flows
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF] sm:text-sm">
            Visual multi-AI workflow DAG builder connecting Second Brain RAG, Claim Audit, SSRF-safe Webhooks, and workspace sinks.
          </p>
        </div>

        <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 shrink-0">
          <select
            aria-label="Select workflow"
            value={activeFlow?.id ?? ''}
            onChange={(e) => {
              setActiveFlowId(e.target.value);
              setRuntimeByNode({});
              setFlowError(null);
            }}
            className="min-h-[42px] max-w-[190px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-sm font-medium text-[#111318] dark:text-white shrink-0"
          >
            {flows.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleCreateNewFlow}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Flow
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#474D59] hover:border-[var(--k-accent)] dark:text-[#CBD2DF] whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Import
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleImportFlowJson(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={handleExportFlowJson}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#474D59] hover:border-[var(--k-accent)] dark:text-[#CBD2DF] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          <button
            type="button"
            onClick={() => {
              setCloudDrawerOpen((v) => !v);
              if (!cloudDrawerOpen) void refreshCloudSnapshots();
            }}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#474D59] hover:border-[var(--k-accent)] dark:text-[#CBD2DF] whitespace-nowrap shrink-0"
          >
            <Cloud className="h-3.5 w-3.5" />
            Cloud Flows
          </button>

          <button
            type="button"
            disabled={cloudBusy}
            onClick={() => void handleSaveCloudSnapshot()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] whitespace-nowrap shrink-0"
          >
            Save Cloud
          </button>

          <button
            type="button"
            onClick={handleDeleteFlow}
            aria-label="Delete workflow"
            className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-[var(--k-border)] text-[#6B7280] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:text-[#9CA3AF] dark:hover:border-[#7F1D1D] dark:hover:text-[#FCA5A5] shrink-0"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Banners */}
      {flowError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{flowError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFlowError(null)}
            aria-label="Dismiss error"
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {(statusNotice || lastSinkDispatch) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#065F46] dark:border-[#065F46] dark:bg-[#064E3B]/35 dark:text-[#6EE7B7]">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              {statusNotice}
              {lastSinkDispatch
                ? ` Output dispatched to ${lastSinkDispatch.target} ("${lastSinkDispatch.title}").`
                : ''}
            </span>
          </div>
          {lastSinkDispatch && lastSinkDispatch.target !== 'download' && (
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  lastSinkDispatch.target === 'vault'
                    ? 'second-brain'
                    : lastSinkDispatch.target === 'scratchpad'
                      ? 'scratchpad'
                      : 'web-forge',
                )
              }
              className="rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#065F46]"
            >
              Open{' '}
              {lastSinkDispatch.target === 'vault'
                ? 'Second Brain'
                : lastSinkDispatch.target === 'scratchpad'
                  ? 'Scratchpad'
                  : 'Web Forge'}
            </button>
          )}
        </div>
      )}

      {/* Cloud Snapshots Drawer */}
      {cloudDrawerOpen && (
        <div className="rounded-xl border border-[var(--k-border)] bg-white p-4 dark:bg-[var(--k-surface-muted)]">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
              Cloud Workflow Snapshots
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshCloudSnapshots()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] px-2.5 py-1 text-xs font-medium text-[#474D59] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:text-[#CBD2DF]"
              >
                <RefreshCw className={`h-3 w-3 ${cloudLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setCloudDrawerOpen(false)}
                aria-label="Close cloud flows"
                className="p-1 text-[#6B7280] hover:text-[#111318] dark:text-[#9CA3AF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          {cloudSnapshots.length === 0 ? (
            <p className="mt-3 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              No cloud workflow snapshots saved yet. Click Save Cloud to archive this DAG.
            </p>
          ) : (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {cloudSnapshots.map((snap) => (
                <div
                  key={snap.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 text-xs dark:bg-[var(--k-surface-muted)]"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono font-medium text-[#111318] dark:text-white">
                      {snap.key.replace('flows/', '')}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                      {snap.sizeBytes} B · {snap.mode}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={cloudBusy}
                      onClick={() => void handleLoadCloudSnapshot(snap.key)}
                      className="rounded-md bg-[#111318] px-2.5 py-1 font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF]"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      disabled={cloudBusy}
                      onClick={() => void handleDeleteCloudSnapshot(snap.key)}
                      aria-label={`Delete ${snap.key}`}
                      className="rounded-md border border-[var(--k-border)] p-1 text-[#6B7280] hover:text-[#B91C1C] dark:border-[#2A3142]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Phone Focus Switcher */}
      {activeFlow && (
        <div
          role="tablist"
          aria-label="Kestrel Flows phone focus"
          className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 shadow-xs xl:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'canvas'}
            onClick={() => setMobileView('canvas')}
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
              mobileView === 'canvas'
                ? 'bg-[var(--k-accent)] text-white shadow-xs'
                : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
            }`}
          >
            <Workflow className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Canvas &amp; Run</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'inspector'}
            onClick={() => setMobileView('inspector')}
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
              mobileView === 'inspector'
                ? 'bg-[var(--k-accent)] text-white shadow-xs'
                : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
            }`}
          >
            <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Node Inspector</span>
          </button>
        </div>
      )}

      {/* Main 2-Column Studio: Wide Interactive Canvas + Inspector */}
      {activeFlow && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_336px]">
          {/* Left/Main Column: Compact Run Bar + Node Strip + Wide DAG Canvas + Recent Runs */}
          <div className={`${mobileView === 'canvas' ? 'block' : 'hidden xl:block'} min-w-0 space-y-4`}>
            {/* Compact Workflow Trigger & Run Bar */}
            <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-[200px_minmax(0,1fr)_auto]">
                <label className="block text-xs font-semibold text-[#111318] dark:text-white">
                  Workflow Name
                  <input
                    type="text"
                    value={activeFlow.name}
                    onChange={(e) =>
                      updateActiveFlow((prev) => ({...prev, name: e.target.value}))
                    }
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-3 py-2 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                  />
                </label>

                <label className="block text-xs font-semibold text-[#111318] dark:text-white">
                  Trigger Input Payload
                  <input
                    type="text"
                    value={activeFlow.triggerInput}
                    onChange={(e) =>
                      updateActiveFlow((prev) => ({...prev, triggerInput: e.target.value}))
                    }
                    placeholder="Topic, prompt, JSON payload, or research claim..."
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-3 py-2 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                  />
                </label>

                <div className="flex items-end gap-2">
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Schedule interval"
                      value={activeFlow.scheduleMinutes}
                      onChange={(e) =>
                        updateActiveFlow((prev) => ({
                          ...prev,
                          scheduleMinutes: Number(e.target.value) || 0,
                        }))
                      }
                      className="min-h-[38px] rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                    >
                      <option value={0}>Manual</option>
                      <option value={1}>Every 1m</option>
                      <option value={5}>Every 5m</option>
                      <option value={15}>Every 15m</option>
                    </select>
                    <button
                      type="button"
                      disabled={activeFlow.scheduleMinutes <= 0}
                      onClick={() => setScheduleEnabled((v) => !v)}
                      title="Arm periodic browser schedule"
                      className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition ${
                        scheduleEnabled && activeFlow.scheduleMinutes > 0
                          ? 'bg-[#047857] text-white'
                          : 'border border-[var(--k-border)] bg-white text-[#474D59] disabled:opacity-40 dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      {nextRunCountdownSec !== null ? `${nextRunCountdownSec}s` : 'Arm'}
                    </button>
                  </div>

                  {isRunning ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 py-2 text-sm font-semibold text-white hover:bg-[#991B1B] whitespace-nowrap"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Stop Run
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleRunFlow()}
                      className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Run Flow
                    </button>
                  )}
                </div>
              </div>

              {/* Compact Add Node Toolbar */}
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--k-border)] pt-3 ">
                <span className="mr-1 text-xs font-semibold text-[#525866] dark:text-[#9CA3AF]">
                  Add Node:
                </span>
                {NODE_PALETTE.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => handleAddNode(item.type)}
                    title={item.hint}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-medium text-[#111318] transition hover:border-[#1E40AF] hover:bg-[#EFF6FF] dark:bg-[var(--k-surface-muted)] dark:text-[#E5E7EB] dark:hover:border-[#60A5FA] dark:hover:bg-[#1E3A8A]/30"
                  >
                    <span className="text-[#1E40AF] dark:text-[#60A5FA]">
                      {paletteIcon(item.type)}
                    </span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive Visual DAG Canvas */}
            <div className="rounded-xl border border-[var(--k-border)] bg-white p-4 dark:bg-[var(--k-surface-muted)]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
                <span>
                  {connectSourceId ? (
                    <span className="font-semibold text-[#047857] dark:text-[#34D399]">
                      Select any target node to connect, or click Cancel.
                    </span>
                  ) : (
                    'Drag nodes to arrange · Click link icon to wire nodes · Click trash icon on wires to disconnect'
                  )}
                </span>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  {connectSourceId && (
                    <button
                      type="button"
                      onClick={() => setConnectSourceId(null)}
                      className="rounded border border-[var(--k-border)] px-2 py-0.5 font-sans font-semibold text-[#111318] dark:border-[#2A3142] dark:text-white"
                    >
                      Cancel Link
                    </button>
                  )}
                  <span>{activeFlow.nodes.length} nodes</span>
                  <span>{activeFlow.edges.length} edges</span>
                </div>
              </div>

              <FlowCanvas
                nodes={activeFlow.nodes}
                edges={activeFlow.edges}
                selectedNodeId={selectedNodeId}
                connectSourceId={connectSourceId}
                runtimeByNode={runtimeByNode}
                onSelectNode={setSelectedNodeId}
                onMoveNode={(id, x, y) =>
                  updateActiveFlow((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) => (n.id === id ? {...n, x, y} : n)),
                  }))
                }
                onStartConnect={(fromId) =>
                  setConnectSourceId((prev) => (prev === fromId ? null : fromId))
                }
                onCompleteConnect={handleCompleteConnect}
                onRemoveEdge={(edgeId) =>
                  updateActiveFlow((prev) => ({
                    ...prev,
                    edges: prev.edges.filter((e) => e.id !== edgeId),
                  }))
                }
              />
            </div>

            {/* Recent Runs Ledger */}
            <div className="rounded-xl border border-[var(--k-border)] bg-white p-4 dark:bg-[var(--k-surface-muted)]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#111318] dark:text-white">
                  Recent Execution Runs
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                  {runHistory.length} logged
                </span>
              </div>
              {runHistory.length === 0 ? (
                <p className="mt-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Run a workflow to record node timings and outputs here.
                </p>
              ) : (
                <div className="mt-2.5 space-y-2">
                  {runHistory.slice(0, 4).map((run) => (
                    <div
                      key={run.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-3 py-2 text-xs dark:bg-[var(--k-surface-muted)]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#111318] dark:text-white">
                          {run.flowName}
                        </p>
                        <p className="truncate text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                          {run.error ? `Error: ${run.error}` : run.finalOutput.slice(0, 90) || 'Completed'}
                        </p>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                        <p>
                          {run.completedCount}/{run.nodeCount} · {run.totalDurationMs}ms
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Selected Node Config & Live Output Trace */}
          <div className={`${mobileView === 'inspector' ? 'block' : 'hidden xl:block'} space-y-4`}>
            <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs">
              {selectedNode ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                        {selectedNode.type} · {selectedNode.id}
                      </p>
                      <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
                        Node Inspector
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteNode(selectedNode.id)}
                      aria-label={`Remove ${selectedNode.label}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--k-border)] text-[#6B7280] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:border-[#2A3142] dark:text-[#9CA3AF]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                    Label
                    <input
                      type="text"
                      value={selectedNode.label}
                      onChange={(e) =>
                        updateActiveFlow((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === selectedNode.id ? {...n, label: e.target.value} : n,
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                    />
                  </label>

                  {/* Node Type Specific Controls */}
                  {selectedNode.type === 'trigger' && (
                    <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                      Trigger Payload
                      <textarea
                        rows={3}
                        value={activeFlow.triggerInput}
                        onChange={(e) =>
                          updateActiveFlow((prev) => ({...prev, triggerInput: e.target.value}))
                        }
                        className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                      />
                    </label>
                  )}

                  {selectedNode.type === 'vault-rag' && (
                    <>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Query Template
                        <input
                          type="text"
                          value={selectedNode.config.queryTemplate ?? '{{input}}'}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {...n, config: {...n.config, queryTemplate: e.target.value}}
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-mono text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        />
                      </label>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Top K Chunks
                        <input
                          type="number"
                          min={1}
                          max={12}
                          value={selectedNode.config.topK ?? 4}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {...n, config: {...n.config, topK: Number(e.target.value) || 4}}
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        />
                      </label>
                    </>
                  )}

                  {selectedNode.type === 'ai-agent' && (
                    <>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Provider Slot
                        <select
                          value={selectedNode.config.slotId ?? 'gemini-default'}
                          onChange={(e) => {
                            const slot = providers.find((p) => p.slotId === e.target.value);
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {
                                      ...n,
                                      config: {
                                        ...n.config,
                                        slotId: e.target.value,
                                        model: slot?.models[0]?.id ?? n.config.model,
                                      },
                                    }
                                  : n,
                              ),
                            }));
                          }}
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        >
                          {providers.length > 0 ? (
                            providers.map((p) => (
                              <option key={p.slotId} value={p.slotId}>
                                {p.providerName} {p.configured ? '' : '(Key Unset)'}
                              </option>
                            ))
                          ) : (
                            <option value="gemini-default">Google Gemini</option>
                          )}
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Prompt Template ({'{{input}}'}, {'{{prev}}'})
                        <textarea
                          rows={4}
                          value={selectedNode.config.promptTemplate ?? '{{prev}}'}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {...n, config: {...n.config, promptTemplate: e.target.value}}
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-2 text-xs font-mono text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        />
                      </label>
                    </>
                  )}

                  {selectedNode.type === 'research-audit' && (
                    <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                      Claim Template
                      <textarea
                        rows={3}
                        value={selectedNode.config.claimTemplate ?? '{{prev}}'}
                        onChange={(e) =>
                          updateActiveFlow((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) =>
                              n.id === selectedNode.id
                                ? {...n, config: {...n.config, claimTemplate: e.target.value}}
                                : n,
                            ),
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-2 text-xs font-mono text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                      />
                    </label>
                  )}

                  {selectedNode.type === 'condition' && (
                    <>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Condition Operator
                        <select
                          value={selectedNode.config.conditionOp ?? 'min-length'}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {
                                      ...n,
                                      config: {
                                        ...n.config,
                                        conditionOp: e.target.value as NonNullable<
                                          FlowNode['config']['conditionOp']
                                        >,
                                      },
                                    }
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        >
                          <option value="min-length">Min character length</option>
                          <option value="contains">Contains phrase</option>
                          <option value="not-contains">Does not contain phrase</option>
                          <option value="is-json">Valid JSON output</option>
                          <option value="regex-match">Regex match</option>
                          <option value="verdict-verified">Claim verdict VERIFIED</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Threshold / Value
                        <input
                          type="text"
                          value={selectedNode.config.conditionValue ?? ''}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {...n, config: {...n.config, conditionValue: e.target.value}}
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        />
                      </label>
                    </>
                  )}

                  {selectedNode.type === 'transform' && (
                    <>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Transform Mode
                        <select
                          value={selectedNode.config.transformMode ?? 'markdown-brief'}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {
                                      ...n,
                                      config: {
                                        ...n.config,
                                        transformMode: e.target.value as NonNullable<
                                          FlowNode['config']['transformMode']
                                        >,
                                      },
                                    }
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        >
                          <option value="markdown-brief">Structured Markdown Brief</option>
                          <option value="bullet-lines">Normalize Bullet Lines</option>
                          <option value="template">Custom Template</option>
                          <option value="extract-json-key">Extract JSON Field</option>
                        </select>
                      </label>
                      {(selectedNode.config.transformMode === 'template' ||
                        selectedNode.config.transformMode === 'extract-json-key') && (
                        <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                          Template or Key
                          <input
                            type="text"
                            value={selectedNode.config.transformTemplate ?? ''}
                            onChange={(e) =>
                              updateActiveFlow((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) =>
                                  n.id === selectedNode.id
                                    ? {
                                        ...n,
                                        config: {...n.config, transformTemplate: e.target.value},
                                      }
                                    : n,
                                ),
                              }))
                            }
                            className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-mono text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                          />
                        </label>
                      )}
                    </>
                  )}

                  {selectedNode.type === 'webhook' && (
                    <div className="space-y-2.5">
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Public HTTPS Endpoint
                        <input
                          type="url"
                          placeholder="https://example.com/webhook"
                          value={selectedNode.config.webhookUrl ?? ''}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {...n, config: {...n.config, webhookUrl: e.target.value}}
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-mono text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={webhookTesting}
                        onClick={() => void handleTestWebhook()}
                        className="w-full rounded-lg border border-[var(--k-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[#111318] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                      >
                        {webhookTesting ? 'Testing Webhook...' : 'Dry-Test Webhook & SSRF Guard'}
                      </button>
                      {webhookTestResult && (
                        <p className="rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-2 font-mono text-[11px] text-[#474D59] dark:bg-[#0D1017] dark:text-[#CBD2DF]">
                          {webhookTestResult}
                        </p>
                      )}
                    </div>
                  )}

                  {selectedNode.type === 'output-sink' && (
                    <>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Workspace Destination
                        <select
                          value={selectedNode.config.sinkTarget ?? 'vault'}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {
                                      ...n,
                                      config: {
                                        ...n.config,
                                        sinkTarget: e.target.value as NonNullable<
                                          FlowNode['config']['sinkTarget']
                                        >,
                                      },
                                    }
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        >
                          <option value="vault">Second Brain Vault</option>
                          <option value="scratchpad">Pin to Scratchpad</option>
                          <option value="forge">New Web Forge Draft</option>
                          <option value="download">Download Markdown File</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                        Output Title Template
                        <input
                          type="text"
                          value={selectedNode.config.sinkTitleTemplate ?? 'Flow Output'}
                          onChange={(e) =>
                            updateActiveFlow((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {...n, config: {...n.config, sinkTitleTemplate: e.target.value}}
                                  : n,
                              ),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                        />
                      </label>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Select any node on the canvas to inspect and configure it.
                </p>
              )}
            </div>

            {/* Live Node Execution Trace */}
            <div className="rounded-xl border border-[var(--k-border)] bg-white p-4 dark:bg-[var(--k-surface-muted)]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#111318] dark:text-white">
                  Live Node Output Trace
                </h2>
                {selectedRuntime?.output && (
                  <button
                    type="button"
                    onClick={() => {
                      const notes = loadNotes();
                      saveNotes([
                        {
                          id: `note-trace-${Date.now().toString(36)}`,
                          title: selectedNode ? `Flow Trace · ${selectedNode.label}` : 'Flow Output',
                          content: selectedRuntime.output,
                          pinned: true,
                          updatedAt: new Date().toISOString(),
                        },
                        ...notes,
                      ]);
                      setStatusNotice('Pinned node trace to Scratchpad.');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--k-border)] px-2 py-1 text-[11px] font-medium text-[#474D59] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:text-[#CBD2DF]"
                  >
                    <NotebookPen className="h-3 w-3" />
                    Pin Trace
                  </button>
                )}
              </div>

              <pre className="mt-2.5 max-h-[260px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 font-mono text-xs leading-relaxed text-[#111318] dark:bg-[#0D1017] dark:text-[#E5E7EB]">
                {selectedRuntime?.output
                  ? selectedRuntime.output
                  : 'Run the workflow to inspect live streaming or deterministic output for the selected node.'}
              </pre>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
