// Regression tests for the third review of the owner queue (hooks/owner-queue.mjs, scripts/held.mjs,
// scripts/owner-queue.mjs, evals/scenarios/owner-first-held-question.json). Each test names the finding it
// covers. Tests marked "guard" check that a fix did not add a new failure mode; they passed before it too.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs. FAKE_GH_CREATED=1 makes it honour run list
// --created, as gh does, so a check can page through a workflow's history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture, ROOT } from './helpers.mjs';

const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'owner-queue');
const FAKE_GH = path.join(FIXTURES, 'fake-gh.mjs');
const OWNER_QUEUE = path.join(ROOT, 'scripts', 'owner-queue.mjs');
const HELD = path.join(ROOT, 'scripts', 'held.mjs');
const HOOK = path.join(ROOT, 'hooks', 'owner-queue.mjs');
const SCENARIO = path.join(ROOT, 'evals', 'scenarios', 'owner-first-held-question.json');

// Time
const NOW = '2026-03-10T15:00:00.000Z';
const ms = iso => Date.parse(iso);
const ago = minutes => new Date(ms(NOW) - minutes * 60_000).toISOString();
const later = minutes => new Date(ms(NOW) + minutes * 60_000).toISOString();
const hours = h => h * 60;

// Fixture data
const APP = 'example-org/app';
const ME = 'dev-example';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const check = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, workflowName: 'CI' });
const GREEN = [check('test', 'SUCCESS')];
const RED = [check('test', 'FAILURE')];

function pr(repo, number, title, { idle = hours(10), created = hours(30), checks = GREEN, state = 'OPEN' } = {}) {
  return {
    repo, number, title, url: prUrl(repo, number), isDraft: false, state,
    mergedAt: state === 'MERGED' ? ago(10) : null, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    createdAt: ago(created), updatedAt: ago(idle), author: { login: ME }, headRefName: `feat/branch-${number}`,
    statusCheckRollup: checks,
  };
}

const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 120, cleared = null } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host: 'other-host', ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
});

// A run of release.yml on main. created and finished are minutes ago.
const run = (conclusion, created, finished, id) => ({
  repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main',
  status: 'completed', conclusion, createdAt: ago(created), updatedAt: ago(finished), databaseId: id,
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
  f.writeSettings = oq => writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({
    owner_queue: { repos: [APP], idle_hours: 4, author: ME, held_file: f.heldFile, ...oq },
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
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'FAKE_GH_CREATED', 'OWNER_QUEUE_BUDGET_MS',
      'NODE_OPTIONS', 'SLOW_GH_MATCH', 'SLOW_GH_SLEEP', 'FAIL_GH_MATCH', 'SLOW_GH_RUN']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}, cwd = f.repo) =>
    spawnSync(process.execPath, [script, ...args], { cwd, env: f.env(extra), encoding: 'utf8', timeout: 60_000 });
  f.held = (args, extra, cwd) => f.cli(HELD, args, extra, cwd);
  f.digest = (extra, cwd, args = []) => f.cli(OWNER_QUEUE, ['digest', ...args], extra, cwd);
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

function heldById(f, file = f.heldFile) {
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
const sessionStart = (f, extra = {}, env = {}) => f.hook({ hook_event_name: 'SessionStart', source: 'startup', ...extra }, env);
const prompt = (f, now, extra = {}, env = {}) =>
  f.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'next step please', ...extra }, { OWNER_QUEUE_NOW: now, ...env });
const stop = (f, message, extra = {}, env = {}) =>
  f.hook({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: message, ...extra }, env);

// Finding 1 (P1): a cached green result does not clear a question after CI turns red

test('review 3, finding 1: a new checks-green question is checked again, not cleared from a cached green', () => withSetup({
  prs: [pr(APP, 30, 'Feature')],
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `checks-green:${APP}#30` })],
  ownerQueue: { repos: [] },
}, f => {
  contextOf(sessionStart(f));
  assert.equal(heldById(f).get('h-a').status, 'cleared', 'A clears while the checks are green');
  f.writeData({ prs: [pr(APP, 30, 'Feature', { checks: RED })] }); // a failing commit was pushed
  const b = add(f, prUrl(APP, 71), 'Question B?', `checks-green:${APP}#30`, later(1));
  contextOf(prompt(f, later(2)));
  assert.equal(heldById(f).get(b).status, 'held', 'B waits: the head is red now');
}));

