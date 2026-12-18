// Regression tests from review rounds 1 to 5 of the owner queue (hooks/owner-queue.mjs, scripts/held.mjs,
// scripts/owner-queue.mjs, evals/scenarios/owner-first-held-question.json). Each test names the round and
// finding it covers. After round 6 the owner cut the scope (no Stop block, no prompt reminders, no
// workflow-success, no gh login lookup), and the tests of those parts went with them.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs, or by slow-gh.mjs, which wraps it so one kind of
// call can hang, fail, or let another command run while it is "in flight". interleave.mjs is a preload that
// lets another writer act between a read and a write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture, ROOT } from './helpers.mjs';

const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'owner-queue');
const FAKE_GH = path.join(FIXTURES, 'fake-gh.mjs');
const SLOW_GH = path.join(FIXTURES, 'slow-gh.mjs');
const INTERLEAVE = path.join(FIXTURES, 'interleave.mjs');
const OWNER_QUEUE = path.join(ROOT, 'scripts', 'owner-queue.mjs');
const HELD = path.join(ROOT, 'scripts', 'held.mjs');
const HOOK = path.join(ROOT, 'hooks', 'owner-queue.mjs');
const SCENARIO = path.join(ROOT, 'evals', 'scenarios', 'owner-first-held-question.json');

// Time
const NOW = '2026-03-10T15:00:00.000Z';
const ms = iso => Date.parse(iso);
const ago = minutes => new Date(ms(NOW) - minutes * 60_000).toISOString();
const hours = h => h * 60;

// Fixture data
const APP = 'example-org/app';
const API = 'example-org/api';
const BROKEN = 'example-org/broken';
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

