// scripts/compose-check.sh with stand-in docker and curl commands, so no Docker daemon is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'compose-check.sh');

// docker: logs every call to $HOME/docker.log, plus "env-file" when a .env is present and "shell-var" when
// SHELL_ONLY_VAR reached it. Reads its switches from $HOME/fake.env, because --no-env clears the environment:
// FAKE_UP_FAIL=1 fails `compose ... up`, FAKE_CONFIG_WARN=1 prints compose's unset-variable warning.
// curl: prints the status code in $FAKE_HTTP_CODE.
function shims(base) {
  const bin = path.join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'docker'), [
    '#!/usr/bin/env bash',
    '[ -f "$HOME/fake.env" ] && . "$HOME/fake.env"',
    'echo "docker $*" >> "$HOME/docker.log"',
    '[ -f .env ] && echo "env-file" >> "$HOME/docker.log"',
    '[ -n "${SHELL_ONLY_VAR:-}" ] && echo "shell-var" >> "$HOME/docker.log"',
    'if [ "${FAKE_UP_FAIL:-0}" = 1 ] && [[ " $* " == *" up "* ]]; then exit 1; fi',
    'if [ "${FAKE_CONFIG_WARN:-0}" = 1 ] && [[ " $* " == *" config "* ]]; then',
    '  echo \'time="2026-01-01T00:00:00Z" level=warning msg="The \\"ADMIN_PASSWORD\\" variable is not set. Defaulting to a blank string."\' >&2',
    'fi',
    'exit 0',
  ].join('\n') + '\n');
  writeFileSync(path.join(bin, 'curl'), '#!/usr/bin/env bash\nprintf "%s" "${FAKE_HTTP_CODE:-200}"\n');
  chmodSync(path.join(bin, 'docker'), 0o755);
  chmodSync(path.join(bin, 'curl'), 0o755);
  return bin;
}

function run(t, args = [], env = {}) {
  const bin = shims(t.base);
  const log = path.join(t.base, 'docker.log');
  const fake = Object.entries(env).filter(([k]) => k.startsWith('FAKE_')).map(([k, v]) => `${k}=${v}`).join('\n');
  writeFileSync(path.join(t.base, 'fake.env'), fake + '\n');
  const r = spawnSync('bash', [script, ...args], {
    cwd: t.repo, encoding: 'utf8', timeout: 60000,
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: t.base, TMPDIR: t.base, AGENT_HARNESS_CONFIG_DIR: t.config, ...env },
  });
  return { ...r, calls: existsSync(log) ? readFileSync(log, 'utf8') : '' };
}

const compose = 'services:\n  app:\n    image: busybox\n';

test('a committed compose file comes up healthy, and the stack is torn down', () => {
  const t = fixture({ files: { 'compose.yaml': compose, '.env.example': 'PORT=8080\n' } });
  try {
    const r = run(t, ['--health', 'http://localhost:8080/health', '--timeout', '10']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /copied \.env\.example to \.env/);
    assert.match(r.stdout, /healthy from a fresh clone/);
    assert.match(r.calls, /compose -p \S+ -f compose\.yaml up -d --build --wait/);
    assert.match(r.calls, /down -v --remove-orphans/);
  } finally {
    t.cleanup();
  }
});

test('an uncommitted compose file fails, because only committed files count', () => {
  const t = fixture();
  try {
    writeFileSync(path.join(t.repo, 'compose.yaml'), compose);
    const r = run(t);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /no compose file in the clone/);
  } finally {
    t.cleanup();
  }
});

test('services that never get healthy fail with their logs, and still tear down', () => {
  const t = fixture({ files: { 'compose.yaml': compose } });
  try {
    const r = run(t, [], { FAKE_UP_FAIL: '1' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /did not become healthy/);
    assert.match(r.calls, /logs --tail 60/);
    assert.match(r.calls, /down -v/);
  } finally {
    t.cleanup();
  }
});

test('a health URL that never answers 2xx fails after the timeout', () => {
  const t = fixture({ files: { 'compose.yaml': compose } });
  try {
    const r = run(t, ['--health', 'http://localhost:8080/health', '--timeout', '1'], { FAKE_HTTP_CODE: '503' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /did not return 2xx \(last: 503\)/);
  } finally {
    t.cleanup();
  }
});

test('--no-env creates no .env, clears the shell environment, and passes when nothing is unset', () => {
  const t = fixture({ files: { 'compose.yaml': compose, '.env.example': 'PORT=8080\n' } });
  try {
    const r = run(t, ['--no-env', '--timeout', '10'], { SHELL_ONLY_VAR: 'from-my-shell' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /no-env mode/);
    assert.doesNotMatch(r.stdout, /copied \.env\.example/);
    assert.doesNotMatch(r.calls, /env-file/);
    const composeCalls = r.calls.slice(r.calls.indexOf('config --quiet'));
    assert.doesNotMatch(composeCalls, /shell-var/, 'a variable from the shell reached docker compose');
    assert.match(r.calls, /up -d --build --wait/);
  } finally {
    t.cleanup();
  }
});

test('--no-env fails on a variable that is not set, before starting anything', () => {
  const t = fixture({ files: { 'compose.yaml': compose } });
  try {
    const r = run(t, ['--no-env'], { FAKE_CONFIG_WARN: '1' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /variables that are not set without a \.env/);
    assert.match(r.stdout, /ADMIN_PASSWORD/);
    assert.doesNotMatch(r.calls, / up /);
  } finally {
    t.cleanup();
  }
});

test('a committed .agent-harness.json with compose_env "none" turns on no-env mode', () => {
  const settings = JSON.stringify({ commands: { compose_env: 'none' } });
  const t = fixture({ files: { 'compose.yaml': compose, '.env.example': 'PORT=8080\n', '.agent-harness.json': settings } });
  try {
    const r = run(t, [], { FAKE_CONFIG_WARN: '1' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /no-env mode/);
    assert.doesNotMatch(r.calls, /env-file/);
  } finally {
    t.cleanup();
  }
});

test('without --no-env, the unset-variable warning is shown but does not fail', () => {
  const t = fixture({ files: { 'compose.yaml': compose, '.env.example': 'PORT=8080\n' } });
  try {
    const r = run(t, ['--timeout', '10'], { FAKE_CONFIG_WARN: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /copied \.env\.example to \.env/);
    assert.match(r.calls, /env-file/);
  } finally {
    t.cleanup();
  }
});