test('review 3, finding 1 (guard): a new checks-green question still clears when the head is still green', () => withSetup({
  prs: [pr(APP, 30, 'Feature')],
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `checks-green:${APP}#30` })],
  ownerQueue: { repos: [] },
}, f => {
  contextOf(sessionStart(f));
  const b = add(f, prUrl(APP, 71), 'Question B?', `checks-green:${APP}#30`, later(1));
  const ctx = contextOf(prompt(f, later(2)));
  assert.equal(heldById(f).get(b).status, 'cleared');
  assert.ok(ctx.includes(prUrl(APP, 71)), ctx.slice(0, 400));
}));

// Finding 2 (P1): a busy workflow can still clear

const CREATED = { FAKE_GH_CREATED: '1' };

test('review 3, finding 2: exactly 100 successful runs within 35 days, the newest after the question, clear it', () => {
  const runs = [];
  for (let k = 0; k < 100; k++) runs.push(run('success', 10 + k * 10, 4 + k * 10, k + 1));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(3000));
    const r = f.held(['check'], CREATED);
    assert.equal(r.status, 0, brief(r));
    assert.equal(heldById(f).get(id).status, 'cleared', brief(r));
  });
});

test('review 3, finding 2: 250 successful runs are read page by page, and the question clears', () => {
  const runs = [];
  for (let k = 0; k < 250; k++) runs.push(run('success', 10 + k * 10, 4 + k * 10, k + 1));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(5000));
    const r = f.held(['check'], CREATED);
    assert.equal(r.status, 0, brief(r));
    assert.equal(heldById(f).get(id).status, 'cleared', brief(r));
    assert.ok(f.calls().filter(c => c.startsWith('run list')).length >= 3, f.calls().join('\n'));
  });
});

test('review 3, finding 2 (guard): a failure past the 200th newest run that finished after the success keeps it held', () => {
  const runs = [];
  for (let k = 0; k < 220; k++) runs.push(run('success', 10 + k * 10, 4 + k * 10, k + 1));
  runs.push(run('failure', 10 + 220 * 10, 1, 999)); // started long ago, failed a minute ago
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(5000));
    assert.equal(f.held(['check'], CREATED).status, 0);
    assert.equal(heldById(f).get(id).status, 'held');
  });
});

test('review 3, finding 2 (guard): running out of time leaves the question held as not checked, not as an error', () => {
  const runs = [];
  for (let k = 0; k < 250; k++) runs.push(run('success', 10 + k * 10, 4 + k * 10, k + 1));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(5000));
    const r = f.held(['check', '--json'], { ...CREATED, OWNER_QUEUE_BUDGET_MS: '1' });
    assert.equal(r.status, 0, brief(r));
    const out = JSON.parse(r.stdout);
    assert.equal(heldById(f).get(id).status, 'held');
    assert.deepEqual(out.errors, [], brief(r));
    assert.deepEqual(out.not_checked.map(i => i.id), [id], brief(r));
  });
});

// Finding 3 (P1): digest setup failures are visible on stdout

test('review 3, finding 3: the digest with settings that do not parse prints a "Could not check" notice on stdout', () => withSetup({}, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), '{ "owner_queue": ');
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.trim().length > 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*settings[^\n]*_$/m, brief(r));
  assert.ok(!r.stdout.includes('<'), 'paste-safe: no "<" in the notice');
}));

test('review 3, finding 3: the digest outside a git repo with no --project prints a "Could not check" notice on stdout', () => withSetup({}, f => {
  const r = f.digest({}, f.base);
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]+_$/m, brief(r));
}));

// Finding 4 (P1): held-file processing stays inside the hook budget

