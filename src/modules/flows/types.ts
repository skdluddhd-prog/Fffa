export type FlowNodeType =
  | 'trigger'
  | 'vault-rag'
  | 'ai-agent'
  | 'research-audit'
  | 'condition'
  | 'transform'
  | 'webhook'
  | 'output-sink';

export interface FlowNodeConfig {
  triggerInput?: string;
  scheduleIntervalMinutes?: number;
  queryTemplate?: string;
  topK?: number;
  slotId?: string;
  model?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  systemInstruction?: string;
  promptTemplate?: string;
  claimTemplate?: string;
  language?: string;
  conditionOp?:
    | 'contains'
    | 'not-contains'
    | 'min-length'
    | 'is-json'
    | 'regex-match'
    | 'verdict-verified';
  conditionValue?: string;
  transformMode?: 'template' | 'markdown-brief' | 'extract-json-key' | 'bullet-lines';
  transformTemplate?: string;
  webhookUrl?: string;
  webhookMethod?: 'POST' | 'PUT';
  webhookBodyTemplate?: string;
  sinkTarget?: 'vault' | 'scratchpad' | 'forge' | 'download';
  sinkTitleTemplate?: string;
}

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  label: string;
  x: number;
  y: number;
  config: FlowNodeConfig;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  triggerInput: string;
  scheduleMinutes: number;
  nodes: FlowNode[];
  edges: FlowEdge[];
  updatedAt: string;
}

export type NodeRunStatus = 'idle' | 'running' | 'completed' | 'failed' | 'skipped';

export interface NodeRuntimeState {
  status: NodeRunStatus;
  output: string;
  durationMs?: number;
  error?: string;
  passedBranch?: boolean;
}

export interface FlowRunRecord {
  id: string;
  flowId: string;
  flowName: string;
  startedAt: string;
  totalDurationMs: number;
  completedCount: number;
  nodeCount: number;
  finalOutput: string;
  error?: string;
}

export interface FlowSnapshotSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  mode: string;
}
