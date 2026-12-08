import type {FlowNodeType, FlowRunRecord, WorkflowDefinition} from './types';

const FLOWS_KEY = 'kestrel_flows_v1';
const FLOW_RUNS_KEY = 'kestrel_flow_runs_v1';

const VALID_NODE_TYPES = new Set<FlowNodeType>([
  'trigger',
  'vault-rag',
  'ai-agent',
  'research-audit',
  'condition',
  'transform',
  'webhook',
  'output-sink',
]);

export function createStarterFlows(): WorkflowDefinition[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'flow-vault-brief-deterministic',
      name: 'Vault Knowledge Brief Pipeline',
      description:
        'Searches Second Brain memory, compiles a structured Markdown brief, enforces a quality gate, and archives to the Vault.',
      triggerInput: 'Kestrel architecture persistence failover security',
      scheduleMinutes: 0,
      nodes: [
        {
          id: 'n_trigger',
          type: 'trigger',
          label: 'Topic Trigger',
          x: 24,
          y: 96,
          config: {triggerInput: 'Kestrel architecture persistence failover security'},
        },
        {
          id: 'n_vault',
          type: 'vault-rag',
          label: 'Query Second Brain',
          x: 272,
          y: 96,
          config: {queryTemplate: '{{input}}', topK: 4},
        },
        {
          id: 'n_transform',
          type: 'transform',
          label: 'Format Brief',
          x: 520,
          y: 96,
          config: {transformMode: 'markdown-brief'},
        },
        {
          id: 'n_gate',
          type: 'condition',
          label: 'Length Quality Gate',
          x: 272,
          y: 256,
          config: {conditionOp: 'min-length', conditionValue: '80'},
        },
        {
          id: 'n_sink',
          type: 'output-sink',
          label: 'Archive to Vault',
          x: 520,
          y: 256,
          config: {sinkTarget: 'vault', sinkTitleTemplate: 'Flow Brief: {{input}}'},
        },
      ],
      edges: [
        {id: 'e1', from: 'n_trigger', to: 'n_vault'},
        {id: 'e2', from: 'n_vault', to: 'n_transform'},
        {id: 'e3', from: 'n_transform', to: 'n_gate'},
        {id: 'e4', from: 'n_gate', to: 'n_sink'},
      ],
      updatedAt: now,
    },
    {
      id: 'flow-research-claim-guard',
      name: 'Research & Claim Audit Chain',
      description:
        'Enriches a claim with Vault context, synthesizes an AI position, fact-checks live sources, and pins verified notes.',
      triggerInput: 'PostgreSQL 17 introduced native JSON_TABLE support for SQL queries.',
      scheduleMinutes: 0,
      nodes: [
        {
          id: 'n_tr',
          type: 'trigger',
          label: 'Claim Trigger',
          x: 24,
          y: 120,
          config: {},
        },
        {
          id: 'n_rag',
          type: 'vault-rag',
          label: 'Related Context',
          x: 272,
          y: 44,
          config: {queryTemplate: '{{input}}', topK: 3},
        },
        {
          id: 'n_audit',
          type: 'research-audit',
          label: 'Live Claim Audit',
          x: 272,
          y: 204,
          config: {claimTemplate: '{{input}}', language: 'English'},
        },
        {
          id: 'n_ai',
          type: 'ai-agent',
          label: 'Executive Analyst',
          x: 520,
          y: 120,
          config: {
            slotId: 'gemini-default',
            thinkingLevel: 'HIGH',
            enableSearch: false,
            promptTemplate:
              'Synthesize this verified audit and vault context into 4 actionable bullet points:\n\n{{prev}}',
          },
        },
        {
          id: 'n_note',
          type: 'output-sink',
          label: 'Pin to Scratchpad',
          x: 520,
          y: 276,
          config: {sinkTarget: 'scratchpad', sinkTitleTemplate: 'Audit: {{input}}'},
        },
      ],
      edges: [
        {id: 'ec1', from: 'n_tr', to: 'n_rag'},
        {id: 'ec2', from: 'n_tr', to: 'n_audit'},
        {id: 'ec3', from: 'n_rag', to: 'n_ai'},
        {id: 'ec4', from: 'n_audit', to: 'n_ai'},
        {id: 'ec5', from: 'n_ai', to: 'n_note'},
      ],
      updatedAt: now,
    },
    {
      id: 'flow-forge-spec-handoff',
      name: 'Architect Spec to Web Forge',
      description:
        'Generates a clean technical landing-page specification with AI and delivers it straight into Web Forge as a new draft project.',
      triggerInput: 'Minimalist Swiss architecture firm portfolio with project archive and inquiry desk',
      scheduleMinutes: 0,
      nodes: [
        {
          id: 'nf_1',
          type: 'trigger',
          label: 'Site Brief Trigger',
          x: 24,
          y: 120,
          config: {},
        },
        {
          id: 'nf_2',
          type: 'ai-agent',
          label: 'Design Architect',
          x: 272,
          y: 120,
          config: {
            slotId: 'gemini-default',
            thinkingLevel: 'HIGH',
            promptTemplate:
              'Write a concise visual and functional website specification for Web Forge based on: {{input}}',
          },
        },
        {
          id: 'nf_3',
          type: 'output-sink',
          label: 'Send to Web Forge',
          x: 520,
          y: 120,
          config: {sinkTarget: 'forge', sinkTitleTemplate: 'Spec · {{input}}'},
        },
      ],
      edges: [
        {id: 'ef1', from: 'nf_1', to: 'nf_2'},
        {id: 'ef2', from: 'nf_2', to: 'nf_3'},
      ],
      updatedAt: now,
    },
  ];
}

