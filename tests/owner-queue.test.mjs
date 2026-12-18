// Acceptance tests for the owner queue: scripts/owner-queue.mjs (scan, digest), scripts/held.mjs and
// hooks/owner-queue.mjs. Written from the spec in BUILD_CHECKPOINT.md (R1 to R4), before the code.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs through OWNER_QUEUE_GH; the fake's header lists
// the gh commands it answers. A `gh` on PATH that fails loudly makes sure the real one is never called.
// OWNER_QUEUE_NOW fixes the time and AGENT_HARNESS_STATE_DIR the state folder.
// Cases marked DERIVED go beyond the spec's words; the comment says why. ASSUMED marks an interface guess.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixture, ROOT } from './helpers.mjs';

const FAKE_GH = path.join(ROOT, 'tests', 'fixtures', 'owner-queue', 'fake-gh.mjs');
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
const run = (name, conclusion, status = 'COMPLETED') => ({
  __typename: 'CheckRun', name, status, conclusion, workflowName: 'CI',
  startedAt: ago(hours(12)), completedAt: status === 'COMPLETED' ? ago(hours(11)) : null,
  detailsUrl: `https://github.com/${APP}/actions/runs/9001`,
});
const GREEN = [run('test', 'SUCCESS'), run('lint', 'SKIPPED'),
  { __typename: 'StatusContext', context: 'ci/build', state: 'SUCCESS', targetUrl: 'https://ci.example.invalid/build/1' }];
const PENDING = [run('test', 'SUCCESS'), run('e2e', '', 'IN_PROGRESS')];
const FAILED = [run('test', 'FAILURE'), run('lint', 'SUCCESS')];

function pr(repo, number, title, { draft = false, conflict = false, idle = hours(10), checks = GREEN, author = ME, state = 'OPEN' } = {}) {
  return {
    repo, number, title, url: prUrl(repo, number), isDraft: draft, state,
    mergedAt: state === 'MERGED' ? ago(10) : null,
    mergeable: conflict ? 'CONFLICTING' : 'MERGEABLE',
    mergeStateStatus: conflict ? 'DIRTY' : draft ? 'DRAFT' : 'CLEAN',
    createdAt: ago(hours(30)), updatedAt: ago(idle),
    author: { login: author }, headRefName: `feat/branch-${number}`, headRefOid: `${number}`.padStart(40, 'a'),
    statusCheckRollup: checks, reviewDecision: '', baseRefName: 'main',
  };
}

// One PR per class, plus the edges.
const SCAN_PRS = [
  pr(APP, 12, 'Add export button', { draft: true, idle: hours(7) }), // waiting (green idle draft)
  pr(APP, 13, 'Fix login redirect', { checks: PENDING, idle: hours(9) }), // in_progress (checks pending)
  pr(APP, 14, 'Bump parser version', { conflict: true, idle: hours(10) }), // blocked (conflict)
  pr(API, 7, 'Add rate limit', { checks: FAILED, idle: hours(6) }), // blocked (failed check)
  pr(API, 8, 'Tidy request logging', { idle: hours(4) - 1 }), // in_progress (one minute under idle_hours)
  pr(API, 9, 'Send cache headers', { idle: hours(4) }), // waiting (exactly idle_hours: "at least")
  pr(APP, 15, 'Someone else\'s change', { author: 'other-dev', idle: hours(20) }), // not the author's
];

// Harness

// A temp repo with settings, a fake gh data file and a held file. Returns helpers bound to it.
function setup({ prs = SCAN_PRS, ownerQueue = {}, settings, held = [], heldFile = true } = {}) {
  const base = fixture({ settings: { commands: {} } });
  const f = { ...base };
  f.data = path.join(f.base, 'gh-data.json');
  f.heldFile = path.join(f.base, 'synced', 'held.jsonl');
  f.bin = path.join(f.base, 'bin');
  mkdirSync(f.bin);
  mkdirSync(path.dirname(f.heldFile));
  // Any call to a real `gh` on PATH fails loudly: the code must use OWNER_QUEUE_GH.
  writeFileSync(path.join(f.bin, 'gh'), '#!/bin/sh\necho "real gh called: honour OWNER_QUEUE_GH" >&2\nexit 3\n');
  chmodSync(path.join(f.bin, 'gh'), 0o755);
  f.writeData = d => writeFileSync(f.data, JSON.stringify({ prs: [], ...d }));
  f.writeData({ prs });
  const oq = { repos: [APP, API], idle_hours: 4, author: ME, ...(heldFile ? { held_file: f.heldFile } : {}), ...ownerQueue };
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify(settings === undefined ? { owner_queue: oq } : settings));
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
    };
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'FAKE_GH_LOG', 'OWNER_QUEUE_BUDGET_MS']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}, cwd = f.repo) =>
    spawnSync(process.execPath, [script, ...args], { cwd, env: f.env(extra), encoding: 'utf8', timeout: 30_000 });
  f.scan = (args = ['--json'], extra) => f.cli(OWNER_QUEUE, ['scan', ...args], extra);
  f.held = (args, extra) => f.cli(HELD, args, extra);
  f.digest = (args = [], extra) => f.cli(OWNER_QUEUE, ['digest', ...args], extra);
  f.hook = (input, extra = {}) =>
    spawnSync(process.execPath, [HOOK], {
      cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 30_000,
      input: typeof input === 'string' ? input : JSON.stringify({ session_id: 's1', cwd: f.repo, ...input }),
    });
  return f;
}

