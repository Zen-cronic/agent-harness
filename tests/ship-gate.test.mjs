// Unit tests for hooks/ship-gate.mjs. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionOf, targetDir } from '../hooks/ship-gate.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'ship-gate.mjs');

function sh(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

// A temp repo named "demo-app" plus a settings folder; returns paths and a cleanup.
function fixture(settings) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'ship-gate-'));
  const repo = path.join(base, 'demo-app');
  const config = path.join(base, 'config');
  mkdirSync(repo);
  mkdirSync(config);
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.email', 'test@example.com');
  sh(repo, 'config', 'user.name', 'Test');
  sh(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 'README.md'), 'hello\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'init');
  if (settings) writeFileSync(path.join(config, 'demo-app.json'), JSON.stringify(settings));
  return { repo, config, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function runHook(input, config) {
  const env = { ...process.env, AGENT_HARNESS_CONFIG_DIR: config };
  delete env.AGENT_HARNESS_SHIP_GATE;
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8', env });
}

const pass = 'node -e "process.exit(0)"';
const fail = 'node -e "console.error(\'1 test failed: adds numbers\'); process.exit(1)"';

test('actionOf finds commit and push, and ignores quoted text and other commands', () => {
  assert.equal(actionOf('git commit -m "feat: x"'), 'commit');
  assert.equal(actionOf('git -C ../app commit -m x'), 'commit');
  assert.equal(actionOf('git -c commit.gpgsign=true commit -m x'), 'commit');
  assert.equal(actionOf('npm test && git push origin main'), 'push');
  assert.equal(actionOf('git status'), null);
  assert.equal(actionOf('echo "git commit"'), null);
  assert.equal(actionOf('git log --grep "push"'), null);
  assert.equal(actionOf('ls'), null);
});

test('targetDir follows a leading cd and git -C', () => {
  assert.equal(targetDir('cd /tmp/x && git commit -m y', '/home'), '/tmp/x');
  assert.equal(targetDir('git -C sub commit', '/repo'), '/repo/sub');
  assert.equal(targetDir('git commit', '/repo'), '/repo');
});

test('allows non-git commands without running anything', () => {
  const f = fixture({ commands: { test: fail } });
  try {
    const r = runHook({ tool_name: 'Bash', tool_input: { command: 'ls -la' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0);
  } finally { f.cleanup(); }
});

test('allows a commit when the project has no settings', () => {
  const f = fixture(null);
  try {
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0);
  } finally { f.cleanup(); }
});

test('blocks a commit while the test command fails, and shows the failure', () => {
  const f = fixture({ commands: { test: fail } });
  try {
    const r = runHook({ tool_input: { command: 'git commit -m "feat: x"' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /ship-gate blocked this commit/);
    assert.match(r.stderr, /1 test failed: adds numbers/);
  } finally { f.cleanup(); }
});

test('reports a test command that never exits as hung, not as a plain failure', () => {
  const hang = 'node -e "require(\'node:http\').createServer().listen(0)"';
  const f = fixture({ commands: { test: hang, test_timeout_seconds: 1 } });
  try {
    const r = runHook({ tool_name: 'Bash', cwd: f.repo, tool_input: { command: 'git commit -m "feat: x"' } }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /The test command hung/);
    assert.match(r.stderr, /had not exited after 1s/);
    assert.match(r.stderr, /--test-force-exit/);
  } finally {
    f.cleanup();
  }
});

test('blocks a push while the test command fails', () => {
  const f = fixture({ commands: { test: fail } });
  try {
    const r = runHook({ tool_input: { command: 'git push origin main' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /blocked this push/);
  } finally { f.cleanup(); }
});

test('allows a commit when tests pass and nothing secret is staged', () => {
  const f = fixture({ commands: { test: pass } });
  try {
    writeFileSync(path.join(f.repo, 'a.js'), 'export const a = 1;\n');
    sh(f.repo, 'add', 'a.js');
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
});

test('blocks a commit when the built-in scan finds a staged key, without printing it', () => {
  const f = fixture({ commands: { test: pass } });
  try {
    const fake = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    writeFileSync(path.join(f.repo, 'config.js'), `export const key = "${fake}";\n`);
    sh(f.repo, 'add', 'config.js');
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /config\.js: AWS access key id/);
    assert.ok(!r.stderr.includes(fake), 'the secret value must not be printed');
  } finally { f.cleanup(); }
});

test('uses the configured secret scan command when set', () => {
  const f = fixture({ commands: { test: pass, secret_scan: 'node -e "process.exit(1)"' } });
  try {
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Secret scan failed/);
  } finally { f.cleanup(); }
});

test('follows a leading cd into the repo', () => {
  const f = fixture({ commands: { test: fail } });
  try {
    const r = runHook({ tool_input: { command: `cd "${f.repo}" && git commit -m x` }, cwd: os.tmpdir() }, f.config);
    assert.equal(r.status, 2);
  } finally { f.cleanup(); }
});

test('a malformed settings file does not block work', () => {
  const f = fixture(null);
  try {
    writeFileSync(path.join(f.config, 'demo-app.json'), '{not json');
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /ship-gate: skipped/);
  } finally { f.cleanup(); }
});
