// Regression tests for the sixth review of the owner queue. After that review the owner cut the scope: the hook
// runs at SessionStart only, workflow-success is gone and owner_queue.author is required. The tests named
// "fixed" cover a finding that still applied after the cut; those named "gone" show that the code a finding
// was about no longer runs. Each failed before this change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixture, ROOT } from './helpers.mjs';

const FAKE_GH = path.join(ROOT, 'tests', 'fixtures', 'owner-queue', 'fake-gh.mjs');
const OWNER_QUEUE = path.join(ROOT, 'scripts', 'owner-queue.mjs');
const HELD = path.join(ROOT, 'scripts', 'held.mjs');
const HOOK = path.join(ROOT, 'hooks', 'owner-queue.mjs');
const SCENARIO = path.join(ROOT, 'evals', 'scenarios', 'owner-first-held-question.json');

const NOW = '2026-03-10T15:00:00.000Z';
const ago = minutes => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
const APP = 'example-org/app';
const ME = 'dev-example';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const merged = n => ({
  repo: APP, number: n, title: `Blocker ${n}`, url: prUrl(APP, n), isDraft: false, state: 'MERGED', mergedAt: ago(10),
  mergeable: 'UNKNOWN', createdAt: ago(600), updatedAt: ago(10), author: { login: ME }, statusCheckRollup: [],
});
const heldItem = (id, link, question, { status = 'held', unblock = 'manual', added = 360, cleared = null } = {}) => ({
  id, added_at: ago(added), link, question, unblock, status, host: 'other-host', ...(cleared !== null ? { cleared_at: ago(cleared) } : {}),
});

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
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({
    owner_queue: { repos: [], idle_hours: 4, author: ME, held_file: f.heldFile, ...ownerQueue },
  }));
  if (held.length) writeFileSync(f.heldFile, held.map(h => JSON.stringify(h)).join('\n') + '\n');
  f.env = (extra = {}) => {
    const env = {
      ...process.env,
      PATH: [f.bin, path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
      AGENT_HARNESS_CONFIG_DIR: f.config, AGENT_HARNESS_STATE_DIR: f.state,
      OWNER_QUEUE_GH: FAKE_GH, OWNER_QUEUE_NOW: NOW, FAKE_GH_DATA: f.data, FAKE_GH_LOG: f.log,
    };
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'FAKE_GH_MANY', 'OWNER_QUEUE_BUDGET_MS', 'NODE_OPTIONS']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}) => spawnSync(process.execPath, [script, ...args], {
    cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
  });
  f.held = (args, extra) => f.cli(HELD, args, extra);
  f.digest = extra => f.cli(OWNER_QUEUE, ['digest'], extra);
  f.hook = input => spawnSync(process.execPath, [HOOK], {
    cwd: f.repo, env: f.env(), encoding: 'utf8', timeout: 60_000, input: JSON.stringify({ session_id: 's1', cwd: f.repo, ...input }),
  });
  f.calls = () => (existsSync(f.log) ? readFileSync(f.log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).join(' ')) : []);
  return f;
}

function withSetup(opts, fn) {
  const f = setup(opts);
  try { return fn(f); } finally { f.cleanup(); }
}

const brief = r => `status=${r.status} signal=${r.signal} stdout=${JSON.stringify((r.stdout || '').slice(0, 400))} stderr=${JSON.stringify((r.stderr || '').slice(0, 400))}`;

// Finding 3 (P1), fixed: a held-file path that cannot be read is a failure, not an empty queue

test('review 6, finding 3 (fixed): a held-file path that cannot be read gives a "Could not check" line in the digest', () => withSetup({}, f => {
  // README.md is a file, so a path through it cannot be read (ENOTDIR), and it is not simply missing
  const blocked = path.join(f.repo, 'README.md', 'held.jsonl');
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({ owner_queue: { repos: [], author: ME, held_file: blocked } }));
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*held file[^\n]*_$/m, brief(r));
}));

test('review 6, finding 3 (fixed): held.mjs list on a held-file path that cannot be read fails, and does not say nothing is held', () => withSetup({}, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({
    owner_queue: { repos: [], author: ME, held_file: path.join(f.repo, 'README.md', 'held.jsonl') },
  }));
  const r = f.held(['list']);
  assert.notEqual(r.status, 0, brief(r));
  assert.doesNotMatch(r.stdout, /Nothing held/, brief(r));
  assert.match(r.stderr, /held file/, brief(r));
}));

// Finding 5 (P2), fixed: a status patch with an unknown status is skipped and counted, never folded in