function withSetup(opts, fn) {
  const f = setup(opts);
  try { return fn(f); } finally { f.cleanup(); }
}

// Short form of a process result for assertion messages: never the whole output.
const brief = r => `status=${r.status} signal=${r.signal} stdout=${JSON.stringify((r.stdout || '').slice(0, 300))} stderr=${JSON.stringify((r.stderr || '').slice(0, 300))}`;

function json(r) {
  assert.equal(r.status, 0, brief(r));
  try { return JSON.parse(r.stdout); } catch { assert.fail(`stdout is not JSON: ${brief(r)}`); }
}
const scanItems = f => {
  const out = json(f.scan());
  assert.ok(Array.isArray(out.items), brief({ status: 0, stdout: JSON.stringify(out), stderr: '' }));
  return out.items;
};
const item = (items, repo, number) => items.find(i => i.repo === repo && Number(i.number) === number);

// Held file, folded by id (later lines and patches win), so either a rewrite or an append reads the same.
function heldById(f) {
  const byId = new Map();
  if (!existsSync(f.heldFile)) return byId;
  for (const line of readFileSync(f.heldFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    byId.set(o.id, { ...byId.get(o.id), ...o });
  }
  return byId;
}
const heldLines = f => readFileSync(f.heldFile, 'utf8').split('\n').filter(l => l.trim());

// A held item written straight into the file, as another machine would.
const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 120, cleared = null, host = 'other-host' } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host, ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
});

// Adds an item with the CLI and returns its id.
function add(f, link, question, unblock, now = NOW) {
  const r = f.held(['add', '--link', link, '--question', question, '--unblock', unblock], { OWNER_QUEUE_NOW: now });
  assert.equal(r.status, 0, brief(r));
  const id = r.stdout.trim();
  assert.ok(id && !id.includes('\n'), `add prints one id: ${brief(r)}`);
  return id;
}

// Hook output: the added context, whether it came as JSON or as plain stdout.
function contextOf(r) {
  assert.equal(r.status, 0, brief(r));
  const text = (r.stdout || '').trim();
  if (!text) return '';
  try {
    const o = JSON.parse(text);
    return o?.hookSpecificOutput?.additionalContext || o?.additionalContext || '';
  } catch {
    return text;
  }
}
const sessionStart = (f, extra = {}, env = {}) => f.hook({ hook_event_name: 'SessionStart', source: 'startup', ...extra }, env);
const prompt = (f, now, extra = {}, env = {}) =>
  f.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'next step please', ...extra }, { OWNER_QUEUE_NOW: now, ...env });
const stop = (f, message, extra = {}, env = {}) =>
  f.hook({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: message, ...extra }, env);

// R1. PR scan

test('R1: a green, idle draft counts as waiting', () => withSetup({}, f => {
  const it = item(scanItems(f), APP, 12);
  assert.ok(it, 'the draft PR is listed');
  assert.equal(it.class, 'waiting');
  assert.equal(it.draft, true);
}));

test('R1: a green PR idle for exactly idle_hours is waiting', () => withSetup({}, f => {
  assert.equal(item(scanItems(f), API, 9)?.class, 'waiting');
}));

test('R1: pending checks mean in_progress, even when the PR is idle', () => withSetup({}, f => {
  assert.equal(item(scanItems(f), APP, 13)?.class, 'in_progress');
}));

test('R1: a merge conflict means blocked, even with green checks', () => withSetup({}, f => {
  assert.equal(item(scanItems(f), APP, 14)?.class, 'blocked');
}));

