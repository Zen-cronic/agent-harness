// install.sh vendor: real copies of the harness inside a project repo, never links and never the home folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture, sh } from './helpers.mjs';

const script = path.join(ROOT, 'install.sh');

function vendor({ base, installer = script }, ...args) {
  const home = path.join(base, 'home');
  mkdirSync(home, { recursive: true });
  return spawnSync('bash', [installer, 'vendor', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
}

// Every path under dir (relative), skipping .git
function walk(dir, rel = '') {
  const out = [];
  for (const name of readdirSync(path.join(dir, rel))) {
    if (!rel && name === '.git') continue;
    const r = rel ? `${rel}/${name}` : name;
    out.push(r);
    const st = lstatSync(path.join(dir, r));
    if (st.isDirectory() && !st.isSymbolicLink()) out.push(...walk(dir, r));
  }
  return out;
}

test('vendor copies the event profile as real files that git will commit', () => {
  const t = fixture();
  try {
    const r = vendor(t, t.repo);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const rel of ['AGENTS.md', 'CLAUDE.md', '.claude/settings.json', '.agent-harness.json', 'harness/HARNESS_VERSION',
      'harness/README.md', 'harness/hooks/ship-gate.mjs', 'harness/scripts/compose-check.sh', 'harness/scripts/recovery-timing.mjs', 'harness/scripts/check-clean.sh',
      'harness/scripts/review.sh', 'harness/scripts/land.sh', 'harness/scripts/new-worktree.sh', 'harness/scripts/check-doc-links.mjs', 'harness/workflows/timed-spec-build.md', 'harness/workflows/review-after-change.md', 'harness/workflows/spec-conformance-loop.md', 'harness/workflows/coverage-audit.md', 'harness/workflows/docs-keeper-loop.md', '.claude/skills/spec-to-tests/SKILL.md', '.claude/skills/compose-check/scripts/compose-check.sh',
      'harness/templates/conformance-agent-brief.md', '.claude/skills/spec-to-tests/scripts/check-receipt.mjs',
      '.claude/skills/log-scrub/scripts/export-logs.sh', '.claude/agents/reviewer.md']) {
      assert.ok(existsSync(path.join(t.repo, rel)), `${rel} is missing`);
    }
    assert.ok(!existsSync(path.join(t.repo, '.claude/skills/designer')), 'a skill outside the event profile was copied');
    assert.ok(!existsSync(path.join(t.repo, '.claude/agents/design-critic.md')), 'an agent outside the event profile was copied');
    const all = walk(t.repo);
    assert.deepEqual(all.filter(p => lstatSync(path.join(t.repo, p)).isSymbolicLink()), [], 'symlinks were copied');
    assert.deepEqual(all.filter(p => p.endsWith('openai.yaml') || p.includes('__pycache__')), []);
    for (const banned of ['Dockerfile', 'compose.yaml', 'package.json', '.env.example']) assert.ok(!all.includes(banned), `${banned} was written`);

    const settings = JSON.parse(readFileSync(path.join(t.repo, '.claude/settings.json'), 'utf8'));
    const commands = JSON.stringify(settings.hooks);
    assert.match(commands, /\$CLAUDE_PROJECT_DIR\/harness\/hooks\/ship-gate\.mjs/);
    assert.doesNotMatch(commands, /\$HOME/);
    const local = JSON.parse(readFileSync(path.join(t.repo, '.agent-harness.json'), 'utf8'));
    assert.equal(local.commands.test_timeout_seconds, 180);
    assert.equal(local.commands.compose_env, 'none');
    assert.deepEqual(local.commands.test_paths, ['tests/', 'docs/TRACE.md']);
    assert.match(local.commands.test_setup, /docker compose up -d --wait/);
    assert.match(readFileSync(path.join(t.repo, 'harness/HARNESS_VERSION'), 'utf8'), /^agent-harness [0-9a-f]{40}/);

    const untracked = sh(t.repo, 'status', '--porcelain', '--untracked-files=all');
    assert.match(untracked, /\?\? \.claude\/skills\/spec-to-tests\/SKILL\.md/);
    assert.match(untracked, /\?\? harness\/hooks\/ship-gate\.mjs/);
    assert.equal(readFileSync(path.join(t.repo, '.git/info/exclude'), 'utf8').includes('.claude'), false);
    assert.deepEqual(readdirSync(path.join(t.base, 'home')), [], 'vendor wrote into the home folder');
  } finally {
    t.cleanup();
  }
});

test('vendor refuses to overwrite anything without --force, and replaces with it', () => {
  const t = fixture({ files: { 'AGENTS.md': 'my own rules\n' } });
  try {
    const r = vendor(t, t.repo);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /already exist.*nothing was written/);
    assert.match(r.stderr, /^ {2}AGENTS\.md$/m);
    assert.equal(readFileSync(path.join(t.repo, 'AGENTS.md'), 'utf8'), 'my own rules\n');
    assert.ok(!existsSync(path.join(t.repo, 'harness')), 'something was written before the refusal');

    const f = vendor(t, t.repo, '--force');
    assert.equal(f.status, 0, f.stdout + f.stderr);
    assert.match(readFileSync(path.join(t.repo, 'AGENTS.md'), 'utf8'), /## Hard rules/);
  } finally {
    t.cleanup();
  }
});

test('vendor --dry-run writes nothing', () => {
  const t = fixture();
  try {
    const r = vendor(t, t.repo, '--dry-run');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /would copy .*harness\/hooks\/ship-gate\.mjs/);
    assert.deepEqual(walk(t.repo), ['README.md']);
  } finally {
    t.cleanup();
  }
});

