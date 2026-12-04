#!/usr/bin/env node
// PreToolUse hook on shell commands and file edits. Works as a Claude Code hook and as a Codex hook (same
// stdin JSON; exit code 2 blocks with the reason on stderr).
//
// It does three things:
//   1. Ship gate: blocks `git commit` and `git push` while the project's test command fails or the secret
//      scan finds something. Only in a project that opted in with a settings file (below).
//   2. Config protection: denies edits and shell commands that weaken lint, type-check, test or CI config,
//      or change a file that enforces the checks. See hooks/guards.mjs.
//   3. Destructive-command guard: asks the human before force-pushes, hard resets, forced cleans, forced
//      branch deletes, recursive deletes outside temp folders and dropped tables. See hooks/guards.mjs.
//      Codex does not support "ask" from a hook yet, so there the command is denied with the same reason.
//
// The project's settings file is ~/.config/agent-harness/<project>.json, where <project> is the
// repository name of the main checkout:
//   { "commands": { "test": "npm test", "test_timeout_seconds": 600,
//                   "secret_scan": "gitleaks git --staged --redact --no-banner" },
//     "guards": { "allow": [ { "guard": "destructive", "command": "^git reset --hard$", "reason": "..." } ] } }
// A repo-local .agent-harness.json with the same shape is read when the private file is missing.
// AGENT_HARNESS_CONFIG_DIR overrides the settings folder (used by the tests).
//
// Without settings the ship gate allows every commit and push; the two guards still run with no allow list.
// With settings:
//   - commands.test runs in the repo root; a non-zero exit blocks.
//   - commands.secret_scan runs if set; a non-zero exit blocks. Without it, a built-in scan of the staged
//     diff (commit) or the unpushed commits (push) looks for private keys and common token shapes.
// Set AGENT_HARNESS_SHIP_GATE=off in the agent's environment to skip the hook (the human decides; agents
// must not set it).

import path from 'node:path';
import process from 'node:process';
import {
  builtinSecretScan, expand, isMain, loadSettings, projectOf, readStdin, recordCheck, runShell, tail, unquote, withoutQuotes,
} from './lib.mjs';
import { configGuardEdit, configGuardShell, destructiveGuard } from './guards.mjs';

export { builtinSecretScan, loadSettings, projectOf } from './lib.mjs';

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

// The ship gate proper: tests and secret scan before a commit or push
function shipGate(action, project, loaded) {
  const commands = loaded.settings.commands || {};
  const problems = [];
  if (commands.secret_scan) {
    const scan = runShell(commands.secret_scan, project.top, 300);
    recordCheck(project, 'secret_scan', { ...scan, command: commands.secret_scan });
    if (!scan.ok) problems.push(`Secret scan failed (\`${commands.secret_scan}\`):\n${tail(scan.output, 20)}`);
  } else {
    const hits = builtinSecretScan(action, project.top);
    if (hits.length) problems.push(`Built-in secret scan found likely secrets (values not shown):\n${hits.map(h => `  ${h}`).join('\n')}`);
  }
  if (commands.test) {
    const test = runShell(commands.test, project.top, Number(commands.test_timeout_seconds) || 600);
    recordCheck(project, 'tests', { ...test, command: commands.test });
    if (!test.ok) problems.push(`${test.timedOut ? 'The test command hung' : 'Tests failed'} (\`${commands.test}\`):\n${tail(test.output)}`);
  }
  if (!problems.length) return null;
  return `ship-gate blocked this ${action} in ${project.name}.\n\n${problems.join('\n\n')}\n\n` +
    `Fix the failure and try again. Each fix attempt counts toward the retry cap of 3 in AGENTS.md; ` +
    `log it in ATTEMPTS.md. Settings: ${loaded.file}\n`;
}

const isCodex = (input, opts) => opts.host === 'codex' || (opts.host !== 'claude' && input.turn_id !== undefined);

// Decide one hook call. Returns { code, message, stdout }: code 0 lets it run (stdout may carry an "ask"
// decision for Claude Code), code 2 blocks it with message as the reason.
export function gate(input, opts = {}) {
  if (process.env.AGENT_HARNESS_SHIP_GATE === 'off') return { code: 0 };
  const cwd = input.cwd || process.cwd();
  const t = input.tool_input || {};
  // A command can arrive as an argument list; ["bash", "-lc", "<script>"] carries the real command last
  const list = Array.isArray(t.command) ? t.command.map(String) : null;
  const raw = list ? (list.length >= 3 && /sh$/.test(path.basename(list[0])) && /^-\w*c$/.test(list[1]) ? list.slice(2).join(' ') : list.join(' ')) : String(t.command || '');
  const isEdit = !raw || input.tool_name === 'apply_patch' || raw.includes('*** Begin Patch');

  if (isEdit) {
    const file = t.file_path || t.edits?.[0]?.file_path;
    const project = projectOf(file ? path.resolve(cwd, file) : cwd);
    const loaded = project ? loadSettings(project) : null;
    const verdict = configGuardEdit(input, project, loaded?.settings);
    return verdict ? { code: 2, message: verdict.deny + '\n' } : { code: 0 };
  }

  const dir = targetDir(raw, cwd);
  const project = projectOf(dir) || projectOf(cwd);
  const loaded = project ? loadSettings(project) : null;
  const settings = loaded?.settings;

  const config = configGuardShell(raw, cwd, project, settings);
  if (config) return { code: 2, message: config.deny + '\n' };

  const action = actionOf(raw);
  if (action && project && loaded) {
    const blocked = shipGate(action, project, loaded);
    if (blocked) return { code: 2, message: blocked };
  }

  const destructive = destructiveGuard(raw, cwd, project, settings, input);
  if (destructive?.deny) return { code: 2, message: destructive.deny + '\n' };
  if (destructive?.ask) {
    if (isCodex(input, opts)) {
      return { code: 2, message: `${destructive.ask} This host cannot ask the human from a hook, so it is blocked. Ask the human to run it, or to add an allow entry with a reason under "guards.allow".\n` };
    }
    return {
      code: 0,
      stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: destructive.ask } }) + '\n',
    };
  }
  return { code: 0 };
}

function hostArg() {
  const i = process.argv.findIndex(a => a === '--host' || a.startsWith('--host='));
  if (i < 0) return undefined;
  return process.argv[i].includes('=') ? process.argv[i].split('=')[1] : process.argv[i + 1];
}

export async function runHook() {
  try {
    const { code, message, stdout } = gate(JSON.parse((await readStdin()) || '{}'), { host: hostArg() });
    // exitCode rather than exit(): pipes are asynchronous on macOS, and exit() can cut the output short
    if (stdout) process.stdout.write(stdout);
    if (message) process.stderr.write(message);
    process.exitCode = code;
  } catch (err) {
    // A broken gate must not block unrelated work; say so and let the command run
    process.stderr.write(`ship-gate: skipped (${err.message})\n`);
    process.exitCode = 0;
  }
}

if (isMain(import.meta.url)) await runHook();