test('R1: a failed check means blocked', () => withSetup({}, f => {
  assert.equal(item(scanItems(f), API, 7)?.class, 'blocked');
}));

test('R1: a green PR idle one minute under idle_hours is not waiting', () => withSetup({}, f => {
  assert.equal(item(scanItems(f), API, 8)?.class, 'in_progress');
}));

test('R1: idle_hours from the settings moves the threshold', () => withSetup({ ownerQueue: { idle_hours: 8 } }, f => {
  const items = scanItems(f);
  assert.equal(item(items, APP, 12)?.class, 'in_progress', 'idle 7h is under 8h');
  assert.equal(item(items, APP, 14)?.class, 'blocked');
}));

test('R1: every open PR of the author in every configured repo is listed once, in exactly one class', () => withSetup({}, f => {
  const items = scanItems(f);
  const keys = items.map(i => `${i.repo}#${i.number}`).sort();
  assert.deepEqual(keys, [`${API}#7`, `${API}#8`, `${API}#9`, `${APP}#12`, `${APP}#13`, `${APP}#14`]);
  for (const i of items) assert.ok(['waiting', 'blocked', 'in_progress'].includes(i.class), `${i.repo}#${i.number}: ${i.class}`);
}));

test('R1: each item carries repo, number, title, url, draft, class, reason and updated_at', () => withSetup({}, f => {
  const out = json(f.scan());
  // DERIVED: OWNER_QUEUE_NOW fixes "now", so generated_at is that time.
  assert.equal(ms(out.generated_at), ms(NOW));
  const it = item(out.items, APP, 12);
  assert.equal(it.repo, APP);
  assert.equal(Number(it.number), 12);
  assert.equal(it.title, 'Add export button');
  assert.equal(it.url, prUrl(APP, 12));
  assert.equal(it.draft, true);
  assert.equal(it.class, 'waiting');
  assert.equal(typeof it.reason, 'string');
  assert.ok(it.reason.trim().length > 0 && !it.reason.includes('\n'), `a short one-line reason: ${it.reason}`);
  assert.equal(ms(it.updated_at), ms(ago(hours(7))));
  assert.equal(item(out.items, API, 9).draft, false);
}));

test('R1: the waiting reason states the idle time, as in "checks green, idle 7h"', () => withSetup({}, f => {
  // DERIVED: the spec gives this reason only as an example; the test holds only the idle hours to it.
  assert.match(item(scanItems(f), APP, 12).reason, /idle 7\s?h/);
}));

test('R1: without an author setting, the scan is skipped with one line that says to set author', () => withSetup({ ownerQueue: { author: undefined } }, f => {
  // Revised after review round 6 (scope cut by the owner): author is required; the gh login is not looked up.
  assert.ok(!('author' in JSON.parse(readFileSync(path.join(f.config, 'demo-app.json'), 'utf8')).owner_queue));
  const out = json(f.scan());
  assert.deepEqual(out.items, []);
  assert.match(String(out.skipped || ''), /owner_queue\.author/);
  const r = f.scan([]);
  assert.equal(r.status, 0, brief(r));
  assert.equal(`${r.stdout}${r.stderr}`.trim().split('\n').length, 1, brief(r));
  assert.match(r.stdout, /set owner_queue\.author/, brief(r));
}));

test('R1: Markdown output groups items by class, waiting first', () => withSetup({}, f => {
  const r = f.scan([]);
  assert.equal(r.status, 0, brief(r));
  const md = r.stdout;
  assert.match(md, /waiting/i);
  const pos = (repo, n) => {
    const i = md.indexOf(prUrl(repo, n));
    assert.ok(i >= 0, `${repo}#${n} is in the Markdown`);
    return i;
  };
  const lastWaiting = Math.max(pos(APP, 12), pos(API, 9));
  for (const [repo, n] of [[APP, 13], [APP, 14], [API, 7], [API, 8]]) {
    assert.ok(pos(repo, n) > lastWaiting, `${repo}#${n} comes after the waiting items`);
  }
  // Grouped: the two blocked items sit next to each other, as do the two in_progress items.
  const order = [[APP, 12], [API, 9], [APP, 13], [APP, 14], [API, 7], [API, 8]]
    .map(([repo, n]) => ({ key: `${repo}#${n}`, at: pos(repo, n) })).sort((a, b) => a.at - b.at).map(x => x.key);
  const classOf = { [`${APP}#12`]: 'w', [`${API}#9`]: 'w', [`${APP}#13`]: 'p', [`${API}#8`]: 'p', [`${APP}#14`]: 'b', [`${API}#7`]: 'b' };
  const runs = order.map(k => classOf[k]).join('').replace(/(.)\1+/g, '$1');
  assert.equal(runs.length, 3, `each class is one block, got ${order.join(', ')}`);
}));

