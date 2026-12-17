// Regression tests for the first review of the owner queue (hooks/owner-queue.mjs, scripts/held.mjs,
// scripts/owner-queue.mjs). Each test names the finding it covers and failed before its fix.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs, or by slow-gh.mjs, which wraps it so one kind of
// call can hang or fail. interleave.mjs is a preload that lets another writer act between a read and a write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixture, ROOT } from './helpers.mjs';

const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'owner-queue');
const FAKE_GH = path.join(FIXTURES, 'fake-gh.mjs');
const SLOW_GH = path.join(FIXTURES, 'slow-gh.mjs');
const INTERLEAVE = path.join(FIXTURES, 'interleave.mjs');
const OWNER_QUEUE = path.join(ROOT, 'scripts', 'owner-queue.mjs');
const HELD = path.join(ROOT, 'scripts', 'held.mjs');
const HOOK = path.join(ROOT, 'hooks', 'owner-queue.mjs');

// Time
const NOW = '2026-03-10T15:00:00.000Z';
const ms = iso => Date.parse(iso);
const ago = minutes => new Date(ms(NOW) - minutes * 60_000).toISOString();
const later = minutes => new Date(ms(NOW) + minutes * 60_000).toISOString();
const hours = h => h * 60;

// Fixture data
const APP = 'example-org/app';
const API = 'example-org/api';
const ME = 'dev-example';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const check = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, workflowName: 'CI' });
const GREEN = [check('test', 'SUCCESS')];
const PENDING = [check('test', 'SUCCESS'), check('e2e', '', 'IN_PROGRESS')];

function pr(repo, number, title, { idle = hours(10), created = hours(30), checks = GREEN, state = 'OPEN' } = {}) {
  return {
    repo, number, title, url: prUrl(repo, number), isDraft: false, state,
    mergedAt: state === 'MERGED' ? ago(10) : null, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    createdAt: ago(created), updatedAt: ago(idle), author: { login: ME }, headRefName: `feat/branch-${number}`,
    statusCheckRollup: checks,
  };
}

const QUIET_PRS = [pr(APP, 13, 'Fix login redirect', { checks: PENDING }), pr(APP, 40, 'Release fix', { state: 'MERGED' })];

const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 120, cleared = null } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host: 'other-host', ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
});
const CLEARED = heldItem('h-cleared-1', prUrl(APP, 40), 'Cut the release now that the fix merged?', {
  status: 'cleared', cleared: 5, added: 300, unblock: `pr-merged:${APP}#40`,
});

// Harness: a temp repo with settings, fake gh data and a held file
function setup({ prs = QUIET_PRS, runs = [], ownerQueue = {}, held = [] } = {}) {
  const f = { ...fixture({ settings: { commands: {} } }) };
  f.data = path.join(f.base, 'gh-data.json');
  f.heldFile = path.join(f.base, 'synced', 'held.jsonl');
  f.log = path.join(f.base, 'gh-calls.jsonl');
  f.bin = path.join(f.base, 'bin');
  mkdirSync(f.bin);
  mkdirSync(path.dirname(f.heldFile));
  writeFileSync(path.join(f.bin, 'gh'), '#!/bin/sh\necho "real gh called: honour OWNER_QUEUE_GH" >&2\nexit 3\n');
  chmodSync(path.join(f.bin, 'gh'), 0o755);
  f.writeData = d => writeFileSync(f.data, JSON.stringify({ viewer: ME, prs: [], runs: [], ...d }));
  f.writeData({ prs, runs });
  f.writeSettings = oq => writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({
    owner_queue: { repos: [APP, API], idle_hours: 4, author: ME, held_file: f.heldFile, ...oq },
  }));
  f.writeSettings(ownerQueue);
  if (held.length) writeFileSync(f.heldFile, held.map(h => JSON.stringify(h)).join('\n') + '\n');
  f.env = (extra = {}) => {
    const env = {
      ...process.env,
      PATH: [f.bin, path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
      AGENT_HARNESS_CONFIG_DIR: f.config,
      AGENT_HARNESS_STATE_DIR: f.state,
      OWNER_QUEUE_GH: FAKE_GH,
      OWNER_QUEUE_NOW: NOW,
      FAKE_GH_DATA: f.data,
      FAKE_GH_LOG: f.log,
    };
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'OWNER_QUEUE_BUDGET_MS', 'NODE_OPTIONS',
      'SLOW_GH_MATCH', 'SLOW_GH_SLEEP', 'FAIL_GH_MATCH']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}, nodeArgs = []) =>
    spawnSync(process.execPath, [...nodeArgs, script, ...args], { cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 60_000 });
  f.held = (args, extra) => f.cli(HELD, args, extra);
  f.digest = extra => f.cli(OWNER_QUEUE, ['digest'], extra);
  f.scan = extra => f.cli(OWNER_QUEUE, ['scan', '--json'], extra);
  f.hook = (input, extra = {}) => spawnSync(process.execPath, [HOOK], {
    cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 60_000,
    input: JSON.stringify({ session_id: 's1', cwd: f.repo, ...input }),
  });
  f.calls = () => (existsSync(f.log) ? readFileSync(f.log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).join(' ')) : []);
  return f;
}