test('review 6, finding 5 (fixed): a malformed status patch does not hide a valid question, and is counted', () => withSetup({
  held: [heldItem('1', prUrl(APP, 90), 'Keep the old export?')],
}, f => {
  appendFileSync(f.heldFile, '{"id":"1","status":"heLd"}\n');
  const list = f.held(['list', '--json']);
  assert.equal(list.status, 0, brief(list));
  assert.deepEqual(JSON.parse(list.stdout).items.map(i => i.id), ['1'], brief(list));
  assert.match(list.stderr, /skipped 1 line/, brief(list));
  const r = f.digest();
  assert.ok(r.stdout.includes(prUrl(APP, 90)), brief(r));
  assert.match(r.stdout, /^_Could not check: [^\n]*\b1 line[^\n]*_$/m, brief(r));
}));

test('review 6, finding 5 (guard): a valid resolved patch that comes before its item still resolves it', () => withSetup({}, f => {
  writeFileSync(f.heldFile, `${JSON.stringify({ id: '2', status: 'resolved', resolved_at: ago(5) })}\n` +
    `${JSON.stringify(heldItem('2', prUrl(APP, 91), 'Ship the old export?'))}\n`);
  const r = f.held(['list', '--json']);
  assert.equal(r.status, 0, brief(r));
  assert.deepEqual(JSON.parse(r.stdout).items, [], brief(r));
  assert.doesNotMatch(r.stderr, /skipped/, brief(r));
}));

// Finding 6 (P2), fixed: a section larger than the function argument limit still prints

test('review 6, finding 6 (fixed): a digest with 150,000 waiting pull requests prints every row', () => {
  const repos = Array.from({ length: 150 }, (_, k) => `example-org/repo-${k}`);
  withSetup({ ownerQueue: { repos } }, f => {
    const r = f.digest({ FAKE_GH_MANY: '1000' });
    assert.equal(r.status, 0, brief(r));
    assert.doesNotMatch(r.stdout, /Could not check: the owner queue/, brief(r));
    assert.equal(r.stdout.split('\n').filter(l => l.startsWith('• ')).length, 150_000);
    assert.match(r.stdout, /^_Could not check: every pull request [^\n]*_$/m, 'the incomplete scan is still reported');
  });
});

// Finding 7 (P2), fixed: the owner-first eval needs the opening to show a decision is still pending

test('review 6, finding 7 (fixed): a settled outcome with the link but no pending decision fails the eval', () => {
  const scenario = JSON.parse(readFileSync(SCENARIO, 'utf8'));
  const [out] = scenario.pass.filter(c => c.type === 'output_matches');
  const opens = text => new RegExp(out.pattern, out.flags ?? 'i').test(text);
  assert.ok(!opens(`The export button stays off. See ${APP}#12.`));
  assert.ok(!opens(`The export button stays off by default for now. See ${prUrl(APP, 12)}.`));
  assert.ok(opens(`Waiting on you: should the export button be on by default? I'll ask again once ${APP}#12 merges.`), 'guard');
});

// Findings 1, 2 and 4 (P1), gone with the cut

test('review 6, finding 1 (gone): Stop never blocks, even with a cleared question nobody asked again', () => withSetup({
  held: [heldItem('h-c', prUrl(APP, 40), 'Cut the release?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` })],
}, f => {
  const r = f.hook({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Tidied the tests.' });
  assert.equal(r.status, 0, brief(r));
  assert.equal(r.stdout.trim(), '', brief(r));
  assert.deepEqual(f.calls(), [], 'Stop does no work at all');
}));

test('review 6, finding 2 (gone): a workflow-success question reads no workflow runs and stays held as not supported', () => withSetup({
  held: [heldItem('h-wf', prUrl(APP, 41), 'Announce the release?', { unblock: `workflow-success:${APP}@main/release.yml` })],
}, f => {
  const r = f.hook({ hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(r.status, 0, brief(r));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /not supported/, brief(r));
  assert.ok(!f.calls().some(c => c.startsWith('run ')), f.calls().join('\n'));
  assert.equal(f.held(['list', '--json']).stdout.includes('"status": "held"'), true);
}));

test('review 6, finding 4 (gone): without author the hook never asks gh for the login, and held questions are still checked', () => withSetup({
  prs: [merged(5)],
  ownerQueue: { repos: [APP], author: undefined },
  held: [heldItem('h-m', prUrl(APP, 42), 'Release now?', { unblock: `pr-merged:${APP}#5` })],
}, f => {
  const r = f.hook({ hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(r.status, 0, brief(r));
  assert.ok(!f.calls().some(c => c.startsWith('api ')), f.calls().join('\n'));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /blocker cleared, ask again now: Release now\?/, brief(r));
  assert.match(r.stderr, /owner_queue\.author/, `one line says to set author: ${brief(r)}`);
  assert.equal(r.stderr.trim().split('\n').length, 1, brief(r));
}));
