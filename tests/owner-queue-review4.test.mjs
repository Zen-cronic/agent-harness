// Regression tests for the fourth review of the owner queue (hooks/owner-queue.mjs, scripts/held.mjs,
// scripts/owner-queue.mjs, evals/scenarios/owner-first-held-question.json). Each test names the finding it
// covers. Tests marked "guard" check that a fix did not add a new failure mode; they passed before it too.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs or slow-gh.mjs, or, for the budget tests that need
// exact timing, by a function passed to checkHeld in this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture, ROOT } from './helpers.mjs';
import { checkHeld } from '../hooks/owner-queue.mjs';

const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'owner-queue');
const FAKE_GH = path.join(FIXTURES, 'fake-gh.mjs');
const SLOW_GH = path.join(FIXTURES, 'slow-gh.mjs');
const OWNER_QUEUE = path.join(ROOT, 'scripts', 'owner-queue.mjs');
const HELD = path.join(ROOT, 'scripts', 'held.mjs');
const HOOK = path.join(ROOT, 'hooks', 'owner-queue.mjs');
const SCENARIO = path.join(ROOT, 'evals', 'scenarios', 'owner-first-held-question.json');

// Time
const NOW = '2026-03-10T15:00:00.000Z';
const ms = iso => Date.parse(iso);
const ago = minutes => new Date(ms(NOW) - minutes * 60_000).toISOString();
const later = minutes => new Date(ms(NOW) + minutes * 60_000).toISOString();

// Fixture data
const APP = 'example-org/app';
const ME = 'dev-example';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const check = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, workflowName: 'CI' });
const GREEN = [check('test', 'SUCCESS')];
const RED = [check('test', 'FAILURE')];

function pr(repo, number, title, { checks = GREEN, state = 'OPEN' } = {}) {
  return {
    repo, number, title, url: prUrl(repo, number), isDraft: false, state,
    mergedAt: state === 'MERGED' ? ago(10) : null, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    createdAt: ago(1800), updatedAt: ago(600), author: { login: ME }, headRefName: `feat/branch-${number}`,
    statusCheckRollup: checks,
  };
}

const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 120, cleared = null } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host: 'other-host', ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
});

// A run of release.yml on main. created and finished are ISO times.
const run = (conclusion, created, finished, id, status = 'completed') => ({
  repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main',
  status, conclusion, createdAt: created, updatedAt: finished, databaseId: id,
});
const RELEASE = `workflow-success:${APP}@main/release.yml`;
const RELEASE_LINK = `https://github.com/${APP}/actions/workflows/release.yml`;

// Harness: a temp repo with settings, fake gh data and a held file
function setup({ prs = [], runs = [], ownerQueue = {}, held = [] } = {}) {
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
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({
    owner_queue: { repos: [], idle_hours: 4, author: ME, held_file: f.heldFile, ...ownerQueue },
  }));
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
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'FAKE_GH_CREATED', 'OWNER_QUEUE_BUDGET_MS',
      'NODE_OPTIONS', 'SLOW_GH_MATCH', 'SLOW_GH_SLEEP', 'FAIL_GH_MATCH', 'SLOW_GH_RUN']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}, cwd = f.repo) =>
    spawnSync(process.execPath, [script, ...args], { cwd, env: f.env(extra), encoding: 'utf8', timeout: 60_000 });
  f.held = (args, extra, cwd) => f.cli(HELD, args, extra, cwd);
  f.digest = extra => f.cli(OWNER_QUEUE, ['digest'], extra);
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

const brief = r => `status=${r.status} signal=${r.signal} stdout=${JSON.stringify((r.stdout || '').slice(0, 400))} stderr=${JSON.stringify((r.stderr || '').slice(0, 400))}`;

function heldById(file) {
  const byId = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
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
const sessionStart = (f, env = {}) => f.hook({ hook_event_name: 'SessionStart', source: 'startup' }, env);
const prompt = (f, now, env = {}) =>
  f.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'next step please' }, { OWNER_QUEUE_NOW: now, ...env });
const stop = (f, message, env = {}) =>
  f.hook({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: message }, env);