function withSetup(opts, fn) {
  const f = setup(opts);
  try { return fn(f); } finally { f.cleanup(); }
}

const brief = r => `status=${r.status} signal=${r.signal} stdout=${JSON.stringify((r.stdout || '').slice(0, 300))} stderr=${JSON.stringify((r.stderr || '').slice(0, 300))}`;

function heldById(f) {
  const byId = new Map();
  for (const line of readFileSync(f.heldFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const prev = byId.get(o.id) || {};
    const rank = { held: 0, cleared: 1, resolved: 2 };
    byId.set(o.id, { ...prev, ...o, status: (rank[prev.status] ?? -1) > (rank[o.status] ?? -1) ? prev.status : o.status });
  }
  return byId;
}

function add(f, link, question, unblock = 'manual', now = NOW) {
  const r = f.held(['add', '--link', link, '--question', question, '--unblock', unblock], { OWNER_QUEUE_NOW: now });
  assert.equal(r.status, 0, brief(r));
  return r.stdout.trim();
}

function contextOf(r) {
  assert.equal(r.status, 0, brief(r));
  const text = (r.stdout || '').trim();
  return text ? JSON.parse(text)?.hookSpecificOutput?.additionalContext || '' : '';
}
const blockOf = r => {
  assert.equal(r.status, 0, brief(r));
  const text = (r.stdout || '').trim();
  if (!text) return null;
  const o = JSON.parse(text);
  return o.decision === 'block' ? o : null;
};
const sessionStart = (f, extra = {}, env = {}) => f.hook({ hook_event_name: 'SessionStart', source: 'startup', ...extra }, env);
const prompt = (f, now, extra = {}, env = {}) =>
  f.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'next step please', ...extra }, { OWNER_QUEUE_NOW: now, ...env });
const stop = (f, message, extra = {}, env = {}) =>
  f.hook({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: message, ...extra }, env);

// Finding 1 (P0): resolve only appends

test('finding 1: a line another writer appends while resolve runs is kept', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'Mine?');
  const other = JSON.stringify(heldItem('h-other-1', prUrl(APP, 21), 'From the other laptop?'));
  const r = f.cli(HELD, ['resolve', a], { INTERLEAVE_FILE: f.heldFile, INTERLEAVE_APPEND: other }, ['--import', INTERLEAVE]);
  assert.equal(r.status, 0, brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(a)?.status, 'resolved');
  assert.equal(byId.get('h-other-1')?.status, 'held', 'the line appended between the read and the write survives');
}));

test('finding 1: two resolves that overlap both stick', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'First?');
  const b = add(f, prUrl(APP, 21), 'Second?');
  const other = JSON.stringify([process.execPath, HELD, 'resolve', b]);
  const r = f.cli(HELD, ['resolve', a], { INTERLEAVE_FILE: f.heldFile, INTERLEAVE_RUN: other }, ['--import', INTERLEAVE]);
  assert.equal(r.status, 0, brief(r));
  assert.ok(!r.stderr.includes('other writer failed'), brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(a)?.status, 'resolved');
  assert.equal(byId.get(b)?.status, 'resolved', 'the resolve that finished in between is not undone');
}));

test('finding 1: resolve leaves every earlier byte of the file in place', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'First?');
  add(f, prUrl(APP, 21), 'Second?');
  const before = readFileSync(f.heldFile, 'utf8');
  assert.equal(f.held(['resolve', a]).status, 0);
  const after = readFileSync(f.heldFile, 'utf8');
  assert.ok(after.startsWith(before) && after.length > before.length, 'resolve appends a patch line');
  const patch = JSON.parse(after.slice(before.length).trim());
  assert.equal(patch.id, a);
  assert.equal(patch.status, 'resolved');
  assert.equal(ms(patch.resolved_at), ms(NOW));
}));

