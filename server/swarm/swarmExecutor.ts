import crypto from 'crypto';
import {collectConfiguredSlots, formatProviderError} from '../aiProviders.ts';
import {
  executeWithFailover,
  type GroundingSource,
  type IncomingMessage,
  type ModelTarget,
} from '../aiExecutor.ts';
import {
  buildBlackboardPromptContext,
  createOrGetBlackboard,
  getBlackboardSnapshot,
  postBlackboardEntry,
} from './blackboard.ts';
import {
  OS_TOOL_CATALOG,
  detectDeterministicToolRequests,
  executeOsTool,
  extractOsActions,
  parseSwarmToolRequests,
  type SwarmToolCallRequest,
  type WorkspaceToolContext,
} from './osTools.ts';
import {
  buildSwarmRosterFromPool,
  getPoolSnapshot,
  type PoolCandidateTarget,
} from './keyPool.ts';
import {
  buildPeerCritiquePrompt,
  extractSwarmConsensus,
  parseSwarmPlan,
  shouldUseFastRaceMode,
  type SwarmCritiqueResult,
  type SwarmWorkerResult,
} from './swarmLogic.ts';

function mergeGroundingSources(groups: GroundingSource[][]): GroundingSource[] {
  const seen = new Set<string>();
  const merged: GroundingSource[] = [];
  for (const list of groups) {
    for (const src of list) {
      if (src.uri && !seen.has(src.uri)) {
        seen.add(src.uri);
        merged.push(src);
      }
    }
  }
  return merged;
}