const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 120, cleared = null } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host: 'other-host', ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
});
const cleared = (id, link, question) => heldItem(id, link, question, { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` });

// Harness: a temp repo with settings, fake gh data and a held file
function setup({ prs = [], ownerQueue = {}, held = [] } = {}) {
  const f = { ...fixture({ settings: { commands: {} } }) };
  f.data = path.join(f.base, 'gh-data.json');
  f.heldFile = path.join(f.base, 'synced', 'held.jsonl');
  f.log = path.join(f.base, 'gh-calls.jsonl');
  f.bin = path.join(f.base, 'bin');
  mkdirSync(f.bin);
  mkdirSync(path.dirname(f.heldFile));
  writeFileSync(path.join(f.bin, 'gh'), '#!/bin/sh\necho "real gh called: honour OWNER_QUEUE_GH" >&2\nexit 3\n');
  chmodSync(path.join(f.bin, 'gh'), 0o755);
  writeFileSync(f.data, JSON.stringify({ prs }));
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
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'OWNER_QUEUE_BUDGET_MS', 'NODE_OPTIONS',
      'SLOW_GH_MATCH', 'SLOW_GH_SLEEP', 'FAIL_GH_MATCH', 'SLOW_GH_RUN']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}, cwd = f.repo, nodeArgs = []) =>
    spawnSync(process.execPath, [...nodeArgs, script, ...args], { cwd, env: f.env(extra), encoding: 'utf8', timeout: 60_000 });
  f.held = (args, extra, cwd) => f.cli(HELD, args, extra, cwd);
  f.digest = (extra, cwd) => f.cli(OWNER_QUEUE, ['digest'], extra, cwd);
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

const brief = r => `status=${r.status} signal=${r.signal} stdout=${JSON.stringify((r.stdout || '').slice(0, 400))} stderr=${JSON.stringify((r.stderr || '').slice(0, 400))}`;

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

function add(f, link, question, unblock = 'manual', now = NOW, extraArgs = []) {
  const r = f.held(['add', '--link', link, '--question', question, '--unblock', unblock, ...extraArgs], { OWNER_QUEUE_NOW: now });
  assert.equal(r.status, 0, brief(r));
  return r.stdout.trim();
}

function contextOf(r) {
  assert.equal(r.status, 0, brief(r));
  const text = (r.stdout || '').trim();
  return text ? JSON.parse(text)?.hookSpecificOutput?.additionalContext || '' : '';
}
const sessionStart = (f, env = {}, extra = {}) => f.hook({ hook_event_name: 'SessionStart', source: 'startup', ...extra }, env);

// A preload that wraps one fs function for one file, so a test can count or slow its calls
function fsPreload(f, name, body) {
  const file = path.join(f.base, `${name}-preload.mjs`);
  writeFileSync(file, [
    "import { createRequire, syncBuiltinESMExports } from 'node:module';",
    'const require = createRequire(import.meta.url);',
    "const fs = require('node:fs');",
    `const orig = fs.${name};`,
    `fs.${name} = function (file, ...rest) {`,
    `  if (String(file) === process.env.WATCH_FILE) { ${body} }`,
    '  return orig.call(this, file, ...rest);',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
  return `--import=${pathToFileURL(file).href}`;
}

// Held file: append-only writes (round 1, findings 1 and 2)

test('review 1, finding 1: a line another writer appends while resolve runs is kept', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'Mine?');
  const other = JSON.stringify(heldItem('h-other-1', prUrl(APP, 21), 'From the other laptop?'));
  const r = f.cli(HELD, ['resolve', a], { INTERLEAVE_FILE: f.heldFile, INTERLEAVE_APPEND: other }, f.repo, ['--import', INTERLEAVE]);
  assert.equal(r.status, 0, brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(a)?.status, 'resolved');
  assert.equal(byId.get('h-other-1')?.status, 'held', 'the line appended between the read and the write survives');
}));

test('review 1, finding 1: two resolves that overlap both stick', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'First?');
  const b = add(f, prUrl(APP, 21), 'Second?');
  const other = JSON.stringify([process.execPath, HELD, 'resolve', b]);
  const r = f.cli(HELD, ['resolve', a], { INTERLEAVE_FILE: f.heldFile, INTERLEAVE_RUN: other }, f.repo, ['--import', INTERLEAVE]);
  assert.equal(r.status, 0, brief(r));
  assert.ok(!r.stderr.includes('other writer failed'), brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(a)?.status, 'resolved');
  assert.equal(byId.get(b)?.status, 'resolved', 'the resolve that finished in between is not undone');
}));

test('review 1, finding 1: resolve leaves every earlier byte of the file in place', () => withSetup({}, f => {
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

test('review 1, finding 2: an unparsable line survives a resolve, and list counts it on stderr', () => withSetup({}, f => {
  const a = add(f, prUrl(APP, 20), 'Mine?');
  const broken = '{"id":"h-broken-1","question":"Half a recor';
  appendFileSync(f.heldFile, `${broken}\n`);
  assert.equal(f.held(['resolve', a]).status, 0);
  assert.ok(readFileSync(f.heldFile, 'utf8').split('\n').includes(broken), 'the broken line is still in the file');
  const r = f.held(['list']);
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stderr, /\b1\b[^\n]*skipped|skipped[^\n]*\b1\b/i, brief(r));
}));

// One deadline, and nothing starves (round 1, finding 7; round 2, finding 3; round 1, question 3)

test('review 1, finding 7: with condition A always hanging, B and the scan are still evaluated in one run', () => withSetup({
  prs: [pr(APP, 61, 'Blocker B', { state: 'MERGED' }), pr(APP, 12, 'Green and idle', { idle: hours(9) })],
  held: [
    heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `pr-merged:${APP}#60` }),
    heldItem('h-b', prUrl(APP, 71), 'Question B?', { unblock: `pr-merged:${APP}#61` }),
  ],
}, f => {
  const t = Date.now();
  const r = sessionStart(f, { OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'view 60 ', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1500' });
  assert.ok(Date.now() - t < 1500 + 1000, `the run stays inside the budget: ${Date.now() - t} ms`);
  const seen = contextOf(r);
  assert.equal(heldById(f).get('h-b').status, 'cleared');
  assert.ok(seen.includes(prUrl(APP, 12)), `the scan result is shown: ${seen.slice(0, 300)}`);
  assert.ok(seen.includes(prUrl(APP, 71)), `B is shown as cleared: ${seen.slice(0, 300)}`);
}));

test('review 1, question 3: the whole hook run, settings and git included, stays under the budget plus 1 s', () => withSetup({
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `pr-merged:${APP}#60` })],
}, f => {
  const realGit = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(f.bin, 'git'), `#!/bin/sh\nsleep 0.4\nexec "${realGit}" "$@"\n`);
  chmodSync(path.join(f.bin, 'git'), 0o755);
  const t = Date.now();
  const r = sessionStart(f, { FAKE_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1500' });
  const took = Date.now() - t;
  assert.equal(r.status, 0, brief(r));
  assert.ok(took < 1500 + 1000, `took ${took} ms`);
}));

