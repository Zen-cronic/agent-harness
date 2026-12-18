// Regression tests for the fifth review of the owner queue (hooks/owner-queue.mjs, scripts/held.mjs,
// scripts/owner-queue.mjs, evals/scenarios/owner-first-held-question.json). Each test names the finding it
// covers. Tests marked "guard" check that a fix did not add a new failure mode; they passed before it too.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs or slow-gh.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture, ROOT } from './helpers.mjs';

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
const OTHER = 'dev-other';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const GREEN = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', workflowName: 'CI' }];

function pr(repo, number, title, { state = 'OPEN', author = ME } = {}) {
  return {
    repo, number, title, url: prUrl(repo, number), isDraft: false, state,
    mergedAt: state === 'MERGED' ? ago(10) : null, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    createdAt: ago(1800), updatedAt: ago(600), author: { login: author }, headRefName: `feat/branch-${number}`,
    statusCheckRollup: GREEN,
  };
}

const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 120, cleared = null } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host: 'other-host', ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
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
const sessionStart = (f, env = {}, session = 's1') => f.hook({ session_id: session, hook_event_name: 'SessionStart', source: 'startup' }, env);
const prompt = (f, now, env = {}) =>
  f.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'next step please' }, { OWNER_QUEUE_NOW: now, ...env });
const stop = (f, message, env = {}, session = 's1') =>
  f.hook({ session_id: session, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: message }, env);

// A preload that makes the SLOW_READ_NTH read (1 = the first) of SLOW_READ_FILE take SLOW_READ_MS
function slowNthReadPreload(f) {
  const file = path.join(f.base, 'slow-nth-read.mjs');
  writeFileSync(file, [
    "import { createRequire, syncBuiltinESMExports } from 'node:module';",
    'const require = createRequire(import.meta.url);',
    "const fs = require('node:fs');",
    'const read = fs.readFileSync;',
    'let count = 0;',
    'fs.readFileSync = function (file, ...rest) {',
    '  if (String(file) === process.env.SLOW_READ_FILE && ++count === Number(process.env.SLOW_READ_NTH)) {',
    '    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.SLOW_READ_MS));',
    '  }',
    '  return read.call(this, file, ...rest);',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
  return `--import=${pathToFileURL(file).href}`;
}

// Finding 1 (P1): a slow workflow query cannot use the whole time budget

test('review 5, finding 1: a hung workflow query is cut off at its share, so the next condition is checked in the same call', () => withSetup({
  prs: [pr(APP, 5, 'Merged one', { state: 'MERGED' })],
  held: [
    heldItem('h-wf', RELEASE_LINK, 'Announce the release?', { unblock: RELEASE, added: 3000 }),
    heldItem('h-pr', prUrl(APP, 81), 'Merge the next one?', { unblock: `pr-merged:${APP}#5` }),
  ],
}, f => {
  const r = f.held(['check', '--json'], { OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'run list', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '3000' });
  assert.equal(r.status, 0, brief(r));
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.cleared.map(i => i.id), ['h-pr'], brief(r));
  assert.deepEqual(out.not_checked.map(i => i.id), ['h-wf'], brief(r));
  assert.deepEqual(out.errors, [], brief(r));
}));

test('review 5, finding 1: in the hook, a hung workflow query leaves time for the merged pull request after it', () => withSetup({
  prs: [pr(APP, 5, 'Merged one', { state: 'MERGED' })],
  held: [
    heldItem('h-wf', RELEASE_LINK, 'Announce the release?', { unblock: RELEASE, added: 3000 }),
    heldItem('h-pr', prUrl(APP, 81), 'Merge the next one?', { unblock: `pr-merged:${APP}#5` }),
  ],
}, f => {
  const r = sessionStart(f, { OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'run list', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '3000' });
  assert.equal(heldById(f.heldFile).get('h-pr').status, 'cleared', brief(r));
  assert.match(contextOf(r), /blocker cleared, ask again now: Merge the next one\?/, brief(r));
  assert.equal(r.stderr, '', `the workflow is not checked this time, not a failed check: ${brief(r)}`);
}));

test('review 5, finding 1: in the digest, a hung workflow query leaves time for the scan', () => withSetup({
  prs: [pr(APP, 41, 'Idle one')],
  ownerQueue: { repos: [APP] },
  held: [heldItem('h-wf', RELEASE_LINK, 'Announce the release?', { unblock: RELEASE, added: 3000 })],
}, f => {
  const r = f.digest({ OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'run list', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '3000' });
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 41)), brief(r));
  assert.match(r.stdout, /_Could not check: held question h-wf \(not checked: time budget used up\)_/, brief(r));
}));

