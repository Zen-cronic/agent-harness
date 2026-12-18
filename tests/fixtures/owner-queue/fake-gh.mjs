#!/usr/bin/env node
// A fake `gh` for the owner-queue tests. Point OWNER_QUEUE_GH at this file.
//
// It reads FAKE_GH_DATA, a JSON file shaped like
//   { "prs":  [ { "repo": "example-org/app", "number": 12, "title": "...", "url": "...", "isDraft": false,
//                 "state": "OPEN", "mergedAt": null, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN",
//                 "updatedAt": "...", "createdAt": "...", "author": { "login": "dev-example" },
//                 "headRefName": "...", "headRefOid": "...", "statusCheckRollup": [ ... ] } ] }
// and answers this subset of gh, the way gh itself does:
//   gh auth status | gh --version
//   gh pr list   --repo O/R [--author A] [--state open|closed|merged|all] [--limit N] [--json f1,f2]
//   gh pr view   <N|url> [--repo O/R] [--json f1,f2]
// With --json the answer has only the named fields, as gh does. Without --json it prints a short table.
// Anything else exits 2 with "fake gh: unsupported", so a call outside this subset shows up in the test output.
//
// FAKE_GH_FAIL=1          every call fails like an API error (exit 1).
// FAKE_GH_SLEEP=<seconds> every call waits that long before it answers.
// FAKE_GH_LOG=<file>      each call's arguments are appended as one JSON line.
// FAKE_GH_MANY=<n>        pr list answers n green pull requests, idle since 2026-01-01, for any repo (up to --limit).
import { appendFileSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);

function out(text) {
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
}
function die(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function flag(name, short) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name || (short && args[i] === short)) return args[i + 1];
    if (args[i].startsWith(`${name}=`)) return args[i].slice(name.length + 1);
  }
  return undefined;
}

// Positional arguments after the subcommand words, skipping flags and their values.
const VALUE_FLAGS = new Set(['--repo', '-R', '--author', '--state', '-s', '--limit', '-L', '--json', '--jq', '-q']);
function positionals(from) {
  const res = [];
  for (let i = from; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('-')) {
      if (VALUE_FLAGS.has(a)) i++;
      continue;
    }
    res.push(a);
  }
  return res;
}

function pick(obj, fieldsArg) {
  if (!fieldsArg) return obj;
  const res = {};
  for (const f of fieldsArg.split(',').map(s => s.trim()).filter(Boolean)) {
    if (f in obj) res[f] = obj[f];
  }
  return res;
}

function load() {
  const file = process.env.FAKE_GH_DATA;
  if (!file) die('fake gh: FAKE_GH_DATA is not set');
  return JSON.parse(readFileSync(file, 'utf8'));
}

// "12", "#12" or "https://github.com/O/R/pull/12" -> { repo, number }
function prRef(token, repoFlag) {
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(token || '');
  if (m) return { repo: m[1], number: Number(m[2]) };
  const n = Number(String(token || '').replace(/^#/, ''));
  if (!Number.isInteger(n) || n <= 0) die(`fake gh: cannot read a pull request number from "${token}"`, 2);
  if (!repoFlag) die('fake gh: pass --repo with a pull request number (no git remote here)', 2);
  return { repo: repoFlag, number: n };
}

const PR_FIELDS = new Set(['repo']);
const prOut = p => Object.fromEntries(Object.entries(p).filter(([k]) => !PR_FIELDS.has(k)));

async function main() {
  if (process.env.FAKE_GH_LOG) appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify(args)}\n`);
  const sleep = Number(process.env.FAKE_GH_SLEEP || 0);
  if (sleep > 0) await new Promise(r => setTimeout(r, sleep * 1000));
  if (process.env.FAKE_GH_FAIL === '1') die('HTTP 502: Bad Gateway (https://api.github.com/graphql)');

  const [a, b] = args;
  if (a === '--version') return out('gh version 2.99.0 (fake)');
  if (a === 'auth' && b === 'status') return out('github.com\n  Logged in to github.com account dev-example (fake)');

  const data = load();
  const json = flag('--json');
  const jq = flag('--jq', '-q');

  if (jq) die(`fake gh: --jq is not supported here, parse the JSON instead (args: ${args.join(' ')})`, 2);

  if (a === 'pr' && b === 'list') {
    const repo = flag('--repo', '-R');
    if (!repo) die('fake gh: pr list needs --repo', 2);
    const author = flag('--author');
    const state = (flag('--state', '-s') || 'open').toLowerCase();
    const limit = Number(flag('--limit', '-L') || 30);
    if (process.env.FAKE_GH_MANY) {
      const n = Math.min(Number(process.env.FAKE_GH_MANY), limit);
      const rows = Array.from({ length: n }, (_, k) => ({
        number: k + 1, title: `Change ${k + 1}`, url: `https://github.com/${repo}/pull/${k + 1}`, isDraft: false,
        mergeable: 'MERGEABLE', updatedAt: '2026-01-01T00:00:00Z',
        statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      }));
      return out(JSON.stringify(rows.map(p => pick(p, json))));
    }
    const want = { open: ['OPEN'], closed: ['CLOSED', 'MERGED'], merged: ['MERGED'], all: ['OPEN', 'CLOSED', 'MERGED'] }[state];
    if (!want) die(`fake gh: invalid state "${state}"`, 2);
    const rows = (data.prs || [])
      .filter(p => p.repo === repo && want.includes(p.state || 'OPEN') && (!author || p.author?.login === author))
      .sort((x, y) => Date.parse(y.createdAt || 0) - Date.parse(x.createdAt || 0))
      .slice(0, limit);
    if (json !== undefined) return out(JSON.stringify(rows.map(p => pick(prOut(p), json))));
    return out(rows.map(p => `${p.number}\t${p.title}\t${p.headRefName || ''}\t${p.state || 'OPEN'}`).join('\n'));
  }

  if (a === 'pr' && b === 'view') {
    const ref = prRef(positionals(2)[0], flag('--repo', '-R'));
    const p = (data.prs || []).find(x => x.repo === ref.repo && x.number === ref.number);
    if (!p) die(`GraphQL: Could not resolve to a PullRequest with the number of ${ref.number}. (repository.pullRequest)`);
    if (json !== undefined) return out(JSON.stringify(pick(prOut(p), json)));
    return out(`${p.title} ${p.repo}#${p.number}\n${p.state || 'OPEN'}\n${p.url}`);
  }

  die(`fake gh: unsupported command: gh ${args.join(' ')}`, 2);
}

main().catch(err => die(`fake gh: ${err.message}`, 2));