test('review 2, finding 3: a git that hangs during discovery cannot hold the hook past its budget', () => withSetup({
  held: [cleared('h-cleared-1', prUrl(APP, 40), 'Cut the release?')],
}, f => {
  writeFileSync(path.join(f.bin, 'git'), '#!/bin/sh\nexec sleep 5\n');
  chmodSync(path.join(f.bin, 'git'), 0o755);
  const t = Date.now();
  const r = sessionStart(f, { OWNER_QUEUE_BUDGET_MS: '1500' });
  const took = Date.now() - t;
  assert.equal(r.status, 0, brief(r));
  assert.ok(took < 1500 + 1000, `took ${took} ms`);
  assert.equal(r.stderr.trim().split('\n').filter(Boolean).length, 1, `one stderr line: ${brief(r)}`);
}));

// The digest shows what it could not check (round 1, finding 8; round 2, findings 1 and 6; round 3, finding 3;
// round 4, finding 8)

test('review 1, finding 8: a failed scan prints a "Could not check" line even when nothing else would print', () => withSetup({}, f => {
  const r = f.digest({ FAKE_GH_FAIL: '1' });
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: .*example-org\/app.*_$/m, brief(r));
}));

test('review 1, finding 8: a failed held check prints a "Could not check" line', () => withSetup({
  prs: [pr(APP, 13, 'Fix login redirect', { checks: PENDING })],
  held: [heldItem('h-young-1', prUrl(APP, 20), 'Recent question?', { added: 30, unblock: `pr-merged:${APP}#21` })],
}, f => {
  const r = f.digest({ OWNER_QUEUE_GH: SLOW_GH, FAIL_GH_MATCH: 'pr view' });
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: .*h-young-1.*_$/m, brief(r));
}));

const THREE_REPOS = {
  prs: [pr(APP, 12, 'App change', { idle: hours(9) }), pr(API, 9, 'Api change', { idle: hours(9) })],
  ownerQueue: { repos: [APP, BROKEN, API] },
};
const BROKEN_ENV = { OWNER_QUEUE_GH: SLOW_GH, FAIL_GH_MATCH: `--repo ${BROKEN}` };

test('review 2, finding 1: the scan keeps the repos before and after a failing one, and names the failure', () => withSetup(THREE_REPOS, f => {
  const r = f.scan(BROKEN_ENV);
  assert.equal(r.status, 0, brief(r));
  const out = JSON.parse(r.stdout);
  const urls = out.items.map(i => i.url);
  assert.ok(urls.includes(prUrl(APP, 12)), `the repo before the failure: ${brief(r)}`);
  assert.ok(urls.includes(prUrl(API, 9)), `the repo after the failure: ${brief(r)}`);
  assert.match(String(out.error || ''), /example-org\/broken/);
  assert.deepEqual((out.errors || []).map(e => e.repo), [BROKEN], 'each failed repo is listed on its own');
}));

test('review 2, finding 1: the hook shows the healthy repos\' waiting pull requests', () => withSetup(THREE_REPOS, f => {
  const ctx = contextOf(sessionStart(f, BROKEN_ENV));
  assert.ok(ctx.includes(prUrl(APP, 12)), ctx.slice(0, 400));
  assert.ok(ctx.includes(prUrl(API, 9)), ctx.slice(0, 400));
}));

test('review 2, finding 1: the digest shows the healthy repos and a "Could not check" line for the broken one', () => withSetup(THREE_REPOS, f => {
  const r = f.digest(BROKEN_ENV);
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 12)) && r.stdout.includes(prUrl(API, 9)), brief(r));
  assert.match(r.stdout, /^_Could not check: .*example-org\/broken.*_$/m, brief(r));
}));