test('a custom profile must include the checker skill when it ships the conformance workflow', t => {
  const project = fixture();
  t.after(project.cleanup);
  const source = path.join(project.base, 'harness-source');
  mkdirSync(path.join(source, 'profiles'), { recursive: true });
  const installer = path.join(source, 'install.sh');
  copyFileSync(script, installer);
  for (const name of ['skills', 'workflows', 'agents', '.claude', 'AGENTS.md', 'CLAUDE.md', 'templates', 'hooks', 'scripts']) {
    symlinkSync(path.join(ROOT, name), path.join(source, name));
  }
  const profile = path.join(source, 'profiles', 'custom.txt');
  // No workflow entries selects all workflows, including the conformance loop.
  for (const selection of ['workflow:spec-conformance-loop\n', '']) {
    writeFileSync(profile, 'docs-pass\n' + selection);
    const r = vendor({ ...project, installer }, project.repo, 'custom');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /spec-conformance-loop requires spec-to-tests/);
    assert.deepEqual(walk(project.repo), ['README.md']);
  }
  writeFileSync(profile, 'docs-pass\nworkflow:team-update\n');
  const other = vendor({ ...project, installer }, project.repo, 'custom', '--dry-run');
  assert.equal(other.status, 0, other.stderr);
  assert.doesNotMatch(other.stdout, /would copy .*spec-to-tests/);
});

test('vendor refuses the home folder, a global tool folder and a folder that is not a git repo', () => {
  const t = fixture();
  try {
    const home = path.join(t.base, 'home');
    mkdirSync(path.join(home, '.claude'), { recursive: true });
    sh(home, 'init', '-q');
    for (const target of [home, path.join(home, '.claude')]) {
      const r = vendor(t, target);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stderr, /home folder or a tool's global folder/);
    }
    const plain = path.join(t.base, 'plain');
    mkdirSync(plain);
    const r = vendor(t, plain);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not a git repository/);
    assert.deepEqual(readdirSync(path.join(home, '.claude')), []);
  } finally {
    t.cleanup();
  }
});

test('the vendored ship gate guards its own files in the project', () => {
  const t = fixture();
  try {
    assert.equal(vendor(t, t.repo).status, 0);
    const input = { tool_name: 'Edit', cwd: t.repo, tool_input: { file_path: path.join(t.repo, 'harness/hooks/lib.mjs'), old_string: 'a', new_string: 'b' } };
    const r = spawnSync(process.execPath, [path.join(t.repo, 'harness/hooks/ship-gate.mjs')], {
      input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, AGENT_HARNESS_CONFIG_DIR: t.config, AGENT_HARNESS_SHIP_GATE: '' },
    });
    assert.equal(r.status, 2, r.stdout + r.stderr);
  } finally {
    t.cleanup();
  }
});


test('vendor records the commit given by --commit or AGENT_HARNESS_COMMIT', () => {
  const t = fixture();
  try {
    const sha = 'a'.repeat(40);
    const r = vendor(t, t.repo, '--commit', sha);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(readFileSync(path.join(t.repo, 'harness/HARNESS_VERSION'), 'utf8'), new RegExp(`^agent-harness ${sha}`));
    const home = path.join(t.base, 'home');
    const env = { PATH: process.env.PATH, HOME: home, AGENT_HARNESS_COMMIT: 'b'.repeat(40) };
    const e = spawnSync('bash', [script, 'vendor', t.repo, '--force'], { encoding: 'utf8', env });
    assert.equal(e.status, 0, e.stdout + e.stderr);
    assert.match(readFileSync(path.join(t.repo, 'harness/HARNESS_VERSION'), 'utf8'), /^agent-harness b{40}/);
  } finally {
    t.cleanup();
  }
});