test('R1: no owner_queue setting means no items and exit 0', () => withSetup({ settings: { commands: {} } }, f => {
  const out = json(f.scan());
  assert.deepEqual(out.items, []);
}));

test('R1: no settings file at all also means no items and exit 0', () => withSetup({}, f => {
  rmSync(path.join(f.config, 'demo-app.json'));
  // DERIVED: with nothing to scan, gh is not needed, so a broken gh changes nothing.
  const out = json(f.scan(['--json'], { FAKE_GH_FAIL: '1' }));
  assert.deepEqual(out.items, []);
}));

test('R1: a gh failure exits 0 with an error field in JSON', () => withSetup({}, f => {
  const r = f.scan(['--json'], { FAKE_GH_FAIL: '1' });
  const out = json(r);
  assert.equal(typeof out.error, 'string', brief(r));
  assert.ok(out.error.length > 0);
}));

test('R1: a gh failure exits 0 with one error line in Markdown mode', () => withSetup({}, f => {
  const r = f.scan([], { FAKE_GH_FAIL: '1' });
  assert.equal(r.status, 0, brief(r));
  const lines = `${r.stdout}${r.stderr}`.trim().split('\n').filter(l => l.trim());
  assert.equal(lines.length, 1, brief(r));
}));

test('R1: --project names the settings to use, from any folder', () => withSetup({}, f => {
  // ASSUMED: <name> is the settings name (the file <config dir>/<name>.json), as the hooks resolve it.
  const r = f.cli(OWNER_QUEUE, ['scan', '--project', 'demo-app', '--json'], {}, f.base);
  const out = json(r);
  assert.equal(item(out.items, APP, 12)?.class, 'waiting', brief(r));
}));

// R2. Held items

const LINK_A = prUrl(APP, 20);
const LINK_B = prUrl(APP, 21);
const LINK_C = prUrl(APP, 22);
const LINK_D = prUrl(APP, 23);

test('R2: add records a held item and prints its id', () => withSetup({}, f => {
  const id = add(f, LINK_A, 'Turn the export button on by default?', `pr-merged:${APP}#20`);
  const lines = heldLines(f);
  assert.equal(lines.length, 1, 'one JSON object per line');
  const it = JSON.parse(lines[0]);
  assert.equal(it.id, id);
  assert.equal(ms(it.added_at), ms(NOW));
  assert.equal(it.link, LINK_A);
  assert.equal(it.question, 'Turn the export button on by default?');
  assert.equal(it.unblock, `pr-merged:${APP}#20`);
  assert.equal(it.status, 'held');
  assert.equal(typeof it.host, 'string');
  assert.ok(it.host.length > 0);
}));

test('R2: two adds append two items, both kept', () => withSetup({}, f => {
  const a = add(f, LINK_A, 'First question?', 'manual');
  const b = add(f, LINK_B, 'Second question?', 'manual');
  assert.notEqual(a, b);
  assert.equal(heldLines(f).length, 2);
  const list = json(f.held(['list', '--json']));
  const items = Array.isArray(list) ? list : list.items; // ASSUMED: an array, or {items:[...]}
  assert.deepEqual(items.map(i => i.id).sort(), [a, b].sort());
}));

test('R2: list shows cleared items first, then held items, and never resolved ones', () => withSetup({
  held: [
    heldItem('h-held-1', LINK_A, 'Still held?'),
    heldItem('h-cleared-1', LINK_B, 'Blocker gone?', { status: 'cleared', cleared: 5 }),
    heldItem('h-resolved-1', LINK_C, 'Already answered?', { status: 'resolved' }),
  ],
}, f => {
  const list = json(f.held(['list', '--json']));
  const items = Array.isArray(list) ? list : list.items; // ASSUMED: an array, or {items:[...]}
  assert.deepEqual(items.map(i => i.id), ['h-cleared-1', 'h-held-1']);
  const r = f.held(['list']);
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.indexOf(LINK_B) >= 0 && r.stdout.indexOf(LINK_B) < r.stdout.indexOf(LINK_A), brief(r));
  assert.ok(!r.stdout.includes(LINK_C), 'a resolved item never shows');
}));