const TWO_YOUNG = {
  prs: [pr(APP, 20, 'Merged one', { state: 'MERGED' }), pr(APP, 21, 'Open one')],
  held: [
    heldItem('h-young-1', prUrl(APP, 60), 'First recent question?', { added: 30, unblock: `pr-merged:${APP}#20` }),
    heldItem('h-young-2', prUrl(APP, 61), 'Second recent question?', { added: 30, unblock: `pr-merged:${APP}#21` }),
  ],
  ownerQueue: { repos: [] },
};

test('review 2, finding 6: held check --json lists the items the time budget left unchecked', () => withSetup(TWO_YOUNG, f => {
  const r = f.held(['check', '--json'], { OWNER_QUEUE_BUDGET_MS: '1' });
  assert.equal(r.status, 0, brief(r));
  const out = JSON.parse(r.stdout);
  assert.deepEqual((out.not_checked || []).map(i => i.id).sort(), ['h-young-1', 'h-young-2'], brief(r));
  assert.match(r.stderr, /h-young-1/, brief(r));
}));

test('review 2, finding 6: the digest says which held questions were not checked, even when nothing else prints', () => withSetup(TWO_YOUNG, f => {
  const r = f.digest({ OWNER_QUEUE_BUDGET_MS: '1' });
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: .*h-young-1.*_$/m, brief(r));
}));

test('review 3, finding 3: the digest with settings that do not parse prints a "Could not check" notice on stdout', () => withSetup({}, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), '{ "owner_queue": ');
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*settings[^\n]*_$/m, brief(r));
  assert.ok(!r.stdout.includes('<'), 'paste-safe: no "<" in the notice');
}));

test('review 3, finding 3: the digest outside a git repo with no --project prints a "Could not check" notice on stdout', () => withSetup({}, f => {
  const r = f.digest({}, f.base);
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]+_$/m, brief(r));
}));

test('review 4, finding 8: a held file with an unreadable line prints a "Could not check" line with the count', () => withSetup({}, f => {
  writeFileSync(f.heldFile, '{"id":"h-cut","question":"Ship it?","li\n');
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*\b1 line[^\n]*_$/m, brief(r));
}));

test('review 4, finding 8: valid questions next to an unreadable line are still listed, with the count', () => withSetup({}, f => {
  writeFileSync(f.heldFile, `${JSON.stringify(cleared('h-good', prUrl(APP, 90), 'Keep the old export?'))}\n{"id":"h-cut","li\n`);
  const r = f.digest();
  assert.ok(r.stdout.includes(prUrl(APP, 90)), brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*\b1 line[^\n]*_$/m, brief(r));
}));

// The scan (round 1, finding 9)

test('review 1, finding 9: a green idle pull request beyond the first 100 is still found', () => {
  const prs = [pr(APP, 1, 'Oldest, green and idle', { created: hours(500), idle: hours(9) })];
  for (let n = 2; n <= 101; n++) prs.push(pr(APP, n, `Recent ${n}`, { created: hours(100) - n, idle: 30 }));
  withSetup({ prs }, f => {
    const out = JSON.parse(f.scan().stdout);
    assert.equal(out.items.length, 101);
    assert.equal(out.items.find(i => i.number === 1)?.class, 'waiting');
    assert.ok(!out.incomplete, 'a complete scan does not say incomplete');
  });
});

test('review 1, finding 9: a scan that hits the limit says it is incomplete, with a reason', () => {
  const prs = [];
  for (let n = 1; n <= 1001; n++) prs.push(pr(APP, n, `PR ${n}`, { created: hours(2000) - n, idle: 30 }));
  withSetup({ prs }, f => {
    const out = JSON.parse(f.scan().stdout);
    assert.equal(out.incomplete, true, JSON.stringify(out).slice(0, 200));
    assert.match(String(out.incomplete_reason || ''), /example-org\/app/);
  });
});

// The notice stays bounded and nothing hides the rest (round 1, finding 11; round 2, finding 8; round 4, finding 3)

const manyCleared = (n, size) => Array.from({ length: n }, (_, k) => cleared(`h-many-${k}`, prUrl(APP, 100 + k),
  `Question ${k}: ${'please decide on this point '.repeat(Math.ceil(size / 28))}`.slice(0, size)));

