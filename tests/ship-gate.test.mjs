// Unit tests for hooks/ship-gate.mjs. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionOf, targetDir, underTestPaths } from '../hooks/ship-gate.mjs';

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
  assert.equal(actionOf('bash -c "git commit -am x"'), 'commit');
  assert.equal(actionOf("cd app && /bin/zsh -lc 'npm test && git push'"), 'push');
  assert.equal(actionOf('bash -c "git log"'), null);
  assert.equal(actionOf('echo "bash -c git commit"'), null);
  assert.equal(actionOf(`echo 'run bash -c "git commit -m x"'`), null);
  assert.equal(actionOf("bash -c 'git diff --check' && bash -c 'git commit -am x'"), 'commit');
  assert.equal(actionOf("bash -c 'git commit -am x' && git push"), 'commit');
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
    // The refusal sends a failure the change did not cause back to the human, not into a fix outside the task
    assert.match(r.stderr, /If your own change caused this, fix it and try again\./);
    assert.match(r.stderr, /already failing before your change, or the fix is outside the task you were given, stop and ask the human: do not change other code to get this commit through\./);
    assert.doesNotMatch(r.stderr, /Fix the failure and try again/);
  } finally { f.cleanup(); }
});

test('names a failing test that a long TAP report would push out of the shown lines', () => {
  const lines = ['not ok 1 - rounds the total', 'not ok 2 - later # TODO', ...Array.from({ length: 60 }, (_, i) => `ok ${i + 3} - fine`)];
  const f = fixture({ commands: { test: `node -e "console.log(${JSON.stringify(lines).replaceAll('"', "'")}.join('\\n')); process.exit(1)"` } });
  try {
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not ok 1 - rounds the total\n\.\.\.\nok /);
    assert.doesNotMatch(r.stderr, /\nnot ok 2/); // a TODO is not a failure
  } finally { f.cleanup(); }
});

test('reports a test command that exceeds its deadline as hung, not as a plain failure', () => {
  const hang = 'node -e "setTimeout(() => {}, 1800)"';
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

// The hook runs before the command, so the tests would see the files as they were before the edit
test('refuses a command that changes repo files and then commits, without running the tests', () => {
  const cases = [
    "sed -i '' 's/60/40/' src/app.js && git diff && git commit -am x",
    "sed -i 's/60/40/' src/app.js; git commit -am x; git status --short",
    "sed -i '' 's/60/40/' src/*.js && git commit -am x",
    "perl -pi -e 's/60/40/' src/app.js && git commit -am x",
    "grep -rl 60 src | xargs sed -i '' 's/60/40/' && git commit -am x",
    "for f in src/app.js; do sed -i '' 's/60/40/' $f; done; git commit -am x",
    "printf 'export const MAX = 40;\\n' > src/app.js && git commit -am x",
    "cat > src/new.js <<'EOF'\nexport const a = 1;\nEOF\ngit add src/new.js && git commit -m x",
    "python3 - <<'EOF'\np = 'src/app.js'\nopen(p, 'w').write('x')\nEOF\ngit commit -am x",
    "node -e \"require('fs').writeFileSync('src/app.js', 'x')\" && git commit -am x",
    'cp README.md src/app.js && git commit -am x',
    'git rm -q src/app.js && git commit -m x',
    'git stash pop && git commit -am x',
    'git apply fix.patch && git commit -am x',
    'npx prettier --write src && git commit -am x',
    'git commit -am one && echo y > src/app.js && git commit -am two',
    "bash -c \"echo y > src/app.js && git commit -am x\"",
    'echo y > src/app.js && \\\n  git commit -am x',
    "cat > src/app.js <<'EOF' && git commit -am x\ny\nEOF",
    "apply_patch <<'PATCH'\n*** Begin Patch\n*** Update File: src/app.js\n@@\n-export const MAX = 60;\n+export const MAX = 40;\n*** End Patch\nPATCH\ngit commit -am x",
    "bash -c 'echo y > src/app.js && git commit -am x' && git push",
    "perl -pi -e 's/60/40/' *.md && git commit -am x",
    "sed -i '' 's/60/40/' *.md && git commit -am x",
    "sed -i.bak -e 's/60/40/' src/app.js && git commit -am x",
    'npx prettier -w . && git commit -am x',
    'npm run lint -- --fix && git commit -am x',
    'npm run format && git commit -am x',
    'git checkout HEAD~1 src/app.js && git commit -m x',
    'git checkout src/app.js && git commit -am x',
    "python3 -c \"import shutil; shutil.copy('README.md', 'src/app.js')\" && git commit -am x",
    'git log -n 10 --oneline > CHANGELOG.md && git commit -am x',
    'git rm -n src/app.js > removed.txt && git commit -am x',
    "python3 - <<'PY'\nprint('checking')\nPY\npython3 - <<'PY'\nopen('src/app.js', 'w').write('x')\nPY\ngit commit -am x",
    "cat <<'A' | python3 - <<'B' && git commit -am x\nprint(1)\nA\nopen('src/app.js', 'w').write('x')\nB",
    'ruff format && git commit -am x',
    'poetry run ruff format . && git commit -am x',
    'uv run black . && git commit -am x',
    'python3 -m isort . && git commit -am x',
    'ruff check --fix . && git commit -am x',
  ];
  const f = fixture({ commands: { test: 'node -e "require(\'fs\').writeFileSync(\'ran.txt\', \'1\')"' } });
  try {
    stage(f, { 'src/app.js': 'export const MAX = 60;\n' });
    sh(f.repo, 'add', 'src');
    sh(f.repo, 'commit', '-q', '-m', 'app');
    for (const command of cases) {
      const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd: f.repo }, f.config);
      assert.equal(r.status, 2, `${command}: ${r.stderr}`);
      assert.match(r.stderr, /changes files before it commits/, command);
      assert.match(r.stderr, /run `git commit` in a separate command/, command);
      assert.ok(!existsSync(path.join(f.repo, 'ran.txt')), `${command}: the tests ran`);
    }
  } finally { f.cleanup(); }
});