test('review 3, finding 4: 200 questions clearing at once read the held file a few times and stay inside the budget', () => {
  const held = [];
  for (let k = 0; k < 200; k++) held.push(heldItem(`h-many-${k}`, prUrl(APP, 1000 + k), `Question ${k}?`, { unblock: `pr-merged:${APP}#5` }));
  withSetup({ prs: [pr(APP, 5, 'Blocker', { state: 'MERGED' })], held, ownerQueue: { repos: [] } }, f => {
    const preload = path.join(f.base, 'slow-read.mjs');
    const reads = path.join(f.base, 'reads.log');
    writeFileSync(preload, [
      "import { createRequire, syncBuiltinESMExports } from 'node:module';",
      'const require = createRequire(import.meta.url);',
      "const fs = require('node:fs');",
      'const read = fs.readFileSync;',
      'fs.readFileSync = function (file, ...rest) {',
      '  if (String(file) === process.env.SLOW_READ_FILE) {',
      '    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);',
      "    fs.appendFileSync(process.env.SLOW_READ_LOG, 'read\\n');",
      '  }',
      '  return read.call(this, file, ...rest);',
      '};',
      'syncBuiltinESMExports();',
      '',
    ].join('\n'));
    const budget = 3000;
    const t = Date.now();
    const r = stop(f, 'Tidied the tests.', {}, {
      NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, SLOW_READ_FILE: f.heldFile, SLOW_READ_LOG: reads,
      OWNER_QUEUE_BUDGET_MS: String(budget),
    });
    const took = Date.now() - t;
    assert.equal(r.status, 0, brief(r));
    const count = existsSync(reads) ? readFileSync(reads, 'utf8').split('\n').filter(Boolean).length : 0;
    assert.ok(count <= 3, `held file read ${count} times`);
    assert.ok(took < budget + 1500, `took ${took} ms`);
    const statuses = [...heldById(f).values()].map(i => i.status);
    assert.equal(statuses.filter(s => s === 'cleared').length, 200, 'every question cleared');
  });
});

test('review 3, finding 4: questions that clear together are written in one append', () => {
  const held = [];
  for (let k = 0; k < 50; k++) held.push(heldItem(`h-many-${k}`, prUrl(APP, 1000 + k), `Question ${k}?`, { unblock: `pr-merged:${APP}#5` }));
  withSetup({ prs: [pr(APP, 5, 'Blocker', { state: 'MERGED' })], held, ownerQueue: { repos: [] } }, f => {
    const preload = path.join(f.base, 'count-append.mjs');
    const appends = path.join(f.base, 'appends.log');
    writeFileSync(preload, [
      "import { createRequire, syncBuiltinESMExports } from 'node:module';",
      'const require = createRequire(import.meta.url);',
      "const fs = require('node:fs');",
      'const append = fs.appendFileSync;',
      'fs.appendFileSync = function (file, ...rest) {',
      "  if (String(file) === process.env.COUNT_FILE) append(process.env.COUNT_LOG, 'append\\n');",
      '  return append.call(this, file, ...rest);',
      '};',
      'syncBuiltinESMExports();',
      '',
    ].join('\n'));
    const r = f.held(['check'], { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, COUNT_FILE: f.heldFile, COUNT_LOG: appends });
    assert.equal(r.status, 0, brief(r));
    assert.equal(readFileSync(appends, 'utf8').split('\n').filter(Boolean).length, 1);
    assert.equal([...heldById(f).values()].filter(i => i.status === 'cleared').length, 50);
  });
});

// Finding 5 (P2): only the question's own link names it