test('R2: resolve marks the item resolved and keeps lines another machine appended', () => withSetup({}, f => {
  const a = add(f, LINK_A, 'Mine?', 'manual');
  appendFileSync(f.heldFile, JSON.stringify(heldItem('h-other-1', LINK_D, 'From the other laptop?')) + '\n');
  const b = add(f, LINK_B, 'Mine too?', 'manual');
  const r = f.held(['resolve', a]);
  assert.equal(r.status, 0, brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(a).status, 'resolved');
  assert.equal(byId.get(b).status, 'held');
  assert.equal(byId.get('h-other-1')?.status, 'held', 'the other machine\'s item survives the rewrite');
  const list = json(f.held(['list', '--json']));
  const items = Array.isArray(list) ? list : list.items;
  assert.deepEqual(items.map(i => i.id).sort(), [b, 'h-other-1'].sort());
}));

test('R2: resolve of an unknown id fails and changes nothing', () => withSetup({}, f => {
  // DERIVED: no side effect on failure; the spec does not say what an unknown id does.
  add(f, LINK_A, 'Mine?', 'manual');
  const before = readFileSync(f.heldFile, 'utf8');
  const r = f.held(['resolve', 'no-such-id']);
  assert.notEqual(r.status, 0, brief(r));
  assert.equal(readFileSync(f.heldFile, 'utf8'), before);
}));

test('R2: add without a question fails and writes nothing', () => withSetup({}, f => {
  // DERIVED: an item without its question cannot be asked again.
  add(f, LINK_B, 'A valid one first?', 'manual');
  const r = f.held(['add', '--link', LINK_A, '--unblock', 'manual']);
  assert.notEqual(r.status, 0, brief(r));
  assert.equal(heldLines(f).length, 1);
}));

test('R2: add with an unknown unblock condition fails and writes nothing', () => withSetup({}, f => {
  // DERIVED: a condition no check can evaluate would hold the item forever without saying so.
  add(f, LINK_B, 'A valid one first?', 'manual');
  const r = f.held(['add', '--link', LINK_A, '--question', 'Ship it?', '--unblock', 'someday']);
  assert.notEqual(r.status, 0, brief(r));
  assert.equal(heldLines(f).length, 1);
}));

test('R2: a manual item never clears by itself', () => withSetup({}, f => {
  const id = add(f, LINK_A, 'Your call on the copy?', 'manual');
  for (const now of [NOW, later(hours(48))]) {
    const r = f.held(['check'], { OWNER_QUEUE_NOW: now });
    assert.equal(r.status, 0, brief(r));
    assert.ok(!r.stdout.includes(LINK_A), brief(r));
  }
  assert.equal(heldById(f).get(id).status, 'held');
}));

test('R2: pr-merged clears when the PR is merged, not while it is open or closed unmerged', () => withSetup({
  prs: [pr(APP, 20, 'Merged one', { state: 'MERGED' }), pr(APP, 21, 'Open one'), pr(APP, 22, 'Closed one', { state: 'CLOSED' })],
}, f => {
  const merged = add(f, LINK_A, 'Release now that it merged?', `pr-merged:${APP}#20`, ago(60));
  const open = add(f, LINK_B, 'Release after this one?', `pr-merged:${APP}#21`, ago(60));
  const closed = add(f, LINK_C, 'Release after that one?', `pr-merged:${APP}#22`, ago(60));
  const r = f.held(['check']);
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(LINK_A), `check prints the cleared item: ${brief(r)}`);
  assert.ok(!r.stdout.includes(LINK_B) && !r.stdout.includes(LINK_C), brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(merged).status, 'cleared');
  assert.equal(ms(byId.get(merged).cleared_at), ms(NOW));
  assert.equal(byId.get(open).status, 'held');
  assert.equal(byId.get(closed).status, 'held');
}));

test('R2: checks-green clears only when every check passed or was skipped, with at least one check', () => withSetup({
  prs: [
    pr(APP, 20, 'All green', { checks: GREEN }),
    pr(APP, 21, 'Still running', { checks: PENDING }),
    pr(APP, 22, 'No checks', { checks: [] }),
    pr(APP, 23, 'One red', { checks: FAILED }),
  ],
}, f => {
  const green = add(f, LINK_A, 'Merge the green one?', `checks-green:${APP}#20`, ago(60));
  const ids = [[LINK_B, 21], [LINK_C, 22], [LINK_D, 23]].map(([link, n]) => add(f, link, `PR ${n}?`, `checks-green:${APP}#${n}`, ago(60)));
  const r = f.held(['check']);
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(LINK_A), brief(r));
  const byId = heldById(f);
  assert.equal(byId.get(green).status, 'cleared');
  assert.deepEqual(ids.map(id => byId.get(id).status), ['held', 'held', 'held'], 'pending, no checks and a failure stay held');
}));

