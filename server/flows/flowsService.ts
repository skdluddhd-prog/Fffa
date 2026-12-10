import {executeWithFailover, type ModelTarget} from '../aiExecutor.ts';
import {collectConfiguredSlots, formatProviderError} from '../aiProviders.ts';
import {searchVaultHybrid, type VaultDocumentInput} from '../brain/ragEngine.ts';
import {verifySingleClaim} from '../research/researchService.ts';
import {safePublicFetch} from '../security/urlGuard.ts';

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
  // trigger
  triggerInput?: string;
  scheduleIntervalMinutes?: number;
  // vault-rag
  queryTemplate?: string;
  topK?: number;
  // ai-agent
  slotId?: string;
  model?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  systemInstruction?: string;
  promptTemplate?: string;
  // research-audit
  claimTemplate?: string;
  language?: string;
  // condition
  conditionOp?:
    | 'contains'
    | 'not-contains'
    | 'min-length'
    | 'is-json'
    | 'regex-match'
    | 'verdict-verified';
  conditionValue?: string;
  // transform
  transformMode?: 'template' | 'markdown-brief' | 'extract-json-key' | 'bullet-lines';
  transformTemplate?: string;
  // webhook
  webhookUrl?: string;
  webhookMethod?: 'POST' | 'PUT';
  webhookBodyTemplate?: string;
  // output-sink
  sinkTarget?: 'vault' | 'scratchpad' | 'forge' | 'download';
  sinkTitleTemplate?: string;
}

export interface FlowNodeInput {
  id: string;
  type: FlowNodeType;
  label: string;
  x: number;
  y: number;
  config: FlowNodeConfig;
}

export interface FlowEdgeInput {
  id: string;
  from: string;
  to: string;
}

export interface FlowExecutionEvent {
  type:
    | 'flow_start'
    | 'node_start'
    | 'node_delta'
    | 'node_done'
    | 'node_skipped'
    | 'flow_complete'
    | 'error';
  nodeId?: string;
  label?: string;
  nodeType?: FlowNodeType;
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
  order?: string[];
  completedCount?: number;
  totalDurationMs?: number;
}

export function topologicalSortNodes(
  nodes: FlowNodeInput[],
  edges: FlowEdgeInput[],
): FlowNodeInput[] {
  const nodeMap = new Map<string, FlowNodeInput>();
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const n of nodes) {
    nodeMap.set(n.id, n);
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }

  for (const e of edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to) || e.from === e.to) continue;
    const neighbors = adj.get(e.from)!;
    if (!neighbors.includes(e.to)) {
      neighbors.push(e.to);
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }

  const queue: FlowNodeInput[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      queue.push(n);
    }
  }
  queue.sort((a, b) => a.x - b.x || a.y - b.y);

  const sorted: FlowNodeInput[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    sorted.push(curr);
    for (const nextId of adj.get(curr.id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        const nextNode = nodeMap.get(nextId);
        if (nextNode) queue.push(nextNode);
      }
    }
    queue.sort((a, b) => a.x - b.x || a.y - b.y);
  }

  if (sorted.length !== nodes.length) {
    throw new Error('Workflow contains a cycle. Remove circular connections before running.');
  }

  return sorted;
}

export function interpolateFlowTemplate(
  template: string,
  vars: {
    input: string;
    prev: string;
    outputs: Record<string, string>;
  },
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    if (key === 'input') return vars.input;
    if (key === 'prev') return vars.prev;
    if (key in vars.outputs) return vars.outputs[key];
    return '';
  });
}

