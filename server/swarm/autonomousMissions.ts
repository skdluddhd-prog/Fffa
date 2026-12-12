import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {collectConfiguredSlots, formatProviderError} from '../aiProviders.ts';
import {
  createOrGetBlackboard,
  getBlackboardSnapshot,
  postBlackboardEntry,
} from './blackboard.ts';
import {
  OS_TOOL_CATALOG,
  detectDeterministicToolRequests,
  executeOsTool,
  type WorkspaceToolContext,
} from './osTools.ts';
import {executeTogetherSwarm} from './swarmExecutor.ts';
import type {BlackboardSnapshot} from './blackboard.ts';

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

interface PersistedMissionState {
  missions: AutonomousMissionRecord[];
  reports: MissionRunReport[];
}

const STORE_PATH = path.resolve(process.cwd(), 'data', 'kestrel-autonomous-missions.json');
const MAX_MISSIONS = 32;
const MAX_REPORTS = 40;
const SCHEDULER_INTERVAL_MS = 30_000;

const CADENCE_MS_MAP: Record<Exclude<MissionCadence, 'manual'>, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
};

let hydrated = false;
let persistenceDisabled = false;
let schedulerStarted = false;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let tickInFlight = false;
let missions: AutonomousMissionRecord[] = [];
let reports: MissionRunReport[] = [];
const activeMissionRuns = new Set<string>();

export function sanitizeMissionCadence(raw: unknown): MissionCadence {
  if (raw === '15m' || raw === '1h' || raw === '6h' || raw === '24h' || raw === 'manual') {
    return raw;
  }
  return '1h';
}

export function computeNextRunAt(cadence: MissionCadence, fromMs = Date.now()): string | null {
  if (cadence === 'manual') return null;
  const delta = CADENCE_MS_MAP[cadence];
  return new Date(fromMs + delta).toISOString();
}

export function isMissionDue(mission: AutonomousMissionRecord, nowMs = Date.now()): boolean {
  if (!mission.enabled) return false;
  if (mission.cadence === 'manual') return false;
  if (mission.status === 'running') return false;
  if (!mission.nextRunAt) return true;
  const dueMs = Date.parse(mission.nextRunAt);
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= nowMs;
}

export function sanitizeMissionCreate(raw: unknown):
  | {
      ok: true;
      value: {
        title: string;
        goal: string;
        cadence: MissionCadence;
        enabled: boolean;
        enableTools: boolean;
        fastRace: boolean;
        saveToScratchpad: boolean;
      };
    }
  | {ok: false; error: string} {
  if (!raw || typeof raw !== 'object') {
    return {ok: false, error: 'Request body must be a JSON object.'};
  }
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : '';
  const goal = typeof obj.goal === 'string' ? obj.goal.trim().slice(0, 2000) : '';
  if (title.length < 3) {
    return {ok: false, error: 'Mission title must be at least 3 characters.'};
  }
  if (goal.length < 6) {
    return {ok: false, error: 'Mission goal instructions must be at least 6 characters.'};
  }
  const cadence = sanitizeMissionCadence(obj.cadence);
  const enabled = cadence !== 'manual' && Boolean(obj.enabled);
  const enableTools = obj.enableTools !== false;
  const fastRace = Boolean(obj.fastRace);
  const saveToScratchpad = Boolean(obj.saveToScratchpad);

  return {
    ok: true,
    value: {
      title,
      goal,
      cadence,
      enabled,
      enableTools,
      fastRace,
      saveToScratchpad,
    },
  };
}

function summarizeBriefingMarkdown(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 180) return plain || 'Briefing recorded.';
  return `${plain.slice(0, 177)}...`;
}