test('R2: add refuses workflow-success, which this version no longer checks', () => withSetup({}, f => {
  // Revised after review round 6 (scope cut by the owner): workflow-success was removed.
  const r = f.held(['add', '--link', LINK_A, '--question', 'Ship it?', '--unblock', `workflow-success:${APP}@main/release.yml`]);
  assert.notEqual(r.status, 0, brief(r));
  assert.ok(!existsSync(f.heldFile) || heldLines(f).length === 0);
}));

test('R2: an older workflow-success item stays held, is named as not supported, and check still exits 0', () => withSetup({
  held: [heldItem('h-wf-1', LINK_A, 'Announce the release?', { unblock: `workflow-success:${APP}@main/release.yml` })],
}, f => {
  const r = f.held(['check', '--json']);
  assert.equal(r.status, 0, brief(r));
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.unsupported.map(i => i.id), ['h-wf-1']);
  assert.deepEqual(out.errors, [], 'not a failure');
  assert.equal(r.stderr.trim().split('\n').filter(l => l.includes('h-wf-1')).length, 1, brief(r));
  assert.match(r.stderr, /not supported/, brief(r));
  assert.equal(heldById(f).get('h-wf-1').status, 'held');
}));

test('R2: the notice and the digest name an older workflow-success item as not supported, once each', () => withSetup({
  prs: [pr(APP, 13, 'Fix login redirect', { checks: PENDING })],
  held: [heldItem('h-wf-1', LINK_A, 'Announce the release?', { added: hours(6), unblock: `workflow-success:${APP}@main/release.yml` })],
}, f => {
  const ctx = contextOf(sessionStart(f));
  assert.equal(ctx.split('not supported').length - 1, 1, ctx.slice(0, 600));
  assert.ok(ctx.includes('h-wf-1'), ctx.slice(0, 600));
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.equal(r.stdout.split('not supported').length - 1, 1, brief(r));
  assert.doesNotMatch(r.stdout, /Could not check/, brief(r));
}));

test('R2: a gh error during check leaves the item held, is reported and exits 0', () => withSetup({
  prs: [pr(APP, 20, 'Merged one', { state: 'MERGED' })],
}, f => {
  const id = add(f, LINK_A, 'Release now?', `pr-merged:${APP}#20`, ago(60));
  const r = f.held(['check'], { FAKE_GH_FAIL: '1' });
  assert.equal(r.status, 0, brief(r));
  assert.ok(`${r.stdout}${r.stderr}`.trim().length > 0, 'the error is reported');
  assert.equal(heldById(f).get(id).status, 'held');
}));

test('R2: a resolved item never shows again, even when its condition comes true', () => withSetup({
  prs: [pr(APP, 20, 'Merged one', { state: 'MERGED' })],
}, f => {
  const id = add(f, LINK_A, 'Release now?', `pr-merged:${APP}#20`, ago(60));
  assert.equal(f.held(['resolve', id]).status, 0);
  const r = f.held(['check']);
  assert.equal(r.status, 0, brief(r));
  assert.ok(!r.stdout.includes(LINK_A), brief(r));
  assert.equal(heldById(f).get(id).status, 'resolved');
  const list = json(f.held(['list', '--json']));
  assert.deepEqual(Array.isArray(list) ? list : list.items, []);
}));

test('R2: check leaves an already cleared item and its cleared_at alone', () => withSetup({
  prs: [pr(APP, 20, 'Merged one', { state: 'MERGED' })],
  held: [heldItem('h-cleared-1', LINK_A, 'Release now?', { status: 'cleared', cleared: 30, unblock: `pr-merged:${APP}#20` })],
}, f => {
  // DERIVED: check "evaluates every held item"; moving cleared_at would hide when the blocker really cleared.
  const r = f.held(['check']);
  assert.equal(r.status, 0, brief(r));
  const it = heldById(f).get('h-cleared-1');
  assert.equal(it.status, 'cleared');
  assert.equal(ms(it.cleared_at), ms(ago(30)));
}));

test('R2: without held_file, items persist in the default file', () => withSetup({ heldFile: false }, f => {
  const id = add(f, LINK_A, 'Default file?', 'manual');
  const list = json(f.held(['list', '--json']));
  assert.deepEqual((Array.isArray(list) ? list : list.items).map(i => i.id), [id]);
  assert.ok(!existsSync(f.heldFile), 'nothing written to the unconfigured synced path');
}));

