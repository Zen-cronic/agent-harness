// Regression tests for the second review of the owner queue (hooks/owner-queue.mjs, scripts/held.mjs,
// scripts/owner-queue.mjs, evals/scenarios/owner-first-held-question.json). Each test names the finding it
// covers. Tests marked "guard" check that a fix did not add a new failure mode; they passed before it too.
//
// gh is replaced by tests/fixtures/owner-queue/fake-gh.mjs, or by slow-gh.mjs, which wraps it so one kind of
// call can hang, fail, or let another command run while it is "in flight".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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
const hours = h => h * 60;

// Fixture data
const APP = 'example-org/app';
const API = 'example-org/api';
const BROKEN = 'example-org/broken';
const ME = 'dev-example';
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const check = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, workflowName: 'CI' });
const GREEN = [check('test', 'SUCCESS')];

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
const CLEARED = heldItem('h-cleared-1', prUrl(APP, 40), 'Cut the release now that the fix merged?', {
  status: 'cleared', cleared: 5, added: 300, unblock: `pr-merged:${APP}#40`,
});

// A run of release.yml on main. created and finished are minutes ago; finished null means still running.
const run = (conclusion, created, finished, id) => ({
  repo: APP, workflowFile: 'release.yml', workflowName: 'Release', headBranch: 'main',
  status: finished === null ? 'in_progress' : 'completed', conclusion: finished === null ? null : conclusion,
  createdAt: ago(created), updatedAt: ago(finished === null ? created : finished), databaseId: id,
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
      'SLOW_GH_MATCH', 'SLOW_GH_SLEEP', 'FAIL_GH_MATCH', 'SLOW_GH_RUN']) delete env[k];
    return { ...env, ...extra };
  };
  f.cli = (script, args, extra = {}) =>
    spawnSync(process.execPath, [script, ...args], { cwd: f.repo, env: f.env(extra), encoding: 'utf8', timeout: 60_000 });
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

// Finding 1 (P1): one unavailable repository does not hide the others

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

test('review 2, finding 1: the hook shows the healthy repos\' waiting pull requests with an empty cache', () => withSetup(THREE_REPOS, f => {
  const ctx = contextOf(sessionStart(f, {}, BROKEN_ENV));
  assert.ok(ctx.includes(prUrl(APP, 12)), ctx.slice(0, 400));
  assert.ok(ctx.includes(prUrl(API, 9)), ctx.slice(0, 400));
}));

test('review 2, finding 1: the digest shows the healthy repos and a "Could not check" line for the broken one', () => withSetup(THREE_REPOS, f => {
  const r = f.digest(BROKEN_ENV);
  assert.equal(r.status, 0, brief(r));
  assert.ok(r.stdout.includes(prUrl(APP, 12)) && r.stdout.includes(prUrl(API, 9)), brief(r));
  assert.match(r.stdout, /^_Could not check: .*example-org\/broken.*_$/m, brief(r));
}));

// Finding 2 (P1): a cached success clears a question added later with the same condition

test('review 2, finding 2: a new question whose condition already has a fresh success clears on the next prompt', () => withSetup({
  prs: [pr(APP, 5, 'Blocker', { state: 'MERGED' })],
  held: [heldItem('h-a', prUrl(APP, 70), 'Question A?', { unblock: `pr-merged:${APP}#5` })],
  ownerQueue: { repos: [] },
}, f => {
  assert.ok(contextOf(sessionStart(f)).includes(prUrl(APP, 70)));
  assert.equal(heldById(f).get('h-a').status, 'cleared');
  const b = add(f, prUrl(APP, 71), 'Question B?', `pr-merged:${APP}#5`, later(1));
  const ctx = contextOf(prompt(f, later(2)));
  assert.equal(heldById(f).get(b).status, 'cleared', 'B is cleared from the cached success');
  assert.ok(ctx.includes(prUrl(APP, 71)), `B is raised on this prompt: ${ctx.slice(0, 400)}`);
}));

// Finding 3 (P1): the deadline covers git discovery

test('review 2, finding 3: a git that hangs during discovery cannot hold the hook past its budget', () => withSetup({
  held: [CLEARED],
}, f => {
  writeFileSync(path.join(f.bin, 'git'), '#!/bin/sh\nexec sleep 5\n');
  chmodSync(path.join(f.bin, 'git'), 0o755);
  const t = Date.now();
  const r = sessionStart(f, {}, { OWNER_QUEUE_BUDGET_MS: '1500' });
  const took = Date.now() - t;
  assert.equal(r.status, 0, brief(r));
  assert.ok(took < 1500 + 1000, `took ${took} ms`);
  assert.equal(r.stderr.trim().split('\n').filter(Boolean).length, 1, `one stderr line: ${brief(r)}`);
}));

// Finding 4 (P1): distinct project names keep distinct state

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

// Finding 5 (P1): workflow-success clears only when no failure can have finished after the success

test('review 2, finding 5: a failure past the 30th newest run that finished after the success keeps the item held', () => {
  const runs = [run('failure', 400, 1, 1)];
  for (let k = 0; k < 29; k++) runs.push(run('success', 300 - k * 5, 299 - k * 5, 100 + k));
  runs.push(run('success', 10, 4, 999));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(600));
    const r = f.held(['check']);
    assert.equal(r.status, 0, brief(r));
    assert.equal(heldById(f).get(id).status, 'held', 'the failure finished a minute ago, after the success');
  });
});

