// The log export: every session of a project, from both tools, scrubbed and re-swept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'export-logs.sh');
// Built at run time so the clean check never sees a key-shaped string in this file.
const fakeKey = 'sk-' + 'Zq7'.repeat(10);

function claudeLine(type, text) {
  return JSON.stringify({ type, message: { role: type, content: [{ type: 'text', text }] } });
}

function setup() {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'harness-logs-')));
  const home = path.join(base, 'home');
  const project = path.join(base, 'demo-app');
  mkdirSync(project, { recursive: true });
  const encoded = project.replace(/[^A-Za-z0-9]/g, '-');
  const claudeDir = path.join(home, '.claude', 'projects', encoded);
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(path.join(claudeDir, 'aaaa1111.jsonl'), [
    claudeLine('user', 'Add the health route.'),
    claudeLine('assistant', `Set OPENAI_KEY to ${fakeKey} in the shell, then run the tests.`),
  ].join('\n') + '\n');
  writeFileSync(path.join(claudeDir, 'bbbb2222.jsonl'), claudeLine('user', 'Second session.') + '\n');
  const codexDir = path.join(home, '.codex', 'sessions', '2026', '01', '02');
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(path.join(codexDir, 'rollout-cccc3333.jsonl'), [
    JSON.stringify({ type: 'session_meta', payload: { cwd: project } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Write the README.' }] } }),
  ].join('\n') + '\n');
  return { base, home, project, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function run(cwd, home, ...args) {
  return spawnSync('bash', [script, ...args], {
    cwd, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home, AGENT_HARNESS_TERMS: path.join(home, 'no-terms.txt') },
  });
}

test('export --tool all --session all writes every session of the project, scrubbed', () => {
  const t = setup();
  try {
    const r = run(t.project, t.home, 'export', '--tool', 'all', '--session', 'all', '--out', 'logs');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const files = readdirSync(path.join(t.project, 'logs')).sort();
    assert.deepEqual(files, ['claude-aaaa1111.md', 'claude-bbbb2222.md', 'codex-rollout-cccc3333.md']);
    const text = files.map(f => readFileSync(path.join(t.project, 'logs', f), 'utf8')).join('\n');
    assert.ok(!text.includes(fakeKey), 'the key was not scrubbed');
    assert.match(text, /\[redacted/);
    assert.match(text, /Write the README\./);
    assert.match(r.stdout, /re-sweep: clean/);
  } finally {
    t.cleanup();
  }
});

test('export --session latest still exports one session', () => {
  const t = setup();
  try {
    const r = run(t.project, t.home, 'export', '--session', 'latest', '--out', 'logs');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(readdirSync(path.join(t.project, 'logs')).length, 1);
  } finally {
    t.cleanup();
  }
});

test('export fails clearly when the project has no sessions', () => {
  const t = setup();
  try {
    const other = path.join(t.base, 'other');
    mkdirSync(other);
    const r = run(other, t.home, 'export', '--tool', 'all', '--session', 'all', '--out', 'logs');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /No sessions found for .* \(tool all, session all\)/);
  } finally {
    t.cleanup();
  }
});

test('list says where it looked and how many sessions it found, also when there are none', () => {
  const t = setup();
  try {
    const r = run(t.project, t.home, 'list');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^claude\taaaa1111\t/m);
    const encoded = t.project.replace(/[^A-Za-z0-9]/g, '-');
    assert.ok(r.stderr.includes(`claude: 2 sessions in ~/.claude/projects/${encoded}/`), r.stderr);
    assert.match(r.stderr, /codex: 1 session in /);

    const other = path.join(t.base, 'other-app');
    mkdirSync(other);
    const empty = run(other, t.home, 'list', '--tool', 'claude');
    assert.equal(empty.status, 0, empty.stdout + empty.stderr);
    assert.equal(empty.stdout, '');
    assert.match(empty.stderr, /claude: 0 sessions in ~\/\.claude\/projects\/\S*other-app\//);
    assert.match(empty.stderr, /Start it in this repo/);
  } finally {
    t.cleanup();
  }
});
