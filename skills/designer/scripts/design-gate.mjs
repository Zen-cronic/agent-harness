#!/usr/bin/env node
// PreToolUse hook for Bash: blocks a commit, a push or a production deploy while the repo's design lint fails.
// Declared in the designer skill's frontmatter, so it registers when the skill is invoked. It can also be
// registered in a project's .claude/settings.json or ~/.codex/hooks.json (see the repo README, "Hooks").
//
// Reads the hook input (JSON) from stdin. Acts only when the command commits (`git commit`), pushes
// (`git push`) or deploys to production (`vercel --prod`, `vercel deploy`, `netlify deploy --prod`,
// `fly deploy`, `wrangler deploy`, `firebase deploy`), and only in a repo that opted in with a
// .design-lint.json at its root. Exit 0 lets the command run. Exit 2 blocks it, and stderr says why.

import { access } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { lintRepo, formatReport, CONFIG_NAME } from './design-lint.mjs';

const read = async () => {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
};

const unquote = s => s.replace(/^(['"])(.*)\1$/, '$2');
const expand = p => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

// Where the command runs: a leading `cd <dir>`, `git -C <dir>`, `--cwd <dir>`, or the session's cwd.
export function targetDir(command, cwd) {
  const pick = re => command.match(re)?.[1];
  const dir = pick(/(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/) || pick(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/) ||
    pick(/\b(?:vercel|netlify|wrangler|firebase|fly)\b[^|;&]*--cwd[= ]("[^"]+"|'[^']+'|\S+)/);
  return dir ? path.resolve(cwd, expand(unquote(dir))) : cwd;
}

async function findConfigRoot(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    try {
      await access(path.join(d, CONFIG_NAME));
      return d;
    } catch {
      if (path.dirname(d) === d) return null;
    }
  }
}

// Which guarded action a command performs, or null
export function actionOf(command) {
  if (/\bgit\b(\s+-C\s+\S+)?(\s+-c\s+\S+)*\s+commit\b/.test(command)) return 'commit';
  if (/\bgit\b(\s+-C\s+\S+)?(\s+-c\s+\S+)*\s+push\b/.test(command)) return 'push';
  if (/\bvercel\b[^|;&\n]*(--prod\b|\sdeploy\b)/.test(command)) return 'deploy';
  if (/\bnetlify\s+deploy\b[^|;&\n]*--prod\b/.test(command)) return 'deploy';
  if (/\b(?:fly|flyctl)\s+deploy\b|\bwrangler\s+(?:deploy|publish)\b|\bfirebase\s+deploy\b/.test(command)) return 'deploy';
  return null;
}

// Decide one hook call. Returns { code, message }: code 0 lets the command run, code 2 blocks it.
export async function gate(input) {
  const command = String(input.tool_input?.command || '');
  const action = actionOf(command);
  if (!action) return { code: 0 };
  const root = await findConfigRoot(targetDir(command, input.cwd || process.cwd()));
  if (!root) return { code: 0 }; // this repo has not opted in to the lint
  const report = await lintRepo(root);
  if (!report?.blocking.length) return { code: 0 };
  return {
    code: 2,
    message:
      `Design lint blocked this ${action}: ${report.blocking.length} hard-rule hit(s) in ${root}.\n` +
      `Fix each one, or add an allow entry with a reason to ${path.join(root, CONFIG_NAME)} if the user or the brief named it as an exception. Then try again.\n\n` +
      formatReport(report, { limit: 40 }) + '\n',
  };
}

export async function runHook() {
  try {
    const { code, message } = await gate(JSON.parse((await read()) || '{}'));
    if (message) process.stderr.write(message);
    process.exit(code);
  } catch (err) {
    // A broken gate must not block unrelated work; say so and let the command run
    process.stderr.write(`design-gate: skipped (${err.message})\n`);
    process.exit(0);
  }
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) await runHook();