// Finding 2 (P1): unparsable lines are kept and counted

test('finding 2: an unparsable line survives a resolve, and list counts it on stderr', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'Mine?');
  const broken = '{"id":"h-broken-1","question":"Half a recor';
  appendFileSync(f.heldFile, `${broken}\n`);
  assert.equal(f.held(['resolve', a]).status, 0);
  assert.ok(readFileSync(f.heldFile, 'utf8').split('\n').includes(broken), 'the broken line is still in the file');
  const r = f.held(['list']);
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stderr, /\b1\b[^\n]*skipped|skipped[^\n]*\b1\b/i, brief(r));
}));

// Finding 3 (P1): the latest run itself must have succeeded

test('finding 3: a newer pending run after a success does not clear workflow-success', () => withSetup({
  runs: [
    { repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main', status: 'completed', conclusion: 'success',
      createdAt: ago(30), updatedAt: ago(20), databaseId: 1 },
    { repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main', status: 'in_progress', conclusion: null,
      createdAt: ago(10), updatedAt: ago(10), databaseId: 2 },
  ],
}, f => {
  const id = add(f, `https://github.com/${APP}/actions/workflows/release.yml`, 'Announce the release?', `workflow-success:${APP}@main/release.yml`, ago(60));
  const r = f.held(['check']);
  assert.equal(r.status, 0, brief(r));
  assert.equal(heldById(f).get(id).status, 'held', 'the latest run is still running');
  f.writeData({ runs: [
    { repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main', status: 'completed', conclusion: 'success',
      createdAt: ago(30), updatedAt: ago(20), databaseId: 1 },
    { repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main', status: 'completed', conclusion: 'success',
      createdAt: ago(10), updatedAt: ago(2), databaseId: 2 },
  ] });
  assert.equal(f.held(['check']).status, 0);
  assert.equal(heldById(f).get(id).status, 'cleared', 'once that run finished with success');
}));

// Finding 4 (P1): a failed check fails Stop open

test('finding 4: a gh failure on one item means no block, even with another item already cleared', () => withSetup({
  prs: [...QUIET_PRS, pr(APP, 41, 'Open one')],
  held: [CLEARED, heldItem('h-held-2', prUrl(APP, 41), 'Merge the next one?', { unblock: `pr-merged:${APP}#41` })],
}, f => {
  const r = stop(f, 'Refactored the parser.', {}, { FAKE_GH_FAIL: '1' });
  assert.equal(blockOf(r), null, brief(r));
  assert.equal(r.stderr.trim().split('\n').filter(Boolean).length, 1, `one stderr line: ${brief(r)}`);
  // Nothing was marked raised: once gh answers, the cleared item blocks.
  assert.ok(blockOf(stop(f, 'Refactored the parser again.', {}, { OWNER_QUEUE_NOW: later(15) })), 'the cleared item still blocks later');
}));

// Finding 5 (P1): only a mention counts as raising

test('finding 5: block, allow while stop_hook_active, then block again on a later stop', () => withSetup({ held: [CLEARED] }, f => {
  assert.ok(blockOf(stop(f, 'Updated the README.')), 'first stop blocks');
  assert.equal(blockOf(stop(f, 'Still on the README.', { stop_hook_active: true })), null, 'the stop right after a block is let through');
  assert.ok(blockOf(stop(f, 'Moved on to the tests.')), 'a later stop that still omits the question blocks again');
  assert.equal(blockOf(stop(f, 'Moved on to the tests.')), null, 'but never twice in a row');
  assert.equal(blockOf(stop(f, `Asking again: ${CLEARED.question} ${CLEARED.link}`)), null);
  assert.equal(blockOf(stop(f, 'Tidied the tests.')), null, 'once mentioned, it counts as raised');
}));

// Finding 6 (P1): the mention check matches the item's own reference only

test('finding 6: a reference in another repository whose name ends the same does not count', () => withSetup({ held: [CLEARED] }, f => {
  assert.ok(blockOf(stop(f, `my${APP}#40 closed, nothing else to report.`)), 'my-example-org/app#40 is not example-org/app#40');
}));