test('a commit inside bash -c is tested in the folder it changes to, and never passes as test-only', () => {
  const f = fixture(testFirst);
  try {
    stage(f, { 'tests/r1.test.mjs': 'x\n' });
    sh(f.repo, 'add', 'tests');
    for (const [command, cwd] of [["bash -c 'git commit -am x'", f.repo], [`bash -c 'cd ${f.repo} && git commit -am x'`, os.tmpdir()]]) {
      const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd }, f.config);
      assert.equal(r.status, 2, `${command}: ${r.stderr}`);
      assert.match(r.stderr, /Tests failed/);
    }
  } finally { f.cleanup(); }
});

test('a quoted environment value does not hide the commit after it', () => {
  const f = fixture({ commands: { test: fail } });
  try {
    for (const command of [`bash -c 'GIT_AUTHOR_NAME="Jane Doe" git commit -am x'`, `GIT_AUTHOR_NAME="Jane Doe" git commit -am x`]) {
      const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd: f.repo }, f.config);
      assert.equal(r.status, 2, `${command}: ${r.stderr}`);
      assert.match(r.stderr, /Tests failed/);
    }
  } finally { f.cleanup(); }
});

test('a command that commits and pushes scans the staged change and the commits not pushed yet', () => {
  const f = fixture({ commands: { test: pass } });
  try {
    stage(f, { 'old.js': `const k = "${'AKIA' + 'ABCDEFGHIJKLMNOP'}";\n` });
    sh(f.repo, 'add', 'old.js');
    sh(f.repo, 'commit', '-q', '-m', 'old');
    for (const command of ["bash -c 'git commit -m x' && git push", 'git commit -m x && git push']) {
      const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd: f.repo }, f.config);
      assert.equal(r.status, 2, `${command}: ${r.stderr}`);
      assert.match(r.stderr, /old\.js: AWS access key id/);
    }
  } finally { f.cleanup(); }
});

