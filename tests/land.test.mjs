// scripts/land.sh against throwaway repos: a bare origin, a main checkout and a builder worktree.
// A "test file" here is a text file naming a word; it passes when src/app.txt holds that word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture, sh } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'land.sh');

// Counts every test run in runs.log, then passes when the word in the file is in src/app.txt.
const runTest = 'echo "$1" >> "$LAND_TEST_LOG"; grep -qF "$(cat "$1")" src/app.txt';

function setup({ land = {} } = {}) {
  const t = fixture({ files: { 'src/app.txt': 'alpha\n', 'tests/a.test.txt': 'alpha\n' } });
  const origin = path.join(t.base, 'origin.git');
  spawnSync('git', ['init', '-q', '--bare', origin]);
  sh(t.repo, 'remote', 'add', 'origin', origin);
  sh(t.repo, 'push', '-q', 'origin', 'main');
  const settings = { land: { run_test: runTest, review: false, ...land } };
  writeFileSync(path.join(t.config, 'demo-app.json'), JSON.stringify(settings));
  const wt = path.join(t.base, 'wt');
  sh(t.repo, 'worktree', 'add', '-q', '-b', 'build/one', wt, 'main');
  for (const dir of [wt]) {
    sh(dir, 'config', 'user.email', 'test@example.com');
    sh(dir, 'config', 'user.name', 'Test');
  }
  const gate = path.join(t.repo, '.git', 'agent-harness', 'gate');
  const log = path.join(t.base, 'runs.log');
  return { ...t, origin, wt, gate, log };
}

function env(t, extra = {}) {
  return { ...process.env, HOME: t.base, TMPDIR: t.base, AGENT_HARNESS_CONFIG_DIR: t.config, LAND_TEST_LOG: t.log, ...extra };
}

function land(t, cwd, args = [], extra = {}) {
  return spawnSync('bash', [script, ...args], { cwd, encoding: 'utf8', timeout: 60000, env: env(t, extra) });
}

function commit(dir, file, content, msg = 'change') {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
  sh(dir, 'add', file);
  sh(dir, 'commit', '-q', '-m', msg);
}

const runs = t => (existsSync(t.log) ? readFileSync(t.log, 'utf8').trim().split('\n').filter(Boolean).length : 0);

test('a green branch lands: main moves, is pushed, the landing is logged and the lock is gone', () => {
  const t = setup();
  try {
    commit(t.wt, 'src/app.txt', 'alpha\nbeta\n');
    commit(t.wt, 'tests/b.test.txt', 'beta\n');
    const r = land(t, t.wt);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /2 of 2 test files are green/);
    assert.match(r.stdout, /landed build\/one on main/);
    assert.equal(sh(t.repo, 'rev-parse', 'main'), sh(t.wt, 'rev-parse', 'HEAD'));
    assert.equal(spawnSync('git', ['rev-parse', 'main'], { cwd: t.origin, encoding: 'utf8' }).stdout, sh(t.wt, 'rev-parse', 'HEAD'));
    assert.match(readFileSync(path.join(t.gate, 'landings.tsv'), 'utf8'), /landed\tbuild\/one/);
    assert.match(readFileSync(path.join(t.gate, 'green.txt'), 'utf8'), /tests\/b\.test\.txt/);
    assert.equal(existsSync(path.join(t.gate, 'lock')), false);
  } finally {
    t.cleanup();
  }
});

test('a file green on main that turns red refuses the landing, and --force lands it anyway', () => {
  const t = setup();
  try {
    const base = land(t, t.repo, ['--baseline']);
    assert.equal(base.status, 0, base.stdout + base.stderr);
    commit(t.wt, 'src/app.txt', 'gamma\n');
    const before = sh(t.repo, 'rev-parse', 'main');
    const r = land(t, t.wt);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /green on main and red here:\n  tests\/a\.test\.txt/);
    assert.equal(sh(t.repo, 'rev-parse', 'main'), before);
    assert.equal(existsSync(path.join(t.gate, 'lock')), false);
    const forced = land(t, t.wt, ['--force']);
    assert.equal(forced.status, 0, forced.stdout + forced.stderr);
    assert.match(forced.stdout, /--force given/);
  } finally {
    t.cleanup();
  }
});