test('finding 6: naming only the blocker does not count as asking the question', () => withSetup({
  prs: [...QUIET_PRS, pr(APP, 41, 'Blocker', { state: 'MERGED' })],
  held: [{ ...CLEARED, unblock: `pr-merged:${APP}#41` }],
}, f => {
  assert.ok(blockOf(stop(f, `${APP}#41 merged, so the blocker is gone.`)), 'the blocker is not the item');
}));

test('finding 6: the item reference after punctuation still counts', () => withSetup({ held: [CLEARED] }, f => {
  assert.equal(blockOf(stop(f, `Can I cut the release (${APP}#40)?`)), null);
}));

// Finding 7 (P1): a slow condition cannot starve the rest

test('finding 7: with condition A always hanging, B and the scan are still evaluated within 3 calls', () => withSetup({
  prs: [pr(APP, 61, 'Blocker B', { state: 'MERGED' }), pr(APP, 12, 'Green and idle', { idle: hours(9) })],
  held: [
    heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `pr-merged:${APP}#60` }),
    heldItem('h-b', prUrl(APP, 71), 'Question B?', { unblock: `pr-merged:${APP}#61` }),
  ],
}, f => {
  const env = { OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'view 60 ', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1500' };
  let seen = '';
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    seen = contextOf(sessionStart(f, { session_id: `s${i}` }, env));
    assert.ok(Date.now() - t < 1500 + 1000, `call ${i + 1} stays inside the budget: ${Date.now() - t} ms`);
  }
  const calls = f.calls();
  assert.ok(calls.some(c => c.startsWith('pr view 61 ')), `B was checked: ${calls.join(' / ')}`);
  assert.ok(calls.some(c => c.startsWith('pr list ')), `the scan ran: ${calls.join(' / ')}`);
  assert.equal(heldById(f).get('h-b').status, 'cleared');
  assert.ok(seen.includes(prUrl(APP, 12)), `the scan result is shown: ${seen.slice(0, 300)}`);
}));

// Finding 8 (P1): the digest shows a failed scan or check

test('finding 8: a failed scan prints a "Could not check" line even when nothing else would print', () => withSetup({
  ownerQueue: { repos: [APP] },
}, f => {
  const r = f.digest({ FAKE_GH_FAIL: '1' });
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: .*example-org\/app.*_$/m, brief(r));
}));

test('finding 8: a failed held check prints a "Could not check" line', () => withSetup({
  prs: [pr(APP, 13, 'Fix login redirect', { checks: PENDING })],
  held: [heldItem('h-young-1', prUrl(APP, 20), 'Recent question?', { added: 30, unblock: `pr-merged:${APP}#21` })],
}, f => {
  const r = f.digest({ OWNER_QUEUE_GH: SLOW_GH, FAIL_GH_MATCH: 'pr view' });
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: .*h-young-1.*_$/m, brief(r));
}));

// Finding 9 (P2): every open pull request is classified

test('finding 9: a green idle pull request beyond the first 100 is still found', () => {
  const prs = [pr(APP, 1, 'Oldest, green and idle', { created: hours(500), idle: hours(9) })];
  for (let n = 2; n <= 101; n++) prs.push(pr(APP, n, `Recent ${n}`, { created: hours(100) - n, idle: 30 }));
  withSetup({ prs, ownerQueue: { repos: [APP] } }, f => {
    const out = JSON.parse(f.scan().stdout);
    assert.equal(out.items.length, 101);
    assert.equal(out.items.find(i => i.number === 1)?.class, 'waiting');
    assert.ok(!out.incomplete, 'a complete scan does not say incomplete');
  });
});

test('finding 9: a scan that hits the limit says it is incomplete, with a reason', () => {
  const prs = [];
  for (let n = 1; n <= 1001; n++) prs.push(pr(APP, n, `PR ${n}`, { created: hours(2000) - n, idle: 30 }));
  withSetup({ prs, ownerQueue: { repos: [APP] } }, f => {
    const out = JSON.parse(f.scan().stdout);
    assert.equal(out.incomplete, true, JSON.stringify(out).slice(0, 200));
    assert.match(String(out.incomplete_reason || ''), /example-org\/app/);
  });
});

// Finding 10 (P2): the scan cache follows the settings

