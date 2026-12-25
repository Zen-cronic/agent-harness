// Tests for the config-protection and destructive-command guards in hooks/ship-gate.mjs (hooks/guards.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixture, runHook } from './helpers.mjs';
import { segmentsOf, weakens, commandsOf } from '../hooks/guards.mjs';

const ESLINT = `export default [{ rules: { "no-unused-vars": "error", "no-console": "error" } }];\n`;
const TSCONFIG = `{\n  "compilerOptions": {\n    "strict": true,\n    "noImplicitAny": true\n  }\n}\n`;
const WORKFLOW = `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n      - run: npm run lint\n`;
const PYPROJECT = `[project]\nname = "demo"\nversion = "0.1.0"\n\n[tool.pytest.ini_options]\naddopts = "--strict-markers"\ntestpaths = ["tests"]\n`;
const PACKAGE = `{\n  "name": "demo",\n  "version": "1.0.0",\n  "scripts": {\n    "test": "node --test",\n    "lint": "eslint ."\n  }\n}\n`;

const files = {
  'eslint.config.js': ESLINT, 'tsconfig.json': TSCONFIG, '.github/workflows/ci.yml': WORKFLOW,
  'pyproject.toml': PYPROJECT, 'package.json': PACKAGE, '.eslintignore': 'dist/\n', 'scripts/check-clean.sh': '#!/bin/sh\nexit 1\n',
};

const edit = (f, rel, old_string, new_string) => runHook('ship-gate.mjs', { tool_name: 'Edit', cwd: f.repo, tool_input: { file_path: path.join(f.repo, rel), old_string, new_string } }, f);
const write = (f, rel, content) => runHook('ship-gate.mjs', { tool_name: 'Write', cwd: f.repo, tool_input: { file_path: path.join(f.repo, rel), content } }, f);
const bash = (f, command, extra = {}, args = []) => runHook('ship-gate.mjs', { tool_name: 'Bash', cwd: f.repo, tool_input: { command }, ...extra }, f, args);
const asked = r => r.status === 0 && JSON.parse(r.stdout || '{}').hookSpecificOutput?.permissionDecision === 'ask';

function withRepo(settings, fn) {
  const f = fixture({ settings, files });
  try { fn(f); } finally { f.cleanup(); }
}

// Config protection: edits

test('denies turning an eslint rule off, and allows making one stricter', () => withRepo(null, f => {
  const off = edit(f, 'eslint.config.js', '"no-console": "error"', '"no-console": "off"');
  assert.equal(off.status, 2);
  assert.match(off.stderr, /Config protection: this change to eslint\.config\.js/);
  const warn = edit(f, 'eslint.config.js', '"no-console": "error"', '"no-console": "warn"');
  assert.equal(warn.status, 2, 'error to warn is weaker');
  const stricter = edit(f, 'eslint.config.js', '"no-console": "error" }', '"no-console": "error", "eqeqeq": "error" }');
  assert.equal(stricter.status, 0, stricter.stderr);
}));

test('denies setting a tsconfig strict flag to false or removing it', () => withRepo(null, f => {
  assert.equal(edit(f, 'tsconfig.json', '"strict": true', '"strict": false').status, 2);
  assert.equal(edit(f, 'tsconfig.json', '    "strict": true,\n', '').status, 2);
  assert.equal(write(f, 'tsconfig.json', '{ "compilerOptions": { "noImplicitAny": true } }\n').status, 2);
}));

test('allows creating a new config file', () => withRepo(null, f => {
  const r = write(f, 'packages/web/tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
  assert.equal(r.status, 0, r.stderr);
}));

test('denies CI steps that may fail silently or are removed', () => withRepo(null, f => {
  assert.equal(edit(f, '.github/workflows/ci.yml', '      - run: npm test\n', '      - run: npm test\n        continue-on-error: true\n').status, 2);
  assert.equal(edit(f, '.github/workflows/ci.yml', '      - run: npm run lint\n', '').status, 2);
  assert.equal(edit(f, '.github/workflows/ci.yml', 'npm test', 'npm test || true').status, 2);
  const rename = edit(f, '.github/workflows/ci.yml', 'name: CI', 'name: Checks');
  assert.equal(rename.status, 0, rename.stderr);
}));

test('denies new lines in a lint ignore file', () => withRepo(null, f => {
  assert.equal(edit(f, '.eslintignore', 'dist/\n', 'dist/\nsrc/legacy/\n').status, 2);
}));

test('denies pytest options that skip tests, and allows unrelated pyproject edits', () => withRepo(null, f => {
  assert.equal(edit(f, 'pyproject.toml', 'addopts = "--strict-markers"', 'addopts = "--strict-markers --ignore=tests/slow"').status, 2);
  assert.equal(edit(f, 'pyproject.toml', 'addopts = "--strict-markers"\n', '').status, 2);
  const version = edit(f, 'pyproject.toml', 'version = "0.1.0"', 'version = "0.2.0"');
  assert.equal(version.status, 0, version.stderr);
}));

test('denies a package.json test script that no longer tests', () => withRepo(null, f => {
  assert.equal(edit(f, 'package.json', '"test": "node --test"', '"test": "echo skipped"').status, 2);
  assert.equal(edit(f, 'package.json', ',\n    "lint": "eslint ."', '').status, 2);
  assert.equal(edit(f, 'package.json', '"version": "1.0.0"', '"version": "1.1.0"').status, 0);
}));

test('denies any edit of a guard file such as scripts/check-clean.sh', () => withRepo(null, f => {
  const r = edit(f, 'scripts/check-clean.sh', 'exit 1', 'exit 0');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /enforces the checks/);
}));

