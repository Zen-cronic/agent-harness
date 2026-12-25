// install.sh global, project, unproject and list: links into a temp home and a temp repo, never the real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture, sh } from './helpers.mjs';

const script = path.join(ROOT, 'install.sh');

function install(base, ...args) {
  const home = path.join(base, 'home');
  mkdirSync(home, { recursive: true });
  const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
  return { ...r, home };
}

const isLinkTo = (p, target) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(p) === target;

test('global links the profile skills and only the agents it names', () => {
  const t = fixture();
  try {
    const r = install(t.base, 'global');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const skill of ['commit-split', 'pr-brief', 'review-lgtm', 'disk-cleanup', 'slack-format', 'team-brief', 'weekly-standup']) {
      assert.ok(isLinkTo(path.join(r.home, '.claude/skills', skill), path.join(ROOT, 'skills', skill)), `${skill} not linked for Claude`);
      assert.ok(isLinkTo(path.join(r.home, '.agents/skills', skill), path.join(ROOT, 'skills', skill)), `${skill} not linked for Codex`);
    }
    assert.ok(isLinkTo(path.join(r.home, '.claude/skills/designer'), path.join(ROOT, 'skills/designer')), 'designer not linked');
    assert.ok(isLinkTo(path.join(r.home, '.claude/agents/reviewer.md'), path.join(ROOT, '.claude/agents/reviewer.md')));
    assert.ok(isLinkTo(path.join(r.home, '.codex/agents/reviewer.toml'), path.join(ROOT, '.codex/agents/reviewer.toml')));
    for (const agent of ['designer', 'design-critic']) {
      assert.ok(isLinkTo(path.join(r.home, `.claude/agents/${agent}.md`), path.join(ROOT, `.claude/agents/${agent}.md`)), `${agent} not linked for Claude`);
      assert.ok(isLinkTo(path.join(r.home, `.codex/agents/${agent}.toml`), path.join(ROOT, `.codex/agents/${agent}.toml`)), `${agent} not linked for Codex`);
    }
  } finally {
    t.cleanup();
  }
});

// Every path under a folder with what it is (a link's target, or "dir" or "file"), to compare before and after
function listing(dir) {
  const out = [];
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) out.push(`${p} -> ${readlinkSync(p)}`);
      else if (e.isDirectory()) { out.push(`${p} dir`); walk(p); }
      else out.push(`${p} file`);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

test('a global dry run says what it would do and changes nothing', () => {
  const t = fixture();
  try {
    const r = install(t.base, 'global', '--dry-run');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /would link ~\/\.claude\/skills\/commit-split/);
    assert.match(r.stdout, /would link ~\/\.config\/opencode\/agents\/reviewer\.md/);
    assert.doesNotMatch(r.stdout, /^\s+(linked|relink|backed up|removed)\b/m, 'a dry run reported a change as done');
    assert.match(r.stdout, /Dry run: nothing was changed\./);
    assert.deepEqual(listing(r.home), [], 'a dry run created something in the home folder');

    // A home that already holds a wrong link, a real folder in the way and a duplicate Codex copy
    mkdirSync(path.join(r.home, '.claude/skills/pr-brief'), { recursive: true });
    mkdirSync(path.join(r.home, '.agents/skills'), { recursive: true });
    symlinkSync('/nowhere/commit-split', path.join(r.home, '.agents/skills/commit-split'));
    mkdirSync(path.join(r.home, '.codex/skills'), { recursive: true });
    symlinkSync(path.join(ROOT, 'skills/commit-split'), path.join(r.home, '.codex/skills/commit-split'));
    const before = listing(r.home);
    const again = install(t.base, 'global', '--dry-run');
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.match(again.stdout, /would relink ~\/\.agents\/skills\/commit-split/);
    assert.match(again.stdout, /would back up ~\/\.claude\/skills\/pr-brief/);
    assert.match(again.stdout, /would remove duplicate link ~\/\.codex\/skills\/commit-split/);
    assert.doesNotMatch(again.stdout, /^\s+(linked|relink|backed up|removed)\b/m, 'a dry run reported a change as done');
    assert.deepEqual(listing(r.home), before, 'a dry run changed the home folder');

    const real = install(t.base, 'global');
    assert.equal(real.status, 0, real.stdout + real.stderr);
    assert.match(real.stdout, /^\s+linked\s+~\/\.claude\/skills\/commit-split$/m);
    assert.match(real.stdout, /The hooks are not: register them by hand/);
  } finally {
    t.cleanup();
  }
});

test('project, unproject and vendor dry runs report planned work only', () => {
  const t = fixture();
  try {
    const excludeFile = path.join(t.repo, '.git/info/exclude');
    const state = () => [existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : '', readdirSync(t.repo).sort().join(' ')];
    const before = state();
    const project = install(t.base, 'project', t.repo, 'work', '--dry-run');
    assert.equal(project.status, 0, project.stdout + project.stderr);
    assert.match(project.stdout, /would git-exclude \/harness\/scripts\/land\.sh/);
    assert.doesNotMatch(project.stdout, /^\s+(linked|git-excluded)\b/m);
    assert.deepEqual(state(), before, 'a project dry run changed the repo or its exclude file');

    assert.equal(install(t.base, 'project', t.repo, 'work').status, 0);
    const un = install(t.base, 'unproject', t.repo, '--dry-run');
    assert.equal(un.status, 0, un.stdout + un.stderr);
    assert.match(un.stdout, /would remove .*harness\/scripts\/land\.sh/);
    assert.doesNotMatch(un.stdout, /^\s+removed\b/m);
    assert.ok(lstatSync(path.join(t.repo, 'harness/scripts/land.sh')).isSymbolicLink(), 'an unproject dry run removed a link');
    assert.equal(install(t.base, 'unproject', t.repo).status, 0);

    const vendor = install(t.base, 'vendor', t.repo, '--dry-run');
    assert.equal(vendor.status, 0, vendor.stdout + vendor.stderr);
    assert.match(vendor.stdout, /Dry run: nothing was written\./);
    assert.doesNotMatch(vendor.stdout, /Done\. Review, then commit/);
    assert.ok(!existsSync(path.join(t.repo, 'AGENTS.md')), 'a vendor dry run wrote into the repo');
  } finally {
    t.cleanup();
  }
});

