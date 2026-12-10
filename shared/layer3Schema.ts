import type {ModelTarget} from '../server/aiExecutor.ts';

export type AstTargetScope = 'local-self' | 'github-repo';
export type AstChangeAction = 'modify' | 'create' | 'delete';
export type AstRunStatus =
  | 'planned'
  | 'applied'
  | 'verified'
  | 'pr_opened'
  | 'rolled_back'
  | 'failed';

export interface AstSymbolSummary {
  symbols: string[];
  imports: string[];
  syntaxErrors: string[];
  linesAdded: number;
  linesRemoved: number;
}

export interface AstFilePatch {
  path: string;
  action: AstChangeAction;
  rationale: string;
  beforeHash: string;
  afterHash: string;
  originalContent: string;
  modifiedContent: string;
  unifiedDiff: string;
  astSummary: AstSymbolSummary;
}

export interface AstSnapshotFile {
  path: string;
  existed: boolean;
  sha256: string;
  content: string;
}

export interface AstVerificationResult {
  astPassed: boolean;
  typecheckPassed: boolean;
  buildPassed: boolean;
  durationMs: number;
  log: string;
}

export interface AstGithubResult {
  branch: string | null;
  baseBranch: string | null;
  prNumber: number | null;
  prUrl: string | null;
  commitSha: string | null;
  repoFullName: string | null;
}

export interface AstPipelineRunDTO {
  id: string;
  prompt: string;
  targetScope: AstTargetScope;
  targetLabel: string;
  siteId: string | null;
  status: AstRunStatus;
  mode: 'ai' | 'ast-architect';
  usedTarget: ModelTarget | null;
  planSummary: string;
  diffs: AstFilePatch[];
  snapshots: AstSnapshotFile[];
  verification: AstVerificationResult;
  playwrightSpec: string;
  github: AstGithubResult;
  fallbackNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceFileEntry {
  path: string;
  bytes: number;
  kind: 'client' | 'server' | 'shared' | 'config';
  symbols: string[];
}

export function sanitizeTargetScope(val: unknown): AstTargetScope {
  return val === 'github-repo' ? 'github-repo' : 'local-self';
}

export function normalizePosixRelPath(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/')
    .trim();
}
