// Tests for hooks/pre-compact.mjs and hooks/session-start.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture, runHook, fail } from './helpers.mjs';
import { openAttempts, goalFromTranscript } from '../hooks/pre-compact.mjs';

const AGENTS = '# AGENTS.md\n\n## Hard rules\n\n<!-- hard-rules:start -->\n- Read before you write.\n- Retry cap: at most 3 attempts.\n<!-- hard-rules:end -->\n\n## Other\n\nNot a rule.\n';
const ATTEMPTS = '# Attempts\n\n## P-1: login test times out\n\n### Attempt 1: raise timeout\n- Result: failed.\n\nStatus: solved by attempt 1\n\n## P-2: date test fails in CI\n\n### Attempt 1: use UTC\n- Result: failed.\n\n### Attempt 2: mock the clock\n- Result: failed.\n';

function transcript(dir) {
  const file = path.join(dir, 'session.jsonl');
  const lines = [
    { type: 'user', message: { role: 'user', content: 'Add CSV export to the reports page.' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Starting.' }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'user', message: { role: 'user', content: '<command-name>/compact</command-name>' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Also quote fields that contain commas.' }] } },
  ];
  writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

test('pre-compact writes a checkpoint with goal, open items and last check results', () => {
  const f = fixture({ settings: { commands: { test: fail } }, files: { 'AGENTS.md': AGENTS, 'ATTEMPTS.md': ATTEMPTS } });
  try {
    writeFileSync(path.join(f.repo, 'report.js'), 'export {};\n');
    // a failing done-check run records the test result the checkpoint reports
    runHook('done-check.mjs', { session_id: 's', cwd: f.repo, last_assistant_message: 'edited' }, f);
    const r = runHook('pre-compact.mjs', { hook_event_name: 'PreCompact', trigger: 'auto', session_id: 's', cwd: f.repo, transcript_path: transcript(f.base) }, f);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /keep these so the work can continue/);
    const file = path.join(f.repo, '.git', 'agent-harness', 'checkpoint.md');
    const cp = readFileSync(file, 'utf8');
    assert.match(cp, /trigger: auto/);
    assert.match(cp, /branch main/);
    assert.match(cp, /First request: Add CSV export to the reports page\./);
    assert.match(cp, /Latest request: Also quote fields that contain commas\./);
    assert.match(cp, /\?\? report\.js/);
    assert.match(cp, /P-2: date test fails in CI \(2 attempts so far\)/);
    assert.doesNotMatch(cp, /P-1: login/);
    assert.match(cp, /tests: FAILED/);
  } finally { f.cleanup(); }
});

test('session-start re-sends the hard rules, the checkpoint and the tail of ATTEMPTS.md', () => {
  const f = fixture({ files: { 'AGENTS.md': AGENTS, 'ATTEMPTS.md': ATTEMPTS } });
  try {
    runHook('pre-compact.mjs', { trigger: 'manual', session_id: 's', cwd: f.repo, transcript_path: transcript(f.base) }, f);
    const r = runHook('session-start.mjs', { hook_event_name: 'SessionStart', source: 'compact', session_id: 's', cwd: f.repo }, f);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(out.hookEventName, 'SessionStart');
    assert.match(out.additionalContext, /restarted from a compact/);
    assert.match(out.additionalContext, /Hard rules from AGENTS\.md[\s\S]*Retry cap: at most 3 attempts/);
    assert.doesNotMatch(out.additionalContext, /Not a rule/);
    assert.match(out.additionalContext, /Checkpoint saved before the last compaction/);
    assert.match(out.additionalContext, /Attempt 2: mock the clock/);
    assert.ok(out.additionalContext.length < 10000);
  } finally { f.cleanup(); }
});

test('session-start falls back to the harness rules and stays under the size cap', () => {
  const f = fixture({ files: { 'ATTEMPTS.md': '# Attempts\n' + 'x'.repeat(200) + '\n'.repeat(1) + ('- line\n'.repeat(5000)) } });
  try {
    const r = runHook('session-start.mjs', { source: 'resume', cwd: f.repo }, f);
    const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /Hard rules from the agent-harness AGENTS\.md/);
    assert.match(ctx, /Read before you write/);
    assert.ok(ctx.length <= 9500, `length ${ctx.length}`);
  } finally { f.cleanup(); }
});

test('both hooks work outside a git repository', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'no-git-'));
  const f = { repo: dir, config: dir, state: path.join(dir, 'state'), base: dir };
  const pre = runHook('pre-compact.mjs', { trigger: 'auto', session_id: 'n1', cwd: dir }, f);
  assert.equal(pre.status, 0, pre.stderr);
  assert.ok(existsSync(path.join(f.state, 'n1', 'checkpoint.md')));
  const start = runHook('session-start.mjs', { source: 'compact', session_id: 'n1', cwd: dir }, f);
  assert.match(JSON.parse(start.stdout).hookSpecificOutput.additionalContext, /Checkpoint saved/);
});

test('openAttempts and goalFromTranscript', () => {
  assert.deepEqual(openAttempts(ATTEMPTS), ['P-2: date test fails in CI (2 attempts so far)']);
  assert.deepEqual(goalFromTranscript('/no/such/file'), { first: '', latest: '' });
});
