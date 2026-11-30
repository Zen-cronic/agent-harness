#!/usr/bin/env node
// PreToolUse hook on Bash: blocks `git commit` and `git push` while the project's test command fails
// or the secret scan finds something. Works as a Claude Code hook and as a Codex hook (same stdin JSON,
// exit code 2 blocks, stderr explains).
//
// The project opts in through its settings file, ~/.config/agent-harness/<project>.json, where
// <project> is the repository name of the main checkout:
//   { "commands": { "test": "npm test", "test_timeout_seconds": 600,
//                   "secret_scan": "gitleaks git --staged --redact --no-banner" } }
// A repo-local .agent-harness.json with the same shape is read when the private file is missing.
// AGENT_HARNESS_CONFIG_DIR overrides the settings folder (used by the tests).
//
// Without settings the gate allows everything. With settings:
//   - commands.test runs in the repo root; a non-zero exit blocks.
//   - commands.secret_scan runs if set; a non-zero exit blocks. Without it, a built-in scan of the staged
//     diff (commit) or the unpushed commits (push) looks for private keys and common token shapes.
// Set AGENT_HARNESS_SHIP_GATE=off for one command to skip it (the human decides; agents must not set it).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SECRET_PATTERNS = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['API key', /\b(?:sk|rk)-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}/],
  ['Stripe secret key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
];

const unquote = s => s.replace(/^(['"])(.*)\1$/, '$2');
const expand = p => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

// Strip quoted strings so `echo "git commit"` or a commit message mentioning `git push` does not match
function withoutQuotes(command) {
  return command.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

export function actionOf(command) {
  const c = withoutQuotes(command);
  const git = String.raw`(?:^|[;&|(]\s*|\s)git(?:\s+-C\s+\S+|\s+-c\s+\S+|\s+--no-pager)*\s+`;
  if (new RegExp(git + 'commit\\b').test(c)) return 'commit';
  if (new RegExp(git + 'push\\b').test(c)) return 'push';
  return null;
}

export function targetDir(command, cwd) {
  const c = withoutQuotes(command);
  const pick = re => command.match(re)?.[1];
  let dir;
  if (/(?:^|&&|;)\s*cd\s+/.test(c)) dir = pick(/(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/);
  dir = dir || pick(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/);
  return dir ? path.resolve(cwd, expand(unquote(dir))) : cwd;
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

export function projectOf(dir) {
  const top = git(['rev-parse', '--show-toplevel'], dir);
  if (!top) return null;
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], dir);
  const name = common.endsWith('/.git') ? path.basename(path.dirname(common)) : path.basename(top);
  return { top, name };
}

export function loadSettings(project) {
  const folder = process.env.AGENT_HARNESS_CONFIG_DIR || path.join(os.homedir(), '.config', 'agent-harness');
  for (const file of [path.join(folder, `${project.name}.json`), path.join(project.top, '.agent-harness.json')]) {
    if (existsSync(file)) {
      try {
        return { file, settings: JSON.parse(readFileSync(file, 'utf8')) };
      } catch (err) {
        throw new Error(`cannot parse ${file}: ${err.message}`);
      }
    }
  }
  return null;
}

function runShell(command, cwd, timeoutSeconds) {
  const r = spawnSync(process.env.SHELL || '/bin/sh', ['-c', command], {
    cwd, encoding: 'utf8', timeout: timeoutSeconds * 1000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: process.env.CI || '1' },
  });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.error?.code === 'ETIMEDOUT') return { ok: false, output: `${output}\n(timed out after ${timeoutSeconds}s)` };
  return { ok: r.status === 0, output };
}

const tail = (text, lines = 30) => text.trimEnd().split('\n').slice(-lines).join('\n');

// Built-in scan: added lines in the staged diff (commit) or in unpushed commits (push)
export function builtinSecretScan(action, cwd) {
  let diff;
  if (action === 'commit') {
    diff = git(['diff', '--cached', '--unified=0', '--no-color'], cwd);
  } else {
    const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cwd);
    diff = upstream
      ? git(['log', '-p', '--unified=0', '--no-color', `${upstream}..HEAD`], cwd)
      : git(['log', '-p', '--unified=0', '--no-color', 'HEAD', '--not', '--remotes'], cwd);
  }
  const hits = [];
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.replace(/^\+\+\+ (b\/)?/, '');
    else if (line.startsWith('+') && !line.startsWith('+++')) {
      for (const [label, re] of SECRET_PATTERNS) if (re.test(line)) hits.push(`${file}: ${label}`);
    }
  }
  return [...new Set(hits)];
}

export function gate(input) {
  if (process.env.AGENT_HARNESS_SHIP_GATE === 'off') return { code: 0 };
  const command = String(input.tool_input?.command || '');
  const action = actionOf(command);
  if (!action) return { code: 0 };
  const dir = targetDir(command, input.cwd || process.cwd());
  const project = projectOf(dir);
  if (!project) return { code: 0 };
  const loaded = loadSettings(project);
  if (!loaded) return { code: 0 }; // this project has not opted in
  const commands = loaded.settings.commands || {};
  const problems = [];

  if (commands.secret_scan) {
    const scan = runShell(commands.secret_scan, project.top, 300);
    if (!scan.ok) problems.push(`Secret scan failed (\`${commands.secret_scan}\`):\n${tail(scan.output, 20)}`);
  } else {
    const hits = builtinSecretScan(action, project.top);
    if (hits.length) problems.push(`Built-in secret scan found likely secrets (values not shown):\n${hits.map(h => `  ${h}`).join('\n')}`);
  }

  if (commands.test) {
    const test = runShell(commands.test, project.top, Number(commands.test_timeout_seconds) || 600);
    if (!test.ok) problems.push(`Tests failed (\`${commands.test}\`):\n${tail(test.output)}`);
  }

  if (!problems.length) return { code: 0 };
  return {
    code: 2,
    message:
      `ship-gate blocked this ${action} in ${project.name}.\n\n${problems.join('\n\n')}\n\n` +
      `Fix the failure and try again. Each fix attempt counts toward the retry cap of 3 in AGENTS.md; ` +
      `log it in ATTEMPTS.md. Settings: ${loaded.file}\n`,
  };
}

async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

export async function runHook() {
  try {
    const { code, message } = gate(JSON.parse((await readStdin()) || '{}'));
    if (message) process.stderr.write(message);
    process.exit(code);
  } catch (err) {
    // A broken gate must not block unrelated work; say so and let the command run
    process.stderr.write(`ship-gate: skipped (${err.message})\n`);
    process.exit(0);
  }
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) await runHook();