function createStarterMissions(): AutonomousMissionRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'mission-workspace-digest',
      title: 'Workspace Knowledge & Notes Digest',
      goal: 'Search workspace Scratchpad notes, Second Brain documents, and Cross-Chat Memory for active architecture priorities and summarize next action items.',
      cadence: '1h',
      enabled: false,
      enableTools: true,
      fastRace: false,
      saveToScratchpad: true,
      status: 'idle',
      runCount: 0,
      lastRunAt: null,
      nextRunAt: null,
      lastError: null,
      lastBlackboardId: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'mission-security-audit',
      title: 'Multi-AI Security & Cost Audit',
      goal: 'Split across pooled AIs to audit API failover resilience, memory storage limits, and operational edge cases across the workspace.',
      cadence: '24h',
      enabled: false,
      enableTools: true,
      fastRace: false,
      saveToScratchpad: false,
      status: 'idle',
      runCount: 0,
      lastRunAt: null,
      nextRunAt: null,
      lastError: null,
      lastBlackboardId: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function persistState(): void {
  if (persistenceDisabled) return;
  try {
    const dir = path.dirname(STORE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true});
    }
    const payload: PersistedMissionState = {
      missions: missions.slice(0, MAX_MISSIONS),
      reports: reports.slice(0, MAX_REPORTS),
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(payload, null, 2), 'utf-8');
  } catch {
    // Non-fatal in ephemeral or read-only sandboxes
  }
}

export function hydrateAutonomousMissions(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedMissionState>;
      if (Array.isArray(parsed.missions)) {
        missions = parsed.missions.slice(0, MAX_MISSIONS).map((m) => ({
          ...m,
          status: m.status === 'running' ? 'idle' : m.status,
        }));
      }
      if (Array.isArray(parsed.reports)) {
        reports = parsed.reports.slice(0, MAX_REPORTS);
      }
    }
  } catch {
    missions = [];
    reports = [];
  }

  if (missions.length === 0) {
    missions = createStarterMissions();
    persistState();
  }
}

export function clearMissionsForTests(): void {
  hydrated = true;
  persistenceDisabled = true;
  missions = [];
  reports = [];
  activeMissionRuns.clear();
}

export function getAutonomousMissionsSnapshot(): {
  missions: AutonomousMissionRecord[];
  reports: MissionRunReport[];
  unreadCount: number;
  schedulerActive: boolean;
  activePoolKeys: number;
} {
  hydrateAutonomousMissions();
  const activePoolKeys = collectConfiguredSlots().filter((s) => s.apiKey.trim().length > 0).length;
  return {
    missions: [...missions],
    reports: [...reports],
    unreadCount: reports.filter((r) => r.unread).length,
    schedulerActive: schedulerStarted,
    activePoolKeys,
  };
}