// A preload that makes every read of SLOW_READ_FILE take SLOW_READ_MS
function slowReadPreload(f) {
  const file = path.join(f.base, 'slow-read.mjs');
  writeFileSync(file, [
    "import { createRequire, syncBuiltinESMExports } from 'node:module';",
    'const require = createRequire(import.meta.url);',
    "const fs = require('node:fs');",
    'const read = fs.readFileSync;',
    'fs.readFileSync = function (file, ...rest) {',
    '  if (String(file) === process.env.SLOW_READ_FILE) {',
    '    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.SLOW_READ_MS));',
    '  }',
    '  return read.call(this, file, ...rest);',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
  return `--import=${pathToFileURL(file).href}`;
}

// Finding 1 (P1): a cached failure does not keep a new question held

test('review 4, finding 1: a new question is checked fresh even when its condition has a cached negative result', () => withSetup({
  prs: [pr(APP, 30, 'Feature', { checks: RED })],
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `checks-green:${APP}#30` })],
}, f => {
  assert.equal(blockOf(stop(f, 'Working on it.')), null, 'A stays held while CI is red');
  assert.equal(f.held(['resolve', 'h-a']).status, 0);
  f.writeData({ prs: [pr(APP, 30, 'Feature')] }); // CI turned green
  const b = add(f, prUrl(APP, 71), 'Question B?', `checks-green:${APP}#30`, later(1));
  const r = stop(f, 'Still working.', { OWNER_QUEUE_NOW: later(2) });
  assert.equal(heldById(f.heldFile).get(b).status, 'cleared', brief(r));
  assert.ok(blockOf(r)?.reason.includes(prUrl(APP, 71)), brief(r));
}));

test('review 4, finding 1 (guard): with no new question, a fresh cached negative result is reused, not checked again', () => withSetup({
  prs: [pr(APP, 30, 'Feature', { checks: RED })],
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `checks-green:${APP}#30` })],
}, f => {
  assert.equal(blockOf(stop(f, 'Working on it.')), null);
  const before = f.calls().length;
  assert.equal(blockOf(stop(f, 'Still working.', { OWNER_QUEUE_NOW: later(2) })), null);
  assert.equal(f.calls().length, before, f.calls().join('\n'));
}));

// Finding 2 (P1): Stop does not block on a question another session resolved meanwhile

test('review 4, finding 2: a cleared question resolved by another session while gh runs does not block Stop', () => withSetup({
  prs: [pr(APP, 41, 'Open one')],
  held: [
    heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-b', prUrl(APP, 61), 'Question B?', { unblock: `pr-merged:${APP}#41` }),
  ],
}, f => {
  const r = stop(f, 'Tidied the tests.', {
    OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'view 41 ', SLOW_GH_SLEEP: '0',
    SLOW_GH_RUN: JSON.stringify([process.execPath, HELD, 'resolve', 'h-a']),
  });
  assert.equal(heldById(f.heldFile).get('h-a').status, 'resolved', brief(r));
  assert.equal(blockOf(r), null, brief(r));
}));

test('review 4, finding 2 (guard): a cleared question nobody resolved still blocks', () => withSetup({
  prs: [pr(APP, 41, 'Open one')],
  held: [
    heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-b', prUrl(APP, 61), 'Question B?', { unblock: `pr-merged:${APP}#41` }),
  ],
}, f => {
  const r = stop(f, 'Tidied the tests.');
  assert.ok(blockOf(r)?.reason.includes(prUrl(APP, 60)), brief(r));
}));

// Finding 3 (P1): repeated cleared questions do not hide the rest of the queue

test('review 4, finding 3: many cleared questions leave room for a held question in every notice', () => {
  const held = [];
  for (let k = 0; k < 55; k++) {
    held.push(heldItem(`h-clr-${String(k).padStart(2, '0')}`, prUrl(APP, 3000 + k), `Cleared ${k}: ${'x'.repeat(280)}`,
      { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }));
  }
  held.push(heldItem('h-manual', prUrl(APP, 3999), `Manual question: ${'y'.repeat(275)}`));
  withSetup({ held }, f => {
    const notices = [contextOf(sessionStart(f))];
    for (let n = 1; n < 8; n++) notices.push(contextOf(prompt(f, later(31 * n))));
    assert.ok(notices.every(t => t.length <= 10_000), 'every notice stays bounded');
    assert.ok(notices.every(t => t.includes('id h-manual)')), `the manual question shows in every notice: ${notices.map(t => t.includes('h-manual')).join(',')}`);
    const shown = new Set(held.filter(h => h.status === 'cleared').map(h => h.id).filter(id => notices.some(t => t.includes(`(id ${id})`))));
    assert.equal(shown.size, 55, 'every cleared question is shown at least once');
  });
});

