import crypto from 'crypto';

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

interface InternalBoard {
  missionId: string;
  sessionId?: string;
  goal: string;
  createdAt: string;
  updatedAt: string;
  entries: BlackboardEntry[];
}

const MAX_BOARDS = 20;
const MAX_ENTRIES_PER_BOARD = 40;
const boards = new Map<string, InternalBoard>();

function pruneBoardsIfNeeded() {
  if (boards.size <= MAX_BOARDS) return;
  const sorted = Array.from(boards.values()).sort((a, b) =>
    a.updatedAt.localeCompare(b.updatedAt),
  );
  const toDelete = sorted.length - MAX_BOARDS;
  for (let i = 0; i < toDelete; i++) {
    boards.delete(sorted[i].missionId);
  }
}

export function clearBlackboardsForTests(): void {
  boards.clear();
}

export function createOrGetBlackboard(params: {
  missionId?: string;
  goal: string;
  sessionId?: string;
}): BlackboardSnapshot {
  const missionId =
    params.missionId?.trim() || `bb-${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  let existing = boards.get(missionId);
  if (!existing) {
    existing = {
      missionId,
      sessionId: params.sessionId?.trim() || undefined,
      goal: params.goal.trim().slice(0, 500) || 'Active Workspace Mission',
      createdAt: now,
      updatedAt: now,
      entries: [],
    };
    boards.set(missionId, existing);
    pruneBoardsIfNeeded();
  } else if (params.goal.trim()) {
    existing.goal = params.goal.trim().slice(0, 500);
    existing.updatedAt = now;
  }

  return toSnapshot(existing);
}

export function postBlackboardEntry(
  missionId: string,
  input: {
    kind: BlackboardEntryKind;
    author: string;
    title: string;
    content: string;
    toolName?: string;
  },
): BlackboardEntry | null {
  const board = boards.get(missionId);
  if (!board) return null;

  const cleanTitle = input.title.trim().slice(0, 140) || 'Entry';
  const cleanContent = input.content.trim().slice(0, 4000);
  if (!cleanContent) return null;

  const entry: BlackboardEntry = {
    id: `bbe-${crypto.randomBytes(5).toString('hex')}`,
    missionId,
    kind: input.kind,
    author: input.author.trim().slice(0, 90) || 'Swarm Worker',
    title: cleanTitle,
    content: cleanContent,
    toolName: input.toolName?.trim().slice(0, 60) || undefined,
    createdAt: new Date().toISOString(),
  };

  board.entries.push(entry);
  if (board.entries.length > MAX_ENTRIES_PER_BOARD) {
    board.entries = board.entries.slice(-MAX_ENTRIES_PER_BOARD);
  }
  board.updatedAt = entry.createdAt;
  return entry;
}

function toSnapshot(board: InternalBoard): BlackboardSnapshot {
  let facts = 0;
  let findings = 0;
  let artifacts = 0;
  let risks = 0;
  let toolResults = 0;
  let decisions = 0;

  for (const e of board.entries) {
    if (e.kind === 'fact') facts++;
    else if (e.kind === 'finding') findings++;
    else if (e.kind === 'artifact') artifacts++;
    else if (e.kind === 'risk') risks++;
    else if (e.kind === 'tool_result') toolResults++;
    else if (e.kind === 'decision') decisions++;
  }

  return {
    missionId: board.missionId,
    sessionId: board.sessionId,
    goal: board.goal,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    entries: [...board.entries],
    counts: {
      facts,
      findings,
      artifacts,
      risks,
      toolResults,
      decisions,
      total: board.entries.length,
    },
  };
}

export function getBlackboardSnapshot(missionId: string): BlackboardSnapshot | null {
  const board = boards.get(missionId);
  return board ? toSnapshot(board) : null;
}

export function listBlackboards(sessionId?: string): BlackboardSnapshot[] {
  const list = Array.from(boards.values())
    .filter((b) => !sessionId || b.sessionId === sessionId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 15);
  return list.map(toSnapshot);
}

export function clearBlackboards(missionId?: string): {cleared: number} {
  if (missionId) {
    const deleted = boards.delete(missionId);
    return {cleared: deleted ? 1 : 0};
  }
  const count = boards.size;
  boards.clear();
  return {cleared: count};
}

export function buildBlackboardPromptContext(
  missionId: string,
  maxChars = 4200,
): string {
  const board = boards.get(missionId);
  if (!board || board.entries.length === 0) return '';

  const lines: string[] = [
    `[SHARED SWARM BLACKBOARD · Mission ${board.missionId}]`,
    `Shared state posted by OS tools and fellow AI workers (build directly upon these verified entries):`,
  ];

  let totalLen = lines.join('\n').length;
  for (const entry of board.entries) {
    const snippet = entry.content.slice(0, 900);
    const block = `- [${entry.kind.toUpperCase()}] (${entry.author}${
      entry.toolName ? ` · tool:${entry.toolName}` : ''
    }) ${entry.title}: ${snippet}`;
    if (totalLen + block.length + 2 > maxChars) break;
    lines.push(block);
    totalLen += block.length + 1;
  }

  return lines.join('\n');
}