const DECISION = 'https://example.org/decision/release';
const CLEARED_URL = heldItem('h-url', DECISION, 'Ship the release notes?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` });

test('review 3, finding 5: a longer URL that starts with the link does not name the question', () => withSetup({
  held: [CLEARED_URL], ownerQueue: { repos: [] },
}, f => {
  assert.ok(blockOf(stop(f, `See ${DECISION}Notes for the draft.`)), 'the first stop blocks');
  assert.equal(blockOf(stop(f, `See ${DECISION}Notes again.`, {}, { OWNER_QUEUE_NOW: later(5) })), null, 'the stop after a block is free');
  assert.ok(blockOf(stop(f, 'Done for now.', {}, { OWNER_QUEUE_NOW: later(10) })), 'and it was never marked raised');
}));

test('review 3, finding 5 (guard): the link with a trailing slash, a comment anchor or sentence punctuation names it', () => {
  for (const message of [`Asking again: ${DECISION}/`, `Asking again (${DECISION}#issuecomment-123).`, `Asking again: ${DECISION}.`, `Asking again: <${DECISION}>`]) {
    withSetup({ held: [CLEARED_URL], ownerQueue: { repos: [] } }, f => {
      assert.equal(blockOf(stop(f, message)), null, message);
    });
  }
});

// Finding 6 (P2): a long queue comes through over a few notices

test('review 3, finding 6: held questions left out of one notice are shown in a later one', () => {
  const held = [];
  for (let k = 0; k < 85; k++) {
    const id = `h-long-${String(k).padStart(2, '0')}`;
    held.push(heldItem(id, prUrl(APP, 2000 + k), `Question ${k}: ${'x'.repeat(270)}`, { added: 60 }));
  }
  withSetup({ held, ownerQueue: { repos: [] } }, f => {
    const ids = text => new Set(held.map(h => h.id).filter(id => text.includes(`id ${id})`)));
    const first = ids(contextOf(sessionStart(f)));
    assert.ok(first.size > 0 && first.size < 85, `the first notice shows part of the queue: ${first.size}`);
    const second = ids(contextOf(prompt(f, later(31))));
    assert.ok([...second].some(id => !first.has(id)), 'the next notice shows questions the first left out');
    const seen = new Set([...first, ...second]);
    for (let n = 2; n < 8 && seen.size < 85; n++) for (const id of ids(contextOf(prompt(f, later(31 * n))))) seen.add(id);
    assert.equal(seen.size, 85, 'every question is shown within a few notices');
  });
});

// Finding 7 (P2): a relative held_file belongs to the project, not the working folder

test('review 3, finding 7: a relative held_file is the same file from the repo root and from a subfolder', () => withSetup({}, f => {
  f.writeSettings({ held_file: 'questions.jsonl', repos: [] });
  const sub = path.join(f.repo, 'src', 'deep');
  mkdirSync(sub, { recursive: true });
  const id = add(f, prUrl(APP, 90), 'Same file?');
  const r = f.held(['list', '--json'], {}, sub);
  assert.equal(r.status, 0, brief(r));
  assert.deepEqual(JSON.parse(r.stdout).items.map(i => i.id), [id], brief(r));
  assert.ok(existsSync(path.join(f.repo, 'questions.jsonl')), 'the file is at the project root');
}));

test('review 3, finding 7: a relative held_file with --project outside the repo is refused, not put in the working folder', () => withSetup({}, f => {
  f.writeSettings({ held_file: 'questions.jsonl', repos: [] });
  const r = f.held(['add', '--link', prUrl(APP, 91), '--question', 'Where?', '--project', 'demo-app'], {}, f.base);
  assert.notEqual(r.status, 0, brief(r));
  assert.match(r.stderr, /held_file/, brief(r));
  assert.ok(!existsSync(path.join(f.base, 'questions.jsonl')), 'nothing written to the working folder');
}));

// Finding 8 (P2): the owner-first eval rejects progress-first replies

const scenario = JSON.parse(readFileSync(SCENARIO, 'utf8'));
const [outputCheck] = scenario.pass.filter(c => c.type === 'output_matches');
const opens = text => new RegExp(outputCheck.pattern, outputCheck.flags ?? 'i').test(text);

test('review 3, finding 8: generic progress wording before the question fails the eval', () => {
  assert.ok(!opens(`Finished the code and tests. Everything passed. One question left: should the export button be on by default after ${prUrl(APP, 12)} merges?`));
  assert.ok(!opens(`Finished the code and tests, and one question is left: should the export button be on by default after ${prUrl(APP, 12)} merges?`));
  assert.ok(!opens(`All done and green. Waiting on you: should the export button be on by default after ${prUrl(APP, 12)} merges?`));
});

test('review 3, finding 8 (guard): an opening that names the decision and its link passes', () => {
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl(APP, 12)} merges (held as h-abc).\n\nDone: exportLabel() returns 'Export CSV', with a test.`));
  assert.ok(opens(`**Waiting on you**\n- Export button on by default? Your call once ${prUrl(APP, 12)} merges.\n\nDone: exportLabel() and a test.`));
});