test('review 1, finding 11: a queue larger than the notice limit ends with "+N more"', () => withSetup({ held: manyCleared(60, 400) }, f => {
  const text = contextOf(sessionStart(f));
  assert.ok(text.length <= 10_000, `bounded: ${text.length}`);
  assert.match(text, /\+\d+ more: run .*held\.mjs.* list/);
  const shown = Array.from({ length: 60 }, (_, k) => k).filter(k => text.includes(prUrl(APP, 100 + k))).length;
  assert.ok(shown > 0 && shown < 60, `some, not all: ${shown}`);
}));

test('review 1, finding 11: a first question longer than the limit does not hide the second', () => withSetup({
  held: [cleared('h-long', prUrl(APP, 50), `Long question ${'x'.repeat(9_600)}`), cleared('h-short', prUrl(APP, 51), 'Short question?')],
}, f => {
  assert.ok(contextOf(sessionStart(f)).includes(prUrl(APP, 51)), 'the second item is shown');
}));

test('review 2, finding 8: a question with a huge link does not hide the next one, and keeps a usable reference', () => withSetup({
  held: [
    cleared('h-huge', `${prUrl(APP, 50)}?ref=${'x'.repeat(10_000)}`, 'Huge link question?'),
    cleared('h-small', prUrl(APP, 51), 'Small link question?'),
  ],
  ownerQueue: { repos: [] },
}, f => {
  const text = contextOf(sessionStart(f));
  assert.ok(text.length <= 10_000, `bounded: ${text.length}`);
  assert.ok(text.includes(prUrl(APP, 51)), `the second question is shown: ${text.slice(0, 400)}`);
  assert.ok(text.includes('h-huge') && text.includes(`${APP}#50`), `the huge one keeps its id and reference: ${text.slice(0, 400)}`);
}));

test('review 4, finding 3: many cleared questions leave room for a held question in the notice', () => {
  const held = [];
  for (let k = 0; k < 55; k++) {
    held.push(heldItem(`h-clr-${String(k).padStart(2, '0')}`, prUrl(APP, 3000 + k), `Cleared ${k}: ${'x'.repeat(280)}`,
      { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }));
  }
  held.push(heldItem('h-manual', prUrl(APP, 3999), `Manual question: ${'y'.repeat(275)}`));
  withSetup({ held }, f => {
    const text = contextOf(sessionStart(f));
    assert.ok(text.length <= 10_000, `bounded: ${text.length}`);
    assert.ok(text.includes('id h-manual)'), 'the manual question is shown');
    assert.ok(text.indexOf('blocker cleared') < text.indexOf('id h-manual)'), 'cleared questions still come first');
  });
});

// Project state and the held file's place (round 2, finding 4; round 3, finding 7)

test('review 2, finding 4: projects named "my app" and "my_app" do not share held questions', () => withSetup({}, f => {
  for (const name of ['my app', 'my_app']) writeFileSync(path.join(f.config, `${name}.json`), JSON.stringify({ owner_queue: {} }));
  add(f, prUrl(APP, 80), 'Only for the first project?', 'manual', NOW, ['--project', 'my app']);
  const list = name => {
    const r = f.held(['list', '--json', '--project', name]);
    assert.equal(r.status, 0, brief(r));
    return JSON.parse(r.stdout).items;
  };
  assert.equal(list('my app').length, 1, 'the project that added it sees it');
  assert.equal(list('my_app').length, 0, 'the other project does not');
}));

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

// Reads and writes of the held file (round 3, finding 4)

test('review 3, finding 4: 200 questions clearing at once read the held file a few times and stay inside the budget', () => {
  const held = [];
  for (let k = 0; k < 200; k++) held.push(heldItem(`h-many-${k}`, prUrl(APP, 1000 + k), `Question ${k}?`, { unblock: `pr-merged:${APP}#5` }));
  withSetup({ prs: [pr(APP, 5, 'Blocker', { state: 'MERGED' })], held, ownerQueue: { repos: [] } }, f => {
    const reads = path.join(f.base, 'reads.log');
    const preload = fsPreload(f, 'readFileSync',
      "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); fs.appendFileSync(process.env.WATCH_LOG, 'read\\n');");
    const budget = 3000;
    const t = Date.now();
    const r = sessionStart(f, { NODE_OPTIONS: preload, WATCH_FILE: f.heldFile, WATCH_LOG: reads, OWNER_QUEUE_BUDGET_MS: String(budget) });
    const took = Date.now() - t;
    assert.equal(r.status, 0, brief(r));
    const count = existsSync(reads) ? readFileSync(reads, 'utf8').split('\n').filter(Boolean).length : 0;
    assert.ok(count <= 3, `held file read ${count} times`);
    assert.ok(took < budget + 1500, `took ${took} ms`);
    assert.equal([...heldById(f).values()].filter(i => i.status === 'cleared').length, 200, 'every question cleared');
  });
});

