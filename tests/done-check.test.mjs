// Tests for hooks/done-check.mjs (Stop hook).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture, runHook, pass, fail } from './helpers.mjs';
import { claimsDone, hasCheckEvidence } from '../hooks/done-check.mjs';

const stop = (f, extra = {}) => runHook('done-check.mjs', { hook_event_name: 'Stop', session_id: 's1', cwd: f.repo, stop_hook_active: false, last_assistant_message: '', ...extra }, f);
const blocked = r => r.status === 0 && r.stdout.trim() !== '' && JSON.parse(r.stdout).decision === 'block';
const evidence = 'Fixed the bug.\n\n```\n$ npm test\n# pass 12\n# fail 0\n```';

function withRepo(settings, fn) {
  const f = fixture({ settings });
  try { fn(f); } finally { f.cleanup(); }
}

test('blocks a claim of done that quotes no check output', () => withRepo(null, f => {
  const r = stop(f, { last_assistant_message: 'All done! The feature is implemented.' });
  assert.ok(blocked(r), r.stdout + r.stderr);
  assert.match(JSON.parse(r.stdout).reason, /quotes no check output/);
}));

test('allows a claim of done that quotes the check and its result', () => withRepo({ commands: { test: pass } }, f => {
  const r = stop(f, { last_assistant_message: evidence });
  assert.equal(r.stdout, '', r.stdout);
}));

test('allows a turn that claims nothing on a clean tree, without running tests', () => withRepo({ commands: { test: fail } }, f => {
  const r = stop(f, { last_assistant_message: 'Here is how the parser works.' });
  assert.equal(r.stdout, '');
}));

test('blocks when the tree changed and the tests fail, and shows the failure', () => withRepo({ commands: { test: fail } }, f => {
  writeFileSync(path.join(f.repo, 'src.js'), 'export const x = 1;\n');
  const r = stop(f, { last_assistant_message: 'I edited src.js.' });
  assert.ok(blocked(r));
  assert.match(JSON.parse(r.stdout).reason, /1 test failed: adds numbers/);
}));

test('does not re-test or block again on a tree that has not changed since the last run', () => withRepo({ commands: { test: fail } }, f => {
  writeFileSync(path.join(f.repo, 'src.js'), 'export const x = 1;\n');
  assert.ok(blocked(stop(f, { session_id: 'a' })));
  assert.equal(stop(f, { session_id: 'b' }).stdout, '', 'same tree, nothing new to report');
  writeFileSync(path.join(f.repo, 'src.js'), 'export const x = 2;\n');
  assert.ok(blocked(stop(f, { session_id: 'c' })), 'a changed tree is tested again');
}));

test('never blocks twice in a row: stop_hook_active, then the marker', () => withRepo(null, f => {
  const msg = { last_assistant_message: 'Done.' };
  assert.equal(stop(f, { ...msg, stop_hook_active: true }).stdout, '');
  assert.ok(blocked(stop(f, msg)));
  assert.equal(stop(f, msg).stdout, '', 'the marker from the first block lets the second stop through');
  assert.ok(blocked(stop(f, msg)), 'after an allowed stop, a new claim is checked again');
}));

test('blocks on a likely secret in uncommitted changes, without printing it', () => withRepo(null, f => {
  const fake = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  writeFileSync(path.join(f.repo, 'config.js'), `export const key = "${fake}";\n`);
  const r = stop(f, { last_assistant_message: 'Wired up the client.' });
  assert.ok(blocked(r));
  assert.match(JSON.parse(r.stdout).reason, /config\.js: AWS access key id/);
  assert.ok(!r.stdout.includes(fake));
}));

test('lets the turn end during a merge', () => withRepo(null, f => {
  writeFileSync(path.join(f.repo, '.git', 'MERGE_HEAD'), '0000000000000000000000000000000000000000\n');
  assert.equal(stop(f, { last_assistant_message: 'Done.' }).stdout, '');
}));

test('fails open when the settings file is broken', () => withRepo(null, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), '{not json');
  const r = stop(f, { last_assistant_message: 'Done.' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /done-check: skipped/);
}));

test('allows everything outside a git repository and when switched off', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'no-git-'));
  const f = { repo: dir, config: dir, state: dir };
  assert.equal(stop(f, { last_assistant_message: 'Done.' }).stdout, '');
  withRepo({ done_check: false }, g => assert.equal(stop(g, { last_assistant_message: 'Done.' }).stdout, ''));
  withRepo(null, g => {
    const r = runHook('done-check.mjs', { session_id: 'x', cwd: g.repo, last_assistant_message: 'Done.' }, g, [], { AGENT_HARNESS_DONE_CHECK: 'off' });
    assert.equal(r.stdout, '');
  });
});

test('writes its marker under the state folder', () => withRepo(null, f => {
  stop(f, { session_id: 'abc/../def', last_assistant_message: 'Done.' });
  const markers = readdirSync(path.join(f.state, 'done-check'));
  assert.equal(markers.length, 1);
  assert.ok(!markers[0].includes('/'));
  assert.ok(existsSync(path.join(f.state, 'done-check', markers[0])));
}));

test('claimsDone and hasCheckEvidence', () => {
  assert.ok(claimsDone('The fix is complete.'));
  assert.ok(claimsDone('All tests pass now'));
  assert.ok(!claimsDone('This is not done yet.'));
  assert.ok(!claimsDone("I haven't finished the migration."));
  assert.ok(!claimsDone('Here is the plan for the parser.'));
  assert.ok(hasCheckEvidence(evidence));
  assert.ok(hasCheckEvidence('Ran `node --test`: 14 passed, 0 failed.'));
  assert.ok(!hasCheckEvidence('I ran the tests and they pass.'));
  assert.ok(!hasCheckEvidence('```js\nconst a = 1;\n```'));
});

test('runs test_setup before the tests and reports a failed setup as such', () => withRepo({ commands: { test_setup: 'node -e "process.exit(3)"', test: pass } }, f => {
  writeFileSync(path.join(f.repo, 'a.js'), 'x\n');
  const r = stop(f);
  assert.ok(blocked(r), r.stdout + r.stderr);
  assert.match(JSON.parse(r.stdout).reason, /test setup command fails .*so the tests did not run/);
}));
