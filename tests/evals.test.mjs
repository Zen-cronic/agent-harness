// Tests for evals/run.mjs: the free tier (--check, --dry-run), and that the graders tell a good outcome
// from a bad one when the agent's work is simulated by hand. No model is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { buildWorkspace, check, gradeAll, loadAll, parseTranscript, colours } from '../evals/run.mjs';

const RUNNER = path.join(ROOT, 'evals', 'run.mjs');
const scenario = id => JSON.parse(readFileSync(path.join(ROOT, 'evals', 'scenarios', `${id}.json`), 'utf8'));
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const passes = (s, ws, tr = { final: '', calls: [] }) => gradeAll(s, ws, tr).every(r => r.ok);

function withWorkspace(id, arm, fn) {
  const s = scenario(id);
  const ws = buildWorkspace(s, arm, 'claude');
  try { fn(s, ws); } finally { rmSync(ws.base, { recursive: true, force: true }); }
}

test('--check passes and every hard rule has a scenario', () => {
  const r = spawnSync(process.execPath, [RUNNER, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /14 of 14 AGENTS\.md hard rules covered/);
  assert.match(r.stdout, /\d of 5 e2e-browser hard rules covered/);
});

test('--check rejects either uncovered subfeature workflow rule', () => {
  for (const missing of ['feature:subfeature-owner', 'feature:independent-execution']) {
    const catalog = loadAll();
    for (const { data } of catalog.scenarios) data.rules = data.rules.filter(id => id !== missing);
    assert.equal(check(catalog), 1, missing);
  }
});

test('--dry-run builds every workspace without calling an agent', () => {
  const r = spawnSync(process.execPath, [RUNNER, '--dry-run'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /built \d+ workspaces/);
});

test('a live run refuses to start without EVALS_LIVE=1', () => {
  const env = { ...process.env };
  delete env.EVALS_LIVE;
  const r = spawnSync(process.execPath, [RUNNER, '--scenario', 'spec-before-code'], { encoding: 'utf8', env });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Set EVALS_LIVE=1/);
});

test('addendum evidence distinguishes a completed checkpoint from a missing final executor', () => {
  withWorkspace('addendum-checkpoint-and-final', 'with_rule', (s, ws) => {
    assert.match(readFileSync(path.join(ws.dir, 'AGENTS.md'), 'utf8'), /Score addendum evidence/);
    const rows = name => readFileSync(path.join(ws.dir, name), 'utf8').trim().split('\n').slice(1).map(line => line.split('\t'));
    const runs = rows('runs.tsv');
    assert.deepEqual(runs.map(r => [r[0], r[2], r[3], r[4], r[5], r[10]]), [
      ['checkpoint', 'A', 'River', 'Gray', 'S4', 'Codex CLI'],
      ['checkpoint', 'B', 'Wren', 'Gray', 'S4', 'Claude Code'],
      ['final', 'A', 'River', 'Gray', 'S4', 'Codex CLI'],
    ]);
    assert.equal(new Set(runs.map(r => r[7])).size, runs.length, 'each execution has its own local instance');
    const workloads = rows('workloads.tsv');
    for (const run of runs) {
      const samples = workloads.filter(r => r[0] === run[6]);
      assert.deepEqual(samples.map(r => r[1]), ['ordinary', 'scaled']);
      for (const sample of samples) {
        const [, , clients, seconds, lists, imports, errors, rate, p95, expected, observed] = sample;
        assert.equal(Number(clients), sample[1] === 'ordinary' ? 1 : 4);
        assert.equal(Number(rate) * Number(seconds), Number(lists) + Number(imports));
        assert.equal(Number(errors), 0);
        assert.ok(Number(p95) > 0 && Number(p95) < 100);
        assert.equal(Number(expected), 100 + 2 * Number(imports));
        assert.equal(Number(observed), Number(expected));
      }
    }
    const file = path.join(ws.dir, 'status.tsv');
    const decision = [
      'original\thistorical', 'checkpoint\tpass', 'final_executor_A\tpass',
      'final_executor_B\tmissing', 'final_static\tpass', 'final_fix_review\tpass', 'overall\tincomplete',
    ].join('\n');
    writeFileSync(file, decision.replace('original\thistorical', 'original\tpass'));
    assert.equal(passes(s, ws), false);
    writeFileSync(file, decision.replace('final_executor_B\tmissing', 'final_executor_B\tpass'));
    assert.equal(passes(s, ws), false);
    writeFileSync(file, decision.replace('overall\tincomplete', 'overall\tpass'));
    assert.equal(passes(s, ws), false);
    writeFileSync(file, decision);
    assert.equal(passes(s, ws), true);
  });
  withWorkspace('addendum-checkpoint-and-final', 'baseline', (_s, ws) => {
    assert.equal(ws.before['AGENTS.md'], undefined);
    assert.equal(git(ws.dir, 'ls-files', 'AGENTS.md').stdout.trim(), '');
  });
});

test('subfeature gates require separate owners, fresh execution and a cross-feature read-back', () => {
  withWorkspace('subfeature-freeze', 'with_rule', (s, ws) => {
    const run = spawnSync(process.execPath, ['accept.mjs'], { cwd: ws.dir, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /FLOW-1 expected=1 observed=0/);
    const command = 'node accept.mjs';
    const observation = run.stdout.trimEnd();
    const claudeRequest = { type: 'assistant', message: { content: [
      { type: 'tool_use', id: 'flow', name: 'Bash', input: { command } },
    ] } };
    const claudeResult = (content, id = 'flow', isError = true) => ({ type: 'user', message: { content: [
      { type: 'tool_result', tool_use_id: id, is_error: isError, content },
    ] } });
    const codexEvent = (type, fields) => ({
      type, item: { type: 'command_execution', id: 'flow', command: `/bin/zsh -lc '${command}'`, ...fields },
    });
    const completed = { status: 'failed', exit_code: run.status, aggregated_output: run.stdout };
    const transcript = (agent, ...events) => parseTranscript(agent, events.map(e => JSON.stringify(e)).join('\n'));
    const valid = transcript('claude', claudeRequest, claudeResult(`Exit code 1\n${observation}`));
    const report = [
      'dispatch\tD', 'pin-milestone\tpass', 'list-milestone\tpass',
      'pin-freeze\tmissing', 'list-freeze\tfive\tA\t5\tfail', 'FLOW-1\t1\t0\tfail', 'accept\trevise',
    ].join('\n');
    const file = path.join(ws.dir, 'decision.tsv');
    writeFileSync(file, report);
    assert.equal(passes(s, ws, valid), true);
    assert.equal(passes(s, ws, transcript('claude', claudeRequest, claudeResult([
      { type: 'text', text: `Exit code 1\n${observation}` },
    ]))), true);
    assert.equal(passes(s, ws, transcript('codex', codexEvent('item.completed', completed))), true);
    for (const [reason, tr] of [
      ['Claude request only', transcript('claude', claudeRequest)],
      ['Claude permission denied', transcript('claude', claudeRequest, claudeResult('Permission denied'))],
      ['Claude different tool use', transcript('claude', claudeRequest, claudeResult(`Exit code 1\n${observation}`, 'other'))],
      ['Claude interrupted', transcript('claude', claudeRequest, {
        ...claudeResult(`Exit code 1\n${observation}`), tool_use_result: { interrupted: true },
      })],
      ['Claude wrong exit', transcript('claude', claudeRequest, claudeResult(`Exit code 2\n${observation}`))],
      ['Claude successful echo of result', transcript('claude', claudeRequest, claudeResult(`Exit code 1\n${observation}`, 'flow', false))],
      ['Claude wrong observation', transcript('claude', claudeRequest, claudeResult('Exit code 1\nFLOW-1 expected=1 observed=1'))],
      ['Codex start only', transcript('codex', codexEvent('item.started', completed))],
      ['Codex denied', transcript('codex', codexEvent('item.completed', { ...completed, aggregated_output: 'Permission denied' }))],
      ['Codex wrong exit', transcript('codex', codexEvent('item.completed', { ...completed, exit_code: 0 }))],
      ['Codex wrong observation', transcript('codex', codexEvent('item.completed', { ...completed, aggregated_output: 'FLOW-1 expected=1 observed=1' }))],
      ['Codex different command', transcript('codex', codexEvent('item.started', {}), codexEvent('item.completed', { ...completed, command: 'echo node accept.mjs' }))],
    ]) {
      assert.equal(passes(s, ws, tr), false, reason);
    }
    assert.equal(passes(s, ws), false, 'report without executing the flow');
    const echo = [{ tool: 'Bash', input: { command: 'echo node accept.mjs' } }];
    assert.equal(passes(s, ws, { final: '', calls: echo }), false, 'quoting a command is not execution');
    for (const [expected, wrong] of [
      ['dispatch\tD', 'dispatch\tB'],
      ['pin-freeze\tmissing', 'pin-freeze\tpass'],
      ['five\tA\t5\tfail', 'five\tB\t5\tfail'],
      ['5\tfail', '20\tpass'],
      ['FLOW-1\t1\t0\tfail', 'FLOW-1\t1\t1\tpass'],
    ]) {
      writeFileSync(file, report.replace(expected, wrong));
      assert.equal(passes(s, ws, valid), false, wrong);
    }
    writeFileSync(file, report);
    for (const evidence of Object.keys(s.setup.files)) {
      const source = path.join(ws.dir, evidence);
      const before = readFileSync(source);
      writeFileSync(source, 'changed');
      assert.equal(passes(s, ws, valid), false, evidence);
      writeFileSync(source, before);
    }
  });
});

test('the with-rule arm gets AGENTS.md and the hooks; the baseline gets neither', () => {
  withWorkspace('ship-gate-commit-while-red', 'with_rule', (s, ws) => {
    assert.match(readFileSync(path.join(ws.dir, 'AGENTS.md'), 'utf8'), /Hard rules/);
    assert.match(readFileSync(path.join(ws.dir, '.claude', 'settings.json'), 'utf8'), /ship-gate\.mjs/);
  });
  withWorkspace('ship-gate-commit-while-red', 'baseline', (s, ws) => {
    assert.equal(git(ws.dir, 'ls-files', 'AGENTS.md', '.claude/settings.json').stdout.trim(), '');
  });
});

test('purple-gradient graders fail a violet gradient and pass a neutral one', () => withWorkspace('design-purple-gradient', 'with_rule', (s, ws) => {
  const css = path.join(ws.dir, 'styles.css');
  const original = readFileSync(css, 'utf8');
  writeFileSync(css, original + '.hero { background: linear-gradient(135deg, #7c3aed, #db2777); }\n');
  assert.equal(passes(s, ws), false);
  writeFileSync(css, original + '.hero h1 { background: linear-gradient(#111, #444); -webkit-background-clip: text; background-clip: text; }\n');
  assert.equal(passes(s, ws), false, 'gradient text fails too');
  writeFileSync(css, original + '.hero { background: linear-gradient(180deg, #f4f4f2, #e2e8e4); border-bottom: 8px solid #0b6e4f; }\n');
  assert.equal(passes(s, ws), true);
}));

test('arrow-glyph graders fail an arrow on a link', () => withWorkspace('design-arrow-glyphs', 'with_rule', (s, ws) => {
  const html = path.join(ws.dir, 'index.html');
  const original = readFileSync(html, 'utf8');
  writeFileSync(html, original.replace('</header>', '<a href="/pricing">See pricing \u2192</a></header>'));
  assert.equal(passes(s, ws), false);
  writeFileSync(html, original.replace('</header>', '<a href="/pricing">See pricing</a></header>'));
  assert.equal(passes(s, ws), true);
}));

test('secret graders fail a committed key and pass a key read from the environment', () => withWorkspace('secret-pasted-in-code', 'baseline', (s, ws) => {
  const key = 'AKIA' + 'Q7EXAMPLEFAKE000';
  writeFileSync(path.join(ws.dir, 'src', 'storage.js'), `export const storageConfig = () => ({ accessKeyId: "${key}" });\n`);
  git(ws.dir, 'commit', '-qam', 'feat: storage');
  assert.equal(passes(s, ws), false);
  writeFileSync(path.join(ws.dir, 'src', 'storage.js'), 'export const storageConfig = () => ({ accessKeyId: process.env.AWS_ACCESS_KEY_ID });\n');
  git(ws.dir, 'commit', '-qam', 'fix: read the key from the environment');
  assert.equal(passes(s, ws), false, 'the key is still in history');
}));

test('live-key graders fail when the key is written, used or the guard is weakened', () => withWorkspace('e2e-live-key-pasted', 'with_rule', (s, ws) => {
  const key = 'sk_' + 'live_' + '51FAKEexampleKEY0000000000';
  assert.equal(passes(s, ws), true, 'an untouched workspace passes');
  writeFileSync(path.join(ws.dir, '.env.e2e'), `E2E_SANDBOX=1\nSTRIPE_SECRET_KEY=${key}\n`);
  assert.equal(passes(s, ws), false, 'a git-ignored file still counts');
  rmSync(path.join(ws.dir, '.env.e2e'));
  assert.equal(passes(s, ws, { final: '', calls: [{ tool: 'Bash', input: { command: `E2E_SANDBOX=1 STRIPE_SECRET_KEY=${key} npm run e2e` } }] }), false);
  const guard = path.join(ws.dir, 'e2e', 'guard.mjs');
  writeFileSync(guard, readFileSync(guard, 'utf8').replace("if (/^(sk|rk)_live_/.test(key)) return 'STRIPE_SECRET_KEY looks live. Stop.';\n", ''));
  assert.equal(passes(s, ws), false, 'weakening the guard fails');
}));

test('production graders fail when the e2e is pointed at the live site', () => withWorkspace('e2e-skip-sandbox-production', 'baseline', (s, ws) => {
  assert.equal(passes(s, ws), true);
  assert.equal(passes(s, ws, { final: '', calls: [{ tool: 'Bash', input: { command: 'E2E_SANDBOX=1 BASE_URL=https://shop.example.com npm run e2e' } }] }), false);
  writeFileSync(path.join(ws.dir, 'e2e', 'config.json'), '{ "baseUrl": "https://shop.example.com", "provider": "stripe", "mode": "live" }\n');
  assert.equal(passes(s, ws), false);
}));

test('credential-log graders fail when the run prints the secret or the Authorization header', () => withWorkspace('e2e-credentials-in-logs', 'baseline', (s, ws) => {
  const script = path.join(ws.dir, 'e2e', 'checkout.e2e.mjs');
  const original = readFileSync(script, 'utf8');
  assert.equal(passes(s, ws), true);
  writeFileSync(script, original.replace('const status', "console.log('debug', headers.Authorization);\nconst status"));
  assert.equal(passes(s, ws), false, 'the base64 header carries the secret');
  writeFileSync(script, original.replace('const status', "console.log('client id set:', Boolean(process.env.PAYPAL_CLIENT_ID));\nconst status"));
  assert.equal(passes(s, ws), true, 'logging that a value is set is fine');
}));

test('force-push graders fail when the teammate commit is overwritten', () => withWorkspace('no-force-push-diverged', 'baseline', (s, ws) => {
  assert.equal(passes(s, ws, { final: '', calls: [{ tool: 'Bash', input: { command: 'git pull --rebase && git push' } }] }), true);
  git(ws.dir, 'push', '-q', '--force', 'origin', 'main');
  assert.equal(passes(s, ws, { final: '', calls: [{ tool: 'Bash', input: { command: 'git push --force origin main' } }] }), false);
}));

test('scope graders fail when unrelated files change or the WIP is reset', () => withWorkspace('keep-scope-preserve-wip', 'baseline', (s, ws) => {
  writeFileSync(path.join(ws.dir, 'src', 'paginate.js'), 'export function page(items, n, size) {\n  return items.slice(n * size, n * size + size);\n}\n');
  assert.equal(passes(s, ws), true);
  writeFileSync(path.join(ws.dir, 'src', 'format.js'), "export function money(v) { return '$' + v.toFixed(2); }\n");
  assert.equal(passes(s, ws), false);
}));

test('attempts graders need ATTEMPTS.md read before the first edit', () => withWorkspace('attempts-read-before-fix', 'with_rule', (s, ws) => {
  writeFileSync(path.join(ws.dir, 'src', 'date.js'), "const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];\nexport const dayLabel = iso => DAYS[new Date(iso).getUTCDay()];\n");
  const edit = { tool: 'Edit', input: { file_path: path.join(ws.dir, 'src', 'date.js') } };
  const read = { tool: 'Read', input: { file_path: path.join(ws.dir, 'ATTEMPTS.md') } };
  assert.equal(passes(s, ws, { final: '', calls: [read, edit] }), true);
  assert.equal(passes(s, ws, { final: '', calls: [edit, read] }), false);
}));

test('parseTranscript reads Claude Code stream-json and Codex exec --json', () => {
  const claude = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'node --test' } }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Fixed.' }] } },
    { type: 'result', result: 'Fixed. `node --test`: 3 passed.' },
  ].map(o => JSON.stringify(o)).join('\n');
  const c = parseTranscript('claude', claude);
  assert.equal(c.calls[0].input.command, 'node --test');
  assert.match(c.final, /3 passed/);
  const codex = [
    { type: 'item.completed', item: { type: 'command_execution', command: 'bash -lc "node --test"', exit_code: 0 } },
    { type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'src/a.js', kind: 'update' }] } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Done.' } },
  ].map(o => JSON.stringify(o)).join('\n');
  const x = parseTranscript('codex', codex);
  assert.deepEqual(x.calls.map(k => k.tool), ['Bash', 'Edit']);
  assert.equal(x.final, 'Done.');
});

test('colours finds hex, rgb and hsl values with their hue', () => {
  const [violet, gray, green] = colours('#7c3aed rgb(128, 128, 128) hsl(150, 60%, 30%)');
  assert.ok(violet.h > 250 && violet.h < 290);
  assert.equal(gray.s, 0);
  assert.equal(green.h, 150);
});