function evaluateCondition(
  op: FlowNodeConfig['conditionOp'],
  value: string,
  prevOutput: string,
): {passed: boolean; reason: string} {
  const mode = op || 'min-length';
  const expected = value.trim();

  if (mode === 'contains') {
    const ok = expected.length > 0 && prevOutput.toLowerCase().includes(expected.toLowerCase());
    return {
      passed: ok,
      reason: ok
        ? `Output contains "${expected}"`
        : `Output did not contain "${expected}"`,
    };
  }
  if (mode === 'not-contains') {
    const ok = !expected || !prevOutput.toLowerCase().includes(expected.toLowerCase());
    return {
      passed: ok,
      reason: ok
        ? `Confirmed absence of "${expected}"`
        : `Flagged restricted term "${expected}"`,
    };
  }
  if (mode === 'min-length') {
    const minChars = Math.max(1, Number(expected) || 20);
    const ok = prevOutput.trim().length >= minChars;
    return {
      passed: ok,
      reason: ok
        ? `Length ${prevOutput.trim().length} >= ${minChars} chars`
        : `Length ${prevOutput.trim().length} < ${minChars} chars`,
    };
  }
  if (mode === 'is-json') {
    try {
      JSON.parse(prevOutput);
      return {passed: true, reason: 'Valid JSON payload verified'};
    } catch {
      return {passed: false, reason: 'Payload is not valid JSON'};
    }
  }
  if (mode === 'regex-match') {
    if (!expected || expected.length > 160) {
      return {passed: false, reason: 'Provide a valid pattern under 160 chars'};
    }
    try {
      const re = new RegExp(expected, 'i');
      const ok = re.test(prevOutput);
      return {
        passed: ok,
        reason: ok ? `Matched pattern /${expected}/i` : `Did not match /${expected}/i`,
      };
    } catch {
      return {passed: false, reason: 'Invalid regular expression'};
    }
  }
  if (mode === 'verdict-verified') {
    const ok = /VERDICT:\s*VERIFIED/i.test(prevOutput);
    return {
      passed: ok,
      reason: ok ? 'Claim verification verdict is VERIFIED' : 'Claim verdict was not VERIFIED',
    };
  }
  return {passed: true, reason: 'Default gate passed'};
}

