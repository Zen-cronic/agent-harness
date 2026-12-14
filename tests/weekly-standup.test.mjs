// The weekly-standup collector's default output folder: config first, then local-notes/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const script = path.join(ROOT, 'skills', 'weekly-standup', 'scripts', 'collect.py');

function setup() {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'harness-standup-')));
  const home = path.join(base, 'home');
  mkdirSync(path.join(home, '.config', 'agent-harness'), { recursive: true });
  return { base, home, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function gitInit(dir) {
  mkdirSync(dir, { recursive: true });
  const r = spawnSync('git', ['init', '-q', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

function briefPath(cwd, home) {
  const r = spawnSync('python3', ['-I', script, '--no-github', '--window', '1d'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AGENT_HARNESS_CONFIG_DIR: path.join(home, '.config', 'agent-harness') },
  });
  assert.equal(r.status, 0, r.stderr);
  const line = r.stdout.split('\n').find((l) => l.startsWith('Default brief path: '));
  assert.ok(line, r.stdout.slice(0, 500));
  return path.dirname(line.slice('Default brief path: '.length));
}

test('a workspace local-notes/ above a repo wins over the repo root', () => {
  const { base, home, cleanup } = setup();
  try {
    const ws = path.join(base, 'workspace');
    mkdirSync(path.join(ws, 'local-notes'), { recursive: true });
    gitInit(path.join(ws, 'app'));
    assert.equal(briefPath(path.join(ws, 'app'), home), path.join(ws, 'local-notes', 'weekly-standups'));
  } finally { cleanup(); }
});

test('a git repo without local-notes/ uses its root local-notes/', () => {
  const { base, home, cleanup } = setup();
  try {
    const repo = path.join(base, 'app');
    gitInit(repo);
    mkdirSync(path.join(repo, 'src'));
    assert.equal(briefPath(path.join(repo, 'src'), home), path.join(repo, 'local-notes', 'weekly-standups'));
  } finally { cleanup(); }
});

test('outside git with no local-notes/ falls back to the home folder', () => {
  const { base, home, cleanup } = setup();
  try {
    const plain = path.join(base, 'plain');
    mkdirSync(plain);
    assert.equal(briefPath(plain, home), path.join(home, 'standups', 'plain'));
  } finally { cleanup(); }
});

test('archives.standups in the project config still wins', () => {
  const { base, home, cleanup } = setup();
  try {
    const repo = path.join(base, 'app');
    gitInit(repo);
    mkdirSync(path.join(repo, 'local-notes'));
    const custom = path.join(base, 'elsewhere');
    writeFileSync(path.join(home, '.config', 'agent-harness', 'app.json'),
      JSON.stringify({ archives: { standups: custom } }));
    assert.equal(briefPath(repo, home), custom);
  } finally { cleanup(); }
});