test('finding 10: a cached scan is not reused after the repos setting changes', () => withSetup({
  prs: [pr(APP, 12, 'App change', { idle: hours(9) }), pr(API, 9, 'Api change', { idle: hours(9) })],
  ownerQueue: { repos: [APP] },
}, f => {
  assert.ok(contextOf(sessionStart(f)).includes(prUrl(APP, 12)));
  f.writeSettings({ repos: [API] });
  const ctx = contextOf(sessionStart(f, { session_id: 's2' }, { OWNER_QUEUE_NOW: later(5) }));
  assert.ok(!ctx.includes(prUrl(APP, 12)), `the old repo is gone: ${ctx.slice(0, 300)}`);
  assert.ok(ctx.includes(prUrl(API, 9)), `the new repo is scanned: ${ctx.slice(0, 300)}`);
}));

test('finding 10: a cached scan is not reused after the author or idle_hours changes', () => withSetup({
  prs: [pr(APP, 12, 'App change', { idle: hours(5) })], ownerQueue: { repos: [APP] },
}, f => {
  assert.ok(contextOf(sessionStart(f)).includes(prUrl(APP, 12)));
  f.writeSettings({ repos: [APP], idle_hours: 8 });
  assert.equal(contextOf(sessionStart(f, { session_id: 's2' }, { OWNER_QUEUE_NOW: later(5) })), '', 'idle 5h is under 8h');
  f.writeSettings({ repos: [APP], author: 'someone-else' });
  assert.equal(contextOf(sessionStart(f, { session_id: 's3' }, { OWNER_QUEUE_NOW: later(6) })), '', 'not their pull request');
}));

// Finding 11 (P2): notices and stop reasons are bounded, and only shown items count as sent

const manyCleared = (n, size) => Array.from({ length: n }, (_, k) => heldItem(`h-many-${k}`, prUrl(APP, 100 + k),
  `Question ${k}: ${'please decide on this point '.repeat(Math.ceil(size / 28))}`.slice(0, size), {
    status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40`,
  }));

test('finding 11: a queue larger than the notice limit ends with "+N more", and the rest come on later prompts', () => withSetup({
  held: manyCleared(60, 400),
}, f => {
  const seen = new Set();
  const first = contextOf(prompt(f, NOW));
  assert.ok(first.length <= 10_000, `bounded: ${first.length}`);
  assert.match(first, /\+\d+ more: run .*held\.mjs.* list/);
  for (let k = 0; k < 60; k++) if (first.includes(prUrl(APP, 100 + k))) seen.add(k);
  assert.ok(seen.size > 0 && seen.size < 60, `some, not all: ${seen.size}`);
  for (let i = 1; i <= 10 && seen.size < 60; i++) {
    const next = contextOf(prompt(f, later(i)));
    assert.ok(next, `prompt ${i} sends the items not yet shown (${seen.size}/60 seen)`);
    assert.ok(next.length <= 10_000);
    for (let k = 0; k < 60; k++) if (next.includes(prUrl(APP, 100 + k))) seen.add(k);
  }
  assert.equal(seen.size, 60, 'every cleared item is shown within a few prompts');
  assert.equal(contextOf(prompt(f, later(12))), '', 'then the 30-minute throttle holds');
}));

test('finding 11: a first question longer than the limit does not hide the second', () => withSetup({
  held: [
    heldItem('h-long', prUrl(APP, 50), `Long question ${'x'.repeat(9_600)}`, { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-short', prUrl(APP, 51), 'Short question?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
  ],
}, f => {
  const first = contextOf(prompt(f, NOW));
  const second = contextOf(prompt(f, later(1)));
  assert.ok(first.includes(prUrl(APP, 51)) || second.includes(prUrl(APP, 51)), 'the second item is shown');
}));

test('finding 11: the Stop reason is bounded and points at the full list', () => withSetup({ held: manyCleared(60, 400) }, f => {
  const b = blockOf(stop(f, 'Refactored the parser.'));
  assert.ok(b, 'blocks');
  assert.ok(b.reason.length <= 4000, `bounded: ${b.reason.length}`);
  assert.match(b.reason, /\+\d+ more: run .*held\.mjs.* list/);
}));

// Reviewer question 3: the time budget covers the whole hook run

test('the whole hook run, settings and git included, stays under the budget plus 1 s', () => withSetup({
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `pr-merged:${APP}#60` })],
}, f => {
  const realGit = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(f.bin, 'git'), `#!/bin/sh\nsleep 0.4\nexec "${realGit}" "$@"\n`);
  chmodSync(path.join(f.bin, 'git'), 0o755);
  const t = Date.now();
  const r = sessionStart(f, {}, { FAKE_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1500' });
  const took = Date.now() - t;
  assert.equal(r.status, 0, brief(r));
  assert.ok(took < 1500 + 1000, `took ${took} ms`);
}));
