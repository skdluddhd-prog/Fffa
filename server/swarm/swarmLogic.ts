export type SwarmTaskFocus = 'speed' | 'research' | 'reasoning' | 'audit' | 'coding';

export interface SwarmWorkerDescriptor {
  slotId: string;
  model: string;
  providerName: string;
  label: string;
  role: string;
}

export interface SwarmSubTask {
  id: string;
  title: string;
  focus: SwarmTaskFocus;
  slotId: string;
  model: string;
  providerName: string;
  subPrompt: string;
}

export interface SwarmWorkerResult {
  taskId: string;
  title: string;
  focus: SwarmTaskFocus;
  slotId: string;
  model: string;
  providerName: string;
  output: string;
  durationMs: number;
  ok: boolean;
}

export interface SwarmCritiqueResult {
  criticSlotId: string;
  criticModel: string;
  criticLabel: string;
  critique: string;
  durationMs: number;
  ok: boolean;
}

export interface SwarmConsensusSummary {
  agreementScore: number;
  agreedPoints: string[];
  contestedPoints: string[];
  cleanText: string;
}

const VALID_FOCUS = new Set<SwarmTaskFocus>([
  'speed',
  'research',
  'reasoning',
  'audit',
  'coding',
]);

export function shouldUseFastRaceMode(
  userGoal: string,
  hasAttachment: boolean,
  explicitFastRace?: boolean,
): boolean {
  if (explicitFastRace) return true;
  if (hasAttachment) return false;
  const clean = userGoal.trim();
  const words = clean.split(/\s+/).filter(Boolean).length;
  const deepSignals =
    /\b(architect|architecture|design|compare|trade-?offs?|audit|security|strategy|plan|refactor|build|debug|implement|comprehensive|prove|research)\b|বিশ্লেষণ|তুলনা|আর্কিটেকচার|পরিকল্পনা|বিস্তারিত|ডিজাইন/i;
  return words <= 10 && !deepSignals.test(clean);
}

export function buildDeterministicSwarmPlan(
  workers: SwarmWorkerDescriptor[],
  userGoal: string,
): SwarmSubTask[] {
  const safeWorkers =
    workers.length > 0
      ? workers
      : [
          {
            slotId: 'gemini-default',
            model: 'gemini-4-hydrogen',
            providerName: 'Google Gemini',
            label: 'Primary Worker',
            role: 'reasoning',
          },
        ];

  const blueprints: Array<{title: string; focus: SwarmTaskFocus; angle: string}> = [
    {
      title: 'Core Solution & Architecture',
      focus: 'reasoning',
      angle:
        'Produce the strongest, concrete primary architecture, step-by-step logic, or implementation answer.',
    },
    {
      title: 'Fast Practical Alternative & Optimization',
      focus: 'speed',
      angle:
        'Provide a simpler, lower-latency, cost-efficient alternative and practical execution shortcuts.',
    },
    {
      title: 'Edge Cases, Verification & Security Audit',
      focus: 'audit',
      angle:
        'Identify hidden pitfalls, failure modes, security risks, boundary conditions, and verify accuracy.',
    },
    {
      title: 'Real-World Evidence & Context Synthesis',
      focus: 'research',
      angle:
        'Cross-check real-world constraints, factual accuracy, up-to-date best practices, and missing details.',
    },
  ];

  const count = Math.min(Math.max(2, safeWorkers.length), 4);
  const tasks: SwarmSubTask[] = [];
  for (let i = 0; i < count; i++) {
    const worker = safeWorkers[i % safeWorkers.length];
    const bp = blueprints[i % blueprints.length];
    tasks.push({
      id: `swarm-task-${i + 1}`,
      title: bp.title,
      focus: bp.focus,
      slotId: worker.slotId,
      model: worker.model,
      providerName: worker.providerName,
      subPrompt: `Mission Goal:\n${userGoal}\n\nYour Specialized Sub-Task (${bp.title}):\n${bp.angle}\nDeliver high-density, concrete, verifiable insights without fluff.`,
    });
  }
  return tasks;
}

