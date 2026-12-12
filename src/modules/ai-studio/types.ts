export interface AiModelInfo {
  id: string;
  label: string;
  description: string;
  supportsThinking: boolean;
  supportsSearch: boolean;
  supportsImages: boolean;
  requiresPaidKey?: boolean;
}

export interface AiProviderSlot {
  slotId: string;
  label: string;
  provider: 'gemini' | 'anthropic' | 'openai-compatible';
  providerName: string;
  envVar: string;
  isDefault: boolean;
  configured: boolean;
  verified: boolean;
  statusMessage: string;
  models: AiModelInfo[];
}

export interface ModelTarget {
  slotId: string;
  model: string;
  label?: string;
}

export interface SpecialistAssignment extends ModelTarget {
  id: string;
  role: string;
  providerName?: string;
  enabled: boolean;
}

export type ExecutionMode = 'swarm' | 'king' | 'council' | 'debate' | 'single';

export type DebateParticipationType = 'active' | 'targeted' | 'watchdog' | 'judge';

export interface DebateSeatConfig extends ModelTarget {
  seatId: string;
  roleName: string;
  participation: DebateParticipationType;
  voicePersona: string;
  enabled: boolean;
}

export interface DebateConfig {
  seats: DebateSeatConfig[];
  hardGlobalRules: string;
  autoPerfectionEnabled: boolean;
  liveWatchdogEnabled: boolean;
  voiceReadoutEnabled: boolean;
}

export interface EnsembleConfig {
  kingTarget: ModelTarget;
  fallbackTargets: ModelTarget[];
  specialists: SpecialistAssignment[];
  councilTargets: ModelTarget[];
  synthesizeCouncilWithKing: boolean;
  debateConfig: DebateConfig;
}