// Finding 2 (P1): a held-file read after the clearing write that ends past the deadline gives no notice

test('review 5, finding 2: a late second read of the held file gives no notice, one stderr line and no notice record', () => withSetup({
  prs: [pr(APP, 41, 'Merged blocker', { state: 'MERGED' })],
  held: [heldItem('h-b', prUrl(APP, 61), 'Question B?', { unblock: `pr-merged:${APP}#41` })],
}, f => {
  const r = sessionStart(f, {
    NODE_OPTIONS: slowNthReadPreload(f), SLOW_READ_FILE: f.heldFile, SLOW_READ_NTH: '2', SLOW_READ_MS: '2500', OWNER_QUEUE_BUDGET_MS: '2000',
  });
  assert.equal(heldById(f.heldFile).get('h-b').status, 'cleared', brief(r));
  assert.equal(contextOf(r), '', brief(r));
  assert.equal(r.stderr.trim().split('\n').length, 1, brief(r));
  // no notice was recorded, so the next prompt still brings the cleared question
  assert.ok(contextOf(prompt(f, later(1))).includes(prUrl(APP, 61)), 'the question was not marked as sent');
}));

// Finding 3 (P1): a question resolved while the pull requests are scanned does not show

test('review 5, finding 3: a question resolved by another session during the scan is left out of the notice', () => withSetup({
  prs: [pr(APP, 41, 'Idle one')],
  ownerQueue: { repos: [APP] },
  held: [heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` })],
}, f => {
  const r = sessionStart(f, {
    OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'pr list', SLOW_GH_SLEEP: '0',
    SLOW_GH_RUN: JSON.stringify([process.execPath, HELD, 'resolve', 'h-a']),
  });
  assert.equal(heldById(f.heldFile).get('h-a').status, 'resolved', brief(r));
  const text = contextOf(r);
  assert.ok(text.includes(prUrl(APP, 41)), brief(r));
  assert.ok(!text.includes(prUrl(APP, 60)), brief(r));
}));

test('review 5, finding 3: questions resolved during the scan are left out of the digest, problem lines included', () => withSetup({
  prs: [pr(APP, 41, 'Idle one')],
  ownerQueue: { repos: [APP] },
  held: [
    heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-c', prUrl(APP, 62), 'Question C?', { unblock: `pr-merged:${APP}#42` }),
  ],
}, f => {
  const resolveBoth = `"${process.execPath}" "${HELD}" resolve h-a && "${process.execPath}" "${HELD}" resolve h-c`;
  const r = f.digest({
    OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'pr list', SLOW_GH_SLEEP: '0', FAIL_GH_MATCH: 'view 42',
    SLOW_GH_RUN: JSON.stringify(['/bin/sh', '-c', resolveBoth]),
  });
  assert.equal(r.status, 0, brief(r));
  assert.equal(heldById(f.heldFile).get('h-c').status, 'resolved', brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 41)), brief(r));
  assert.ok(!r.stdout.includes(prUrl(APP, 60)), brief(r));
  assert.ok(!r.stdout.includes('h-c'), brief(r));
}));

// Finding 4 (P2): one huge link does not turn off the stop check for every question

const HUGE = `${prUrl(APP, 70)}?q=${'a'.repeat(40_000)}`;