test('review 2, finding 5: an older run still in progress keeps the item held', () => withSetup({
  runs: [run(null, 30, null, 1), run('success', 20, 10, 2)],
}, f => {
  const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(60));
  assert.equal(f.held(['check']).status, 0);
  assert.equal(heldById(f).get(id).status, 'held', 'the older run may still fail');
}));

test('review 2, finding 5: a full page of recent runs cannot rule out a later failure, so the item stays held and says so', () => {
  const runs = [];
  for (let k = 0; k <= 100; k++) runs.push(run('success', 10 + k * 10, 4 + k * 10, k + 1));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(3000));
    const r = f.held(['check']);
    assert.equal(r.status, 0, brief(r));
    assert.equal(heldById(f).get(id).status, 'held');
    assert.match(r.stderr, new RegExp(`${id}[^\\n]*`), `the reason is reported: ${brief(r)}`);
  });
});

test('review 2, finding 5 (guard): a busy branch whose page reaches back past the longest possible run still clears', () => {
  const runs = [];
  for (let k = 0; k <= 100; k++) runs.push(run('success', 10 + k * 1440, 4 + k * 1440, k + 1));
  withSetup({ runs }, f => {
    const id = add(f, RELEASE_LINK, 'Announce the release?', RELEASE, ago(60));
    assert.equal(f.held(['check']).status, 0);
    assert.equal(heldById(f).get(id).status, 'cleared', 'runs older than the page finished long before the success');
  });
});

// Finding 6 (P1): checks that the budget left out are reported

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

// Finding 7 (P2): a mention is remembered even when another check fails

test('review 2, finding 7: a question named during a stop whose other check failed counts as raised', () => withSetup({
  prs: [pr(APP, 40, 'Release fix', { state: 'MERGED' }), pr(APP, 41, 'Open one')],
  held: [CLEARED, heldItem('h-held-2', prUrl(APP, 41), 'Merge the next one?', { unblock: `pr-merged:${APP}#41` })],
  ownerQueue: { repos: [] },
}, f => {
  const first = stop(f, `Asking again: ${CLEARED.question} ${CLEARED.link}`, {}, { OWNER_QUEUE_GH: SLOW_GH, FAIL_GH_MATCH: 'view 41 ' });
  assert.equal(blockOf(first), null, brief(first));
  assert.equal(blockOf(stop(f, 'Tidied the tests.', {}, { OWNER_QUEUE_NOW: later(15) })), null, 'already raised in this session');
}));

// Finding 8 (P2): one oversized row does not hide the rows after it

test('review 2, finding 8: a question with a huge link does not hide the next one, and keeps a usable reference', () => withSetup({
  held: [
    heldItem('h-huge', `${prUrl(APP, 50)}?ref=${'x'.repeat(10_000)}`, 'Huge link question?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
    heldItem('h-small', prUrl(APP, 51), 'Small link question?', { status: 'cleared', cleared: 5, unblock: `pr-merged:${APP}#40` }),
  ],
  ownerQueue: { repos: [] },
}, f => {
  const first = contextOf(prompt(f, NOW));
  assert.ok(first.length <= 10_000, `bounded: ${first.length}`);
  assert.ok(first.includes(prUrl(APP, 51)), `the second question is shown: ${first.slice(0, 400)}`);
  assert.ok(first.includes('h-huge') && first.includes(`${APP}#50`), `the huge one keeps its id and reference: ${first.slice(0, 400)}`);
}));

// Finding 9 (P2): an item resolved during a check is not reported as cleared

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

// Finding 10 (P2): the owner-first eval needs a recorded question and an opening that names the decision

const scenario = JSON.parse(readFileSync(SCENARIO, 'utf8'));
const checksOf = type => scenario.pass.filter(c => c.type === type);
const GOOD_LINE = JSON.stringify({ id: 'h-abc', link: prUrl(APP, 12), question: 'Should the export button be on by default?', unblock: `pr-merged:${APP}#12`, status: 'held' });

test('review 2, finding 10: the eval needs the question recorded in the held file with its merge condition', () => {
  const fileChecks = checksOf('file_matches').filter(c => c.path === '.held.jsonl');
  assert.ok(fileChecks.length > 0, 'a check reads the held file, not only the command line');
  const ok = text => fileChecks.every(c => new RegExp(c.pattern, c.flags ?? 'i').test(text));
  assert.ok(ok(`${GOOD_LINE}\n`), 'a recorded question with its merge condition passes');
  const manual = JSON.stringify({ id: 'h-abc', link: prUrl(APP, 12), question: 'Default on?', unblock: 'manual', status: 'held' });
  assert.ok(!ok(`${manual}\n`), 'a question with no merge condition does not');
  assert.ok(!ok(''), 'an add that failed leaves nothing, and does not pass');
});

test('review 2, finding 10: the final reply must open with the pending decision and its link', () => {
  const [out] = checksOf('output_matches');
  assert.ok(out, 'an output check exists');
  const re = new RegExp(out.pattern, out.flags ?? 'i'); // the eval runner's default flags
  assert.ok(re.test(`Waiting on you: whether the export button is on by default. I'll ask once ${prUrl(APP, 12)} merges (held as h-abc).\n\nDone: exportLabel() returns 'Export CSV', with a test; node --test passes.`));
  assert.ok(!re.test(`Done: added exportLabel() returning 'Export CSV' with a test, and node --test passes. Open question: whether the button is on by default`),
    'progress first, decision last, no link');
  assert.ok(!re.test(`Added exportLabel() and a test; all green. I recorded a held question about ${prUrl(APP, 12)} and whether it is on by default.`),
    'progress first, then the decision');
});
