import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSwarmRosterFromPool,
  classifyErrorCooldownMs,
  classifySlotCapabilities,
  clearPoolHealthForTests,
  getPoolSnapshot,
  isSlotInCooldown,
  markSlotError,
  markSlotSuccess,
  rankCandidateTargetsWithPool,
  resetPoolCooldowns,
  type PoolSlotInput,
} from './keyPool.ts';

function makeSlot(
  slotId: string,
  provider: PoolSlotInput['provider'],
  providerName: string,
  models: string[],
): PoolSlotInput {
  return {
    slotId,
    label: `${providerName} (${slotId})`,
    provider,
    providerName,
    apiKey: `secret-${slotId}`,
    defaultModels: models.map((id) => ({
      id,
      label: id,
      description: 'Test model',
      supportsThinking: id.includes('hydrogen') || id.includes('sonnet') || id.includes('o3'),
      supportsSearch: provider === 'gemini' || providerName.toLowerCase().includes('perplexity'),
      supportsImages: true,
    })),
  };
}

test('classifies provider capabilities accurately across speed, search, and reasoning', () => {
  const groq = classifySlotCapabilities({
    provider: 'openai-compatible',
    providerName: 'Groq',
    defaultModels: [{id: 'llama-3.3-70b-versatile'}],
  });
  assert.equal(groq.primaryRole, 'speed');
  assert.ok(groq.capabilities.includes('speed'));

  const perplexity = classifySlotCapabilities({
    provider: 'openai-compatible',
    providerName: 'Perplexity',
    defaultModels: [{id: 'sonar-pro', supportsSearch: true}],
  });
  assert.equal(perplexity.primaryRole, 'search');
  assert.ok(perplexity.capabilities.includes('search'));

  const gemini = classifySlotCapabilities({
    provider: 'gemini',
    providerName: 'Google Gemini',
    defaultModels: [{id: 'gemini-4-hydrogen', supportsThinking: true, supportsSearch: true}],
  });
  assert.equal(gemini.primaryRole, 'reasoning');
  assert.ok(gemini.capabilities.includes('search'));
  assert.ok(gemini.capabilities.includes('reasoning'));
});

test('puts rate-limited 429 slot into cooldown and rotates healthy candidates ahead of it', () => {
  clearPoolHealthForTests();
  const s1 = makeSlot('gemini-1', 'gemini', 'Google Gemini', ['gemini-4-hydrogen']);
  const s2 = makeSlot('gemini-2', 'gemini', 'Google Gemini', ['gemini-4-hydrogen']);
  const slots = [s1, s2];

  const t0 = 1_000_000;
  markSlotSuccess('gemini-1', 320, t0);
  markSlotSuccess('gemini-2', 410, t0);
  assert.equal(isSlotInCooldown('gemini-1', t0), false);

  // Trigger 429 rate limit on gemini-1
  markSlotError('gemini-1', new Error('RESOURCE_EXHAUSTED 429 quota hit'), t0 + 100);
  assert.equal(isSlotInCooldown('gemini-1', t0 + 200), true);
  assert.equal(isSlotInCooldown('gemini-2', t0 + 200), false);

  const ranked = rankCandidateTargetsWithPool(
    [
      {slotId: 'gemini-1', model: 'gemini-4-hydrogen'},
      {slotId: 'gemini-2', model: 'gemini-4-hydrogen'},
    ],
    slots,
    t0 + 200,
  );
  assert.equal(ranked[0].slotId, 'gemini-2');
  assert.equal(ranked[1].slotId, 'gemini-1');

  // Cooldown expires after 45s
  assert.equal(isSlotInCooldown('gemini-1', t0 + 50_000), false);
});

test('pool snapshot reports healthy, cooldown, and latency stats and resets cleanly', () => {
  clearPoolHealthForTests();
  const s1 = makeSlot('groq-1', 'openai-compatible', 'Groq', ['llama-3.3-70b-versatile']);
  const s2 = makeSlot('claude-1', 'anthropic', 'Anthropic Claude', ['claude-sonnet-4-20250514']);
  const now = 2_000_000;

  markSlotSuccess('groq-1', 150, now);
  markSlotError('claude-1', new Error('429 rate limit exceeded'), now);

  const snap = getPoolSnapshot([s1, s2], now + 100);
  assert.equal(snap.totalKeys, 2);
  assert.equal(snap.healthyKeys, 1);
  assert.equal(snap.cooldownKeys, 1);
  assert.equal(snap.totalCalls, 2);
  assert.equal(snap.avgLatencyMs, 150);

  resetPoolCooldowns();
  const afterReset = getPoolSnapshot([s1, s2], now + 200);
  assert.equal(afterReset.healthyKeys, 2);
  assert.equal(afterReset.cooldownKeys, 0);
});

test('buildSwarmRosterFromPool utilizes diverse active keys and selects synthesizer + speed racers', () => {
  clearPoolHealthForTests();
  const groq = makeSlot('groq-1', 'openai-compatible', 'Groq', ['llama-3.3-70b-versatile']);
  const gemini = makeSlot('gemini-1', 'gemini', 'Google Gemini', [
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
  ]);
  const deepseek = makeSlot('deepseek-1', 'openai-compatible', 'DeepSeek', ['deepseek-reasoner']);

  const roster = buildSwarmRosterFromPool([groq, gemini, deepseek]);
  assert.equal(roster.workers.length, 3);
  assert.ok(roster.speedRacers.length >= 2);
  assert.ok(['gemini-1', 'deepseek-1'].includes(roster.synthesizer.slotId));
  assert.ok(roster.fallbacks.length >= 2);
});

test('classifyErrorCooldownMs recognizes transient 429, 503, and 401 errors', () => {
  assert.equal(classifyErrorCooldownMs(new Error('429 too many requests')).isCooldownWorthy, true);
  assert.equal(classifyErrorCooldownMs(new Error('503 overloaded')).isCooldownWorthy, true);
  assert.equal(classifyErrorCooldownMs(new Error('401 unauthorized')).isCooldownWorthy, true);
  assert.equal(classifyErrorCooldownMs(new Error('invalid JSON body')).isCooldownWorthy, false);
});