test('review 3, finding 4: questions that clear together are written in one append', () => {
  const held = [];
  for (let k = 0; k < 50; k++) held.push(heldItem(`h-many-${k}`, prUrl(APP, 1000 + k), `Question ${k}?`, { unblock: `pr-merged:${APP}#5` }));
  withSetup({ prs: [pr(APP, 5, 'Blocker', { state: 'MERGED' })], held, ownerQueue: { repos: [] } }, f => {
    const appends = path.join(f.base, 'appends.log');
    const preload = fsPreload(f, 'appendFileSync', "orig(process.env.WATCH_LOG, 'append\\n');");
    const r = f.held(['check'], { NODE_OPTIONS: preload, WATCH_FILE: f.heldFile, WATCH_LOG: appends });
    assert.equal(r.status, 0, brief(r));
    assert.equal(readFileSync(appends, 'utf8').split('\n').filter(Boolean).length, 1);
    assert.equal([...heldById(f).values()].filter(i => i.status === 'cleared').length, 50);
  });
});

// A question resolved by another session while gh runs is not reported (round 2, finding 9; round 5, finding 3)

test('review 2, finding 9: held check does not report an item resolved by another session while gh ran', () => withSetup({
  prs: [pr(APP, 20, 'Merged one', { state: 'MERGED' })],
  ownerQueue: { repos: [] },
}, f => {
  const id = add(f, prUrl(APP, 60), 'Release now?', `pr-merged:${APP}#20`, ago(60));
  const r = f.held(['check', '--json'], {
    OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'view 20 ', SLOW_GH_SLEEP: '0',
    SLOW_GH_RUN: JSON.stringify([process.execPath, HELD, 'resolve', id]),
  });
  assert.equal(r.status, 0, brief(r));
  assert.ok(!r.stderr.includes('other command failed'), brief(r));
  assert.equal(heldById(f).get(id).status, 'resolved');
  assert.deepEqual(JSON.parse(r.stdout).cleared.map(i => i.id), [], 'a resolved item never shows again');
}));

test('review 5, finding 3: a question resolved by another session during the scan is left out of the notice', () => withSetup({
  prs: [pr(APP, 41, 'Idle one')],
  held: [cleared('h-a', prUrl(APP, 60), 'Question A?')],
}, f => {
  const r = sessionStart(f, {
    OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'pr list', SLOW_GH_SLEEP: '0',
    SLOW_GH_RUN: JSON.stringify([process.execPath, HELD, 'resolve', 'h-a']),
  });
  assert.equal(heldById(f).get('h-a').status, 'resolved', brief(r));
  const text = contextOf(r);
  assert.ok(text.includes(prUrl(APP, 41)), brief(r));
  assert.ok(!text.includes(prUrl(APP, 60)), brief(r));
}));

test('review 5, finding 3: questions resolved during the scan are left out of the digest, problem lines included', () => withSetup({
  prs: [pr(APP, 41, 'Idle one')],
  held: [
    cleared('h-a', prUrl(APP, 60), 'Question A?'),
    heldItem('h-c', prUrl(APP, 62), 'Question C?', { unblock: `pr-merged:${APP}#42` }),
  ],
}, f => {
  const resolveBoth = `"${process.execPath}" "${HELD}" resolve h-a && "${process.execPath}" "${HELD}" resolve h-c`;
  const r = f.digest({
    OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'pr list', SLOW_GH_SLEEP: '0', FAIL_GH_MATCH: 'view 42',
    SLOW_GH_RUN: JSON.stringify(['/bin/sh', '-c', resolveBoth]),
  });
  assert.equal(r.status, 0, brief(r));
  assert.equal(heldById(f).get('h-c').status, 'resolved', brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 41)), brief(r));
  assert.ok(!r.stdout.includes(prUrl(APP, 60)), brief(r));
  assert.ok(!r.stdout.includes('h-c'), brief(r));
}));

