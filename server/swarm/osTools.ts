import vm from 'node:vm';
import {
  listAiMemoriesSync,
  retrieveRelevantMemories,
  upsertAiMemory,
  type AiMemoryCategory,
} from '../db/evolveStore.ts';
import {fetchAndExtractUrl, tokenizeText} from '../brain/ragEngine.ts';
import {dispatchOrchestratedTask} from '../orchestrator/orchestratorService.ts';
import {postBlackboardEntry} from './blackboard.ts';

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

export const OS_TOOL_CATALOG: OsToolDefinition[] = [
  {
    name: 'search_knowledge',
    label: 'Search Knowledge & Notes',
    description: 'Searches Scratchpad notes and Second Brain documents for relevant context.',
    category: 'knowledge',
    placeholder: 'Search query (e.g. architecture, payment ledger)',
  },
  {
    name: 'search_memory',
    label: 'Search Cross-Chat Memory',
    description: 'Finds persistent decisions, preferences, and facts across prior chats.',
    category: 'knowledge',
    placeholder: 'Topic or keyword to recall',
  },
  {
    name: 'web_fetch_url',
    label: 'Fetch Public Web Page',
    description: 'Safely reads clean text from any public https:// webpage.',
    category: 'research',
    placeholder: 'https://example.com/docs',
  },
  {
    name: 'run_sandbox_js',
    label: 'JS Compute Sandbox',
    description: 'Evaluates pure JavaScript / math / JSON logic inside a 800ms isolated sandbox.',
    category: 'compute',
    placeholder: '2 ** 10 + 42',
  },
  {
    name: 'save_note',
    label: 'Save to Scratchpad',
    description: 'Creates a structured note inside your workspace Scratchpad.',
    category: 'action',
    placeholder: 'Title | Note content',
  },
  {
    name: 'save_memory',
    label: 'Save Persistent Memory',
    description: 'Stores a verified fact or decision in Cross-Chat AI Memory.',
    category: 'action',
    placeholder: 'Fact or decision to remember permanently',
  },
  {
    name: 'dispatch_os_task',
    label: 'Dispatch System Task',
    description: 'Queues a tracked background task in System Hub orchestrator.',
    category: 'action',
    placeholder: 'Task title | Execution prompt',
  },
];

const VALID_TOOL_SET = new Set<OsToolName>(OS_TOOL_CATALOG.map((t) => t.name));

export interface WorkspaceDocInput {
  id: string;
  title: string;
  source: 'scratchpad' | 'second-brain';
  content: string;
}

export interface WorkspaceToolContext {
  notes?: Array<{id: string; title: string; content: string}>;
  brainDocs?: Array<{id: string; title: string; content: string}>;
  sessionId?: string;
  sessionTitle?: string;
}

export interface SwarmToolCallRequest {
  tool: OsToolName;
  input: string;
  title?: string;
  reason?: string;
}

export interface SwarmToolExecutionTrace {
  callId: string;
  tool: OsToolName;
  label: string;
  input: string;
  status: 'running' | 'done' | 'error';
  summary?: string;
  output?: string;
  durationMs?: number;
  sideEffectNote?: {
    id: string;
    title: string;
    content: string;
  };
}

export function sanitizeOsToolName(raw: unknown): OsToolName | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase() as OsToolName;
  return VALID_TOOL_SET.has(cleaned) ? cleaned : null;
}