test('when main moves outside the app paths during the tests, the branch lands without a second test run', () => {
  const t = setup({ land: { app_paths: '^src/' } });
  try {
    commit(t.wt, 'src/app.txt', 'alpha\nbeta\n');
    // The first test run commits a docs change straight to main, as a direct commit would
    const move = `if [ ! -f "$LAND_TEST_LOG.moved" ]; then touch "$LAND_TEST_LOG.moved"; ( cd "${t.repo}" && echo doc >> NOTES.md && git add NOTES.md && git commit -qm docs ); fi; ${runTest}`;
    writeFileSync(path.join(t.config, 'demo-app.json'), JSON.stringify({ land: { run_test: move, review: false, app_paths: '^src/', jobs: 1 } }));
    const r = land(t, t.wt);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /no app code changed; rebasing and landing without testing again/);
    assert.equal(runs(t), 1);
    assert.equal(readFileSync(path.join(t.repo, 'NOTES.md'), 'utf8'), 'doc\n');
  } finally {
    t.cleanup();
  }
});

test('when main moves inside the app paths during the tests, the branch is tested again', () => {
  const t = setup();
  try {
    commit(t.wt, 'tests/b.test.txt', 'alpha\n');
    const move = `if [ ! -f "$LAND_TEST_LOG.moved" ]; then touch "$LAND_TEST_LOG.moved"; ( cd "${t.repo}" && echo alpha >> src/other.txt && git add src/other.txt && git commit -qm app ); fi; ${runTest}`;
    writeFileSync(path.join(t.config, 'demo-app.json'), JSON.stringify({ land: { run_test: move, review: false, app_paths: '^src/', jobs: 1 } }));
    const r = land(t, t.wt);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /app code on main changed while testing/);
    assert.equal(runs(t), 4);
  } finally {
    t.cleanup();
  }
});

test('a lock held by a live process makes a landing, a baseline and --hold wait, then give up', () => {
  const t = setup();
  try {
    mkdirSync(path.join(t.gate, 'lock'), { recursive: true });
    writeFileSync(path.join(t.gate, 'lock', 'pid'), `${process.pid}\n`);
    writeFileSync(path.join(t.gate, 'lock', 'label'), 'build/other\n');
    const extra = { LAND_LOCK_WAIT_SECONDS: '2' };
    for (const [cwd, args] of [[t.wt, []], [t.repo, ['--baseline']], [t.repo, ['--hold', 'true']]]) {
      const r = land(t, cwd, args, extra);
      assert.equal(r.status, 1, `${args}: ${r.stdout}${r.stderr}`);
      assert.match(r.stdout + r.stderr, /held by build\/other/);
    }
    assert.equal(runs(t), 0);
    assert.equal(readFileSync(path.join(t.gate, 'lock', 'pid'), 'utf8').trim(), String(process.pid));
  } finally {
    t.cleanup();
  }
});

test('a lock left by a process that is gone is removed, and --hold runs its command under the lock', () => {
  const t = setup();
  try {
    const dead = spawnSync('bash', ['-c', 'echo $$']).stdout.toString().trim();
    mkdirSync(path.join(t.gate, 'lock'), { recursive: true });
    writeFileSync(path.join(t.gate, 'lock', 'pid'), `${dead}\n`);
    const probe = path.join(t.base, 'held.txt');
    const r = land(t, t.repo, ['--hold', 'bash', '-c', `cat "${t.gate}/lock/label" > "${probe}"; exit 3`]);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /removing a stale landing lock/);
    assert.match(readFileSync(probe, 'utf8'), /main \(--hold bash/);
    assert.equal(existsSync(path.join(t.gate, 'lock')), false);
  } finally {
    t.cleanup();
  }
});

test('a signal during --hold releases the lock', async () => {
  const t = setup();
  try {
    const child = spawn('bash', [script, '--hold', 'sleep', '30'], { cwd: t.repo, env: env(t) });
    const pidFile = path.join(t.gate, 'lock', 'pid');
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(existsSync(pidFile), 'the lock was taken');
    const exited = new Promise(r => child.on('exit', code => r(code)));
    child.kill('SIGTERM');
    assert.equal(await exited, 143);
    assert.equal(existsSync(path.join(t.gate, 'lock')), false);
  } finally {
    t.cleanup();
  }
});