export interface ChatAttachment {
  name: string;
  kind: 'image' | 'text';
  mimeType: string;
  data: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface FailoverEvent {
  fromLabel: string;
  toLabel: string;
  reason: string;
}

export interface SpecialistTraceItem {
  slotId: string;
  model: string;
  role: string;
  providerName: string;
  status: 'running' | 'done' | 'error';
  output?: string;
}

export interface CouncilResultItem {
  slotId: string;
  model: string;
  label: string;
  text: string;
  sources: GroundingSource[];
  ok: boolean;
}

export interface DebateTurnItem {
  seatId: string;
  roleName: string;
  participation: DebateParticipationType;
  voicePersona: string;
  slotId: string;
  model: string;
  round: number;
  phase: 'opening' | 'critique' | 'watchdog' | 'refinement';
  output: string;
  sources: GroundingSource[];
  ok: boolean;
}

export interface AiMemoryItem {
  id: string;
  fact: string;
  category: string;
  sourceChatId?: string | null;
  sourceChatTitle?: string | null;
  importance: number;
  pinned: boolean;
  updatedAt: string;
}

export interface RecalledMemoryRef {
  id: string;
  fact: string;
  category: string;
}

export interface ExecutionMetrics {
  ttftMs: number;
  totalMs: number;
  thinkingUsed: string;
  modelUsed: string;
}

export interface SwarmTaskTrace {
  taskId: string;
  title: string;
  focus: 'speed' | 'research' | 'reasoning' | 'audit' | 'coding';
  slotId: string;
  model: string;
  providerName: string;
  status: 'running' | 'done' | 'error';
  output?: string;
  durationMs?: number;
}

export interface SwarmCritiqueTrace {
  criticSlotId: string;
  criticModel: string;
  criticLabel: string;
  status: 'running' | 'done' | 'error';
  critique?: string;
  durationMs?: number;
}

export interface SwarmConsensusSummary {
  agreementScore: number;
  agreedPoints: string[];
  contestedPoints: string[];
}

export type OsToolName =
  | 'web_fetch_url'
  | 'search_memory'
  | 'search_knowledge'
  | 'run_sandbox_js'
  | 'save_memory'
  | 'save_note'
  | 'dispatch_os_task';

export interface OsToolDefinition {
  name: OsToolName;
  label: string;
  description: string;
  category: 'research' | 'knowledge' | 'compute' | 'action';
  placeholder: string;
}

export interface SwarmToolTrace {
  callId: string;
  tool: OsToolName;
  label: string;
  input: string;
  status: 'running' | 'done' | 'error';
  summary?: string;
  output?: string;
  durationMs?: number;
}

export type BlackboardEntryKind =
  | 'fact'
  | 'finding'
  | 'artifact'
  | 'risk'
  | 'tool_result'
  | 'decision';

export interface BlackboardEntry {
  id: string;
  missionId: string;
  kind: BlackboardEntryKind;
  author: string;
  title: string;
  content: string;
  toolName?: string;
  createdAt: string;
}

export interface BlackboardSnapshot {
  missionId: string;
  sessionId?: string;
  goal: string;
  createdAt: string;
  updatedAt: string;
  entries: BlackboardEntry[];
  counts: {
    facts: number;
    findings: number;
    artifacts: number;
    risks: number;
    toolResults: number;
    decisions: number;
    total: number;
  };
}

export interface KeyPoolSlotStatus {
  slotId: string;
  label: string;
  providerName: string;
  primaryRole: 'speed' | 'reasoning' | 'search' | 'general';
  capabilities: Array<'speed' | 'reasoning' | 'search' | 'general'>;
  status: 'healthy' | 'cooldown' | 'degraded';
  cooldownRemainingSec: number;
  cooldownReason: string | null;
  successCount: number;
  errorCount: number;
  avgLatencyMs: number | null;
}

export interface KeyPoolSnapshot {
  totalKeys: number;
  healthyKeys: number;
  cooldownKeys: number;
  degradedKeys: number;
  totalCalls: number;
  avgLatencyMs: number | null;
  slots: KeyPoolSlotStatus[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  mode?: ExecutionMode;
  modelLabel?: string;
  attachment?: ChatAttachment;
  sources?: GroundingSource[];
  thinkingText?: string;
  recalledMemories?: RecalledMemoryRef[];
  metrics?: ExecutionMetrics;
  kingPhase?: string;
  kingStatusMessage?: string;
  failovers?: FailoverEvent[];
  specialistTraces?: SpecialistTraceItem[];
  councilResults?: CouncilResultItem[];
  debatePhase?: string;
  debateStatusMessage?: string;
  debateTurns?: DebateTurnItem[];
  swarmPhase?: string;
  swarmStatusMessage?: string;
  swarmTasks?: SwarmTaskTrace[];
  swarmCritiques?: SwarmCritiqueTrace[];
  swarmTools?: SwarmToolTrace[];
  swarmConsensus?: SwarmConsensusSummary;
  blackboard?: BlackboardSnapshot;
  isError?: boolean;
}

export type ThinkingPreset = 'AUTO' | 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface ChatSession {
  id: string;
  title: string;
  mode: ExecutionMode;
  slotId: string;
  model: string;
  systemInstruction: string;
  thinkingLevel: ThinkingPreset;
  enableSearch: boolean;
  useMemory: boolean;
  verifyAccuracy: boolean;
  speedRace?: boolean;
  enableTools?: boolean;
  messages: ChatMessage[];
  updatedAt: string;
}

export type MissionCadence = 'manual' | '15m' | '1h' | '6h' | '24h';
export type MissionStatus = 'idle' | 'running' | 'completed' | 'error';

export interface AutonomousMissionRecord {
  id: string;
  title: string;
  goal: string;
  cadence: MissionCadence;
  enabled: boolean;
  enableTools: boolean;
  fastRace: boolean;
  saveToScratchpad: boolean;
  status: MissionStatus;
  runCount: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  lastBlackboardId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MissionRunReport {
  id: string;
  missionId: string;
  missionTitle: string;
  status: 'completed' | 'error';
  engineMode: 'together-swarm' | 'os-tools-standby';
  summary: string;
  briefingMarkdown: string;
  blackboardMissionId: string | null;
  agreementScore?: number;
  toolsCount: number;
  workersCount: number;
  durationMs: number;
  unread: boolean;
  createdAt: string;
  sideEffectNote?: {id: string; title: string; content: string};
}