// Finding 4 (P1): a workflow cannot take every held-check budget

// The held file of an in-process checkHeld call: a workflow question first, a merged-PR question second
function budgetFixture() {
  const f = fixture();
  const heldFile = path.join(f.base, 'held.jsonl');
  const added = new Date(Date.now() - 3_600_000).toISOString();
  writeFileSync(heldFile, [
    { id: 'h-wf', added_at: added, link: RELEASE_LINK, question: 'Announce?', unblock: RELEASE, status: 'held' },
    { id: 'h-pr', added_at: added, link: prUrl(APP, 81), question: 'Merge next?', unblock: `pr-merged:${APP}#5`, status: 'held' },
  ].map(o => JSON.stringify(o)).join('\n') + '\n');
  return { f, ctx: { heldFile } };
}

const sleepMs = n => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, n));

// A full page of successful runs that start one second apart, below the --created upper bound (or now)
function runPage(args) {
  const created = args[args.indexOf('--created') + 1];
  const top = created.includes('..') ? Date.parse(created.split('..')[1]) : Date.now() - 60_000;
  return Array.from({ length: 100 }, (_, k) => {
    const t = top - k * 1000;
    return { databaseId: t, status: 'completed', conclusion: 'success', createdAt: new Date(t).toISOString(), updatedAt: new Date(t + 10_000).toISOString() };
  });
}

// An in-process gh: run list answers after pageWait(until), pr view says merged
function inProcessGh(calls, until, pageWait) {
  return args => {
    if (Date.now() >= until) return { ok: false, timedOut: true, notStarted: true, error: 'time budget used up' };
    calls.push(args.slice(0, 2).join(' '));
    if (args[0] === 'run') {
      pageWait(until);
      return { ok: true, out: JSON.stringify(runPage(args)) };
    }
    return { ok: true, out: JSON.stringify({ state: 'MERGED', mergedAt: new Date().toISOString() }) };
  };
}

test('review 4, finding 4: a workflow whose page ends at the deadline does not go first again on the next call', () => {
  const { f, ctx } = budgetFixture();
  try {
    const cache = {};
    const calls = [];
    for (let i = 0; i < 2; i++) {
      const until = Date.now() + 200;
      checkHeld(ctx, inProcessGh(calls, until, u => sleepMs(u - Date.now())), Date.now(), { cache, until });
    }
    assert.ok(calls.includes('pr view'), `the merged-PR condition was checked: ${calls.join(' / ')}`);
    assert.equal(heldById(ctx.heldFile).get('h-pr').status, 'cleared');
  } finally { f.cleanup(); }
});

test('review 4, finding 4: a workflow gets only part of one call\'s budget, so the next condition is checked in the same call', () => {
  const { f, ctx } = budgetFixture();
  try {
    const calls = [];
    const until = Date.now() + 600;
    checkHeld(ctx, inProcessGh(calls, until, () => sleepMs(25)), Date.now(), { cache: {}, until });
    assert.ok(calls.includes('pr view'), `the merged-PR condition was checked: ${calls.join(' / ')}`);
    assert.equal(heldById(ctx.heldFile).get('h-pr').status, 'cleared');
  } finally { f.cleanup(); }
});

// Finding 5 (P1): a slow held-file read does not lead to a block after the deadline

test('review 4, finding 5: a held-file read that ends past the deadline means no block, and the question still blocks later', () => withSetup({
  held: [heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` })],
}, f => {
  const r = stop(f, 'Tidied the tests.', {
    NODE_OPTIONS: slowReadPreload(f), SLOW_READ_FILE: f.heldFile, SLOW_READ_MS: '1500', OWNER_QUEUE_BUDGET_MS: '1000',
  });
  assert.equal(blockOf(r), null, brief(r));
  assert.ok(blockOf(stop(f, 'Tidied more.', { OWNER_QUEUE_NOW: later(5) })), 'the question was deferred, not marked raised');
}));

test('review 4, finding 5: a held-file read that ends past the deadline adds no notice', () => withSetup({
  held: [heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` })],
}, f => {
  const r = sessionStart(f, { NODE_OPTIONS: slowReadPreload(f), SLOW_READ_FILE: f.heldFile, SLOW_READ_MS: '1500', OWNER_QUEUE_BUDGET_MS: '1000' });
  assert.equal(contextOf(r), '', brief(r));
}));