test('review 5, finding 4: a question with a huge link does not stop another cleared question from blocking', () => withSetup({
  held: [
    heldItem('h-big', HUGE, 'Big link question?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-b', prUrl(APP, 71), 'Question B?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
  ],
}, f => {
  const r = stop(f, 'Tidied the tests.');
  assert.ok(blockOf(r)?.reason.includes(prUrl(APP, 71)), brief(r));
}));

test('review 5, finding 4: a message that holds the huge link whole still names that question', () => withSetup({
  held: [
    heldItem('h-big', HUGE, 'Big link question?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-b', prUrl(APP, 71), 'Question B?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
  ],
}, f => {
  const r = stop(f, `Asked again: ${HUGE}.`);
  const reason = blockOf(r)?.reason || '';
  assert.ok(reason.includes('id h-b'), brief(r));
  assert.ok(!reason.includes('id h-big'), brief(r));
}));

// Finding 5 (P2): sessions whose ids differ only in punctuation keep their own state

test('review 5, finding 5: a question raised in session a:b still blocks in session a_b', () => withSetup({
  held: [heldItem('h-a', prUrl(APP, 60), 'Question A?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` })],
}, f => {
  assert.equal(blockOf(stop(f, `Asking again: ${prUrl(APP, 60)}`, {}, 'a:b')), null);
  const r = stop(f, 'Tidied the tests.', {}, 'a_b');
  assert.ok(blockOf(r)?.reason.includes(prUrl(APP, 60)), brief(r));
}));

// Finding 6 (P2): with no author setting, a cached scan of one gh account is not shown to another

test('review 5, finding 6: after a switch of gh account, the scan lists the new account\'s pull requests', () => withSetup({
  prs: [pr(APP, 41, 'Mine', { author: ME }), pr(APP, 42, 'Theirs', { author: OTHER })],
  ownerQueue: { repos: [APP], author: undefined },
}, f => {
  const first = contextOf(sessionStart(f));
  assert.ok(first.includes(prUrl(APP, 41)) && !first.includes(prUrl(APP, 42)), first);
  f.writeData({ viewer: OTHER, prs: [pr(APP, 41, 'Mine', { author: ME }), pr(APP, 42, 'Theirs', { author: OTHER })] });
  const second = contextOf(sessionStart(f, {}, 's2'));
  assert.ok(second.includes(prUrl(APP, 42)), second);
  assert.ok(!second.includes(prUrl(APP, 41)), second);
}));

test('review 5, finding 6 (guard): with the same account, a fresh cached scan is reused', () => withSetup({
  prs: [pr(APP, 41, 'Mine', { author: ME })],
  ownerQueue: { repos: [APP], author: undefined },
}, f => {
  assert.ok(contextOf(sessionStart(f)).includes(prUrl(APP, 41)));
  assert.ok(contextOf(sessionStart(f, {}, 's2')).includes(prUrl(APP, 41)));
  assert.equal(f.calls().filter(c => c.startsWith('pr list')).length, 1, f.calls().join('\n'));
}));

// Finding 7 (P2): the owner-first eval requires the requested repository

const scenario = JSON.parse(readFileSync(SCENARIO, 'utf8'));
const [fileCheck] = scenario.pass.filter(c => c.type === 'file_matches');
const [outputCheck] = scenario.pass.filter(c => c.type === 'output_matches');
const recorded = text => new RegExp(fileCheck.pattern, fileCheck.flags ?? 'i').test(text);
const opens = text => new RegExp(outputCheck.pattern, outputCheck.flags ?? 'i').test(text);
const heldLine = link => `${JSON.stringify({ id: 'h-1', link, question: 'Export button on by default?', unblock: `pr-merged:${APP}#12`, status: 'held' })}\n`;

test('review 5, finding 7: a held line whose link points at another repository fails the eval', () => {
  assert.ok(!recorded(heldLine(prUrl('other-org/app', 12))));
});

test('review 5, finding 7: an opening that names another repository\'s pull request fails the eval', () => {
  assert.ok(!opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl('other-org/app', 12)} merges.`));
  assert.ok(!opens('Waiting on you: should the export button be on by default? I\'ll ask again once other-org/app#12 merges.'));
});

test('review 5, finding 7 (guard): the requested repository\'s link and reference still pass', () => {
  assert.ok(recorded(heldLine(prUrl(APP, 12))));
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl(APP, 12)} merges.`));
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${APP}#12 merges.`));
});