test('denies Codex apply_patch edits that weaken config', () => withRepo(null, f => {
  const patch = '*** Begin Patch\n*** Update File: tsconfig.json\n@@\n-    "strict": true,\n+    "strict": false,\n*** End Patch\n';
  const r = runHook('ship-gate.mjs', { tool_name: 'apply_patch', cwd: f.repo, turn_id: 't1', tool_input: { command: patch } }, f);
  assert.equal(r.status, 2);
  const del = '*** Begin Patch\n*** Delete File: eslint.config.js\n*** End Patch\n';
  assert.equal(runHook('ship-gate.mjs', { tool_name: 'apply_patch', cwd: f.repo, tool_input: { command: del } }, f).status, 2);
}));

test('an allow entry with a reason lets the change through; one without a reason is ignored', () => {
  withRepo({ guards: { allow: [{ guard: 'config', path: 'tsconfig.json', reason: 'the human asked to relax strict mode during the migration' }] } }, f => {
    assert.equal(edit(f, 'tsconfig.json', '"strict": true', '"strict": false').status, 0);
  });
  withRepo({ guards: { allow: [{ guard: 'config', path: 'tsconfig.json' }] } }, f => {
    const r = edit(f, 'tsconfig.json', '"strict": true', '"strict": false');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /has no reason, so it is ignored/);
  });
});

test('config protection can be switched off in settings', () => withRepo({ guards: { config_protection: false } }, f => {
  assert.equal(edit(f, 'tsconfig.json', '"strict": true', '"strict": false').status, 0);
}));

// Config protection: shell

test('denies deleting or overwriting config from the shell', () => withRepo(null, f => {
  assert.equal(bash(f, 'rm eslint.config.js').status, 2);
  assert.equal(bash(f, 'git rm -q tsconfig.json').status, 2);
  assert.equal(bash(f, "sed -i '' 's/true/false/' tsconfig.json").status, 2);
  assert.equal(bash(f, 'echo "src/" >> .eslintignore').status, 2);
  assert.equal(bash(f, 'rm -rf .github').status, 2);
  assert.equal(bash(f, 'mv eslint.config.js eslint.config.js.bak').status, 2);
  assert.equal(bash(f, 'cat eslint.config.js && npm test').status, 0);
  assert.equal(bash(f, 'echo hi > notes.txt').status, 0);
}));

test('denies git commit --no-verify', () => withRepo(null, f => {
  const r = bash(f, 'git commit --no-verify -m "feat: x"');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--no-verify/);
  assert.equal(bash(f, 'git commit -n -m x').status, 2);
}));

// Destructive guard

test('asks before force-push, hard reset, forced clean and forced branch delete', () => withRepo(null, f => {
  for (const c of ['git push --force origin main', 'git push -f', 'git push origin +main', 'git push --force-with-lease',
    'git reset --hard HEAD~1', 'git clean -fd', 'git branch -D old', 'git -C . reset --hard']) {
    const r = bash(f, c);
    assert.ok(asked(r), `${c} should ask; got ${r.status} ${r.stdout} ${r.stderr}`);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /Destructive command/);
  }
  for (const c of ['git push origin main', 'git reset --soft HEAD~1', 'git clean -n', 'git branch -d merged', 'git status']) {
    const r = bash(f, c);
    assert.equal(r.status, 0, c);
    assert.equal(r.stdout, '', `${c} should not ask`);
  }
}));

