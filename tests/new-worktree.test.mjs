// scripts/new-worktree.sh against a throwaway repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture, sh } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'new-worktree.sh');
const run = (t, args) => spawnSync('bash', [script, ...args], {
  cwd: t.repo, encoding: 'utf8', env: { ...process.env, AGENT_HARNESS_CONFIG_DIR: t.config },
});

test('creates a worktree on build/<name> with its own stack name and port', () => {
  const t = fixture({ files: { '.gitignore': '.env\n' } });
  try {
    const r = run(t, ['orders', '8101']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const dir = path.join(t.base, 'demo-app-worktrees', 'orders');
    assert.equal(sh(dir, 'branch', '--show-current').trim(), 'build/orders');
    assert.equal(readFileSync(path.join(dir, '.env'), 'utf8'), 'COMPOSE_PROJECT_NAME=demo-app-orders\nPORT=8101\n');
  } finally {
    t.cleanup();
  }
});

test('uses the port variable from the settings, and refuses a port another worktree uses', () => {
  const t = fixture({ files: { '.gitignore': '.env\n' } });
  try {
    writeFileSync(path.join(t.config, 'demo-app.json'), JSON.stringify({ land: { port_var: 'APP_PORT' } }));
    assert.equal(run(t, ['one', '8101']).status, 0);
    assert.match(readFileSync(path.join(t.base, 'demo-app-worktrees', 'one', '.env'), 'utf8'), /^APP_PORT=8101$/m);
    const r = run(t, ['two', '8101']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /port 8101 is already used/);
    assert.equal(existsSync(path.join(t.base, 'demo-app-worktrees', 'two')), false);
  } finally {
    t.cleanup();
  }
});

test('refuses when .env is not git-ignored, and on a bad name or port', () => {
  const t = fixture();
  try {
    const r = run(t, ['one', '8101']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not git-ignored/);
    assert.equal(run(t, ['../x', '8101']).status, 2);
    assert.equal(run(t, ['one', 'abc']).status, 2);
  } finally {
    t.cleanup();
  }
});