export function runSandboxedJs(code: string): {
  ok: boolean;
  output: string;
  logs: string[];
  error?: string;
} {
  const trimmed = code.trim();
  if (!trimmed) {
    return {ok: false, output: '', logs: [], error: 'Empty code expression.'};
  }
  if (trimmed.length > 4000) {
    return {ok: false, output: '', logs: [], error: 'Code exceeds 4,000 character sandbox limit.'};
  }

  const logs: string[] = [];
  const sandbox = {
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Date,
    RegExp,
    Map,
    Set,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    console: {
      log: (...args: unknown[]) => {
        if (logs.length >= 25) return;
        logs.push(
          args
            .map((a) => {
              if (typeof a === 'string') return a;
              try {
                return JSON.stringify(a);
              } catch {
                return String(a);
              }
            })
            .join(' ')
            .slice(0, 400),
        );
      },
    },
  };

  try {
    const context = vm.createContext(sandbox, {
      codeGeneration: {strings: false, wasm: false},
    });
    const script = new vm.Script(trimmed, {filename: 'kestrel-sandbox.js'});
    const rawResult = script.runInContext(context, {timeout: 800});
    let formattedResult = '';
    if (rawResult !== undefined) {
      if (typeof rawResult === 'string') {
        formattedResult = rawResult;
      } else {
        try {
          formattedResult = JSON.stringify(rawResult, null, 2);
        } catch {
          formattedResult = String(rawResult);
        }
      }
    }
    const combined = [
      logs.length > 0 ? `Logs:\n${logs.join('\n')}` : '',
      formattedResult ? `Result:\n${formattedResult}` : logs.length > 0 ? '' : 'Result: undefined',
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 3500);

    return {ok: true, output: combined, logs};
  } catch (err) {
    return {
      ok: false,
      output: '',
      logs,
      error: err instanceof Error ? err.message : 'Sandbox evaluation failed.',
    };
  }
}