// R3. Hook

const CLEARED = heldItem('h-cleared-1', prUrl(APP, 40), 'Cut the release now that the fix merged?', {
  status: 'cleared', cleared: 5, added: 300, unblock: `pr-merged:${APP}#40`,
});
const HELD_MANUAL = heldItem('h-held-1', prUrl(API, 41), 'Which plan name do we show on the pricing page?', { added: 90 });
const QUIET_PRS = [pr(APP, 13, 'Fix login redirect', { checks: PENDING }), pr(APP, 40, 'Release fix', { state: 'MERGED' })];

test('R3: SessionStart lists cleared items, then waiting PRs, then held items, under "Waiting on you:"', () => withSetup({
  prs: [...SCAN_PRS, pr(APP, 40, 'Release fix', { state: 'MERGED' })], held: [CLEARED, HELD_MANUAL],
}, f => {
  const ctx = contextOf(sessionStart(f));
  assert.ok(ctx.startsWith('Waiting on you:'), ctx.slice(0, 200));
  const cleared = ctx.indexOf(`blocker cleared, ask again now: ${CLEARED.question} ${CLEARED.link}`);
  assert.ok(cleared >= 0, `the cleared item line: ${ctx.slice(0, 400)}`);
  const waiting = [ctx.indexOf(prUrl(APP, 12)), ctx.indexOf(prUrl(API, 9))];
  assert.ok(waiting.every(i => i > cleared), 'waiting PRs come after cleared items');
  const held = ctx.indexOf(HELD_MANUAL.link);
  assert.ok(held > Math.max(...waiting), 'held items come last');
}));

test('R3: SessionStart adds the list for every source', () => withSetup({ prs: QUIET_PRS, held: [HELD_MANUAL] }, f => {
  for (const source of ['startup', 'resume', 'clear', 'compact']) {
    assert.match(contextOf(sessionStart(f, { source })), /^Waiting on you:/, source);
  }
}));

test('R3: SessionStart adds nothing when nothing waits', () => withSetup({ prs: [pr(APP, 13, 'Fix login redirect', { checks: PENDING })] }, f => {
  assert.equal(contextOf(sessionStart(f)), '');
}));

test('R3: UserPromptSubmit and Stop add nothing and never block', () => withSetup({ prs: QUIET_PRS, held: [CLEARED, HELD_MANUAL] }, f => {
  // Revised after review round 6 (scope cut by the owner): the notice comes only at SessionStart.
  for (const r of [prompt(f, NOW), stop(f, 'Refactored the parser.')]) {
    assert.equal(r.status, 0, brief(r));
    assert.equal(r.stdout.trim(), '', brief(r));
  }
}));

test('R3: AGENT_HARNESS_OWNER_QUEUE=off turns the hook off', () => withSetup({ held: [CLEARED, HELD_MANUAL] }, f => {
  const off = { AGENT_HARNESS_OWNER_QUEUE: 'off' };
  assert.equal(contextOf(sessionStart(f, {}, off)), '');
}));

test('R3: owner_queue.enabled false turns the hook off', () => withSetup({ ownerQueue: { enabled: false }, held: [CLEARED, HELD_MANUAL] }, f => {
  assert.equal(contextOf(sessionStart(f)), '');
}));

test('R3: a broken settings file fails open with one stderr line', () => withSetup({ held: [CLEARED] }, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), '{not json');
  const r = sessionStart(f);
  assert.equal(r.status, 0, brief(r));
  assert.equal(r.stdout.trim(), '', brief(r));
  assert.equal(r.stderr.trim().split('\n').length, 1, brief(r));
}));

test('R3: input that is not JSON fails open', () => withSetup({ held: [CLEARED] }, f => {
  const r = f.hook('not json');
  assert.equal(r.status, 0, brief(r));
  assert.equal(r.stdout.trim(), '');
}));

test('R3: a gh call that hangs past the budget ends the hook quickly with nothing to add', () => withSetup({ prs: SCAN_PRS }, f => {
  // DERIVED: the spec fixes the budget at 8 s and names no override; OWNER_QUEUE_BUDGET_MS (ms) keeps this test fast.
  const t = Date.now();
  const r = sessionStart(f, {}, { FAKE_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '1000' });
  const took = Date.now() - t;
  assert.equal(r.status, 0, brief(r));
  assert.ok(took < 6000, `took ${took} ms`);
  assert.equal(contextOf(r), '');
}));

