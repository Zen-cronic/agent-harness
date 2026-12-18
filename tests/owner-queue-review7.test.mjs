// Regression tests for the seventh review of the owner queue: its three P1 findings. Each test named "fixed"
// failed before its change; a "guard" test checks the other side of the same fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fixture, ROOT } from './helpers.mjs';

const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'owner-queue');
const FAKE_GH = path.join(FIXTURES, 'fake-gh.mjs');
const SLOW_GH = path.join(FIXTURES, 'slow-gh.mjs');
const OWNER_QUEUE = path.join(ROOT, 'scripts', 'owner-queue.mjs');
const HOOK = path.join(ROOT, 'hooks', 'owner-queue.mjs');

const NOW = '2026-03-10T15:00:00.000Z';
const ago = minutes => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
const APP = 'example-org/app';
const ME = 'dev-example';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const GREEN = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', workflowName: 'CI' }];
const pr = (repo, number, title, { state = 'OPEN', idle = 600 } = {}) => ({
  repo, number, title, url: prUrl(repo, number), isDraft: false, state, mergedAt: state === 'MERGED' ? ago(10) : null,
  mergeable: 'MERGEABLE', createdAt: ago(900), updatedAt: ago(idle), author: { login: ME }, statusCheckRollup: GREEN,
});
const heldItem = (id, link, question, unblock = 'manual') => ({
  id, added_at: ago(360), link, question, unblock, status: 'held', host: 'other-host',
});

function setup({ prs = [], ownerQueue = {}, held = [] } = {}) {
  const f = { ...fixture({ settings: { commands: {} } }) };
  f.data = path.join(f.base, 'gh-data.json');
  f.heldFile = path.join(f.base, 'synced', 'held.jsonl');
  f.bin = path.join(f.base, 'bin');
  mkdirSync(f.bin);
  mkdirSync(path.dirname(f.heldFile));
  writeFileSync(path.join(f.bin, 'gh'), '#!/bin/sh\necho "real gh called: honour OWNER_QUEUE_GH" >&2\nexit 3\n');
  chmodSync(path.join(f.bin, 'gh'), 0o755);
  writeFileSync(f.data, JSON.stringify({ prs }));
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({
    owner_queue: { repos: [APP], idle_hours: 4, author: ME, held_file: f.heldFile, ...ownerQueue },
  }));
  if (held.length) writeFileSync(f.heldFile, held.map(h => JSON.stringify(h)).join('\n') + '\n');
  f.env = (extra = {}) => {
    const env = {
      ...process.env,
      PATH: [f.bin, path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
      AGENT_HARNESS_CONFIG_DIR: f.config, AGENT_HARNESS_STATE_DIR: f.state,
      OWNER_QUEUE_GH: FAKE_GH, OWNER_QUEUE_NOW: NOW, FAKE_GH_DATA: f.data,
    };
    for (const k of ['AGENT_HARNESS_OWNER_QUEUE', 'FAKE_GH_FAIL', 'FAKE_GH_SLEEP', 'FAKE_GH_MANY', 'FAKE_GH_LOG', 'OWNER_QUEUE_BUDGET_MS',
      'NODE_OPTIONS', 'SLOW_GH_MATCH', 'SLOW_GH_SLEEP', 'FAIL_GH_MATCH', 'SLOW_GH_RUN']) delete env[k];
    return { ...env, ...extra };
  };
  f.hook = (extra = {}) => spawnSync(process.execPath, [HOOK], {
    cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 60_000,
    input: JSON.stringify({ session_id: 's1', cwd: f.repo, hook_event_name: 'SessionStart', source: 'startup' }),
  });
  f.digest = (extra = {}) => spawnSync(process.execPath, [OWNER_QUEUE, 'digest'], {
    cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 60_000,
  });
  return f;
}

function withSetup(opts, fn) {
  const f = setup(opts);
  try { return fn(f); } finally { f.cleanup(); }
}

const brief = r => `status=${r.status} signal=${r.signal} stdout=${JSON.stringify((r.stdout || '').slice(0, 600))} stderr=${JSON.stringify((r.stderr || '').slice(0, 400))}`;
const contextOf = r => (r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '');

// Finding 1 (P1): slow held checks must not starve the pull-request scan, and the other way round

test('review 7, finding 1 (fixed): four hung held checks still leave the PR scan a gh slot', () => withSetup({
  prs: [pr(APP, 12, 'Green and idle')],
  held: [1, 2, 3, 4].map(n => heldItem(`h-${n}`, prUrl(APP, 70 + n), `Question ${n}?`, `pr-merged:${APP}#${60 + n}`)),
}, f => {
  const r = f.hook({ OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'pr view', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '2000' });
  assert.equal(r.status, 0, brief(r));
  assert.ok(contextOf(r).includes(prUrl(APP, 12)), `the waiting pull request is shown: ${brief(r)}`);
}));

test('review 7, finding 1 (guard): four hung repos still leave the held checks a gh slot', () => {
  const repos = [1, 2, 3, 4].map(n => `example-org/slow-${n}`);
  withSetup({
    prs: [pr(APP, 5, 'Blocker', { state: 'MERGED' })],
    ownerQueue: { repos },
    held: [heldItem('h-m', prUrl(APP, 40), 'Release now?', `pr-merged:${APP}#5`)],
  }, f => {
    const r = f.hook({ OWNER_QUEUE_GH: SLOW_GH, SLOW_GH_MATCH: 'pr list', SLOW_GH_SLEEP: '30', OWNER_QUEUE_BUDGET_MS: '2000' });
    assert.equal(r.status, 0, brief(r));
    assert.match(contextOf(r), /blocker cleared, ask again now: Release now\?/, brief(r));
  });
});

