#!/usr/bin/env node
// PreToolUse hook for Bash: blocks a production deploy or a git commit when the repo's design lint fails.
// Declared in the designer skill's and the designer agent's frontmatter, so it travels with them.
//
// Reads the hook input (JSON) from stdin. Acts only when the command deploys (`vercel --prod`, `vercel deploy`)
// or commits (`git commit`), and only in a repo that opted in with a .design-lint.json at its root.
// Exit 0 lets the command run. Exit 2 blocks it, and stderr tells Claude why.
//
// The same gate runs the video profile for a video skill (its scripts/video-gate.mjs): there it
// blocks a final render (`remotion render`, `npm run render`) or a git commit in a folder with a
// .video-lint.json while the video lint fails.

import { access } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { lintRepo, formatReport, PROFILES } from './design-lint.mjs';

const read = async () => {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
};

const unquote = s => s.replace(/^(['"])(.*)\1$/, '$2');
const expand = p => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

// Where the command runs: a leading `cd <dir>`, `git -C <dir>`, `vercel --cwd <dir>`, or the session's cwd.
// The video profile also reads `npm --prefix <dir>` and `pnpm --dir <dir>`, for a render script run from outside.
function targetDir(command, cwd, profile = 'design') {
  const pick = re => command.match(re)?.[1];
  const dir = pick(/(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/) || pick(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/) || pick(/\bvercel\b[^|;&]*--cwd[= ]("[^"]+"|'[^']+'|\S+)/) ||
    (profile === 'video' ? pick(/\b(?:npm|pnpm)\b[^|;&]*--(?:prefix|dir)[= ]("[^"]+"|'[^']+'|\S+)/) : undefined);
  return dir ? path.resolve(cwd, expand(unquote(dir))) : cwd;
}

async function findConfigRoot(dir, configName) {
  for (let d = dir; ; d = path.dirname(d)) {
    try {
      await access(path.join(d, configName));
      return d;
    } catch {
      if (path.dirname(d) === d) return null;
    }
  }
}

const isCommit = command => /\bgit\b(\s+-C\s+\S+)?\s+commit\b/.test(command);

// What each profile guards, and how its block message reads
const GUARDS = {
  design: {
    action: command => /\bvercel\b[^|;&\n]*(--prod\b|\s(deploy)\b)/.test(command) ? 'deploy' : isCommit(command) ? 'commit' : null,
    lint: 'Design lint',
    exception: 'the user or the brief named it as an exception',
  },
  video: {
    // A final render: `remotion render` (also through npx, pnpm, yarn or bunx) or a `render` package script.
    // `remotion still` and `remotion studio` stay open, so stills and previews are never blocked.
    action: command => /\bremotion\s+render\b|\b(?:npm|pnpm|yarn|bun)\b[^|;&\n]*?\s(?:run\s+)?render(?::[\w-]+)?(?=\s|$|[;&|])/.test(command) ? 'render' : isCommit(command) ? 'commit' : null,
    lint: 'Video lint',
    exception: 'the user or the brief named it as an exception',
  },
};

// Decide one hook call. Returns { code, message }: code 0 lets the command run, code 2 blocks it.
export async function gate(input, profile = 'design') {
  const guard = GUARDS[profile];
  const configName = PROFILES[profile].config;
  const command = String(input.tool_input?.command || '');
  const action = guard.action(command);
  if (!action) return { code: 0 };
  const root = await findConfigRoot(targetDir(command, input.cwd || process.cwd(), profile), configName);
  if (!root) return { code: 0 }; // this repo hasn't opted in to the lint
  const report = await lintRepo(root, { profile });
  if (!report?.blocking.length) return { code: 0 };
  return {
    code: 2,
    message:
      `${guard.lint} blocked this ${action}: ${report.blocking.length} hard-rule hit(s) in ${root}.\n` +
      `Fix each one, or add an allow entry with a reason to ${path.join(root, configName)} if ${guard.exception}. Then try again.\n\n` +
      formatReport(report, { limit: 40 }) + '\n',
  };
}

// Read the hook input from stdin, decide, and exit. Shared with a video skill's video-gate.mjs.
export async function runHook(profile = 'design') {
  const tool = profile === 'video' ? 'video-gate' : 'design-gate';
  try {
    const { code, message } = await gate(JSON.parse((await read()) || '{}'), profile);
    if (message) process.stderr.write(message);
    process.exit(code);
  } catch (err) {
    // A broken gate must not block unrelated work; say so and let the command run
    process.stderr.write(`${tool}: skipped (${err.message})\n`);
    process.exit(0);
  }
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) await runHook('design');