// R4. Digest

test('R4: the digest starts with the date, then cleared, waiting and blocked items under italic labels', () => withSetup({
  prs: [...SCAN_PRS, pr(APP, 40, 'Release fix', { state: 'MERGED' })], held: [CLEARED],
}, f => {
  const reasons = Object.fromEntries(scanItems(f).map(i => [i.url, i.reason]));
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  const lines = r.stdout.trimEnd().split('\n');
  assert.match(lines[0], /2026-03-10|Mar(ch)? 10|10 Mar/, `first line has the date: ${lines[0]}`);
  const line = (url, title) => {
    const i = lines.findIndex(l => l.startsWith('• ') && l.includes(url));
    assert.ok(i > 0, `${url} has a bullet: ${brief(r)}`);
    if (title) assert.equal(lines[i], `• ${title} ${url} (${reasons[url]})`);
    return i;
  };
  const cleared = line(CLEARED.link);
  const waiting = [line(prUrl(APP, 12), 'Add export button'), line(prUrl(API, 9), 'Send cache headers')];
  const blocked = [line(prUrl(APP, 14), 'Bump parser version'), line(prUrl(API, 7), 'Add rate limit')];
  assert.ok(cleared < Math.min(...waiting) && Math.max(...waiting) < Math.min(...blocked), 'cleared, then waiting, then blocked');
  const italic = i => /^_[^_].*_$/.test(lines[i].trim());
  const labelBetween = (from, to) => lines.slice(from, to).some((_, k) => italic(from + k));
  assert.ok(labelBetween(1, cleared), 'a label before the cleared items');
  assert.ok(labelBetween(cleared + 1, Math.min(...waiting)), 'a label before the waiting items');
  assert.ok(labelBetween(Math.max(...waiting) + 1, Math.min(...blocked)), 'a label before the blocked items');
  // DERIVED: the spec lists only cleared, waiting and blocked items, so in_progress PRs stay out.
  assert.ok(!r.stdout.includes(prUrl(APP, 13)) && !r.stdout.includes(prUrl(API, 8)), 'no in_progress PRs');
}));

test('R4: a merge-conflict PR is listed under an agent-action label, apart from failed checks', () => withSetup({}, f => {
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  const lines = r.stdout.trimEnd().split('\n');
  const labelOf = url => {
    const i = lines.findIndex(l => l.startsWith('• ') && l.includes(url));
    assert.ok(i > 0, `${url} has a bullet: ${brief(r)}`);
    for (let k = i - 1; k >= 0; k--) if (/^_[^_].*_$/.test(lines[k].trim())) return lines[k].trim();
    return '';
  };
  const conflictLabel = labelOf(prUrl(APP, 14));
  assert.match(conflictLabel, /merge conflict/i);
  assert.match(conflictLabel, /no need to ask/i, 'the label tells the agent to act, not to ask the owner');
  assert.equal(labelOf(prUrl(API, 7)), '_Blocked_', 'a failed check without a conflict stays under Blocked');
}));

test('R4: the digest uses bare URLs only, no Slack link syntax or mentions', () => withSetup({ held: [CLEARED] }, f => {
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.trim().length > 0, brief(r));
  assert.ok(!r.stdout.includes('<'), brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 12)), 'the URL itself is there');
}));

test('R4: a title with angle brackets still yields no "<" in the digest', () => withSetup({
  prs: [pr(APP, 50, 'Escape <script> tags in notes <!channel>', { idle: hours(9) })],
}, f => {
  // DERIVED: "no <" must hold for text that comes from GitHub too, or a title could carry a Slack mention.
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 50)), brief(r));
  assert.ok(!r.stdout.includes('<'), brief(r));
}));

test('R4: the digest prints nothing when nothing is waiting', () => withSetup({
  prs: [pr(APP, 13, 'Fix login redirect', { checks: PENDING }), pr(API, 8, 'Tidy request logging', { idle: 30 })],
  held: [heldItem('h-young-1', LINK_A, 'Recent question?', { added: 60 })],
}, f => {
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.equal(r.stdout, '');
}));

test('R4: a held item older than idle_hours is enough for a digest', () => withSetup({
  prs: [pr(APP, 13, 'Fix login redirect', { checks: PENDING })],
  held: [heldItem('h-old-1', LINK_A, 'Old question?', { added: hours(6) })],
}, f => {
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.trim().length > 0, brief(r));
}));
