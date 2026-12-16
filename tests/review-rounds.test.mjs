import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../hooks/review-rounds.mjs'));
const PR = 'acme/shop#12';
const REVIEW = `REVIEW_PR=${PR} codex review --base origin/main < /dev/null`;
let env;
beforeEach(() => { env = { ...process.env, REVIEW_ROUNDS_DIR: mkdtempSync(path.join(os.tmpdir(), 'rounds-')) }; });

const run = (args, input = '') => spawnSync(process.execPath, [HOOK, ...args], { env, input, encoding: 'utf8' });
const hook = (command, extra = {}) => {
  const r = run([], JSON.stringify({ tool_name: 'Bash', tool_input: { command }, ...extra }));
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : null;
};
const record = (p0, p1, p2 = 0, p3 = 0) =>
  assert.equal(run(['record', PR, '--p0', `${p0}`, '--p1', `${p1}`, '--p2', `${p2}`, '--p3', `${p3}`]).status, 0);

test('a round that found only P2 and P3 is the last one', () => {
  assert.equal(hook(REVIEW), null);
  record(0, 0, 4, 2);
  assert.match(hook(REVIEW), /No more review rounds.*round 1 found no P0 or P1 \(4 P2, 2 P3\)/);
});

test('a clean round is also the last one', () => {
  hook(REVIEW);
  record(0, 0);
  assert.match(hook(REVIEW), /No more review rounds/);
});

test('a P0 or P1 allows the next round, until one finds neither', () => {
  hook(REVIEW);
  record(0, 1);
  assert.equal(hook(REVIEW), null);
  record(1, 0);
  assert.equal(hook(REVIEW), null);
  record(0, 0, 1);
  assert.match(hook(REVIEW), /round 3 found no P0 or P1/);
});

test('the next round waits for the last result; parts of one round do not', () => {
  hook(REVIEW);
  assert.match(hook(REVIEW), /no recorded result/);
  assert.equal(hook(`REVIEW_ROUND=1 ${REVIEW}`), null);
  run(['record', PR, '--void']);
  assert.equal(hook(REVIEW), null);
});

test('only the owner allows one more round, once', () => {
  hook(REVIEW);
  record(0, 0, 1);
  assert.match(hook(`node hooks/review-rounds.mjs allow ${PR} "please"`), /The owner allows another review round/);
  assert.equal(run(['allow', PR, 'new scope']).status, 0);
  assert.equal(hook(REVIEW), null);
  record(0, 0, 1);
  assert.match(hook(REVIEW), /No more review rounds/);
});

test('the main session unlocks a round with the owner\'s words, a subagent never does', () => {
  hook(REVIEW);
  record(0, 0, 1);
  const allow = `node hooks/review-rounds.mjs allow ${PR} "new deletion code" --owner-ok "yes to one more review"`;
  assert.match(hook(allow, { agent_id: 'a1' }), /Only the main session/);
  assert.match(hook(allow.replace('yes to one more review', ' ')), /The owner allows/);
  assert.equal(hook(allow), null);
  assert.equal(run(['allow', PR, 'new deletion code', '--owner-ok', 'yes to one more review']).status, 0);
  assert.match(run(['status', PR]).stdout, /new deletion code \(owner: yes to one more review\)/);
  assert.equal(hook(REVIEW), null);
});

test('a review must name its pull request', () => {
  for (const c of ['codex review --base origin/main', '~/.local/bin/codex exec -m x "Review this diff" < /dev/null',
    'claude -p --model opus "Review the diff"', 'cd /tmp/repo && codex exec -c a=b "please review"']) {
    assert.match(hook(c), /Name the pull request/, c);
  }
  assert.equal(hook('codex exec "Review https://github.com/acme/shop/pull/7" < /dev/null'), null);
  assert.equal(hook('REVIEW_PR=acme/shop@feat/cart codex review --base origin/main'), null);
});

test('other commands pass', () => {
  for (const c of ['git status', 'echo "codex review --base main"', 'grep -rn "codex review" docs', 'codex exec "write the tests"',
    'cat > notes.md <<\'EOT\'\ncodex review --base main\nEOT', 'NOT_A_REVIEW=1 codex exec "draft a product review page"',
    'ls ~/.claude && tail review.log']) assert.equal(hook(c), null, c);
});

test('Codex input gets the deny form Codex reads, and a replayed call starts no round', () => {
  const codex = extra => run([], JSON.stringify({
    session_id: 's1', turn_id: 't1', transcript_path: null, cwd: '/tmp/shop', hook_event_name: 'PreToolUse',
    model: 'gpt-x', permission_mode: 'default', tool_name: 'Bash', tool_use_id: 'call_1',
    tool_input: { command: REVIEW }, ...extra,
  })).stdout;
  assert.equal(codex({ review_only: true }), '');
  assert.deepEqual(JSON.parse(run(['status', PR]).stdout).rounds, []);
  assert.equal(codex(), '');
  record(0, 0, 2);
  const out = JSON.parse(codex());
  // Codex marks the hook failed and runs the command when it sees any other top-level field
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /No more review rounds/);
});

test('a broken record or bad input lets the command through', () => {
  assert.equal(run([], 'not json').status, 0);
  assert.equal(run([], 'not json').stdout, '');
});

test('P0 or P1 rounds go on up to round 5, then the owner must allow more', () => {
  for (let n = 1; n <= 5; n++) {
    assert.equal(hook(REVIEW), null);
    const out = run(['record', PR, '--p0', '0', '--p1', '1', '--p2', '0', '--p3', '0']).stdout;
    if (n < 5) assert.match(out, /one more round may follow/);
    else assert.match(out, /Round 5 still found a P0 or P1.*report the open findings to the owner/);
  }
  assert.match(hook(REVIEW), /round 5 still found 0 P0 and 1 P1, and 5 rounds is the limit/);
  assert.equal(run(['allow', PR, 'a P1 fix is still open']).status, 0);
  assert.equal(hook(REVIEW), null);
  record(0, 1);
  assert.match(hook(REVIEW), /round 6 still found/);
});

test('REVIEW_MAX_ROUNDS changes the limit', () => {
  env.REVIEW_MAX_ROUNDS = '2';
  hook(REVIEW); record(1, 0);
  hook(REVIEW); record(1, 0);
  assert.match(hook(REVIEW), /2 rounds is the limit/);
});