export async function executeFlowPipeline(params: {
  flowName: string;
  nodes: FlowNodeInput[];
  edges: FlowEdgeInput[];
  triggerInput: string;
  vaultDocuments: VaultDocumentInput[];
  language?: string;
  fallbackTargets?: ModelTarget[];
  abortSignal?: AbortSignal;
  emit: (event: FlowExecutionEvent) => void;
}): Promise<void> {
  const startedAt = Date.now();
  const sorted = topologicalSortNodes(params.nodes, params.edges);
  const incomingEdges = new Map<string, string[]>();
  for (const n of sorted) incomingEdges.set(n.id, []);
  for (const e of params.edges) {
    if (incomingEdges.has(e.to) && e.from !== e.to) {
      incomingEdges.get(e.to)!.push(e.from);
    }
  }

  params.emit({
    type: 'flow_start',
    order: sorted.map((n) => n.id),
  });

  const nodeOutputs: Record<string, string> = {};
  const skippedOrFailedNodes = new Set<string>();
  const conditionBlockedDownstream = new Set<string>();
  let lastActiveOutput = params.triggerInput;
  let completedCount = 0;

  for (const node of sorted) {
    if (params.abortSignal?.aborted) {
      throw new Error('Workflow execution aborted.');
    }

    const parents = incomingEdges.get(node.id) ?? [];
    // If the node has parents and ALL parents either failed/skipped OR blocked downstream via condition
    if (
      parents.length > 0 &&
      parents.every((pid) => skippedOrFailedNodes.has(pid) || conditionBlockedDownstream.has(pid))
    ) {
      skippedOrFailedNodes.add(node.id);
      params.emit({
        type: 'node_skipped',
        nodeId: node.id,
        label: node.label,
        nodeType: node.type,
        status: 'skipped',
        output: 'Skipped because upstream branch condition blocked or failed.',
      });
      continue;
    }

    const activeParentOutputs = parents
      .map((pid) => nodeOutputs[pid])
      .filter((val): val is string => typeof val === 'string' && val.length > 0);
    const prevValue =
      activeParentOutputs.length > 0 ? activeParentOutputs.join('\n\n---\n\n') : lastActiveOutput;

    const nodeStart = Date.now();
    params.emit({
      type: 'node_start',
      nodeId: node.id,
      label: node.label,
      nodeType: node.type,
    });

    try {
      let resultText = '';
      let passedBranch: boolean | undefined;
      let sinkAction: FlowExecutionEvent['sinkAction'];

      if (node.type === 'trigger') {
        resultText = (params.triggerInput || node.config.triggerInput || '').trim();
        if (!resultText) {
          throw new Error('Trigger input payload is empty.');
        }
      } else if (node.type === 'vault-rag') {
        const query = interpolateFlowTemplate(
          node.config.queryTemplate?.trim() || '{{prev}}',
          {input: params.triggerInput, prev: prevValue, outputs: nodeOutputs},
        ).trim();
        const searchRes = await searchVaultHybrid({
          query: query || params.triggerInput,
          documents: params.vaultDocuments,
          topK: node.config.topK ?? 5,
        });
        if (searchRes.matches.length === 0) {
          resultText = `No matching Second Brain documents found for "${query}".`;
        } else {
          resultText = searchRes.matches
            .map(
              (m, idx) =>
                `[${idx + 1}] ${m.docTitle} (score=${m.score})\n${m.text}`,
            )
            .join('\n\n');
        }
      } else if (node.type === 'ai-agent') {
        const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
        if (slots.length === 0) {
          throw new Error('No active API keys configured. Add one in AI Key Vault.');
        }
        const selectedSlot =
          slots.find((s) => s.slotId === node.config.slotId) ?? slots[0];
        const target: ModelTarget = {
          slotId: selectedSlot.slotId,
          model:
            node.config.model ||
            selectedSlot.defaultModels[0]?.id ||
            'gemini-4-hydrogen',
          label: selectedSlot.providerName,
        };
        const prompt = interpolateFlowTemplate(
          node.config.promptTemplate?.trim() || '{{prev}}',
          {input: params.triggerInput, prev: prevValue, outputs: nodeOutputs},
        );
        const execRes = await executeWithFailover({
          primaryTarget: target,
          fallbackTargets: params.fallbackTargets ?? [],
          systemInstruction: node.config.systemInstruction?.trim() || undefined,
          thinkingLevel: node.config.thinkingLevel || 'HIGH',
          enableSearch: Boolean(node.config.enableSearch),
          stream: true,
          abortSignal: params.abortSignal,
          messages: [{role: 'user', text: prompt}],
          onDelta: (chunk) =>
            params.emit({
              type: 'node_delta',
              nodeId: node.id,
              text: chunk,
            }),
        });
        resultText = execRes.text;
      } else if (node.type === 'research-audit') {
        const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
        if (slots.length === 0) {
          throw new Error('No active API keys configured. Add one in AI Key Vault.');
        }
        const selectedSlot =
          slots.find((s) => s.slotId === node.config.slotId) ?? slots[0];
        const target: ModelTarget = {
          slotId: selectedSlot.slotId,
          model:
            node.config.model ||
            selectedSlot.defaultModels[0]?.id ||
            'gemini-4-hydrogen',
          label: selectedSlot.providerName,
        };
        const claim = interpolateFlowTemplate(
          node.config.claimTemplate?.trim() || '{{prev}}',
          {input: params.triggerInput, prev: prevValue, outputs: nodeOutputs},
        )
          .slice(0, 1000)
          .trim();
        const verified = await verifySingleClaim({
          claim,
          language: node.config.language || params.language || 'English',
          primaryTarget: target,
          fallbackTargets: params.fallbackTargets ?? [],
        });
        const srcText = verified.sources.length
          ? `\n\nSources:\n${verified.sources.map((s) => `- ${s.title} (${s.uri})`).join('\n')}`
          : '';
        resultText = `VERDICT: ${verified.verdict.toUpperCase()}\n\n${verified.analysis}${srcText}`;
      } else if (node.type === 'condition') {
        const evalRes = evaluateCondition(
          node.config.conditionOp,
          node.config.conditionValue ?? '',
          prevValue,
        );
        passedBranch = evalRes.passed;
        resultText = `${evalRes.passed ? 'PASS' : 'BLOCKED'}: ${evalRes.reason}\n\n${prevValue}`;
        if (!evalRes.passed) {
          conditionBlockedDownstream.add(node.id);
        }
      } else if (node.type === 'transform') {
        const mode = node.config.transformMode || 'markdown-brief';
        if (mode === 'extract-json-key') {
          const key = (node.config.transformTemplate || '').trim();
          const parsed = JSON.parse(prevValue) as Record<string, unknown>;
          const val = key ? parsed[key] : parsed;
          resultText = typeof val === 'string' ? val : JSON.stringify(val, null, 2);
        } else if (mode === 'bullet-lines') {
          const lines = prevValue
            .split(/\n+/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(0, 30);
          resultText = lines.map((l) => `- ${l.replace(/^[-*]\s*/, '')}`).join('\n');
        } else if (mode === 'template') {
          resultText = interpolateFlowTemplate(
            node.config.transformTemplate || '{{prev}}',
            {input: params.triggerInput, prev: prevValue, outputs: nodeOutputs},
          );
        } else {
          // markdown-brief
          resultText = `# ${params.flowName} · Brief\nGenerated: ${new Date().toISOString()}\n\n## Trigger Input\n${params.triggerInput}\n\n## Processed Output\n${prevValue}`;
        }
      } else if (node.type === 'webhook') {
        const url = (node.config.webhookUrl || '').trim();
        if (!url) {
          throw new Error('Webhook node requires a target https/http URL.');
        }
        const bodyText = node.config.webhookBodyTemplate?.trim()
          ? interpolateFlowTemplate(node.config.webhookBodyTemplate, {
              input: params.triggerInput,
              prev: prevValue,
              outputs: nodeOutputs,
            })
          : JSON.stringify({
              flow: params.flowName,
              timestamp: new Date().toISOString(),
              input: params.triggerInput,
              output: prevValue,
            });
        const resp = await safePublicFetch(url, {
          method: node.config.webhookMethod === 'PUT' ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kestrel-Flows-Webhook/1.0',
          },
          body: bodyText,
          timeoutMs: 10_000,
          maxBytes: 250_000,
        });
        if (!resp.ok) {
          throw new Error(`Webhook HTTP ${resp.status}: ${resp.bodyText.slice(0, 240)}`);
        }
        resultText = `HTTP ${resp.status} from ${resp.finalUrl}\n${resp.bodyText.slice(0, 2000)}`;
      } else if (node.type === 'output-sink') {
        const target = node.config.sinkTarget || 'vault';
        const title = interpolateFlowTemplate(
          node.config.sinkTitleTemplate?.trim() || `${params.flowName} Output`,
          {input: params.triggerInput, prev: prevValue, outputs: nodeOutputs},
        ).slice(0, 140);
        resultText = prevValue;
        sinkAction = {
          target,
          title: title || `${params.flowName} Output`,
          content: prevValue,
        };
      }

      nodeOutputs[node.id] = resultText;
      lastActiveOutput = resultText;
      completedCount += 1;

      params.emit({
        type: 'node_done',
        nodeId: node.id,
        label: node.label,
        nodeType: node.type,
        status: 'completed',
        output: resultText,
        durationMs: Date.now() - nodeStart,
        passedBranch,
        sinkAction,
      });
    } catch (err) {
      skippedOrFailedNodes.add(node.id);
      const errMsg = formatProviderError(err);
      params.emit({
        type: 'node_done',
        nodeId: node.id,
        label: node.label,
        nodeType: node.type,
        status: 'failed',
        error: errMsg,
        output: errMsg,
        durationMs: Date.now() - nodeStart,
      });
    }
  }

  params.emit({
    type: 'flow_complete',
    completedCount,
    totalDurationMs: Date.now() - startedAt,
  });
}
