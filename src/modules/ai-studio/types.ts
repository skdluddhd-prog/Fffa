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

export type ExecutionMode = 'single' | 'king' | 'council' | 'debate';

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
  messages: ChatMessage[];
  updatedAt: string;
}
