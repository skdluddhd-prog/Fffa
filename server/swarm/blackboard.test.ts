import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBlackboardPromptContext,
  clearBlackboards,
  clearBlackboardsForTests,
  createOrGetBlackboard,
  getBlackboardSnapshot,
  listBlackboards,
  postBlackboardEntry,
} from './blackboard';

test('creates blackboard, records categorized entries, and computes accurate counts', () => {
  clearBlackboardsForTests();

  const board = createOrGetBlackboard({
    missionId: 'mission-alpha',
    goal: 'Design distributed queue',
    sessionId: 'chat-1',
  });
  assert.equal(board.missionId, 'mission-alpha');
  assert.equal(board.counts.total, 0);

  postBlackboardEntry('mission-alpha', {
    kind: 'tool_result',
    author: 'OS Tool',
    toolName: 'search_memory',
    title: 'Workspace preference',
    content: 'Use TypeScript + Node 22 everywhere.',
  });
  postBlackboardEntry('mission-alpha', {
    kind: 'finding',
    author: 'Worker 1',
    title: 'Partition strategy',
    content: 'Shard queues by tenant key with exponential backoff.',
  });
  postBlackboardEntry('mission-alpha', {
    kind: 'risk',
    author: 'Auditor',
    title: 'Dead-letter overflow',
    content: 'Cap retry attempts at 8 before moving to DLQ.',
  });

  const snap = getBlackboardSnapshot('mission-alpha');
  assert.ok(snap);
  assert.equal(snap.counts.total, 3);
  assert.equal(snap.counts.toolResults, 1);
  assert.equal(snap.counts.findings, 1);
  assert.equal(snap.counts.risks, 1);

  const promptBlock = buildBlackboardPromptContext('mission-alpha');
  assert.ok(promptBlock.includes('SHARED SWARM BLACKBOARD'));
  assert.ok(promptBlock.includes('Partition strategy'));
  assert.ok(promptBlock.includes('Dead-letter overflow'));
});

test('lists and clears blackboards scoped by sessionId or missionId', () => {
  clearBlackboardsForTests();
  createOrGetBlackboard({missionId: 'm1', goal: 'Goal 1', sessionId: 's1'});
  createOrGetBlackboard({missionId: 'm2', goal: 'Goal 2', sessionId: 's2'});

  assert.equal(listBlackboards().length, 2);
  assert.equal(listBlackboards('s1').length, 1);

  const res = clearBlackboards('m1');
  assert.equal(res.cleared, 1);
  assert.equal(listBlackboards().length, 1);
});
