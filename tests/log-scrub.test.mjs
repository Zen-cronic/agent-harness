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

// Privacy of the Markdown export: a transcript as Claude Code writes it, with what must never be handed in.
// Personal values are built at run time so the repo's own clean check never sees them as literals.
const fakeEmail = ['dana.fixture', 'mailbox-fixture.test'].join('@');
const fakeHome = ['', 'Users', 'dana-fixture', ''].join('/');
const globalRules = 'Globex Fixture Corp is my employer';
const privateTerm = 'ProjectNimbusFixture';

function rec(type, content, extra = {}) {
  return JSON.stringify({ type, message: { role: type, content }, ...extra });
}

function transcriptSetup() {
  const t = setup();
  const encoded = t.project.replace(/[^A-Za-z0-9]/g, '-');
  const dir = path.join(t.home, '.claude', 'projects', encoded);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const instructions = `Contents of ${fakeHome}.claude/CLAUDE.md (user's private global instructions for all projects):\n\n# My rules\n${globalRules}.`;
  const longOutput = Array.from({ length: 25 }, (_, i) => `ok ${i + 1} - R${i + 1}`).join('\n');
  writeFileSync(path.join(dir, 'aaaa1111.jsonl'), [
    JSON.stringify({ type: 'attachment', attachment: { type: 'instructions', files: [{ path: `${fakeHome}.claude/CLAUDE.md`, content: globalRules }] } }),
    JSON.stringify({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: [`snapshot ${globalRules}`] } }),
    JSON.stringify({ type: 'api-request-blob', body: `blob ${globalRules} ${fakeEmail}` }),
    JSON.stringify({ type: 'data-flow-records', records: [globalRules] }),
    rec('user', [{ type: 'text', text: `<system-reminder>\n${instructions}\n</system-reminder>` },
      { type: 'text', text: `Build the ${privateTerm} ledger. Mail me at ${fakeEmail} when done.` }]),
    rec('assistant', [{ type: 'thinking', thinking: `private thought ${globalRules}` },
      { type: 'text', text: 'Running the tests first.' },
      { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'npm test', description: 'Run the test suite' } }]),
    rec('user', [{ type: 'tool_result', tool_use_id: 'tu1', content: `${longOutput}\n<system-reminder>${instructions}</system-reminder>` }]),
    rec('assistant', [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: `cat ${fakeHome}notes/todo.txt` } }]),
    rec('user', [{ type: 'tool_result', tool_use_id: 'tu2', content: `call the bank, ${globalRules}` }]),
    rec('assistant', [{ type: 'tool_use', id: 'tu3', name: 'Edit', input: { file_path: path.join(t.project, 'src/app.js'), old_string: 'a', new_string: 'b\nc' } }]),
    rec('user', [{ type: 'tool_result', tool_use_id: 'tu3', content: 'The file was updated.' }]),
    rec('assistant', [{ type: 'tool_use', id: 'tu5', name: 'mcp__mail__get_thread', input: { thread_id: 't1' } }]),
    rec('user', [{ type: 'tool_result', tool_use_id: 'tu5', content: 'Dinner with Sam at 7' }]),
    rec('assistant', [{ type: 'tool_use', id: 'tu4', name: 'Agent', input: { subagent_type: 'test-writer', description: 'Write acceptance tests', prompt: 'Write tests from SPEC.md only.' } }]),
  ].join('\n') + '\n');
  const sub = path.join(dir, 'aaaa1111', 'subagents');
  mkdirSync(sub, { recursive: true });
  writeFileSync(path.join(sub, 'agent-abc12345.jsonl'), [
    rec('user', 'Write tests from SPEC.md only.', { isSidechain: true }),
    JSON.stringify({ type: 'attachment', isSidechain: true, attachment: { type: 'instructions', files: [{ content: globalRules }] } }),
    rec('user', `<system-reminder>\n${instructions}\n</system-reminder>`, { isSidechain: true }),
    rec('assistant', [{ type: 'text', text: 'Wrote tests/r1.test.mjs for R1 to R3.' },
      { type: 'tool_use', id: 'tu9', name: 'Write', input: { file_path: path.join(t.project, 'tests/r1.test.mjs'), content: 'a\nb\nc' } }], { isSidechain: true }),
  ].join('\n') + '\n');
  writeFileSync(path.join(sub, 'agent-abc12345.meta.json'), JSON.stringify({ agentType: 'test-writer', description: 'Write acceptance tests' }));
  const terms = path.join(t.home, 'private-terms.txt');
  writeFileSync(terms, `${privateTerm}\n`);
  return { ...t, dir, sub, terms };
}

function runWith(t, ...args) {
  return spawnSync('bash', [script, ...args], {
    cwd: t.project, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: t.home, AGENT_HARNESS_TERMS: t.terms },
  });
}

