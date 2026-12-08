import type {GroundingSource} from '@/src/modules/ai-studio/types';

export interface ResearchAnglePlan {
  id: string;
  focusTitle: string;
  searchQuery: string;
  objective: string;
  verificationCriteria: string;
}

export interface ResearchPlan {
  missionTitle: string;
  hypothesis: string;
  angles: ResearchAnglePlan[];
}

export interface AgentFinding {
  angleId: string;
  focusTitle: string;
  searchQuery: string;
  findings: string;
  sources: GroundingSource[];
  usedModelLabel?: string;
  ok: boolean;
}

export interface ClaimLedgerItem {
  id: string;
  claim: string;
  verdict: 'verified' | 'contested' | 'needs-evidence';
  confidenceLabel: string;
  rationale: string;
  sourceTitles: string[];
}

export interface FactCheckAudit {
  claims: ClaimLedgerItem[];
  contradictions: string[];
  blindSpots: string[];
}

export interface ResearchMission {
  id: string;
  title: string;
  topic: string;
  depth: 'standard' | 'deep';
  language: string;
  includeVaultContext: boolean;
  plan: ResearchPlan | null;
  agentFindings: AgentFinding[];
  factCheck: FactCheckAudit | null;
  dossierMarkdown: string;
  sources: GroundingSource[];
  updatedAt: string;
}

export interface ResearchSnapshotSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  mode: string;
}