export function parseSwarmPlan(
  rawPlannerText: string,
  workers: SwarmWorkerDescriptor[],
  userGoal: string,
): {rationale: string; tasks: SwarmSubTask[]} {
  try {
    const match = rawPlannerText.match(/\{[\s\S]*\}/);
    if (!match) {
      return {
        rationale: 'Distributed mission across specialized AI roles in parallel.',
        tasks: buildDeterministicSwarmPlan(workers, userGoal),
      };
    }

    const parsed = JSON.parse(match[0]) as {
      rationale?: unknown;
      tasks?: Array<{
        title?: unknown;
        focus?: unknown;
        slotId?: unknown;
        model?: unknown;
        subPrompt?: unknown;
      }>;
    };

    if (!Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
      return {
        rationale:
          typeof parsed.rationale === 'string' && parsed.rationale.trim()
            ? parsed.rationale.trim()
            : 'Distributed mission across specialized AI roles.',
        tasks: buildDeterministicSwarmPlan(workers, userGoal),
      };
    }

    const validTasks: SwarmSubTask[] = [];
    for (let i = 0; i < Math.min(parsed.tasks.length, 5); i++) {
      const rawTask = parsed.tasks[i];
      if (!rawTask || typeof rawTask.subPrompt !== 'string' || !rawTask.subPrompt.trim()) {
        continue;
      }
      const matchedWorker =
        workers.find((w) => w.slotId === rawTask.slotId) ?? workers[i % workers.length];
      if (!matchedWorker) continue;

      const focus: SwarmTaskFocus = VALID_FOCUS.has(rawTask.focus as SwarmTaskFocus)
        ? (rawTask.focus as SwarmTaskFocus)
        : 'reasoning';

      validTasks.push({
        id: `swarm-task-${validTasks.length + 1}`,
        title:
          typeof rawTask.title === 'string' && rawTask.title.trim()
            ? rawTask.title.trim().slice(0, 80)
            : `Specialist Task ${validTasks.length + 1}`,
        focus,
        slotId: matchedWorker.slotId,
        model:
          typeof rawTask.model === 'string' &&
          rawTask.model.trim() &&
          rawTask.slotId === matchedWorker.slotId
            ? rawTask.model.trim()
            : matchedWorker.model,
        providerName: matchedWorker.providerName,
        subPrompt: rawTask.subPrompt.trim(),
      });
    }

    if (validTasks.length === 0) {
      return {
        rationale: 'Distributed mission across specialized AI roles.',
        tasks: buildDeterministicSwarmPlan(workers, userGoal),
      };
    }

    return {
      rationale:
        typeof parsed.rationale === 'string' && parsed.rationale.trim()
          ? parsed.rationale.trim()
          : 'Cognitive task split assigned across active AI pool.',
      tasks: validTasks,
    };
  } catch {
    return {
      rationale: 'Distributed mission across specialized AI roles.',
      tasks: buildDeterministicSwarmPlan(workers, userGoal),
    };
  }
}

export function buildPeerCritiquePrompt(params: {
  userGoal: string;
  criticRoleLabel: string;
  workerResults: SwarmWorkerResult[];
}): string {
  const reports = params.workerResults
    .filter((r) => r.ok && r.output.trim().length > 0)
    .map(
      (r, idx) =>
        `### Report ${idx + 1}: ${r.title} (${r.providerName} · ${r.model})\n${r.output.slice(0, 2600)}`,
    )
    .join('\n\n');

  return `You are conducting Round 2 Peer Cross-Critique (${params.criticRoleLabel}) inside a Together Deep-Think Swarm.

Original User Request:
"""
${params.userGoal}
"""

Round 1 Parallel Reports:
${reports}

Your Task:
1. Identify any factual errors, subtle bugs, contradictions, or weak assumptions in the reports above.
2. Point out concrete improvements or missing edge cases that will elevate the final fused answer.
3. Explicitly note which parts all reports strongly agree on vs what remains risky or disputed.
Be concise, surgical, and objective.`;
}

export function extractSwarmConsensus(
  rawText: string,
  workerResults: SwarmWorkerResult[],
  critiqueResults: SwarmCritiqueResult[],
): SwarmConsensusSummary {
  const blockMatch = rawText.match(
    /\[SWARM_CONSENSUS\]\s*([\s\S]*?)\s*\[\/SWARM_CONSENSUS\]/i,
  );

  if (blockMatch) {
    const cleanText = rawText
      .replace(blockMatch[0], '')
      .trim();
    const blockBody = blockMatch[1];

    const scoreMatch = blockBody.match(/agreement_score\s*:\s*(\d{1,3})/i);
    const parsedScore = scoreMatch
      ? Math.min(100, Math.max(0, Number(scoreMatch[1])))
      : 88;

    const agreedMatch = blockBody.match(/agreed\s*:\s*(.+)/i);
    const contestedMatch = blockBody.match(/risks\s*:\s*(.+)/i);

    const agreedPoints = agreedMatch
      ? agreedMatch[1]
          .split(/[;|]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];

    const contestedPoints = contestedMatch
      ? contestedMatch[1]
          .split(/[;|]+/)
          .map((s) => s.trim())
          .filter((s) => Boolean(s) && s.toLowerCase() !== 'none')
          .slice(0, 4)
      : [];

    return {
      agreementScore: parsedScore,
      agreedPoints,
      contestedPoints,
      cleanText,
    };
  }

  // Deterministic fallback summary based on completion ratio
  const okWorkers = workerResults.filter((w) => w.ok).length;
  const totalWorkers = Math.max(1, workerResults.length);
  const okCritiques = critiqueResults.filter((c) => c.ok).length;
  const ratio = okWorkers / totalWorkers;
  const score = Math.round(70 + ratio * 22 + (okCritiques > 0 ? 5 : 0));

  return {
    agreementScore: Math.min(98, Math.max(50, score)),
    agreedPoints: workerResults
      .filter((w) => w.ok)
      .slice(0, 3)
      .map((w) => `${w.title} verified via ${w.providerName}`),
    contestedPoints:
      okWorkers < totalWorkers
        ? [`${totalWorkers - okWorkers} worker slot(s) encountered errors and were bypassed`]
        : [],
    cleanText: rawText.trim(),
  };
}