export function createAutonomousMission(input: {
  title: string;
  goal: string;
  cadence: MissionCadence;
  enabled: boolean;
  enableTools: boolean;
  fastRace: boolean;
  saveToScratchpad: boolean;
}): AutonomousMissionRecord {
  hydrateAutonomousMissions();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const effectiveEnabled = input.cadence !== 'manual' && input.enabled;
  const created: AutonomousMissionRecord = {
    id: `mission-${crypto.randomBytes(5).toString('hex')}`,
    title: input.title.trim().slice(0, 120),
    goal: input.goal.trim().slice(0, 2000),
    cadence: input.cadence,
    enabled: effectiveEnabled,
    enableTools: input.enableTools,
    fastRace: input.fastRace,
    saveToScratchpad: input.saveToScratchpad,
    status: 'idle',
    runCount: 0,
    lastRunAt: null,
    nextRunAt: effectiveEnabled ? computeNextRunAt(input.cadence, nowMs) : null,
    lastError: null,
    lastBlackboardId: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  missions = [created, ...missions].slice(0, MAX_MISSIONS);
  persistState();
  return created;
}

export function updateAutonomousMission(
  id: string,
  patch: Partial<{
    title: string;
    goal: string;
    cadence: MissionCadence;
    enabled: boolean;
    enableTools: boolean;
    fastRace: boolean;
    saveToScratchpad: boolean;
  }>,
): AutonomousMissionRecord | null {
  hydrateAutonomousMissions();
  const idx = missions.findIndex((m) => m.id === id);
  if (idx < 0) return null;

  const existing = missions[idx];
  const nextTitle =
    typeof patch.title === 'string' && patch.title.trim().length >= 3
      ? patch.title.trim().slice(0, 120)
      : existing.title;
  const nextGoal =
    typeof patch.goal === 'string' && patch.goal.trim().length >= 6
      ? patch.goal.trim().slice(0, 2000)
      : existing.goal;
  const nextCadence = patch.cadence ? sanitizeMissionCadence(patch.cadence) : existing.cadence;
  const rawEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled;
  const nextEnabled = nextCadence !== 'manual' && rawEnabled;

  let nextRunAt = existing.nextRunAt;
  if (!nextEnabled) {
    nextRunAt = null;
  } else if (!existing.enabled || existing.cadence !== nextCadence || !nextRunAt) {
    nextRunAt = computeNextRunAt(nextCadence, Date.now());
  }

  const updated: AutonomousMissionRecord = {
    ...existing,
    title: nextTitle,
    goal: nextGoal,
    cadence: nextCadence,
    enabled: nextEnabled,
    enableTools:
      typeof patch.enableTools === 'boolean' ? patch.enableTools : existing.enableTools,
    fastRace: typeof patch.fastRace === 'boolean' ? patch.fastRace : existing.fastRace,
    saveToScratchpad:
      typeof patch.saveToScratchpad === 'boolean'
        ? patch.saveToScratchpad
        : existing.saveToScratchpad,
    nextRunAt,
    updatedAt: new Date().toISOString(),
  };

  missions[idx] = updated;
  persistState();
  return updated;
}

export function deleteAutonomousMission(id: string): boolean {
  hydrateAutonomousMissions();
  const before = missions.length;
  missions = missions.filter((m) => m.id !== id);
  if (missions.length === before) return false;
  reports = reports.filter((r) => r.missionId !== id);
  persistState();
  return true;
}

export function markMissionReportsRead(reportId?: string): {markedCount: number} {
  hydrateAutonomousMissions();
  let markedCount = 0;
  reports = reports.map((r) => {
    if (reportId && r.id !== reportId) return r;
    if (!r.unread) return r;
    markedCount += 1;
    return {...r, unread: false};
  });
  if (markedCount > 0) {
    persistState();
  }
  return {markedCount};
}

export async function runAutonomousMissionNow(params: {
  missionId: string;
  workspaceContext?: WorkspaceToolContext;
}): Promise<{
  mission: AutonomousMissionRecord;
  report: MissionRunReport;
  blackboard: BlackboardSnapshot | null;
}> {
  hydrateAutonomousMissions();
  const idx = missions.findIndex((m) => m.id === params.missionId);
  if (idx < 0) {
    throw new Error('Autonomous mission not found.');
  }
  if (activeMissionRuns.has(params.missionId)) {
    throw new Error('This mission is already running.');
  }

  activeMissionRuns.add(params.missionId);
  const startedAt = Date.now();
  const missionSnapshot = {...missions[idx]};
  missions[idx] = {
    ...missionSnapshot,
    status: 'running',
    lastError: null,
    updatedAt: new Date(startedAt).toISOString(),
  };

  let blackboardMissionId: string | null = null;
  let agreementScore: number | undefined;
  let toolsCount = 0;
  let workersCount = 0;
  let capturedNote: {id: string; title: string; content: string} | undefined;
  let engineMode: MissionRunReport['engineMode'] = 'os-tools-standby';
  let briefingMarkdown = '';

  try {
    const activeSlots = collectConfiguredSlots().filter((s) => s.apiKey.trim().length > 0);

    if (activeSlots.length > 0) {
      engineMode = 'together-swarm';
      const seenWorkers = new Set<string>();
      const out = await executeTogetherSwarm({
        messages: [
          {
            role: 'user',
            text: `[Autonomous Scheduled Wakeup: ${missionSnapshot.title}]\n\n${missionSnapshot.goal}`,
          },
        ],
        fastRace: missionSnapshot.fastRace,
        enableTools: missionSnapshot.enableTools,
        workspaceContext: params.workspaceContext,
        emit: (event) => {
          const evType = typeof event.type === 'string' ? event.type : '';
          if (evType === 'blackboard_update' && event.blackboard && typeof event.blackboard === 'object') {
            const bb = event.blackboard as BlackboardSnapshot;
            if (bb.missionId) blackboardMissionId = bb.missionId;
          } else if (evType === 'swarm_worker_done' && typeof event.slotId === 'string') {
            seenWorkers.add(event.slotId);
          } else if (evType === 'swarm_tool_done') {
            toolsCount += 1;
          } else if (evType === 'swarm_consensus' && typeof event.agreementScore === 'number') {
            agreementScore = event.agreementScore;
          } else if (evType === 'os_note_saved' && event.note && typeof event.note === 'object') {
            const note = event.note as {id?: string; title?: string; content?: string};
            if (note.id && note.title && note.content) {
              capturedNote = {id: note.id, title: note.title, content: note.content};
            }
          }
        },
      });
      workersCount = seenWorkers.size;
      briefingMarkdown = out.finalText.trim() || 'Swarm wakeup completed.';
    } else {
      // Honest deterministic OS-Tools & Shared Blackboard pass when 0 external AI API keys exist
      const bbId = `bb-auto-${crypto.randomBytes(4).toString('hex')}`;
      blackboardMissionId = bbId;
      createOrGetBlackboard({
        missionId: bbId,
        goal: `${missionSnapshot.title}: ${missionSnapshot.goal}`,
        sessionId: params.workspaceContext?.sessionId,
      });

      const toolOutputs: string[] = [];
      if (missionSnapshot.enableTools) {
        const requests = detectDeterministicToolRequests(
          missionSnapshot.goal,
          params.workspaceContext,
        );
        const finalRequests =
          requests.length > 0
            ? requests.slice(0, 3)
            : [
                {
                  tool: 'search_knowledge' as const,
                  input: missionSnapshot.goal,
                  title: 'Search Workspace Knowledge',
                },
                {
                  tool: 'search_memory' as const,
                  input: missionSnapshot.goal,
                  title: 'Recall Cross-Chat Memory',
                },
              ];

        for (const req of finalRequests) {
          const def = OS_TOOL_CATALOG.find((d) => d.name === req.tool);
          const res = await executeOsTool({
            tool: req.tool,
            input: req.input,
            missionId: bbId,
            workspaceContext: params.workspaceContext,
          });
          toolsCount += 1;
          if (res.sideEffectNote && !capturedNote) {
            capturedNote = res.sideEffectNote;
          }
          toolOutputs.push(
            `### ${def?.label || req.tool} (${res.summary})\n${res.output.slice(0, 1000)}`,
          );
        }
      }

      briefingMarkdown = [
        `## ${missionSnapshot.title}`,
        `**Goal:** ${missionSnapshot.goal}`,
        toolOutputs.length > 0
          ? toolOutputs.join('\n\n')
          : 'OS Tools were disabled for this mission run.',
        `---`,
        `*Workspace OS Tools pass completed with 0 external AI API keys active. Add any API key in **AI Key Vault** to automatically run multi-AI Together Swarm reasoning on future wakeups.*`,
      ].join('\n\n');

      postBlackboardEntry(bbId, {
        kind: 'decision',
        author: 'Autonomous Wakeup Scheduler',
        title: `Completed OS-Tools Briefing (${toolsCount} tool${toolsCount === 1 ? '' : 's'})`,
        content: briefingMarkdown.slice(0, 1400),
      });
    }

    if (missionSnapshot.saveToScratchpad && !capturedNote && briefingMarkdown.trim()) {
      capturedNote = {
        id: `note-mission-${Date.now()}`,
        title: `[Auto Brief] ${missionSnapshot.title}`.slice(0, 100),
        content: briefingMarkdown.slice(0, 3500),
      };
    }

    const finishedMs = Date.now();
    const durationMs = Math.max(1, finishedMs - startedAt);
    const updatedIdx = missions.findIndex((m) => m.id === params.missionId);
    const baseRecord = updatedIdx >= 0 ? missions[updatedIdx] : missionSnapshot;
    const finishedMission: AutonomousMissionRecord = {
      ...baseRecord,
      status: 'completed',
      runCount: baseRecord.runCount + 1,
      lastRunAt: new Date(finishedMs).toISOString(),
      nextRunAt: baseRecord.enabled
        ? computeNextRunAt(baseRecord.cadence, finishedMs)
        : null,
      lastError: null,
      lastBlackboardId: blackboardMissionId,
      updatedAt: new Date(finishedMs).toISOString(),
    };
    if (updatedIdx >= 0) {
      missions[updatedIdx] = finishedMission;
    }

    const report: MissionRunReport = {
      id: `rep-${crypto.randomBytes(5).toString('hex')}`,
      missionId: finishedMission.id,
      missionTitle: finishedMission.title,
      status: 'completed',
      engineMode,
      summary: summarizeBriefingMarkdown(briefingMarkdown),
      briefingMarkdown,
      blackboardMissionId,
      agreementScore,
      toolsCount,
      workersCount,
      durationMs,
      unread: true,
      createdAt: new Date(finishedMs).toISOString(),
      ...(capturedNote ? {sideEffectNote: capturedNote} : {}),
    };

    reports = [report, ...reports].slice(0, MAX_REPORTS);
    persistState();

    return {
      mission: finishedMission,
      report,
      blackboard: blackboardMissionId ? getBlackboardSnapshot(blackboardMissionId) : null,
    };
  } catch (err) {
    const finishedMs = Date.now();
    const durationMs = Math.max(1, finishedMs - startedAt);
    const errMsg = formatProviderError(err);
    const updatedIdx = missions.findIndex((m) => m.id === params.missionId);
    const baseRecord = updatedIdx >= 0 ? missions[updatedIdx] : missionSnapshot;

    const failedMission: AutonomousMissionRecord = {
      ...baseRecord,
      status: 'error',
      lastRunAt: new Date(finishedMs).toISOString(),
      nextRunAt: baseRecord.enabled
        ? computeNextRunAt(baseRecord.cadence, finishedMs)
        : null,
      lastError: errMsg,
      updatedAt: new Date(finishedMs).toISOString(),
    };
    if (updatedIdx >= 0) {
      missions[updatedIdx] = failedMission;
    }

    const report: MissionRunReport = {
      id: `rep-${crypto.randomBytes(5).toString('hex')}`,
      missionId: failedMission.id,
      missionTitle: failedMission.title,
      status: 'error',
      engineMode,
      summary: errMsg.slice(0, 180),
      briefingMarkdown: `### Wakeup Failed\n${errMsg}`,
      blackboardMissionId,
      toolsCount,
      workersCount,
      durationMs,
      unread: true,
      createdAt: new Date(finishedMs).toISOString(),
    };

    reports = [report, ...reports].slice(0, MAX_REPORTS);
    persistState();

    return {
      mission: failedMission,
      report,
      blackboard: blackboardMissionId ? getBlackboardSnapshot(blackboardMissionId) : null,
    };
  } finally {
    activeMissionRuns.delete(params.missionId);
  }
}

export async function runDueAutonomousMissionsTick(nowMs = Date.now()): Promise<number> {
  if (tickInFlight) return 0;
  tickInFlight = true;
  let ranCount = 0;
  try {
    hydrateAutonomousMissions();
    const dueIds = missions
      .filter((m) => isMissionDue(m, nowMs) && !activeMissionRuns.has(m.id))
      .slice(0, 2)
      .map((m) => m.id);

    for (const id of dueIds) {
      await runAutonomousMissionNow({missionId: id});
      ranCount += 1;
    }
    return ranCount;
  } finally {
    tickInFlight = false;
  }
}

export function startAutonomousWakeupScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  hydrateAutonomousMissions();
  schedulerTimer = setInterval(() => {
    void runDueAutonomousMissionsTick();
  }, SCHEDULER_INTERVAL_MS);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}
