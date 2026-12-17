#!/usr/bin/env node
// A fake `gh` for the owner-queue tests. Point OWNER_QUEUE_GH at this file.
//
// It reads FAKE_GH_DATA, a JSON file shaped like
//   { "viewer": "dev-example",
//     "prs":  [ { "repo": "example-org/app", "number": 12, "title": "...", "url": "...", "isDraft": false,
//                 "state": "OPEN", "mergedAt": null, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN",
//                 "updatedAt": "...", "createdAt": "...", "author": { "login": "dev-example" },
//                 "headRefName": "...", "headRefOid": "...", "statusCheckRollup": [ ... ] } ],
//     "runs": [ { "repo": "example-org/app", "workflowFile": "release.yml", "workflowName": "Release",
//                 "headBranch": "main", "status": "completed", "conclusion": "success",
//                 "createdAt": "...", "updatedAt": "...", "databaseId": 1 } ] }
// and answers this subset of gh, the way gh itself does:
//   gh auth status | gh --version
//   gh api user [--jq .login | -q .login]
//   gh pr list   --repo O/R [--author A|@me] [--state open|closed|merged|all] [--limit N] [--json f1,f2]
//   gh pr view   <N|url> [--repo O/R] [--json f1,f2]
//   gh pr checks <N|url> [--repo O/R] [--json f1,f2]   (fields: name, state, bucket, workflow, link)
//   gh run list  --repo O/R [--branch B] [--workflow file-or-name] [--status S] [--limit N] [--json f1,f2]
// With --json the answer has only the named fields, as gh does. Without --json it prints a short table.
// Anything else exits 2 with "fake gh: unsupported", so a call outside this subset shows up in the test output.
//
// FAKE_GH_FAIL=1          every call fails like an API error (exit 1).
// FAKE_GH_SLEEP=<seconds> every call waits that long before it answers.
// FAKE_GH_LOG=<file>      each call's arguments are appended as one JSON line.
// FAKE_GH_CREATED=1       run list honours --created (">=T", ">T", "<=T", "<T" or "A..B", ends inclusive, "*" open),
//                         as gh does; without it --created is ignored, as in earlier versions of this fake.
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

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
const VALUE_FLAGS = new Set(['--repo', '-R', '--author', '--state', '--limit', '-L', '--json', '--jq', '-q',
  '--branch', '-b', '--workflow', '-w', '--status', '-s', '--template', '-t', '--search', '-S', '--base', '-B',
  '--head', '-H', '--label', '-l', '--assignee', '-a', '--method', '-X', '--field', '-f', '--raw-field', '-F', '--hostname']);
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