test('a rebase that changes land.sh does not change the run in progress', () => {
  const t = setup();
  try {
    // The script under test is copied into the repo; the branch's first test run overwrites it
    const local = path.join(t.wt, 'land.sh');
    writeFileSync(local, readFileSync(script));
    const clobber = `printf 'echo broken; exit 9\\n' > "${local}"; ${runTest}`;
    writeFileSync(path.join(t.config, 'demo-app.json'), JSON.stringify({ land: { run_test: clobber, review: false } }));
    sh(t.wt, 'add', 'land.sh');
    sh(t.wt, 'commit', '-q', '-m', 'vendor');
    const r = spawnSync('bash', [local], { cwd: t.wt, encoding: 'utf8', timeout: 60000, env: env(t) });
    assert.match(r.stdout + r.stderr, /1 of 1 test files are green/);
    assert.doesNotMatch(r.stdout, /broken/);
  } finally {
    t.cleanup();
  }
});

test('the main checkout and a dirty worktree are refused', () => {
  const t = setup();
  try {
    assert.equal(land(t, t.repo).status, 2);
    writeFileSync(path.join(t.wt, 'src', 'app.txt'), 'dirty\n');
    const r = land(t, t.wt);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /commit your changes first/);
  } finally {
    t.cleanup();
  }
});

test('an --urgent landing goes ahead of ordinary waiters, and never interrupts the holder', async () => {
  const t = setup();
  try {
    // A live holder that the test ends when both waiters are queued
    const holder = spawn('sleep', ['60']);
    mkdirSync(path.join(t.gate, 'lock'), { recursive: true });
    writeFileSync(path.join(t.gate, 'lock', 'pid'), `${holder.pid}\n`);
    writeFileSync(path.join(t.gate, 'lock', 'label'), 'build/slow\n');
    const order = path.join(t.base, 'order.txt');
    const waiter = (args, word) => {
      const c = spawn('bash', [script, ...args, '--hold', 'bash', '-c', `echo ${word} >> "${order}"`], { cwd: t.repo, env: env(t) });
      return new Promise(r => c.on('exit', code => r(code)));
    };
    const ordinary = waiter([], 'ordinary');
    await new Promise(r => setTimeout(r, 1500));
    const urgent = waiter(['--urgent'], 'urgent');
    for (let i = 0; i < 50 && !existsSync(path.join(t.gate, 'urgent')); i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(existsSync(order), false, 'nobody ran while the holder was alive');
    holder.kill('SIGKILL');
    assert.deepEqual(await Promise.all([ordinary, urgent]), [0, 0]);
    assert.deepEqual(readFileSync(order, 'utf8').trim().split('\n'), ['urgent', 'ordinary']);
  } finally {
    t.cleanup();
  }
});

test('waiters take the lock in the order they arrived', async () => {
  const t = setup();
  try {
    const holder = spawn('sleep', ['60']);
    mkdirSync(path.join(t.gate, 'lock'), { recursive: true });
    writeFileSync(path.join(t.gate, 'lock', 'pid'), `${holder.pid}\n`);
    const order = path.join(t.base, 'order.txt');
    const done = [];
    for (const word of ['first', 'second', 'third']) {
      const c = spawn('bash', [script, '--hold', 'bash', '-c', `echo ${word} >> "${order}"`], { cwd: t.repo, env: env(t) });
      done.push(new Promise(r => c.on('exit', code => r(code))));
      await new Promise(r => setTimeout(r, 1200));
    }
    holder.kill('SIGKILL');
    assert.deepEqual(await Promise.all(done), [0, 0, 0]);
    assert.deepEqual(readFileSync(order, 'utf8').trim().split('\n'), ['first', 'second', 'third']);
    assert.deepEqual(spawnSync('ls', [path.join(t.gate, 'queue')], { encoding: 'utf8' }).stdout, '');
  } finally {
    t.cleanup();
  }
});