function assertPrivate(text) {
  for (const bad of [globalRules, 'My rules', fakeEmail, fakeHome, privateTerm, 'private thought', 'snapshot', 'blob ', 'system-reminder', 'call the bank', 'Dinner with Sam']) {
    assert.ok(!text.includes(bad), `the export leaks: ${bad}`);
  }
}

test('export --include-subagents renders the session and its sub-agents with tool detail and nothing private', () => {
  const t = transcriptSetup();
  try {
    const r = runWith(t, 'export', '--session', 'all', '--include-subagents', '--out', 'logs');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const files = readdirSync(path.join(t.project, 'logs')).sort();
    assert.deepEqual(files, ['claude-aaaa1111--write-acceptance-tests-abc12345.md', 'claude-aaaa1111.md']);
    const main = readFileSync(path.join(t.project, 'logs', 'claude-aaaa1111.md'), 'utf8');
    const agent = readFileSync(path.join(t.project, 'logs', files[0]), 'utf8');
    assertPrivate(main + agent);
    assert.match(main, /\*\*Tool: Bash\*\*: Run the test suite\n\n```sh\nnpm test\n```/);
    assert.match(main, /ok 20 - R20\n\.\.\. \(5 more lines\)/);
    assert.ok(!main.includes('ok 21 - R21'), 'only the first 20 result lines');
    assert.match(main, /Result: \(omitted: the call touched files outside the project/);
    assert.match(main, /\*\*Tool: Edit\*\* `.*src\/app\.js` \(replaced 1 lines with 2\)/);
    assert.match(main, /\*\*Tool: Agent\*\* \(test-writer\): Write acceptance tests/);
    assert.match(main, /\[email\]/);
    assert.match(main, /\[private\]/);
    assert.match(agent, /^# Sub-agent: Write acceptance tests/);
    assert.match(agent, /Wrote tests\/r1\.test\.mjs/);
    assert.match(agent, /\*\*Tool: Write\*\* `.*tests\/r1\.test\.mjs` \(3 lines written\)/);
    assert.match(r.stdout, /re-sweep: clean/);
  } finally {
    t.cleanup();
  }
});

test('without --include-subagents only the main session is written', () => {
  const t = transcriptSetup();
  try {
    const r = runWith(t, 'export', '--session', 'all', '--out', 'logs');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(readdirSync(path.join(t.project, 'logs')), ['claude-aaaa1111.md']);
    const l = runWith(t, 'list', '--tool', 'claude');
    assert.match(l.stdout, /aaaa1111\t\d+ KB\t1 sub-agents/);
  } finally {
    t.cleanup();
  }
});

test('--no-tool-detail falls back to tool names only', () => {
  const t = transcriptSetup();
  try {
    const r = runWith(t, 'export', '--no-tool-detail', '--out', 'logs');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const text = readFileSync(path.join(t.project, 'logs', 'claude-aaaa1111.md'), 'utf8');
    assert.match(text, /\(tool call: `Bash`\)/);
    assert.ok(!text.includes('npm test'));
    assertPrivate(text);
  } finally {
    t.cleanup();
  }
});

test('scrub renders a raw transcript as Markdown, and raw JSONL needs --unsafe-raw', () => {
  const t = transcriptSetup();
  try {
    const file = path.join(t.sub, 'agent-abc12345.jsonl');
    const md = runWith(t, 'scrub', file, '--out', 'out');
    assert.equal(md.status, 0, md.stdout + md.stderr);
    assert.deepEqual(readdirSync(path.join(t.project, 'out')), ['agent-abc12345.md']);
    const text = readFileSync(path.join(t.project, 'out', 'agent-abc12345.md'), 'utf8');
    assertPrivate(text);
    assert.match(text, /Wrote tests\/r1\.test\.mjs/);

    const refused = runWith(t, 'export', '--format', 'jsonl', '--out', 'raw');
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /--unsafe-raw/);

    const raw = runWith(t, 'export', '--format', 'jsonl', '--unsafe-raw', '--out', 'raw');
    assert.equal(raw.status, 0, raw.stdout + raw.stderr);
    const lines = readFileSync(path.join(t.project, 'raw', 'claude-aaaa1111.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.ok(lines.every(l => ['user', 'assistant'].includes(l.type)), 'only conversation records');
    const rawText = JSON.stringify(lines);
    assert.ok(!rawText.includes('My rules') && !rawText.includes(fakeEmail) && !rawText.includes(fakeHome));
  } finally {
    t.cleanup();
  }
});

test('audit reports a loaded instruction file left in a log', () => {
  const t = transcriptSetup();
  try {
    writeFileSync(path.join(t.project, 'pasted.md'), 'Contents of ~/.claude/CLAUDE.md (instructions):\nrules\n');
    const r = runWith(t, 'audit', 'pasted.md');
    assert.equal(r.status, 1);
    assert.match(r.stdout, /instructions block 1/);
  } finally {
    t.cleanup();
  }
});
