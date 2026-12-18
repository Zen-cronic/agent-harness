#!/usr/bin/env node
// Held questions: work an agent holds on a question to the owner, with the condition that unblocks it.
// The logic lives in hooks/owner-queue.mjs; this is its command line.
//
//   node scripts/held.mjs add --link <url> --question <text> [--unblock <condition>] [--project <name>]
//   node scripts/held.mjs list [--json] [--project <name>]
//   node scripts/held.mjs check [--json] [--project <name>]
//   node scripts/held.mjs resolve <id> [--project <name>]
//
// Conditions: manual (the default), pr-merged:<owner/repo>#<n>, checks-green:<owner/repo>#<n>.
// The file is JSON lines at owner_queue.held_file, else held.jsonl in the project's state folder. Every command
// only appends: add writes the item, check and resolve write a patch line for it. Lines are folded by id, so two
// writers, or two machines appending to one synced file, lose nothing. A line that cannot be read stays in the
// file; list counts such lines on stderr. check marks items whose condition is now true as cleared and prints
// them; a gh error leaves the item held, is reported on stderr, and still exits 0. Items the time budget left
// unchecked are reported too (one stderr line each, not_checked in --json), and so are items whose condition
// this version cannot check, such as an older workflow-success one (unsupported in --json): they stay held
// until resolved by hand.

import process from 'node:process';
import {
  CLI_BUDGET_MS, addHeld, budgetMs, checkHeld, duration, listHeld, loadContext, makeGh, nowMs, resolveHeld, skippedLines, startedAt,
} from '../hooks/owner-queue.mjs';

const USAGE = 'usage: held.mjs add --link <url> --question <text> [--unblock <condition>] | list [--json] | check [--json] | resolve <id>   (each takes --project <name>)';

function parseArgs(argv) {
  const opts = { _: [] };
  const value = ['--link', '--question', '--unblock', '--project'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq > 0 && value.includes(a.slice(0, eq))) opts[a.slice(2, eq)] = a.slice(eq + 1);
    else if (value.includes(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else if (a === '--json') opts.json = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else opts._.push(a);
  }
  return opts;
}

const fail = (message, code = 1) => {
  process.stderr.write(`held: ${message}\n`);
  process.exit(code);
};

function line(i, now) {
  if (i.status === 'cleared') return `- ${i.id} ${i.question} ${i.link} (blocker cleared: ${i.unblock}, ${duration(now - (Date.parse(i.cleared_at) || now))} ago)`;
  return `- ${i.id} ${i.question} ${i.link} (waiting for ${i.unblock}, held ${duration(now - (Date.parse(i.added_at) || now))})`;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(`${err.message}\n${USAGE}`, 2);
  }
  const cmd = opts._[0];
  if (opts.help) { process.stdout.write(`${USAGE}\n`); return; }
  if (!['add', 'list', 'check', 'resolve'].includes(cmd)) fail(USAGE, 2);
  let ctx;
  try {
    ctx = loadContext({ cwd: process.cwd(), projectName: opts.project });
  } catch (err) {
    fail(err.message, 2);
  }
  if (!ctx) fail('not in a git repository: pass --project <name>', 2);
  const now = nowMs();

  if (cmd === 'add') {
    try {
      process.stdout.write(`${addHeld(ctx, { link: opts.link, question: opts.question, unblock: opts.unblock ?? 'manual' }, now)}\n`);
    } catch (err) {
      fail(err.message);
    }
    return;
  }
  if (cmd === 'resolve') {
    const id = opts._[1];
    if (!id) fail('resolve needs an id (see held.mjs list)', 2);
    try {
      resolveHeld(ctx, id, now);
    } catch (err) {
      fail(err.message);
    }
    process.stdout.write(`resolved ${id}\n`);
    return;
  }
  if (cmd === 'list') {
    const items = listHeld(ctx);
    const skipped = skippedLines(ctx);
    if (skipped) process.stderr.write(`held: skipped ${skipped} line(s) in ${ctx.heldFile} that are not valid items; they stay in the file\n`);
    if (opts.json) process.stdout.write(JSON.stringify({ items }, null, 2) + '\n');
    else process.stdout.write(items.length ? items.map(i => line(i, now)).join('\n') + '\n' : 'Nothing held.\n');
    return;
  }
  const deadline = startedAt() + budgetMs(CLI_BUDGET_MS); // the budget counts from the process start
  const res = await checkHeld(ctx, makeGh(deadline), now);
  for (const e of res.errors) process.stderr.write(`held: ${e.id} stays held, check failed: ${e.error}\n`);
  for (const e of res.notChecked) process.stderr.write(`held: ${e.id} stays held, ${e.error}; run check again\n`);
  for (const e of res.unsupported) process.stderr.write(`held: ${e.id} stays held, condition ${e.unblock} is not supported; resolve it by hand\n`);
  if (opts.json) {
    const out = { cleared: res.cleared, errors: res.errors, not_checked: res.notChecked, unsupported: res.unsupported };
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  }
  else for (const i of res.cleared) process.stdout.write(`cleared ${line(i, now).slice(2)}\n`);
}

await main();
