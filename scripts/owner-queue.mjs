#!/usr/bin/env node
// What waits on the owner: open pull requests sorted into waiting, blocked and in progress, and a morning
// digest for the owner's self-DM. The logic lives in hooks/owner-queue.mjs; this is its command line.
//
//   node scripts/owner-queue.mjs scan   [--project <name>] [--json]
//   node scripts/owner-queue.mjs digest [--project <name>]
//
// scan reads owner_queue.repos, idle_hours (default 4) and author (required) from the project's settings. It
// prints Markdown grouped by class, waiting first, or {generated_at, items} with --json. No owner_queue setting
// means no items. Without author nothing is scanned: one line says to set it (skipped in --json), exit code 0.
// Each repo stands alone: a repo whose gh call fails is listed in errors
// ([{repo, error}]) and joined into the error field (--json), or written as one stderr line after the Markdown
// of the other repos; the exit code stays 0.
// Each repo lists up to 1000 open pull requests; a repo with more makes the scan incomplete: --json adds
// incomplete: true and incomplete_reason, and Markdown ends with an "Incomplete:" line.
// digest prints Slack mrkdwn with bare URLs only: held questions whose blocker cleared, green idle pull
// requests, blocked ones and questions still held. A repo or held check that failed, or that the time budget
// left out, a scan skipped for want of author, lines of the held file that cannot be read (one line, with
// their count), and a held file it cannot read or append to (the pull requests still show) each add a
// "_Could not check: <what>_" line, which alone is enough to print the digest; the exit code stays 0. It prints
// nothing only when nothing waits and every check ran. When the digest cannot run at all (settings that do not
// parse, no project), it still prints the date and a "_Could not check: <what>_" line on stdout, with exit
// code 0. Posting it is left to whatever schedules it.
// --project names the settings file (<config dir>/<name>.json); without it, the git repo of this folder.

import process from 'node:process';
import {
  CLI_BUDGET_MS, budgetMs, digest, digestFailure, loadContext, makeGh, nowMs, scan, startedAt,
} from '../hooks/owner-queue.mjs';

const USAGE = 'usage: owner-queue.mjs scan [--project <name>] [--json] | digest [--project <name>]';

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--project') opts.project = argv[++i];
    else if (a.startsWith('--project=')) opts.project = a.slice('--project='.length);
    else if (a === '-h' || a === '--help') opts.help = true;
    else opts._.push(a);
  }
  return opts;
}

const LABELS = { waiting: 'Waiting on you', blocked: 'Blocked', in_progress: 'In progress' };

function markdown(res, ctx) {
  if (!ctx?.oq?.repos?.length) return `No owner_queue.repos in the settings${ctx?.name ? ` for ${ctx.name}` : ''}, so there is nothing to scan.\n`;
  if (!res.items.length) return 'No open pull requests by the author in the configured repos.\n';
  const out = [];
  for (const cls of ['waiting', 'blocked', 'in_progress']) {
    const rows = res.items.filter(i => i.class === cls);
    if (!rows.length) continue;
    out.push(`## ${LABELS[cls]} (${rows.length})`, '');
    for (const i of rows) out.push(`- ${i.repo}#${i.number} ${i.title}${i.draft ? ' [draft]' : ''} ${i.url} (${i.reason})`);
    out.push('');
  }
  if (res.incomplete) out.push(`Incomplete: ${res.incomplete_reason}`, '');
  return out.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cmd = opts._[0];
  if (opts.help || !['scan', 'digest'].includes(cmd)) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(opts.help ? 0 : 2);
  }
  // A setup failure: the digest prints it on stdout, so it never reads as an empty queue; scan --json reports
  // it in error; otherwise one stderr line. Exit code 0.
  const setupFailed = (what, error) => {
    if (cmd === 'digest') process.stdout.write(digestFailure(`${what} (${error})`));
    if (opts.json && cmd === 'scan') process.stdout.write(JSON.stringify({ generated_at: new Date(nowMs()).toISOString(), items: [], error }) + '\n');
    else process.stderr.write(`owner-queue: ${error}\n`);
    process.exit(0);
  };
  let ctx;
  try {
    ctx = loadContext({ cwd: process.cwd(), projectName: opts.project });
  } catch (err) {
    setupFailed('the settings', err.message);
  }
  if (!ctx) setupFailed('the project', 'not in a git repository: pass --project <name>');
  const deadline = startedAt() + budgetMs(CLI_BUDGET_MS); // the budget counts from the process start
  const gh = makeGh(deadline);

  if (cmd === 'digest') {
    let text;
    try {
      text = await digest(ctx, gh, nowMs());
    } catch (err) {
      setupFailed('the owner queue', err.message);
    }
    process.stdout.write(text);
    return;
  }
  const res = await scan(ctx, gh);
  if (opts.json) {
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    return;
  }
  if (res.skipped) {
    process.stdout.write(`${res.skipped}\n`);
    return;
  }
  if (!res.error || res.items.length) process.stdout.write(markdown(res, ctx));
  if (res.error) process.stderr.write(`owner-queue: could not list pull requests (${res.error})\n`);
}

await main();
