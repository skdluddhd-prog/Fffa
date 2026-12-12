import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectDeterministicToolRequests,
  extractOsActions,
  parseSwarmToolRequests,
  runSandboxedJs,
  sanitizeOsToolName,
  searchWorkspaceKnowledge,
} from './osTools';

test('runSandboxedJs evaluates deterministic math and blocks Node globals', () => {
  const okRes = runSandboxedJs('const x = 2 ** 10; console.log("pow", x); x + 42');
  assert.equal(okRes.ok, true);
  assert.ok(okRes.output.includes('1066'));
  assert.ok(okRes.logs[0].includes('pow 1024'));

  const blocked = runSandboxedJs('typeof process === "undefined" && typeof require === "undefined"');
  assert.equal(blocked.ok, true);
  assert.ok(blocked.output.includes('true'));

  const timeoutOrBad = runSandboxedJs('while (true) {}');
  assert.equal(timeoutOrBad.ok, false);
});

test('searchWorkspaceKnowledge scores Scratchpad and Second Brain documents accurately', () => {
  const hits = searchWorkspaceKnowledge('payment ledger shard', {
    notes: [
      {id: 'n1', title: 'Grocery list', content: 'Milk, eggs, bread'},
      {id: 'n2', title: 'Payment Ledger Spec', content: 'Double-entry ledger with shard keys'},
    ],
    brainDocs: [
      {id: 'b1', title: 'Database Architecture', content: 'Postgres shard partitioning notes'},
    ],
  });

  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, 'n2');
  assert.equal(hits[0].source, 'scratchpad');
});

test('parseSwarmToolRequests and sanitizeOsToolName filter invalid tools safely', () => {
  assert.equal(sanitizeOsToolName('web_fetch_url'), 'web_fetch_url');
  assert.equal(sanitizeOsToolName('rm_rf_shell'), null);

  const parsed = parseSwarmToolRequests(`{
    "toolCalls": [
      {"tool": "run_sandbox_js", "input": "12 * 12"},
      {"tool": "invalid_tool", "input": "hack"}
    ]
  }`);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].tool, 'run_sandbox_js');
});

test('detectDeterministicToolRequests extracts URLs and extractOsActions strips action tags cleanly', () => {
  const autoReqs = detectDeterministicToolRequests(
    'Please inspect https://example.com/api-spec and compare against my notes',
    {notes: [{id: '1', title: 'API Spec', content: 'Auth endpoints'}]},
  );
  assert.ok(autoReqs.some((r) => r.tool === 'web_fetch_url'));
  assert.ok(autoReqs.some((r) => r.tool === 'search_knowledge'));

  const {cleanText, actions} = extractOsActions(
    'Final answer ready.\n[OS_ACTION]\nsave_note: Architecture Blueprint | Use shard keys\n[/OS_ACTION]',
  );
  assert.equal(cleanText, 'Final answer ready.');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].tool, 'save_note');
});