export function searchWorkspaceKnowledge(
  query: string,
  ctx?: WorkspaceToolContext,
  topK = 5,
): Array<{
  id: string;
  title: string;
  source: 'scratchpad' | 'second-brain';
  excerpt: string;
  score: number;
}> {
  const docs: WorkspaceDocInput[] = [];
  const includeAutoBriefs = /\b(brief|briefing|wakeup|autonomous)\b/i.test(query);
  if (Array.isArray(ctx?.notes)) {
    for (const n of ctx.notes.slice(0, 60)) {
      if (n && typeof n.content === 'string' && n.content.trim()) {
        const titleStr = String(n.title || 'Scratchpad Note').slice(0, 120);
        if (!includeAutoBriefs && titleStr.startsWith('[Auto Brief]')) {
          continue;
        }
        docs.push({
          id: String(n.id || 'note'),
          title: titleStr,
          source: 'scratchpad',
          content: n.content.slice(0, 12_000),
        });
      }
    }
  }
  if (Array.isArray(ctx?.brainDocs)) {
    for (const d of ctx.brainDocs.slice(0, 80)) {
      if (d && typeof d.content === 'string' && d.content.trim()) {
        docs.push({
          id: String(d.id || 'doc'),
          title: String(d.title || 'Second Brain Doc').slice(0, 120),
          source: 'second-brain',
          content: d.content.slice(0, 18_000),
        });
      }
    }
  }

  if (docs.length === 0) return [];
  const qTokens = tokenizeText(query);
  if (qTokens.length === 0) {
    return docs.slice(0, topK).map((d) => ({
      id: d.id,
      title: d.title,
      source: d.source,
      excerpt: d.content.slice(0, 420),
      score: 1,
    }));
  }

  const scored = docs
    .map((doc) => {
      const hay = `${doc.title}\n${doc.content}`.toLowerCase();
      let score = 0;
      for (const tok of qTokens) {
        if (doc.title.toLowerCase().includes(tok)) score += 4;
        if (hay.includes(tok)) score += 2;
      }
      return {
        id: doc.id,
        title: doc.title,
        source: doc.source,
        excerpt: doc.content.slice(0, 480),
        score,
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, topK);
}

export function parseSwarmToolRequests(rawText: string): SwarmToolCallRequest[] {
  try {
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) return [];
    const parsed = JSON.parse(match[0]) as {
      toolCalls?: Array<{
        tool?: unknown;
        input?: unknown;
        title?: unknown;
        reason?: unknown;
      }>;
    };
    if (!Array.isArray(parsed.toolCalls)) return [];

    const out: SwarmToolCallRequest[] = [];
    for (const item of parsed.toolCalls.slice(0, 4)) {
      if (!item || typeof item !== 'object') continue;
      const tool = sanitizeOsToolName(item.tool);
      const input = typeof item.input === 'string' ? item.input.trim().slice(0, 2000) : '';
      if (!tool || !input) continue;
      out.push({
        tool,
        input,
        title: typeof item.title === 'string' ? item.title.trim().slice(0, 120) : undefined,
        reason: typeof item.reason === 'string' ? item.reason.trim().slice(0, 200) : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function detectDeterministicToolRequests(
  userGoal: string,
  workspaceContext?: WorkspaceToolContext,
): SwarmToolCallRequest[] {
  const requests: SwarmToolCallRequest[] = [];
  const lower = userGoal.toLowerCase();

  // 1. Public URLs explicitly pasted by the user
  const urlMatches = userGoal.match(/https?:\/\/[^\s<>()]+/gi) ?? [];
  for (const rawUrl of urlMatches.slice(0, 2)) {
    const cleanUrl = rawUrl.replace(/[.,;!?)]+$/, '');
    requests.push({
      tool: 'web_fetch_url',
      input: cleanUrl,
      title: 'Fetch URL Context',
      reason: 'User included public URL in mission goal',
    });
  }

  // 2. Explicit knowledge / notes / memory queries when workspace docs exist
  const totalDocs =
    (workspaceContext?.notes?.length ?? 0) + (workspaceContext?.brainDocs?.length ?? 0);
  if (
    totalDocs > 0 &&
    /\b(note|notes|scratchpad|brain|vault|knowledge|docs|document|my project|saved)\b/i.test(
      lower,
    )
  ) {
    requests.push({
      tool: 'search_knowledge',
      input: userGoal.slice(0, 240),
      title: 'Search Workspace Knowledge',
      reason: 'Mission references workspace notes or Second Brain',
    });
  }

  if (
    listAiMemoriesSync().length > 0 &&
    /\b(remember|recall|previous|preference|my stack|my name|memory|earlier)\b/i.test(lower)
  ) {
    requests.push({
      tool: 'search_memory',
      input: userGoal.slice(0, 240),
      title: 'Recall Cross-Chat Memories',
      reason: 'Mission references prior conversations or preferences',
    });
  }

  // 3. Explicit arithmetic expression evaluation via sandboxed JS
  const exprMatch =
    userGoal.match(
      /(?:compute|calculate|evaluate|eval|solve)\s+([0-9][0-9\s.+\-*/()%]*[+\-*/%][0-9\s.+\-*/()%]*)/i,
    ) ??
    userGoal.match(/(\b\d+(?:\.\d+)?\s*(?:\*\*|[*/+\-%])\s*\d+(?:\.\d+)?(?:\s*(?:\*\*|[*/+\-%])\s*\d+(?:\.\d+)?)*)/);
  if (exprMatch?.[1]) {
    const cleanExpr = exprMatch[1].trim();
    if (cleanExpr.length >= 3 && cleanExpr.length <= 120) {
      requests.push({
        tool: 'run_sandbox_js',
        input: cleanExpr,
        title: 'Evaluate Expression in JS Sandbox',
        reason: 'Mission includes deterministic calculation',
      });
    }
  }

  return requests.slice(0, 4);
}

export function extractOsActions(rawText: string): {
  cleanText: string;
  actions: SwarmToolCallRequest[];
} {
  const actions: SwarmToolCallRequest[] = [];
  const blockRe = /\[OS_ACTION\]([\s\S]*?)\[\/OS_ACTION\]/gi;
  const cleanText = rawText
    .replace(blockRe, (_full, inner: string) => {
      const lines = inner
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const pipeSplit = line.match(/^([a-z_]+)\s*:\s*(.+)$/i);
        if (!pipeSplit) continue;
        const tool = sanitizeOsToolName(pipeSplit[1]);
        if (tool === 'save_note' || tool === 'save_memory' || tool === 'dispatch_os_task') {
          actions.push({tool, input: pipeSplit[2].trim().slice(0, 1800)});
        }
      }
      return '';
    })
    .trim();

  return {cleanText, actions: actions.slice(0, 3)};
}

export async function executeOsTool(params: {
  tool: OsToolName;
  input: string;
  missionId?: string;
  workspaceContext?: WorkspaceToolContext;
}): Promise<{
  ok: boolean;
  label: string;
  summary: string;
  output: string;
  durationMs: number;
  sideEffectNote?: {id: string; title: string; content: string};
}> {
  const started = Date.now();
  const def = OS_TOOL_CATALOG.find((d) => d.name === params.tool);
  const label = def?.label ?? params.tool;
  const cleanInput = params.input.trim();

  try {
    if (params.tool === 'run_sandbox_js') {
      const res = runSandboxedJs(cleanInput);
      const durationMs = Math.max(1, Date.now() - started);
      if (!res.ok) {
        return {
          ok: false,
          label,
          summary: `Sandbox error: ${res.error}`,
          output: res.error || 'Execution failed.',
          durationMs,
        };
      }
      if (params.missionId) {
        postBlackboardEntry(params.missionId, {
          kind: 'tool_result',
          author: 'OS Tool · JS Sandbox',
          toolName: 'run_sandbox_js',
          title: `JS Sandbox (${durationMs}ms)`,
          content: res.output,
        });
      }
      return {
        ok: true,
        label,
        summary: `Evaluated in ${durationMs}ms`,
        output: res.output,
        durationMs,
      };
    }

    if (params.tool === 'web_fetch_url') {
      const extracted = await fetchAndExtractUrl(cleanInput);
      const durationMs = Math.max(1, Date.now() - started);
      const excerpt = `Title: ${extracted.title}\nURL: ${extracted.finalUrl}\n\n${extracted.content.slice(0, 2600)}`;
      if (params.missionId) {
        postBlackboardEntry(params.missionId, {
          kind: 'artifact',
          author: 'OS Tool · Web Reader',
          toolName: 'web_fetch_url',
          title: extracted.title,
          content: excerpt,
        });
      }
      return {
        ok: true,
        label,
        summary: `Fetched "${extracted.title}" (${extracted.content.length} chars)`,
        output: excerpt,
        durationMs,
      };
    }

    if (params.tool === 'search_memory') {
      const memories = retrieveRelevantMemories(
        cleanInput,
        params.workspaceContext?.sessionId,
        6,
      );
      const durationMs = Math.max(1, Date.now() - started);
      const formatted =
        memories.length > 0
          ? memories.map((m) => `- [${m.category}] ${m.fact}`).join('\n')
          : 'No matching cross-chat memories found.';
      if (params.missionId && memories.length > 0) {
        postBlackboardEntry(params.missionId, {
          kind: 'fact',
          author: 'OS Tool · Memory Search',
          toolName: 'search_memory',
          title: `Recalled ${memories.length} workspace memor${memories.length === 1 ? 'y' : 'ies'}`,
          content: formatted,
        });
      }
      return {
        ok: true,
        label,
        summary: `Found ${memories.length} memor${memories.length === 1 ? 'y' : 'ies'}`,
        output: formatted,
        durationMs,
      };
    }

    if (params.tool === 'search_knowledge') {
      const hits = searchWorkspaceKnowledge(cleanInput, params.workspaceContext, 5);
      const durationMs = Math.max(1, Date.now() - started);
      const formatted =
        hits.length > 0
          ? hits
              .map((h) => `[${h.source}] ${h.title} (score ${h.score}):\n${h.excerpt}`)
              .join('\n\n')
          : 'No matching notes or Second Brain documents found.';
      if (params.missionId && hits.length > 0) {
        postBlackboardEntry(params.missionId, {
          kind: 'fact',
          author: 'OS Tool · Knowledge Vault',
          toolName: 'search_knowledge',
          title: `Matched ${hits.length} workspace document${hits.length === 1 ? '' : 's'}`,
          content: formatted,
        });
      }
      return {
        ok: true,
        label,
        summary: `Matched ${hits.length} document${hits.length === 1 ? '' : 's'}`,
        output: formatted,
        durationMs,
      };
    }

    if (params.tool === 'save_memory') {
      const [catMaybe, ...rest] = cleanInput.includes('|')
        ? cleanInput.split('|').map((s) => s.trim())
        : ['decision', cleanInput];
      const validCats = new Set<AiMemoryCategory>([
        'preference',
        'project',
        'person',
        'decision',
        'summary',
      ]);
      const category: AiMemoryCategory = validCats.has(catMaybe.toLowerCase() as AiMemoryCategory)
        ? (catMaybe.toLowerCase() as AiMemoryCategory)
        : 'decision';
      const fact = rest.join(' | ').trim() || cleanInput;
      const saved = await upsertAiMemory({
        fact,
        category,
        sourceChatId: params.workspaceContext?.sessionId ?? null,
        sourceChatTitle: params.workspaceContext?.sessionTitle ?? 'Swarm OS Tool',
        importance: 4,
        pinned: false,
      });
      const durationMs = Math.max(1, Date.now() - started);
      if (params.missionId) {
        postBlackboardEntry(params.missionId, {
          kind: 'decision',
          author: 'OS Tool · Memory Store',
          toolName: 'save_memory',
          title: `Saved [${saved.category}] memory`,
          content: saved.fact,
        });
      }
      return {
        ok: true,
        label,
        summary: `Saved ${saved.category} memory`,
        output: `Stored memory: "${saved.fact}"`,
        durationMs,
      };
    }

    if (params.tool === 'save_note') {
      const parts = cleanInput.split('|');
      const noteTitle =
        parts.length > 1 && parts[0].trim()
          ? parts[0].trim().slice(0, 100)
          : `Swarm Note · ${new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`;
      const noteContent =
        parts.length > 1 ? parts.slice(1).join('|').trim() : cleanInput;
      const noteId = `note-swarm-${Date.now()}`;
      const durationMs = Math.max(1, Date.now() - started);
      if (params.missionId) {
        postBlackboardEntry(params.missionId, {
          kind: 'artifact',
          author: 'OS Tool · Scratchpad',
          toolName: 'save_note',
          title: `Scratchpad Note: ${noteTitle}`,
          content: noteContent,
        });
      }
      return {
        ok: true,
        label,
        summary: `Saved note "${noteTitle}"`,
        output: `Created Scratchpad note "${noteTitle}" (${noteContent.length} chars).`,
        durationMs,
        sideEffectNote: {
          id: noteId,
          title: noteTitle,
          content: noteContent,
        },
      };
    }

    if (params.tool === 'dispatch_os_task') {
      const parts = cleanInput.split('|');
      const taskTitle =
        parts.length > 1 && parts[0].trim()
          ? parts[0].trim().slice(0, 120)
          : 'Swarm OS Background Task';
      const taskPrompt =
        parts.length > 1 ? parts.slice(1).join('|').trim() : cleanInput;
      const dispatched = await dispatchOrchestratedTask({
        title: taskTitle,
        prompt: taskPrompt,
        preferredRoute: 'oracle-crud',
      });
      const durationMs = Math.max(1, Date.now() - started);
      if (params.missionId) {
        postBlackboardEntry(params.missionId, {
          kind: 'decision',
          author: 'OS Tool · System Hub',
          toolName: 'dispatch_os_task',
          title: `Task #${dispatched.task.id.slice(0, 8)} (${dispatched.task.status})`,
          content: dispatched.routeReason,
        });
      }
      return {
        ok: true,
        label,
        summary: `Task queued (${dispatched.task.route_target})`,
        output: `Dispatched "${dispatched.task.title}" (ID: ${dispatched.task.id}, status: ${dispatched.task.status}).`,
        durationMs,
      };
    }

    return {
      ok: false,
      label,
      summary: 'Unsupported tool',
      output: `Unknown tool: ${params.tool}`,
      durationMs: Math.max(1, Date.now() - started),
    };
  } catch (err) {
    const durationMs = Math.max(1, Date.now() - started);
    const msg = err instanceof Error ? err.message : 'OS tool failed.';
    if (params.missionId) {
      postBlackboardEntry(params.missionId, {
        kind: 'risk',
        author: `OS Tool · ${label}`,
        toolName: params.tool,
        title: `${label} error`,
        content: msg,
      });
    }
    return {
      ok: false,
      label,
      summary: msg,
      output: msg,
      durationMs,
    };
  }
}