export function createBlankFlow(): WorkflowDefinition {
  const now = new Date().toISOString();
  const id = `flow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    name: 'Untitled Automation Flow',
    description: 'Custom multi-step workspace automation DAG.',
    triggerInput: 'Summarize project status and recent vault insights',
    scheduleMinutes: 0,
    nodes: [
      {
        id: 'node_trigger',
        type: 'trigger',
        label: 'Manual Trigger',
        x: 40,
        y: 140,
        config: {},
      },
      {
        id: 'node_vault',
        type: 'vault-rag',
        label: 'Search Vault',
        x: 320,
        y: 140,
        config: {queryTemplate: '{{input}}', topK: 4},
      },
      {
        id: 'node_sink',
        type: 'output-sink',
        label: 'Pin to Scratchpad',
        x: 600,
        y: 140,
        config: {sinkTarget: 'scratchpad', sinkTitleTemplate: 'Flow Result'},
      },
    ],
    edges: [
      {id: 'edge_1', from: 'node_trigger', to: 'node_vault'},
      {id: 'edge_2', from: 'node_vault', to: 'node_sink'},
    ],
    updatedAt: now,
  };
}

export function normalizeWorkflow(raw: unknown): WorkflowDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== 'string' || !f.id.trim()) return null;
  const nodes = Array.isArray(f.nodes)
    ? f.nodes
        .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
        .filter((n) => typeof n.id === 'string' && VALID_NODE_TYPES.has(n.type as FlowNodeType))
        .map((n, idx) => ({
          id: String(n.id),
          type: n.type as FlowNodeType,
          label: typeof n.label === 'string' && n.label.trim() ? n.label : `Node ${idx + 1}`,
          x: typeof n.x === 'number' && Number.isFinite(n.x) ? n.x : 40 + idx * 240,
          y: typeof n.y === 'number' && Number.isFinite(n.y) ? n.y : 120,
          config:
            n.config && typeof n.config === 'object'
              ? (n.config as WorkflowDefinition['nodes'][number]['config'])
              : {},
        }))
    : [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = Array.isArray(f.edges)
    ? f.edges
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .filter(
          (e) =>
            typeof e.id === 'string' &&
            typeof e.from === 'string' &&
            typeof e.to === 'string' &&
            nodeIds.has(e.from) &&
            nodeIds.has(e.to) &&
            e.from !== e.to,
        )
        .map((e) => ({
          id: String(e.id),
          from: String(e.from),
          to: String(e.to),
        }))
    : [];

  return {
    id: f.id,
    name: typeof f.name === 'string' && f.name.trim() ? f.name : 'Untitled Flow',
    description: typeof f.description === 'string' ? f.description : '',
    triggerInput: typeof f.triggerInput === 'string' ? f.triggerInput : '',
    scheduleMinutes:
      typeof f.scheduleMinutes === 'number' && f.scheduleMinutes >= 0
        ? Math.min(60, f.scheduleMinutes)
        : 0,
    nodes,
    edges,
    updatedAt:
      typeof f.updatedAt === 'string' && f.updatedAt ? f.updatedAt : new Date().toISOString(),
  };
}

export function loadFlows(): WorkflowDefinition[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createStarterFlows();
  }
  try {
    const raw = window.localStorage.getItem(FLOWS_KEY);
    if (!raw) return createStarterFlows();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return createStarterFlows();
    const cleaned = parsed.map(normalizeWorkflow).filter((f): f is WorkflowDefinition => f !== null);
    return cleaned.length > 0 ? cleaned : createStarterFlows();
  } catch {
    return createStarterFlows();
  }
}

export function saveFlows(flows: WorkflowDefinition[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FLOWS_KEY, JSON.stringify(flows.slice(0, 25)));
  } catch {
    // Ignore storage quota overflow cleanly
  }
}

export function loadFlowRuns(): FlowRunRecord[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(FLOW_RUNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FlowRunRecord[]).slice(0, 30) : [];
  } catch {
    return [];
  }
}

export function saveFlowRuns(runs: FlowRunRecord[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FLOW_RUNS_KEY, JSON.stringify(runs.slice(0, 30)));
  } catch {
    // Ignore quota errors
  }
}
