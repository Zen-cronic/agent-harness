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