test('unproject leaves a folder alone when the folder itself is a link out of the repo', () => {
  const t = fixture();
  try {
    const g = install(t.base, 'global');
    assert.equal(g.status, 0, g.stdout + g.stderr);
    const globalAgents = path.join(g.home, '.config/opencode/agents');
    const kept = () => isLinkTo(path.join(globalAgents, 'reviewer.md'), path.join(ROOT, '.opencode/agents/reviewer.md'));
    // The agents folder itself is a link
    mkdirSync(path.join(t.repo, '.opencode'), { recursive: true });
    symlinkSync(globalAgents, path.join(t.repo, '.opencode/agents'));
    let un = install(t.base, 'unproject', t.repo);
    assert.equal(un.status, 0, un.stdout + un.stderr);
    assert.ok(kept(), 'unproject removed a global agent link through a linked folder');
    // Its parent is a link
    rmSync(path.join(t.repo, '.opencode'), { recursive: true });
    symlinkSync(path.join(g.home, '.config/opencode'), path.join(t.repo, '.opencode'));
    un = install(t.base, 'unproject', t.repo);
    assert.equal(un.status, 0, un.stdout + un.stderr);
    assert.ok(kept(), 'unproject removed a global agent link through a linked parent folder');
  } finally {
    t.cleanup();
  }
});

test('list prints what a profile links, and agrees with global', () => {
  const t = fixture();
  try {
    const list = install(t.base, 'list', 'global');
    assert.equal(list.status, 0, list.stderr);
    const lines = list.stdout.trim().split('\n');
    assert.ok(lines.includes('skill review-lgtm'));
    assert.ok(lines.includes('agent reviewer.md') && lines.includes('agent reviewer.toml'));
    assert.ok(lines.includes('skill designer') && lines.includes('agent design-critic.md'), 'list leaves out the designer pair');
    assert.ok(lines.every(l => /^(skill|agent) \S+$/.test(l)), `unexpected line in ${list.stdout}`);
    const missing = install(t.base, 'list', 'no-such-profile');
    assert.notEqual(missing.status, 0);
  } finally {
    t.cleanup();
  }
});

test('project work links skills, agents, workflows and scripts, hidden from git', () => {
  const t = fixture();
  try {
    const r = install(t.base, 'project', t.repo, 'work');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const rel of ['.agents/skills/spec-to-tests', '.claude/skills/review-lgtm', '.claude/agents/test-writer.md',
      '.codex/agents/reviewer.toml', '.opencode/agents/test-writer.md', 'harness/workflows/feature-to-merge.md', 'harness/workflows/review-after-change.md',
      'harness/scripts/land.sh', 'harness/scripts/new-worktree.sh', 'harness/scripts/review.sh']) {
      assert.ok(lstatSync(path.join(t.repo, rel), { throwIfNoEntry: false })?.isSymbolicLink(), `${rel} is not linked`);
    }
    assert.ok(!existsSync(path.join(t.repo, '.claude/agents/design-critic.md')), 'an agent outside the work profile was linked');
    assert.ok(!existsSync(path.join(t.repo, '.claude/skills/designer')), 'a skill outside the work profile was linked');
    assert.equal(sh(t.repo, 'status', '--porcelain', '--untracked-files=all'), '', 'links show up in git status');
    const exclude = readFileSync(path.join(t.repo, '.git/info/exclude'), 'utf8');
    assert.match(exclude, /^\/harness\/scripts\/land\.sh$/m);

    const un = install(t.base, 'unproject', t.repo);
    assert.equal(un.status, 0, un.stdout + un.stderr);
    for (const rel of ['harness/scripts/land.sh', 'harness/workflows/feature-to-merge.md', '.claude/agents/test-writer.md', '.opencode/agents/test-writer.md']) {
      assert.ok(!lstatSync(path.join(t.repo, rel), { throwIfNoEntry: false }), `${rel} was not removed`);
    }
  } finally {
    t.cleanup();
  }
});

test('project skips skills and agents already linked globally, so no tool sees them twice', () => {
  const t = fixture();
  try {
    assert.equal(install(t.base, 'global').status, 0);
    const r = install(t.base, 'project', t.repo, 'work');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /skill review-lgtm: skipped, already installed globally/);
    assert.match(r.stdout, /agent reviewer\.md: skipped, already installed globally/);
    assert.ok(!existsSync(path.join(t.repo, '.claude/skills/review-lgtm')));
    assert.ok(!existsSync(path.join(t.repo, '.claude/agents/reviewer.md')));
    // OpenCode keeps global agents in ~/.config/opencode/agents, not ~/.opencode/agents
    assert.ok(isLinkTo(path.join(r.home, '.config/opencode/agents/reviewer.md'), path.join(ROOT, '.opencode/agents/reviewer.md')), 'reviewer not linked for OpenCode');
    assert.ok(!lstatSync(path.join(t.repo, '.opencode/agents/reviewer.md'), { throwIfNoEntry: false }), 'an OpenCode agent linked globally was linked again in the project');
    assert.ok(existsSync(path.join(t.repo, 'harness/scripts/land.sh')), 'scripts are still linked');
  } finally {
    t.cleanup();
  }
});