// Does an ISO time match a --created filter?
function createdMatches(at, spec) {
  const t = Date.parse(at);
  const range = /^(.+?)\.\.(.+)$/.exec(spec);
  if (range) return (range[1] === '*' || t >= Date.parse(range[1])) && (range[2] === '*' || t <= Date.parse(range[2]));
  const m = /^(>=|<=|>|<)(.+)$/.exec(spec);
  if (!m) die(`fake gh: --created "${spec}" is not supported, use >=, >, <=, < or a range`, 2);
  const v = Date.parse(m[2]);
  return { '>=': t >= v, '>': t > v, '<=': t <= v, '<': t < v }[m[1]];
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

function checkRows(p) {
  return (p.statusCheckRollup || []).map(c => {
    if (c.__typename === 'StatusContext') {
      const state = c.state;
      const bucket = state === 'SUCCESS' ? 'pass' : state === 'PENDING' || state === 'EXPECTED' ? 'pending' : 'fail';
      return { name: c.context, state, bucket, workflow: '', link: c.targetUrl || '' };
    }
    const done = c.status === 'COMPLETED';
    const state = done ? c.conclusion : c.status;
    let bucket = 'pending';
    if (done) {
      if (c.conclusion === 'SUCCESS' || c.conclusion === 'NEUTRAL') bucket = 'pass';
      else if (c.conclusion === 'SKIPPED') bucket = 'skipping';
      else if (c.conclusion === 'CANCELLED') bucket = 'cancel';
      else bucket = 'fail';
    }
    return { name: c.name, state, bucket, workflow: c.workflowName || '', link: c.detailsUrl || '' };
  });
}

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

  if (a === 'api' && (b === 'user' || b === '/user')) {
    const user = { login: data.viewer, id: 1001, type: 'User' };
    if (jq === '.login') return out(user.login);
    if (jq) die(`fake gh: --jq "${jq}" is not supported, parse the JSON instead`, 2);
    return out(JSON.stringify(user));
  }
  if (jq) die(`fake gh: --jq is not supported here, parse the JSON instead (args: ${args.join(' ')})`, 2);

  if (a === 'pr' && b === 'list') {
    const repo = flag('--repo', '-R');
    if (!repo) die('fake gh: pr list needs --repo', 2);
    let author = flag('--author');
    if (author === '@me') author = data.viewer;
    const state = (flag('--state', '-s') || 'open').toLowerCase();
    const limit = Number(flag('--limit', '-L') || 30);
    const want = { open: ['OPEN'], closed: ['CLOSED', 'MERGED'], merged: ['MERGED'], all: ['OPEN', 'CLOSED', 'MERGED'] }[state];
    if (!want) die(`fake gh: invalid state "${state}"`, 2);
    const rows = (data.prs || [])
      .filter(p => p.repo === repo && want.includes(p.state || 'OPEN') && (!author || p.author?.login === author))
      .sort((x, y) => Date.parse(y.createdAt || 0) - Date.parse(x.createdAt || 0))
      .slice(0, limit);
    if (json !== undefined) return out(JSON.stringify(rows.map(p => pick(prOut(p), json))));
    return out(rows.map(p => `${p.number}\t${p.title}\t${p.headRefName || ''}\t${p.state || 'OPEN'}`).join('\n'));
  }

  if (a === 'pr' && (b === 'view' || b === 'checks')) {
    const ref = prRef(positionals(2)[0], flag('--repo', '-R'));
    const p = (data.prs || []).find(x => x.repo === ref.repo && x.number === ref.number);
    if (!p) die(`GraphQL: Could not resolve to a PullRequest with the number of ${ref.number}. (repository.pullRequest)`);
    if (b === 'view') {
      if (json !== undefined) return out(JSON.stringify(pick(prOut(p), json)));
      return out(`${p.title} ${p.repo}#${p.number}\n${p.state || 'OPEN'}\n${p.url}`);
    }
    const rows = checkRows(p);
    if (rows.length === 0) die(`no checks reported on the '${p.headRefName || 'head'}' branch`);
    if (json !== undefined) return out(JSON.stringify(rows.map(r => pick(r, json))));
    return out(rows.map(r => `${r.name}\t${r.bucket}\t${r.link}`).join('\n'));
  }

  if (a === 'run' && b === 'list') {
    const repo = flag('--repo', '-R');
    if (!repo) die('fake gh: run list needs --repo', 2);
    const branch = flag('--branch', '-b');
    const workflow = flag('--workflow', '-w');
    const status = flag('--status', '-s');
    const limit = Number(flag('--limit', '-L') || 20);
    const created = process.env.FAKE_GH_CREATED === '1' ? flag('--created') : undefined;
    const wf = workflow ? path.basename(workflow) : null;
    const rows = (data.runs || [])
      .filter(r => r.repo === repo)
      .filter(r => !branch || r.headBranch === branch)
      .filter(r => !wf || r.workflowFile === wf || r.workflowName === workflow)
      .filter(r => !status || r.status === status || r.conclusion === status)
      .filter(r => !created || createdMatches(r.createdAt, created))
      .sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))
      .slice(0, limit)
      .map(({ repo: _r, workflowFile: _w, ...rest }) => ({ name: rest.workflowName, ...rest }));
    if (json !== undefined) return out(JSON.stringify(rows.map(r => pick(r, json))));
    return out(rows.map(r => `${r.status}\t${r.conclusion || ''}\t${r.workflowName}\t${r.headBranch}\t${r.databaseId}`).join('\n'));
  }

  die(`fake gh: unsupported command: gh ${args.join(' ')}`, 2);
}

main().catch(err => die(`fake gh: ${err.message}`, 2));