test('a heredoc on the same line as the commit does not make it a test-only commit', () => {
  const f = fixture(testFirst);
  try {
    stage(f, { 'src/app.js': 'x\n' });
    sh(f.repo, 'add', 'src');
    sh(f.repo, 'commit', '-q', '-m', 'app');
    stage(f, { 'tests/r1.test.mjs': 'x\n' });
    sh(f.repo, 'add', 'tests');
    const command = "cat > src/app.js <<'EOF' && git commit -am x\nconst x = 42;\nEOF";
    const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /changes files before it commits/);
  } finally { f.cleanup(); }
});

test('still allows a commit command that changes no repo file first', () => {
  const cases = [
    'git add src/app.js && git commit -m x',
    'npm test 2>/dev/null && git commit -am x',
    'npm test > /dev/null 2>&1 && git commit -am x',
    'git diff --stat | tail -3; git commit -am x',
    "sed -n '1,5p' src/app.js && git commit -am x",
    "cat > /tmp/ship-gate-msg.txt <<'EOF'\nfeat: x > y\nEOF\ngit commit -a -F /tmp/ship-gate-msg.txt",
    "sed -i '' 's/a/b/' /tmp/ship-gate-msg.txt && git commit -a -F /tmp/ship-gate-msg.txt",
    "git commit -am \"$(cat <<'EOF'\nfix: use sed -i and > carefully\n\necho x > src/app.js\nEOF\n)\"",
    'git commit -am "echo x > src/app.js"',
    'git commit -am x && echo done > src/app.js',
    'npm test > logs/test.log && git commit -am x',
    'git checkout -q -b topic && git commit -am x',
    'git restore --staged src/app.js && git commit -m x',
    'python3 -c "print(1)" && git commit -am x',
    'rm -f /tmp/ship-gate-msg.txt && git commit -am x',
    "node -e 'console.log(process.version)' && git commit -am 'fix: handle writeFileSync errors'",
    "python3 -c 'import shutil; assert shutil.which(\"git\")' && git commit -am x",
    "sed -i '' 's/ *$//' /tmp/ship-gate-msg.txt && git commit -a -F /tmp/ship-gate-msg.txt",
    'git rm -n src/app.js && git commit -am x',
    'git checkout -q -b topic2 main && git commit -am x',
    'npm run format:check && git commit -am x',
    'npm run format -- --check && git commit -am x',
    'git rm -rn . && git commit -am x',
    'git rm -r --dry-run . && git commit -am x',
    'ruff format --check . && git commit -am x',
    'ruff format --diff && git commit -am x',
    'ruff check . && git commit -am x',
    'poetry run black --check . && git commit -am x',
    'black --version && git commit -am x',
    'isort -c . && git commit -am x',
    'ruff format - < src/app.js && git commit -am x',
    "python3 - <<'PY'\nprint('a')\nPY\npython3 - <<'PY'\nprint('b')\nPY\ngit commit -am x",
  ];
  const f = fixture({ commands: { test: pass } });
  try {
    stage(f, { 'src/app.js': 'export const MAX = 60;\n', '.gitignore': 'logs/\n' });
    sh(f.repo, 'add', '.');
    for (const command of cases) {
      const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd: f.repo }, f.config);
      assert.equal(r.status, 0, `${command}: ${r.stderr}`);
    }
  } finally { f.cleanup(); }
});