// Finding 2 (P1): a held-file failure must not throw away the pull-request results

const throughFile = f => path.join(f.repo, 'README.md', 'held.jsonl'); // README.md is a file: ENOTDIR

test('review 7, finding 2 (fixed): a held file that cannot be read still shows the PR results, with one warning', () => withSetup({
  prs: [pr(APP, 12, 'Green and idle')],
}, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({ owner_queue: { repos: [APP], author: ME, held_file: throughFile(f) } }));
  const r = f.hook();
  assert.equal(r.status, 0, brief(r));
  assert.ok(contextOf(r).includes(prUrl(APP, 12)), brief(r));
  assert.equal(r.stderr.trim().split('\n').length, 1, brief(r));
  assert.equal((r.stderr.match(/held file/g) || []).length, 1, `the failure is reported once: ${brief(r)}`);
}));

test('review 7, finding 2 (fixed): a held file that cannot be appended to still shows the PR results and the held question', () => withSetup({
  prs: [pr(APP, 12, 'Green and idle'), pr(APP, 5, 'Blocker', { state: 'MERGED' })],
  held: [heldItem('h-m', prUrl(APP, 40), 'Release now?', `pr-merged:${APP}#5`)],
}, f => {
  chmodSync(f.heldFile, 0o444);
  const r = f.hook();
  chmodSync(f.heldFile, 0o644);
  assert.equal(r.status, 0, brief(r));
  const seen = contextOf(r);
  assert.ok(seen.includes(prUrl(APP, 12)), brief(r));
  assert.ok(seen.includes(prUrl(APP, 40)), `the question is still shown as held: ${brief(r)}`);
  assert.match(r.stderr, /could not check[^\n]*held/i, brief(r));
}));

test('review 7, finding 2 (fixed): the digest shows the PR results next to a "Could not check" line for the held file', () => withSetup({
  prs: [pr(APP, 12, 'Green and idle')],
}, f => {
  writeFileSync(path.join(f.config, 'demo-app.json'), JSON.stringify({ owner_queue: { repos: [APP], author: ME, held_file: throughFile(f) } }));
  const r = f.digest();
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 12)), brief(r));
  assert.equal(r.stdout.split('\n').filter(l => /^_Could not check: [^\n]*held file[^\n]*_$/.test(l)).length, 1, brief(r));
}));

// Finding 3 (P1): a gh child that leaves a process holding its output must not keep the hook alive

// A gh that starts a long sleep sharing its output pipes, writes that process id to a file, then waits.
// With escape set, the sleep runs in its own session, so killing gh's process group does not reach it. With
// quiet set, the sleep shares no pipe, so only killing the process group stops it.
function lingeringGh(f, { escape = false, quiet = false } = {}) {
  const name = escape ? 'escaping' : quiet ? 'quiet' : 'lingering';
  const file = path.join(f.bin, `${name}-gh.mjs`);
  const pids = path.join(f.base, `${name}.pid`);
  writeFileSync(file, `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const c = spawn('sleep', ['12'], { stdio: ${quiet ? "'ignore'" : "['ignore', 'inherit', 'inherit']"}, detached: ${escape} });
writeFileSync(${JSON.stringify(pids)}, String(c.pid));
${escape ? 'c.unref();\n' : ''}setTimeout(() => {}, 12_000);
`);
  chmodSync(file, 0o755);
  return { file, pids };
}

const killFrom = pids => {
  if (!existsSync(pids)) return;
  try { process.kill(Number(readFileSync(pids, 'utf8')), 'SIGKILL'); } catch { /* already gone */ }
};

test('review 7, finding 3 (fixed): a grandchild holding gh\'s output pipe cannot keep the hook past its deadline', () => withSetup({}, f => {
  const gh = lingeringGh(f);
  try {
    const t = Date.now();
    const r = f.hook({ OWNER_QUEUE_GH: gh.file, OWNER_QUEUE_BUDGET_MS: '1500' });
    const took = Date.now() - t;
    assert.equal(r.status, 0, brief(r));
    assert.ok(took < 1500 + 2500, `the hook process lived ${took} ms`);
  } finally { killFrom(gh.pids); }
}));

test('review 7, finding 3 (fixed): a grandchild in its own session holding gh\'s output cannot keep the hook alive', () => withSetup({}, f => {
  const gh = lingeringGh(f, { escape: true });
  try {
    const t = Date.now();
    const r = f.hook({ OWNER_QUEUE_GH: gh.file, OWNER_QUEUE_BUDGET_MS: '1500' });
    const took = Date.now() - t;
    assert.equal(r.status, 0, brief(r));
    assert.ok(took < 1500 + 2500, `the hook process lived ${took} ms`);
  } finally { killFrom(gh.pids); }
}));

test('review 7, finding 3 (fixed): the gh call that timed out has its whole process group stopped', () => withSetup({}, f => {
  const gh = lingeringGh(f, { quiet: true });
  try {
    const r = f.hook({ OWNER_QUEUE_GH: gh.file, OWNER_QUEUE_BUDGET_MS: '1500' });
    assert.equal(r.status, 0, brief(r));
    const pid = Number(readFileSync(gh.pids, 'utf8'));
    let alive = true;
    for (let i = 0; i < 20 && alive; i++) {
      try { process.kill(pid, 0); spawnSync('sleep', ['0.1']); } catch { alive = false; }
    }
    assert.equal(alive, false, `the grandchild ${pid} is gone`);
  } finally { killFrom(gh.pids); }
}));