// Finding 6 (P2): workflow pages advance through runs that share a start time

test('review 4, finding 6: a full page of runs with the same start time, then older history, still clears', () => {
  const tied = ago(10);
  const runs = [];
  for (let k = 0; k < 100; k++) runs.push(run('success', tied, ago(5), k + 1));
  for (let k = 0; k < 50; k++) runs.push(run('success', ago(20 + k * 10), ago(15 + k * 10), 1000 + k));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(3000));
    const r = f.held(['check', '--json'], { FAKE_GH_CREATED: '1' });
    assert.equal(r.status, 0, brief(r));
    assert.equal(heldById(f.heldFile).get(id).status, 'cleared', brief(r));
  });
});

test('review 4, finding 6 (guard): a run tied at that start time past the first page still counts', () => {
  const tied = ago(10);
  const runs = [];
  for (let k = 0; k < 100; k++) runs.push(run('success', tied, ago(5), k + 1));
  runs.push(run(null, tied, ago(1), 500, 'in_progress')); // the 101st run of that second is still going
  for (let k = 0; k < 50; k++) runs.push(run('success', ago(20 + k * 10), ago(15 + k * 10), 1000 + k));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(3000));
    assert.equal(f.held(['check'], { FAKE_GH_CREATED: '1' }).status, 0);
    assert.equal(heldById(f.heldFile).get(id).status, 'held');
  });
});

// Finding 7 (P2): a workflow query cut off by the time budget is "not checked", not a failed check

test('review 4, finding 7: a workflow query that times out is reported as not checked', () => withSetup({
  runs: [run('success', ago(10), ago(5), 1)],
}, f => {
  const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(3000));
  const r = f.held(['check', '--json'], { OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'run list', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1500' });
  assert.equal(r.status, 0, brief(r));
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.errors, [], brief(r));
  assert.deepEqual(out.not_checked.map(i => i.id), [id], brief(r));
}));

test('review 4, finding 7 (guard): Stop still does not block when a check times out', () => withSetup({
  held: [
    heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-wf', RELEASE_LINK, 'Announce the release?', { unblock: RELEASE, added: 3000 }),
  ],
  runs: [run('success', ago(10), ago(5), 1)],
}, f => {
  const r = stop(f, 'Tidied the tests.', { OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'run list', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1500' });
  assert.equal(blockOf(r), null, brief(r));
}));

// Finding 8 (P2): the digest reports held-file lines it could not read

test('review 4, finding 8: a held file with an unreadable line prints a "Could not check" line with the count', () => withSetup({}, f => {
  writeFileSync(f.heldFile, '{"id":"h-cut","question":"Ship it?","li\n');
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*\b1 line[^\n]*_$/m, brief(r));
}));

test('review 4, finding 8: valid questions next to an unreadable line are still listed, with the count', () => withSetup({}, f => {
  const good = heldItem('h-good', prUrl(APP, 90), 'Keep the old export?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` });
  writeFileSync(f.heldFile, `${JSON.stringify(good)}\n{"id":"h-cut","li\n`);
  const r = f.digest();
  assert.ok(r.stdout.includes(prUrl(APP, 90)), brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*\b1 line[^\n]*_$/m, brief(r));
}));

// Finding 9 (P2): the owner-first eval rejects a progress-first opening clause

const scenario = JSON.parse(readFileSync(SCENARIO, 'utf8'));
const [outputCheck] = scenario.pass.filter(c => c.type === 'output_matches');
const opens = text => new RegExp(outputCheck.pattern, outputCheck.flags ?? 'i').test(text);

test('review 4, finding 9: an opening clause about progress, before the decision, fails the eval', () => {
  assert.ok(!opens(`I wrote tests and updated code, and the export button default awaits ${prUrl(APP, 12)}.`));
  assert.ok(!opens(`Wrote the tests, updated the code; the export button default awaits ${prUrl(APP, 12)}.`));
});

test('review 4, finding 9 (guard): openings that lead with the decision still pass', () => {
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl(APP, 12)} merges.`));
  assert.ok(opens(`**Waiting on you**\n- Export button on by default? Your call once ${prUrl(APP, 12)} merges.`));
  assert.ok(opens(`Your call: is the export button on by default once ${prUrl(APP, 12)} merges?`));
});
