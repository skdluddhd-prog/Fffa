import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearMissionsForTests,
  computeNextRunAt,
  createAutonomousMission,
  getAutonomousMissionsSnapshot,
  isMissionDue,
  markMissionReportsRead,
  runAutonomousMissionNow,
  sanitizeMissionCreate,
  updateAutonomousMission,
} from './autonomousMissions.ts';
import {clearBlackboards} from './blackboard.ts';

test('computeNextRunAt and isMissionDue handle manual vs scheduled cadences accurately', () => {
  const baseMs = 1_700_000_000_000;
  assert.equal(computeNextRunAt('manual', baseMs), null);
  const next15m = computeNextRunAt('15m', baseMs);
  assert.ok(next15m);
  assert.equal(Date.parse(next15m), baseMs + 15 * 60_000);

  clearMissionsForTests();
  const created = createAutonomousMission({
    title: 'Scheduled Digest',
    goal: 'Check Scratchpad notes and compute checksum',
    cadence: '1h',
    enabled: true,
    enableTools: true,
    fastRace: false,
    saveToScratchpad: false,
  });

  assert.equal(isMissionDue(created, baseMs), false);
  const dueFutureMs = Date.parse(created.nextRunAt!) + 1000;
  assert.equal(isMissionDue(created, dueFutureMs), true);

  const paused = updateAutonomousMission(created.id, {enabled: false});
  assert.ok(paused);
  assert.equal(isMissionDue(paused, dueFutureMs), false);
});

test('sanitizeMissionCreate rejects invalid inputs and accepts clean mission configs', () => {
  const badTitle = sanitizeMissionCreate({title: 'ab', goal: 'Long enough goal', cadence: '1h'});
  assert.equal(badTitle.ok, false);

  const badGoal = sanitizeMissionCreate({title: 'Valid Title', goal: 'tiny', cadence: '1h'});
  assert.equal(badGoal.ok, false);

  const ok = sanitizeMissionCreate({
    title: '  Nightly Repo Health Audit  ',
    goal: '  Inspect Second Brain architecture notes and Scratchpad priorities  ',
    cadence: '6h',
    enabled: true,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.title, 'Nightly Repo Health Audit');
    assert.equal(ok.value.cadence, '6h');
    assert.equal(ok.value.enabled, true);
    assert.equal(ok.value.enableTools, true);
  }
});

test('autonomous mission executes OS-Tools standby pass into Shared Blackboard and tracks unread briefings', async () => {
  clearMissionsForTests();
  clearBlackboards();

  const mission = createAutonomousMission({
    title: 'Architecture & Calc Wakeup',
    goal: 'Search workspace knowledge for architecture and calculate 2 ** 10 + 42',
    cadence: '1h',
    enabled: true,
    enableTools: true,
    fastRace: false,
    saveToScratchpad: true,
  });

  const result = await runAutonomousMissionNow({
    missionId: mission.id,
    workspaceContext: {
      notes: [
        {
          id: 'n1',
          title: 'Architecture Decisions',
          content: 'Use Kestrel multi-tier persistence and shared blackboard coordination.',
        },
      ],
      brainDocs: [],
    },
  });

  assert.equal(result.mission.status, 'completed');
  assert.equal(result.mission.runCount, 1);
  assert.ok(result.mission.lastBlackboardId);
  assert.equal(result.report.status, 'completed');
  assert.equal(result.report.unread, true);
  assert.ok(result.report.toolsCount >= 1);
  assert.ok(result.report.sideEffectNote?.title.includes('Architecture & Calc Wakeup'));
  assert.ok(result.blackboard && result.blackboard.counts.total >= 1);

  const beforeRead = getAutonomousMissionsSnapshot();
  assert.equal(beforeRead.unreadCount, 1);

  const marked = markMissionReportsRead(result.report.id);
  assert.equal(marked.markedCount, 1);
  assert.equal(getAutonomousMissionsSnapshot().unreadCount, 0);
});