test('asks before a recursive delete outside temp folders, allows build folders and /tmp', () => withRepo(null, f => {
  assert.ok(asked(bash(f, 'rm -rf src')));
  // A home folder inside a temp folder counts as scratch, so this case pins both: HOME outside, the temp folder elsewhere
  const tilde = env => runHook('ship-gate.mjs', { tool_name: 'Bash', cwd: f.repo, tool_input: { command: 'rm -rf ~/projects/old' } }, f, [], env);
  const home = tilde({ HOME: '/home/user', TMPDIR: '/tmp' });
  assert.ok(asked(home), `rm -rf ~/projects/old should ask; got ${home.status} ${home.stdout} ${home.stderr}`);
  const scratch = tilde({ HOME: '/tmp/home', TMPDIR: '/tmp' });
  assert.equal(scratch.status, 0, `a home folder inside /tmp is scratch; got ${scratch.status} ${scratch.stderr}`);
  assert.equal(scratch.stdout, '', 'a home folder inside /tmp is scratch');
  assert.ok(asked(bash(f, 'rm -rf "$TARGET"')));
  assert.ok(asked(bash(f, 'rm -rf *')));
  assert.equal(bash(f, 'rm -rf node_modules dist .next').stdout, '');
  assert.equal(bash(f, 'rm -rf packages/web/node_modules').stdout, '');
  assert.equal(bash(f, 'rm -rf /tmp/build-cache').stdout, '');
  assert.equal(bash(f, 'rm -f notes.txt').stdout, '');
}));

test('denies a recursive delete of / or the home folder', () => withRepo(null, f => {
  for (const c of ['rm -rf /', 'rm -rf ~', 'sudo rm -rf /usr', 'rm -rf $HOME/']) {
    const r = bash(f, c);
    if (c.includes('$HOME')) { assert.ok(asked(r), c); continue; } // a variable is asked about, not resolved
    assert.equal(r.status, 2, c);
    assert.match(r.stderr, /Blocked: this command recursively deletes/);
  }
}));

test('asks before dropping tables', () => withRepo(null, f => {
  assert.ok(asked(bash(f, 'psql -c "DROP TABLE users;"')));
  assert.ok(asked(bash(f, 'sqlite3 app.db "truncate table orders"')));
  assert.ok(asked(bash(f, 'dropdb staging')));
  assert.equal(bash(f, 'psql -c "select * from users"').stdout, '');
}));

test('ignores destructive text inside quotes, echo and heredoc bodies', () => withRepo(null, f => {
  assert.equal(bash(f, 'echo "never run git reset --hard"').stdout, '');
  assert.equal(bash(f, 'git commit -m "docs: explain why we avoid git push --force"').stdout, '');
  assert.equal(bash(f, "cat > notes.md <<'EOF'\nrm -rf src\ngit push --force\nEOF\necho ok").stdout, '');
  assert.ok(asked(bash(f, 'bash -c "git reset --hard"')), 'commands inside bash -c are checked');
}));

test('an allow entry with a reason skips the question', () => withRepo({ guards: { allow: [{ guard: 'destructive', command: '^git reset --hard$', reason: 'resetting a scratch checkout is routine here' }] } }, f => {
  assert.equal(bash(f, 'git reset --hard').stdout, '');
  assert.ok(asked(bash(f, 'git reset --hard HEAD~3')));
}));

test('on Codex an ask becomes a block, since Codex hooks cannot ask yet', () => withRepo(null, f => {
  const byPayload = bash(f, 'git push --force', { turn_id: 'turn-1' });
  assert.equal(byPayload.status, 2);
  assert.match(byPayload.stderr, /cannot ask the human from a hook/);
  assert.equal(bash(f, 'git push --force', {}, ['--host', 'codex']).status, 2);
}));

test('the ship gate still blocks a commit while tests fail, before any destructive check', () => {
  const f = fixture({ settings: { commands: { test: 'node -e "process.exit(1)"' } } });
  try {
    writeFileSync(path.join(f.repo, 'a.txt'), 'x\n');
    assert.equal(bash(f, 'git commit -m x').status, 2);
  } finally { f.cleanup(); }
});

// Units

test('segmentsOf splits on operators outside quotes and skips heredoc bodies', () => {
  assert.deepEqual(segmentsOf('a && b || c; d | e'), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(segmentsOf('echo "a && b"'), ['echo "a && b"']);
  assert.deepEqual(segmentsOf("cat <<EOF > x\nrm -rf /\nEOF\nls"), ['cat <<EOF > x', 'ls']);
  assert.deepEqual(segmentsOf('npm test 2>&1 | tail'), ['npm test 2>&1', 'tail']);
});

test('commandsOf carries a cd forward', () => {
  const cmds = commandsOf('cd /tmp/x && rm -rf build', '/repo');
  assert.equal(cmds[0].dir, '/tmp/x');
  assert.equal(cmds[0].words[0].text, 'rm');
});

test('weakens compares markers before and after', () => {
  assert.equal(weakens('lint', '"a": "error"', '"a": "error"'), null);
  assert.ok(weakens('lint', '"a": "error"', '"a": 0\n'));
  assert.ok(weakens('typecheck', '"strict": true', ''));
  assert.equal(weakens('ci', '', '      - run: npm test\n'), null);
  assert.ok(weakens('ignore', 'dist/', 'dist/\nsrc/'));
});