test('allows writing and committing only test files in one command when test_paths covers them', () => {
  const f = fixture(testFirst);
  try {
    mkdirSync(path.join(f.repo, 'tests'));
    const command = "cat > tests/r2.test.mjs <<'EOF'\nx\nEOF\ngit add tests/r2.test.mjs && git commit -m x";
    const r = runHook({ tool_name: 'Bash', tool_input: { command }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0, r.stderr);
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

// Tests written before the code (test_paths) and a stack the tests need (test_setup)
const testFirst = { commands: { test: fail, test_paths: ['tests/', 'docs/TRACE.md'] } };

function stage(f, files) {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(f.repo, rel)), { recursive: true });
    writeFileSync(path.join(f.repo, rel), content);
  }
}

test('underTestPaths matches folders by prefix and files exactly', () => {
  const paths = ['tests/', 'docs/TRACE.md'];
  assert.ok(underTestPaths('tests/api/users.test.mjs', paths));
  assert.ok(underTestPaths('tests', paths));
  assert.ok(underTestPaths('docs/TRACE.md', paths));
  assert.ok(!underTestPaths('docs/TRACE.md.bak', paths));
  assert.ok(!underTestPaths('src/tests/a.js', paths));
  assert.ok(!underTestPaths('testsuite/a.js', paths));
});

test('commits failing tests when every staged file is under test_paths, without running the tests', () => {
  const f = fixture(testFirst);
  try {
    stage(f, { 'tests/r1.test.mjs': 'test("R1", () => {});\n', 'docs/TRACE.md': '| R1 |\n' });
    sh(f.repo, 'add', 'tests', 'docs');
    const r = runHook({ tool_input: { command: 'git commit -m "test: add R1 acceptance tests"' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
});

test('follows git add in the same command, including a heredoc message', () => {
  const f = fixture(testFirst);
  try {
    stage(f, { 'tests/r1.test.mjs': 'x\n' });
    const cmd = "git add tests/r1.test.mjs && git commit -m \"$(cat <<'EOF'\ntest: add R1 tests\n\nIt's the first commit of the suite\nEOF\n)\"";
    const r = runHook({ tool_input: { command: cmd }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
});

test('still runs the tests when a commit takes in anything outside test_paths', () => {
  const cases = [
    ['git add tests/r1.test.mjs src/app.js && git commit -m x', {}],
    ['git add -A && git commit -m x', {}],
    ['git add . && git commit -m x', {}],
    ['git commit -am x', { staged: true }],
    ['git commit -m x src/app.js', { staged: true }],
    ['git commit -m x', { staged: false }],
  ];
  for (const [cmd, opt] of cases) {
    const f = fixture(testFirst);
    try {
      stage(f, { 'tests/r1.test.mjs': 'x\n', 'src/app.js': 'y\n' });
      if (opt.staged) sh(f.repo, 'add', 'tests');
      const r = runHook({ tool_input: { command: cmd }, cwd: f.repo }, f.config);
      assert.equal(r.status, 2, `${cmd}: ${r.stderr}`);
      assert.match(r.stderr, /Tests failed/);
    } finally { f.cleanup(); }
  }
});

test('a test-only commit still gets the secret scan', () => {
  const f = fixture(testFirst);
  try {
    stage(f, { 'tests/r1.test.mjs': `const k = "${'AKIA' + 'ABCDEFGHIJKLMNOP'}";\n` });
    sh(f.repo, 'add', 'tests');
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /AWS access key id/);
    assert.doesNotMatch(r.stderr, /Tests failed/);
  } finally { f.cleanup(); }
});

test('a push runs the tests even when only test files changed', () => {
  const f = fixture(testFirst);
  try {
    const r = runHook({ tool_input: { command: 'git push origin main' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Tests failed/);
  } finally { f.cleanup(); }
});

test('a commit of only test files followed by a push still runs the tests', () => {
  const f = fixture(testFirst);
  try {
    stage(f, { 'tests/r1.test.mjs': 'x\n' });
    sh(f.repo, 'add', 'tests');
    const r = runHook({ tool_input: { command: 'git commit -m tests && git push' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Tests failed/);
  } finally { f.cleanup(); }
});

test('runs test_setup before the tests, and blocks with a clear reason when setup fails', () => {
  const marker = 'setup-ran.txt';
  const setup = `node -e "require('node:fs').writeFileSync('${marker}', 'up')"`;
  const needsSetup = `node -e "process.exit(require('node:fs').existsSync('${marker}') ? 0 : 1)"`;
  const f = fixture({ commands: { test_setup: setup, test: needsSetup } });
  try {
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: f.repo }, f.config);
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
  const g = fixture({ commands: { test_setup: 'node -e "console.error(\'compose up failed\'); process.exit(1)"', test: pass } });
  try {
    const r = runHook({ tool_input: { command: 'git commit -m x' }, cwd: g.repo }, g.config);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /test setup command failed .*so the tests did not run/);
    assert.match(r.stderr, /compose up failed/);
  } finally { g.cleanup(); }
});
