import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicSwarmPlan,
  buildPeerCritiquePrompt,
  extractSwarmConsensus,
  parseSwarmPlan,
  shouldUseFastRaceMode,
  type SwarmWorkerDescriptor,
} from './swarmLogic.ts';

const SAMPLE_WORKERS: SwarmWorkerDescriptor[] = [
  {
    slotId: 'gemini-default',
    model: 'gemini-4-hydrogen',
    providerName: 'Google Gemini',
    label: 'Google Gemini · Gemini 4 Hydrogen',
    role: 'reasoning',
  },
  {
    slotId: 'groq-1',
    model: 'llama-3.3-70b-versatile',
    providerName: 'Groq',
    label: 'Groq · Llama 3.3 70B',
    role: 'speed',
  },
];

test('shouldUseFastRaceMode selects speed race for short casual queries and deep mesh for complex tasks', () => {
  assert.equal(shouldUseFastRaceMode('What is the capital of Japan?', false), true);
  assert.equal(
    shouldUseFastRaceMode(
      'Architect a multi-tenant SQLite vs Postgres failover strategy with benchmarks',
      false,
    ),
    false,
  );
  assert.equal(shouldUseFastRaceMode('Explain architecture', false), false);
  assert.equal(shouldUseFastRaceMode('Hello', true), false);
  assert.equal(
    shouldUseFastRaceMode('Design a complex distributed lock manager', false, true),
    true,
  );
});

test('parseSwarmPlan parses valid JSON plans and maps workers cleanly', () => {
  const rawJson = `Here is the split:
  {
    "rationale": "Split architecture and latency analysis",
    "tasks": [
      {
        "title": "System Blueprint",
        "focus": "reasoning",
        "slotId": "gemini-default",
        "model": "gemini-4-hydrogen",
        "subPrompt": "Design the core state machine"
      },
      {
        "title": "Fast Edge Case Pass",
        "focus": "audit",
        "slotId": "groq-1",
        "model": "llama-3.3-70b-versatile",
        "subPrompt": "Audit concurrency risks"
      }
    ]
  }`;

  const parsed = parseSwarmPlan(rawJson, SAMPLE_WORKERS, 'Design a state machine');
  assert.equal(parsed.rationale, 'Split architecture and latency analysis');
  assert.equal(parsed.tasks.length, 2);
  assert.equal(parsed.tasks[0].slotId, 'gemini-default');
  assert.equal(parsed.tasks[1].focus, 'audit');
});

test('parseSwarmPlan falls back deterministically when planner emits malformed output', () => {
  const parsed = parseSwarmPlan('not json at all', SAMPLE_WORKERS, 'Build resilient billing');
  assert.ok(parsed.tasks.length >= 2);
  assert.equal(parsed.tasks[0].id, 'swarm-task-1');
  assert.ok(parsed.tasks[0].subPrompt.includes('Build resilient billing'));
});

test('buildDeterministicSwarmPlan produces balanced roles even with 1 worker', () => {
  const tasks = buildDeterministicSwarmPlan([SAMPLE_WORKERS[0]], 'Analyze database sharding');
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].slotId, 'gemini-default');
  assert.equal(tasks[1].slotId, 'gemini-default');
});

test('buildPeerCritiquePrompt includes all successful Round 1 worker outputs', () => {
  const prompt = buildPeerCritiquePrompt({
    userGoal: 'Create a rate limiter',
    criticRoleLabel: 'Security Challenger',
    workerResults: [
      {
        taskId: 't1',
        title: 'Token Bucket',
        focus: 'reasoning',
        slotId: 'gemini-default',
        model: 'gemini-4-hydrogen',
        providerName: 'Google Gemini',
        output: 'Use Redis INCR with TTL.',
        durationMs: 420,
        ok: true,
      },
      {
        taskId: 't2',
        title: 'Broken Worker',
        focus: 'speed',
        slotId: 'groq-1',
        model: 'llama-3.3-70b-versatile',
        providerName: 'Groq',
        output: '429 error',
        durationMs: 110,
        ok: false,
      },
    ],
  });

  assert.ok(prompt.includes('Security Challenger'));
  assert.ok(prompt.includes('Use Redis INCR with TTL.'));
  assert.equal(prompt.includes('Broken Worker'), false);
});

test('extractSwarmConsensus strips [SWARM_CONSENSUS] tag cleanly and parses scores/lists', () => {
  const raw = `Here is the unified architectural solution.

[SWARM_CONSENSUS]
agreement_score: 94
agreed: Token bucket fits burst traffic ; Use atomic Lua script
risks: Single Redis instance failover ; Clock drift
[/SWARM_CONSENSUS]`;

  const extracted = extractSwarmConsensus(raw, [], []);
  assert.equal(extracted.agreementScore, 94);
  assert.deepEqual(extracted.agreedPoints, [
    'Token bucket fits burst traffic',
    'Use atomic Lua script',
  ]);
  assert.deepEqual(extracted.contestedPoints, [
    'Single Redis instance failover',
    'Clock drift',
  ]);
  assert.equal(extracted.cleanText, 'Here is the unified architectural solution.');
});