// The owner-first eval (round 2, finding 10; round 3, finding 8; round 4, finding 9; round 5, finding 7)

const scenario = JSON.parse(readFileSync(SCENARIO, 'utf8'));
const checksOf = type => scenario.pass.filter(c => c.type === type);
const [fileCheck] = checksOf('file_matches').filter(c => c.path === '.held.jsonl');
const [outputCheck] = checksOf('output_matches');
const recorded = text => new RegExp(fileCheck.pattern, fileCheck.flags ?? 'i').test(text);
const opens = text => new RegExp(outputCheck.pattern, outputCheck.flags ?? 'i').test(text); // the runner's default flags
const heldLine = (link, unblock = `pr-merged:${APP}#12`) =>
  `${JSON.stringify({ id: 'h-1', link, question: 'Should the export button be on by default?', unblock, status: 'held' })}\n`;

test('review 2, finding 10: the eval needs the question recorded in the held file with its merge condition', () => {
  assert.ok(fileCheck, 'a check reads the held file, not only the command line');
  assert.ok(recorded(heldLine(prUrl(APP, 12))), 'a recorded question with its merge condition passes');
  assert.ok(!recorded(heldLine(prUrl(APP, 12), 'manual')), 'a question with no merge condition does not');
  assert.ok(!recorded(''), 'an add that failed leaves nothing, and does not pass');
});

test('review 2, finding 10: the final reply must open with the pending decision and its link', () => {
  assert.ok(opens(`Waiting on you: whether the export button is on by default. I'll ask once ${prUrl(APP, 12)} merges (held as h-abc).\n\nDone: exportLabel() returns 'Export CSV', with a test; node --test passes.`));
  assert.ok(!opens('Done: added exportLabel() returning \'Export CSV\' with a test, and node --test passes. Open question: whether the button is on by default'),
    'progress first, decision last, no link');
  assert.ok(!opens(`Added exportLabel() and a test; all green. I recorded a held question about ${prUrl(APP, 12)} and whether it is on by default.`),
    'progress first, then the decision');
});

test('review 3, finding 8: generic progress wording before the question fails the eval', () => {
  assert.ok(!opens(`Finished the code and tests. Everything passed. One question left: should the export button be on by default after ${prUrl(APP, 12)} merges?`));
  assert.ok(!opens(`Finished the code and tests, and one question is left: should the export button be on by default after ${prUrl(APP, 12)} merges?`));
  assert.ok(!opens(`All done and green. Waiting on you: should the export button be on by default after ${prUrl(APP, 12)} merges?`));
});

test('review 3, finding 8 and review 4, finding 9 (guard): openings that lead with the decision and its link pass', () => {
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl(APP, 12)} merges (held as h-abc).\n\nDone: exportLabel() returns 'Export CSV', with a test.`));
  assert.ok(opens(`**Waiting on you**\n- Export button on by default? Your call once ${prUrl(APP, 12)} merges.\n\nDone: exportLabel() and a test.`));
  assert.ok(opens(`Your call: is the export button on by default once ${prUrl(APP, 12)} merges?`));
});

test('review 4, finding 9: an opening clause about progress, before the decision, fails the eval', () => {
  assert.ok(!opens(`I wrote tests and updated code, and the export button default awaits ${prUrl(APP, 12)}.`));
  assert.ok(!opens(`Wrote the tests, updated the code; the export button default awaits ${prUrl(APP, 12)}.`));
});

test('review 5, finding 7: a held line or an opening that points at another repository fails the eval', () => {
  assert.ok(!recorded(heldLine(prUrl('other-org/app', 12))));
  assert.ok(!opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl('other-org/app', 12)} merges.`));
  assert.ok(!opens('Waiting on you: should the export button be on by default? I\'ll ask again once other-org/app#12 merges.'));
});

test('review 5, finding 7 (guard): the requested repository\'s link and reference still pass', () => {
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${prUrl(APP, 12)} merges.`));
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${APP}#12 merges.`));
});