function deduplicateToolRequests(list: SwarmToolCallRequest[], max = 4): SwarmToolCallRequest[] {
  const seen = new Set<string>();
  const unique: SwarmToolCallRequest[] = [];
  for (const req of list) {
    const key = `${req.tool}::${req.input.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(req);
    if (unique.length >= max) break;
  }
  return unique;
}

async function runToolBatch(params: {
  requests: SwarmToolCallRequest[];
  missionId: string;
  workspaceContext?: WorkspaceToolContext;
  emit: (event: Record<string, unknown>) => void;
}): Promise<void> {
  if (params.requests.length === 0) return;

  await Promise.all(
    params.requests.map(async (req, idx) => {
      const callId = `tool-${Date.now()}-${idx}`;
      const def = OS_TOOL_CATALOG.find((d) => d.name === req.tool);
      const label = req.title || def?.label || req.tool;

      params.emit({
        type: 'swarm_tool_start',
        callId,
        tool: req.tool,
        label,
        input: req.input.slice(0, 160),
      });

      const res = await executeOsTool({
        tool: req.tool,
        input: req.input,
        missionId: params.missionId,
        workspaceContext: params.workspaceContext,
      });

      if (res.sideEffectNote) {
        params.emit({
          type: 'os_note_saved',
          note: res.sideEffectNote,
        });
      }

      params.emit({
        type: 'swarm_tool_done',
        callId,
        tool: req.tool,
        label: res.label,
        input: req.input.slice(0, 160),
        status: res.ok ? 'done' : 'error',
        summary: res.summary,
        output: res.output.slice(0, 1800),
        durationMs: res.durationMs,
      });
    }),
  );

  const board = getBlackboardSnapshot(params.missionId);
  if (board) {
    params.emit({type: 'blackboard_update', blackboard: board});
  }
}

function createCleanStreamFilter(
  emitDelta: (text: string) => void,
  onRawAccumulate: (raw: string) => void,
) {
  let streamCarry = '';
  let insideTag: '[SWARM_CONSENSUS]' | '[OS_ACTION]' | null = null;
  let emittedText = '';

  const tags: Array<{start: '[SWARM_CONSENSUS]' | '[OS_ACTION]'; end: string}> = [
    {start: '[SWARM_CONSENSUS]', end: '[/SWARM_CONSENSUS]'},
    {start: '[OS_ACTION]', end: '[/OS_ACTION]'},
  ];

  const pushChunk = (rawChunk: string) => {
    onRawAccumulate(rawChunk);
    streamCarry += rawChunk;
    while (streamCarry.length > 0) {
      if (insideTag) {
        const endTag = insideTag === '[SWARM_CONSENSUS]' ? '[/SWARM_CONSENSUS]' : '[/OS_ACTION]';
        const endIdx = streamCarry.indexOf(endTag);
        if (endIdx === -1) {
          if (streamCarry.length > 64) {
            streamCarry = streamCarry.slice(-32);
          }
          break;
        }
        streamCarry = streamCarry.slice(endIdx + endTag.length);
        insideTag = null;
        continue;
      }

      let earliestIdx = -1;
      let earliestStart: '[SWARM_CONSENSUS]' | '[OS_ACTION]' | null = null;
      for (const t of tags) {
        const idx = streamCarry.indexOf(t.start);
        if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
          earliestIdx = idx;
          earliestStart = t.start;
        }
      }

      if (earliestIdx !== -1 && earliestStart) {
        const before = streamCarry.slice(0, earliestIdx);
        if (before) {
          emittedText += before;
          emitDelta(before);
        }
        streamCarry = streamCarry.slice(earliestIdx + earliestStart.length);
        insideTag = earliestStart;
        continue;
      }

      const partialIdx = streamCarry.lastIndexOf('[');
      if (partialIdx !== -1 && streamCarry.length - partialIdx < 20) {
        const safePrefix = streamCarry.slice(0, partialIdx);
        if (safePrefix) {
          emittedText += safePrefix;
          emitDelta(safePrefix);
        }
        streamCarry = streamCarry.slice(partialIdx);
        break;
      }

      emittedText += streamCarry;
      emitDelta(streamCarry);
      streamCarry = '';
    }
  };

  const flush = () => {
    if (!insideTag && streamCarry.trim()) {
      emittedText += streamCarry;
      emitDelta(streamCarry);
    }
    streamCarry = '';
    return emittedText;
  };

  return {pushChunk, flush, getEmitted: () => emittedText};
}

export async function executeTogetherSwarm(params: {
  explicitTargets?: ModelTarget[];
  kingTarget?: ModelTarget;
  fallbackTargets?: ModelTarget[];
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  fastRace?: boolean;
  enableTools?: boolean;
  workspaceContext?: WorkspaceToolContext;
  abortSignal?: AbortSignal;
  emit: (event: Record<string, unknown>) => void;
}): Promise<{finalText: string}> {
  const configuredSlots = collectConfiguredSlots().filter((s) => s.apiKey.trim().length > 0);
  if (configuredSlots.length === 0) {
    throw new Error('No active API keys configured. Open AI Key Vault to add any AI key.');
  }

  const toolsEnabled = params.enableTools !== false;
  const lastUserMessage = [...params.messages].reverse().find((m) => m.role === 'user');
  const userGoal = lastUserMessage?.text ?? '';
  const hasAttachment = Boolean(lastUserMessage?.attachment);

  const missionId = `bb-${crypto.randomBytes(5).toString('hex')}`;
  const initialBoard = createOrGetBlackboard({
    missionId,
    goal: userGoal,
    sessionId: params.workspaceContext?.sessionId,
  });
  params.emit({type: 'blackboard_update', blackboard: initialBoard});

  const roster = buildSwarmRosterFromPool(
    configuredSlots,
    (params.explicitTargets ?? []) as PoolCandidateTarget[],
  );

  const primarySynthesizer: ModelTarget = params.kingTarget?.slotId
    ? params.kingTarget
    : roster.synthesizer;

  const combinedFallbacks: ModelTarget[] = [
    ...(params.fallbackTargets ?? []),
    ...roster.fallbacks,
  ];

  // Emit current pool snapshot upfront so UI shows live healthy keys in use
  params.emit({
    type: 'swarm_pool',
    pool: getPoolSnapshot(configuredSlots),
  });

  // Fast-Race path for rapid conversational prompts or explicit Fast Race toggle
  if (shouldUseFastRaceMode(userGoal, hasAttachment, params.fastRace)) {
    if (toolsEnabled) {
      const quickTools = deduplicateToolRequests(
        detectDeterministicToolRequests(userGoal, params.workspaceContext),
        2,
      );
      if (quickTools.length > 0) {
        await runToolBatch({
          requests: quickTools,
          missionId,
          workspaceContext: params.workspaceContext,
          emit: params.emit,
        });
      }
    }

    const bbContext = buildBlackboardPromptContext(missionId, 2400);
    const raceMessages =
      bbContext && lastUserMessage
        ? [
            ...params.messages.slice(0, -1),
            {
              ...lastUserMessage,
              text: `${userGoal}\n\n${bbContext}`,
            },
          ]
        : params.messages;

    const racers = roster.speedRacers.slice(0, 3);
    params.emit({
      type: 'swarm_status',
      phase: 'racing',
      message: `Speed Racing ${racers.length} healthy AI slot${racers.length === 1 ? '' : 's'} — fastest wins`,
    });

    let winnerClaimed = false;
    let winnerText = '';
    let winnerTarget: ModelTarget = racers[0] ?? primarySynthesizer;
    const workerResults: SwarmWorkerResult[] = [];
    const failovers: Array<{fromLabel: string; toLabel: string; reason: string}> = [];
    const allSources: GroundingSource[][] = [];

    await Promise.all(
      racers.map(async (racer, idx) => {
        const taskId = `race-${idx + 1}`;
        const slotMeta = configuredSlots.find((s) => s.slotId === racer.slotId);
        const providerName = slotMeta?.providerName ?? racer.slotId;
        const started = Date.now();

        params.emit({
          type: 'swarm_task_start',
          taskId,
          title: `Speed Racer #${idx + 1}`,
          focus: 'speed',
          slotId: racer.slotId,
          model: racer.model,
          providerName,
        });

        try {
          const out = await executeWithFailover({
            primaryTarget: racer,
            fallbackTargets: combinedFallbacks,
            messages: raceMessages,
            systemInstruction: params.systemInstruction,
            thinkingLevel: params.thinkingLevel === 'XHIGH' ? 'MEDIUM' : params.thinkingLevel ?? 'LOW',
            enableSearch: params.enableSearch,
            verifyAccuracy: params.verifyAccuracy,
            stream: false,
            abortSignal: params.abortSignal,
            onFailover: (ev) => {
              failovers.push(ev);
              params.emit({type: 'failover', ...ev});
            },
          });

          const durationMs = Math.max(1, Date.now() - started);
          allSources.push(out.sources);

          if (!winnerClaimed && !params.abortSignal?.aborted && out.text.trim()) {
            winnerClaimed = true;
            winnerText = out.text;
            winnerTarget = out.usedTarget;
            params.emit({type: 'delta', text: out.text});
            if (out.thinkingText) {
              params.emit({type: 'thinking_delta', text: out.thinkingText});
            }
            postBlackboardEntry(missionId, {
              kind: 'decision',
              author: `${providerName} · Speed Winner`,
              title: `Fast Race Consensus (${durationMs}ms)`,
              content: out.text.slice(0, 1200),
            });
            const updatedBoard = getBlackboardSnapshot(missionId);
            if (updatedBoard) {
              params.emit({type: 'blackboard_update', blackboard: updatedBoard});
            }
          }

          const resItem: SwarmWorkerResult = {
            taskId,
            title: `Speed Racer #${idx + 1}${winnerTarget.slotId === out.usedTarget.slotId && winnerTarget.model === out.usedTarget.model ? ' (Winner)' : ''}`,
            focus: 'speed',
            slotId: out.usedTarget.slotId,
            model: out.usedTarget.model,
            providerName,
            output: out.text,
            durationMs,
            ok: true,
          };
          workerResults.push(resItem);
          params.emit({type: 'swarm_task_done', ...resItem});
        } catch (err) {
          const durationMs = Math.max(1, Date.now() - started);
          const errMsg = formatProviderError(err);
          const resItem: SwarmWorkerResult = {
            taskId,
            title: `Speed Racer #${idx + 1}`,
            focus: 'speed',
            slotId: racer.slotId,
            model: racer.model,
            providerName,
            output: errMsg,
            durationMs,
            ok: false,
          };
          workerResults.push(resItem);
          params.emit({type: 'swarm_task_done', ...resItem});
        }
      }),
    );

    if (params.abortSignal?.aborted) return {finalText: winnerText};

    if (!winnerClaimed) {
      throw new Error('All speed-race AI slots failed. Check your API keys in AI Key Vault.');
    }

    const consensus = extractSwarmConsensus(winnerText, workerResults, []);
    const mergedSources = mergeGroundingSources(allSources);
    if (mergedSources.length > 0) {
      params.emit({type: 'sources', sources: mergedSources});
    }

    params.emit({
      type: 'swarm_consensus',
      agreementScore: consensus.agreementScore,
      agreedPoints: consensus.agreedPoints,
      contestedPoints: consensus.contestedPoints,
    });
    params.emit({
      type: 'swarm_complete',
      usedSynthesizer: winnerTarget,
      failovers,
      pool: getPoolSnapshot(configuredSlots),
      blackboard: getBlackboardSnapshot(missionId),
    });
    return {finalText: winnerText};
  }

  // FULL 4-STAGE TOGETHER DEEP-THINK SWARM MESH WITH SHARED BLACKBOARD & OS TOOLS
  if (params.abortSignal?.aborted) return {finalText: ''};

  // Stage 1: Cognitive Task Decomposition + OS Tool Planning
  params.emit({
    type: 'swarm_status',
    phase: 'planning',
    message: `Stage 1/4 · Cognitive split${toolsEnabled ? ' + OS tool check' : ''} across ${roster.workers.length} pooled AIs`,
  });

  const rosterLines = roster.workers
    .map(
      (w, idx) =>
        `${idx + 1}. slotId="${w.slotId}", model="${w.model}", provider="${w.providerName}", specialty="${w.role}"`,
    )
    .join('\n');

  const toolCatalogLines = toolsEnabled
    ? OS_TOOL_CATALOG.filter((t) =>
        ['search_knowledge', 'search_memory', 'web_fetch_url', 'run_sandbox_js'].includes(t.name),
      )
        .map((t) => `- "${t.name}": ${t.description}`)
        .join('\n')
    : '';

  const plannerPrompt = `You are the Master Cognitive Planner for a Together Deep-Think AI Swarm.
Available AI Workers in Active Key Pool:
${rosterLines}
${
  toolsEnabled
    ? `\nAvailable Read/Compute OS Tools (call only if genuinely useful for verifying URLs, workspace notes, prior memories, or JS/math):\n${toolCatalogLines}\n`
    : ''
}
User Mission:
"""
${userGoal}
"""

Split this mission into 2 to ${Math.min(4, Math.max(2, roster.workers.length))} complementary sub-tasks so multiple AIs can think in parallel from distinct angles (architecture/logic, speed/simplicity, live verification/research, edge-case/security audit).
Respond ONLY with valid JSON:
{
  "rationale": "1 short sentence explaining how the team is splitting the work",
  ${toolsEnabled ? `"toolCalls": [{"tool": "search_knowledge" | "search_memory" | "web_fetch_url" | "run_sandbox_js", "input": "concise query, URL, or pure JS expression"}],` : ''}
  "tasks": [
    {
      "title": "Short Sub-Task Name",
      "focus": "reasoning" | "speed" | "research" | "audit" | "coding",
      "slotId": "...",
      "model": "...",
      "subPrompt": "focused instruction for this AI worker"
    }
  ]
}`;

  const defaultPlan = parseSwarmPlan('', roster.workers, userGoal);
  let planRationale = defaultPlan.rationale;
  let subTasks = defaultPlan.tasks;
  let plannedToolRequests: SwarmToolCallRequest[] = [];
  const allFailovers: Array<{fromLabel: string; toLabel: string; reason: string}> = [];

  try {
    const planRes = await executeWithFailover({
      primaryTarget: roster.planner,
      fallbackTargets: combinedFallbacks,
      messages: [{role: 'user', text: plannerPrompt}],
      thinkingLevel: 'LOW',
      stream: false,
      abortSignal: params.abortSignal,
      onFailover: (ev) => {
        allFailovers.push(ev);
        params.emit({type: 'failover', ...ev});
      },
    });
    const parsed = parseSwarmPlan(planRes.text, roster.workers, userGoal);
    planRationale = parsed.rationale;
    subTasks = parsed.tasks;
    if (toolsEnabled) {
      plannedToolRequests = parseSwarmToolRequests(planRes.text);
    }
  } catch {
    // Graceful fallback to deterministic plan
  }

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Post cognitive plan to Shared Blackboard & execute pre-work OS tools
  postBlackboardEntry(missionId, {
    kind: 'fact',
    author: 'Stage 1 Cognitive Planner',
    title: 'Mission Decomposition',
    content: `${planRationale}\nAssigned ${subTasks.length} workstreams: ${subTasks.map((t) => `${t.title} (${t.providerName})`).join(', ')}.`,
  });

  if (toolsEnabled) {
    const combinedToolReqs = deduplicateToolRequests(
      [...detectDeterministicToolRequests(userGoal, params.workspaceContext), ...plannedToolRequests],
      4,
    );
    if (combinedToolReqs.length > 0) {
      params.emit({
        type: 'swarm_status',
        phase: 'tools',
        message: `Running ${combinedToolReqs.length} OS tool${combinedToolReqs.length === 1 ? '' : 's'} into Shared Blackboard`,
      });
      await runToolBatch({
        requests: combinedToolReqs,
        missionId,
        workspaceContext: params.workspaceContext,
        emit: params.emit,
      });
    }
  }

  const stage2BlackboardContext = buildBlackboardPromptContext(missionId, 3200);
  if (params.abortSignal?.aborted) return {finalText: ''};

  // Stage 2: Parallel Specialist Execution reading Shared Blackboard
  params.emit({
    type: 'swarm_status',
    phase: 'parallel_think',
    message: `Stage 2/4 · ${planRationale} (${subTasks.length} AIs thinking with Shared Blackboard)`,
  });

  const allSources: GroundingSource[][] = [];
  const workerResults: SwarmWorkerResult[] = await Promise.all(
    subTasks.map(async (task) => {
      const started = Date.now();
      params.emit({
        type: 'swarm_task_start',
        taskId: task.id,
        title: task.title,
        focus: task.focus,
        slotId: task.slotId,
        model: task.model,
        providerName: task.providerName,
      });

      const workerPrompt = stage2BlackboardContext
        ? `${task.subPrompt}\n\n${stage2BlackboardContext}`
        : task.subPrompt;

      try {
        const res = await executeWithFailover({
          primaryTarget: {
            slotId: task.slotId,
            model: task.model,
            label: `${task.providerName} · ${task.model}`,
          },
          fallbackTargets: combinedFallbacks,
          messages: [
            ...params.messages.slice(0, -1),
            {
              role: 'user',
              text: workerPrompt,
              attachment: lastUserMessage?.attachment,
            },
          ],
          systemInstruction: `You are executing the "${task.title}" (${task.focus}) workstream inside a Together Deep-Think AI Swarm with access to the Shared Blackboard. Build directly on verified Blackboard tool facts without fluff.`,
          thinkingLevel:
            task.focus === 'speed' ? 'LOW' : params.thinkingLevel ?? 'AUTO',
          enableSearch:
            params.enableSearch || task.focus === 'research',
          verifyAccuracy: params.verifyAccuracy,
          stream: false,
          abortSignal: params.abortSignal,
          onFailover: (ev) => {
            allFailovers.push(ev);
            params.emit({type: 'failover', ...ev});
          },
        });

        const durationMs = Math.max(1, Date.now() - started);
        allSources.push(res.sources);
        const item: SwarmWorkerResult = {
          taskId: task.id,
          title: task.title,
          focus: task.focus,
          slotId: res.usedTarget.slotId,
          model: res.usedTarget.model,
          providerName: task.providerName,
          output: res.text,
          durationMs,
          ok: true,
        };
        postBlackboardEntry(missionId, {
          kind: task.focus === 'audit' ? 'risk' : 'finding',
          author: `${task.providerName} · ${task.title}`,
          title: task.title,
          content: res.text.slice(0, 1200),
        });
        params.emit({type: 'swarm_task_done', ...item});
        return item;
      } catch (err) {
        const durationMs = Math.max(1, Date.now() - started);
        const errText = formatProviderError(err);
        const item: SwarmWorkerResult = {
          taskId: task.id,
          title: task.title,
          focus: task.focus,
          slotId: task.slotId,
          model: task.model,
          providerName: task.providerName,
          output: errText,
          durationMs,
          ok: false,
        };
        params.emit({type: 'swarm_task_done', ...item});
        return item;
      }
    }),
  );

  const postStage2Board = getBlackboardSnapshot(missionId);
  if (postStage2Board) {
    params.emit({type: 'blackboard_update', blackboard: postStage2Board});
  }

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Stage 3: Cross-Pollination & Peer Critique Round reading Shared Blackboard
  const successfulWorkers = workerResults.filter((w) => w.ok && w.output.trim().length > 0);
  const critiqueTargets = roster.workers.slice(0, Math.min(2, roster.workers.length));
  let critiqueResults: SwarmCritiqueResult[] = [];

  if (successfulWorkers.length >= 2 && critiqueTargets.length > 0) {
    params.emit({
      type: 'swarm_status',
      phase: 'cross_critique',
      message: `Stage 3/4 · Peer Cross-Critique (${critiqueTargets.length} AIs auditing Blackboard findings)`,
    });

    const stage3BoardContext = buildBlackboardPromptContext(missionId, 3200);

    critiqueResults = await Promise.all(
      critiqueTargets.map(async (critic, cIdx) => {
        const started = Date.now();
        const criticLabel =
          cIdx === 0 ? 'Logic & Architecture Auditor' : 'Edge-Case & Risk Challenger';

        params.emit({
          type: 'swarm_critique_start',
          criticSlotId: critic.slotId,
          criticModel: critic.model,
          criticLabel,
        });

        try {
          const baseCritiquePrompt = buildPeerCritiquePrompt({
            userGoal,
            criticRoleLabel: criticLabel,
            workerResults: successfulWorkers,
          });
          const fullCritiquePrompt = stage3BoardContext
            ? `${baseCritiquePrompt}\n\n${stage3BoardContext}`
            : baseCritiquePrompt;

          const res = await executeWithFailover({
            primaryTarget: {
              slotId: critic.slotId,
              model: critic.model,
              label: critic.label,
            },
            fallbackTargets: combinedFallbacks,
            messages: [{role: 'user', text: fullCritiquePrompt}],
            thinkingLevel: 'LOW',
            verifyAccuracy: true,
            stream: false,
            abortSignal: params.abortSignal,
            onFailover: (ev) => {
              allFailovers.push(ev);
              params.emit({type: 'failover', ...ev});
            },
          });

          const durationMs = Math.max(1, Date.now() - started);
          const item: SwarmCritiqueResult = {
            criticSlotId: res.usedTarget.slotId,
            criticModel: res.usedTarget.model,
            criticLabel,
            critique: res.text,
            durationMs,
            ok: true,
          };
          postBlackboardEntry(missionId, {
            kind: 'risk',
            author: `${criticLabel} (${res.usedTarget.model})`,
            title: `Peer Audit: ${criticLabel}`,
            content: res.text.slice(0, 1000),
          });
          params.emit({type: 'swarm_critique_done', ...item});
          return item;
        } catch (err) {
          const durationMs = Math.max(1, Date.now() - started);
          const item: SwarmCritiqueResult = {
            criticSlotId: critic.slotId,
            criticModel: critic.model,
            criticLabel,
            critique: formatProviderError(err),
            durationMs,
            ok: false,
          };
          params.emit({type: 'swarm_critique_done', ...item});
          return item;
        }
      }),
    );

    const postStage3Board = getBlackboardSnapshot(missionId);
    if (postStage3Board) {
      params.emit({type: 'blackboard_update', blackboard: postStage3Board});
    }
  }

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Stage 4: Golden Consensus Fusion + Optional OS Action Persistence
  params.emit({
    type: 'swarm_status',
    phase: 'synthesizing',
    message: `Stage 4/4 · Fusing Blackboard (${successfulWorkers.length} workstreams & ${critiqueResults.filter((c) => c.ok).length} audits)`,
  });

  const workerBlock = workerResults
    .map(
      (w, idx) =>
        `### Workstream ${idx + 1}: ${w.title} (${w.providerName} · ${w.model} · ${w.durationMs}ms)\n${w.output}`,
    )
    .join('\n\n');

  const critiqueBlock =
    critiqueResults.length > 0
      ? critiqueResults
          .map(
            (c, idx) =>
              `### Peer Audit ${idx + 1}: ${c.criticLabel} (${c.criticModel})\n${c.critique}`,
          )
          .join('\n\n')
      : 'No peer critique round needed.';

  const fullBlackboardContext = buildBlackboardPromptContext(missionId, 4200);

  const osActionHint = toolsEnabled
    ? `4. ONLY if the user explicitly asked to save a note/blueprint, remember a lasting decision, or queue a task, append an optional action block:
[OS_ACTION]
save_note: Concise Note Title | Key summary content
[/OS_ACTION]`
    : '';

  const synthesisPrompt = `Original User Mission:
${userGoal}

${fullBlackboardContext ? `${fullBlackboardContext}\n\n` : ''}Stage 2 Parallel AI Workstreams:
${workerBlock}

Stage 3 Peer Cross-Critiques:
${critiqueBlock}

Instructions:
1. Fuse the best validated insights from the Shared Blackboard and all AI workstreams, resolving every flaw caught during peer critique.
2. Deliver ONE authoritative, crystal-clear, comprehensive final response directly answering the user (in the user's language if non-English).
3. At the very end of your response, append this compact metadata block so the UI can display the consensus confidence score:
[SWARM_CONSENSUS]
agreement_score: <integer 0-100>
agreed: <point 1> ; <point 2> ; <point 3>
risks: <remaining caveat or "none">
[/SWARM_CONSENSUS]
${osActionHint}`;

  let rawAccumulated = '';
  const streamFilter = createCleanStreamFilter(
    (chunk) => params.emit({type: 'delta', text: chunk}),
    (raw) => {
      rawAccumulated += raw;
    },
  );

  const finalRes = await executeWithFailover({
    primaryTarget: primarySynthesizer,
    fallbackTargets: combinedFallbacks,
    messages: [
      ...params.messages.slice(0, -1),
      {
        role: 'user',
        text: synthesisPrompt,
        attachment: lastUserMessage?.attachment,
      },
    ],
    systemInstruction: params.systemInstruction,
    thinkingLevel: params.thinkingLevel,
    enableSearch: params.enableSearch,
    verifyAccuracy: params.verifyAccuracy,
    stream: true,
    abortSignal: params.abortSignal,
    onDelta: (chunk) => streamFilter.pushChunk(chunk),
    onThinkingDelta: (chunk) => params.emit({type: 'thinking_delta', text: chunk}),
    onFailover: (ev) => {
      allFailovers.push(ev);
      params.emit({type: 'failover', ...ev});
    },
  });

  const emittedText = streamFilter.flush();
  if (params.abortSignal?.aborted) return {finalText: emittedText || finalRes.text};

  const fullTextForParsing = finalRes.text || rawAccumulated || emittedText;
  const {cleanText: textWithoutActions, actions: postActions} = extractOsActions(fullTextForParsing);

  if (toolsEnabled && postActions.length > 0) {
    await runToolBatch({
      requests: postActions,
      missionId,
      workspaceContext: params.workspaceContext,
      emit: params.emit,
    });
  }

  const consensus = extractSwarmConsensus(
    textWithoutActions,
    workerResults,
    critiqueResults,
  );
  postBlackboardEntry(missionId, {
    kind: 'decision',
    author: `Golden Synthesizer (${finalRes.usedTarget.model})`,
    title: `Final Consensus (${consensus.agreementScore}% agreement)`,
    content: (consensus.cleanText || emittedText).slice(0, 1400),
  });

  allSources.push(finalRes.sources);
  const mergedSources = mergeGroundingSources(allSources);
  if (mergedSources.length > 0) {
    params.emit({type: 'sources', sources: mergedSources});
  }

  params.emit({
    type: 'swarm_consensus',
    agreementScore: consensus.agreementScore,
    agreedPoints: consensus.agreedPoints,
    contestedPoints: consensus.contestedPoints,
  });

  const finalBoard = getBlackboardSnapshot(missionId);
  if (finalBoard) {
    params.emit({type: 'blackboard_update', blackboard: finalBoard});
  }

  params.emit({
    type: 'swarm_complete',
    usedSynthesizer: finalRes.usedTarget,
    failovers: allFailovers,
    metrics: finalRes.metrics,
    pool: getPoolSnapshot(configuredSlots),
    blackboard: finalBoard,
  });

  return {finalText: consensus.cleanText || emittedText};
}
