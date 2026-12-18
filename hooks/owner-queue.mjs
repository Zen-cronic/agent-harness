#!/usr/bin/env node
// Owner queue: nothing that waits on the owner stays unseen. This file is both the hook and the shared code
// behind scripts/owner-queue.mjs (scan, digest) and scripts/held.mjs (held questions).
//
// Hook events (Claude Code and Codex read the same stdin and stdout shapes):
//   - SessionStart, any source: adds context that starts with "Waiting on you:" and lists held questions whose
//     blocker cleared, then the owner's green and idle pull requests, then questions still held.
//   - UserPromptSubmit: the same list at most once every 30 minutes per session, sooner when a held question
//     cleared since the last notice. Nothing when the list is empty.
//   - Stop: blocks when a held question cleared and no message of this session has named it yet (its link or
//     the owner/repo#n of that link). Never blocks twice in a row. When a gh check fails or runs out of time,
//     it does not block.
//     Just before a block it reads the held file again and blocks only on questions still cleared there.
// Each held condition and each scanned repo keep their own cached result in the state folder: 10 minutes, 2
// minutes for an error. A fresh pr-merged success also clears questions added since with the same condition;
// checks-green and workflow-success can turn red, so they are checked again for a new question, and any question
// added after a cached failure is checked fresh once. Each call has a time budget (8 s, or OWNER_QUEUE_BUDGET_MS)
// counted from the process start, and git discovery runs inside it too. The least recently checked condition or
// repo goes first, and part of the budget is kept for the scan, so one slow check cannot starve the rest; one
// workflow-success condition gets at most half of the time left, each of its gh calls included; one failing repo
// never hides the others. Every gh call ends a tenth of the budget before the deadline, so the last held-file read
// still fits. Without an author setting, the scan cache is keyed on the gh login (gh api user). A check
// the budget cut off is "not checked this time", never a failure. When the budget runs out the hook uses the last
// cache or adds nothing; a held-file read that ends past the deadline means the hook adds nothing and does not
// block. A question the stop message names counts as raised even when another check fails during that stop. The
// held file is read once per call (again after a write that clears questions, after the scan, and before a
// block, so a question resolved meanwhile is not shown) and every
// cleared line goes out in one append. Cleared questions fill at most half a notice, so the rest of the queue
// always has room.
// It fails open: on any error it writes one line to stderr and exits 0 without a block.
// Off switches: AGENT_HARNESS_OWNER_QUEUE=off, or "owner_queue": { "enabled": false } in the settings.
// For tests: OWNER_QUEUE_GH replaces gh, OWNER_QUEUE_NOW fixes the time, AGENT_HARNESS_STATE_DIR moves state.

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import {
  HARNESS_ROOT, configDir, expand, isMain, loadSettings, projectOf, projectOfBy, projectStateFolder, readJson, readStdin,
} from './lib.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CACHE_MS = 10 * MINUTE;
const ERROR_CACHE_MS = 2 * MINUTE;
const NOTICE_EVERY_MS = 30 * MINUTE;
const HOOK_BUDGET_MS = 8000;
const SCAN_SHARE = 0.4; // of the hook budget, kept for the scan when it is due
const READ_SHARE = 0.1; // of the hook budget, kept after the last gh call for the last read of the held file
const CLI_BUDGET_MS = 120_000;
const DEFAULT_IDLE_HOURS = 4;
const CONTEXT_LIMIT = 9500;
const REASON_LIMIT = 4000;
const QUESTION_LIMIT = 300; // characters of a question in a notice or a stop reason
const LINK_LIMIT = 500; // characters of a link in a notice or a stop reason
const PR_LIMIT = 1000; // open pull requests listed per repo
const RUN_PAGE = 100; // workflow runs read per workflow-success check
const TIE_LIMIT = 1000; // workflow runs read for one second that fills a whole page
const WORKFLOW_SHARE = 0.5; // of the time left, the most one workflow-success condition may use in a call
const CLEARED_SHARE = 0.5; // of a notice, the most that cleared questions may fill
const MAX_RUN_MS = 35 * 24 * HOUR; // GitHub cancels any workflow run after 35 days, waiting and approvals included

// Time

export function nowMs() {
  const t = Date.parse(process.env.OWNER_QUEUE_NOW || '');
  return Number.isFinite(t) ? t : Date.now();
}

const iso = t => new Date(t).toISOString();

// "7h", "45m", "3d": floor, so "idle 4h" means at least 4 hours
export function duration(ms) {
  const m = Math.max(0, Math.floor(ms / MINUTE));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export function budgetMs(fallback) {
  const b = Number(process.env.OWNER_QUEUE_BUDGET_MS);
  return Number.isFinite(b) && b > 0 ? b : fallback;
}

// gh

const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

// A gh runner with a shared deadline. Each call gets the time left, up to until when the caller passes an
// earlier one; a call past the deadline fails at once.
export function makeGh(deadline) {
  const bin = process.env.OWNER_QUEUE_GH || 'gh';
  return function gh(args, until = deadline) {
    const left = Math.floor(Math.min(deadline, until) - Date.now()); // spawnSync takes whole milliseconds only
    if (left <= 0) return { ok: false, timedOut: true, notStarted: true, error: 'time budget used up' };
    const r = spawnSync(bin, args, {
      encoding: 'utf8', timeout: left, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
    });
    if (r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGKILL') return { ok: false, timedOut: true, error: 'gh timed out (time budget used up)' };
    if (r.error) return { ok: false, error: r.error.code === 'ENOENT' ? `${bin} not found` : oneLine(r.error.message) };
    if (r.status !== 0) {
      const first = String(r.stderr || r.stdout || '').split('\n').find(l => l.trim()) || `exit ${r.status}`;
      return { ok: false, error: `gh ${args.slice(0, 2).join(' ')}: ${oneLine(first)}` };
    }
    return { ok: true, out: r.stdout };
  };
}

function ghJson(gh, args) {
  const r = gh(args);
  if (!r.ok) throw Object.assign(new Error(r.error), { timedOut: r.timedOut, notStarted: r.notStarted });
  try {
    return JSON.parse(r.out);
  } catch {
    throw new Error(`gh ${args.slice(0, 2).join(' ')}: output is not JSON`);
  }
}

// Project and settings

// Settings by name only: <config dir>/<name>.json. Throws on a file that does not parse.
function settingsByName(name) {
  const file = path.join(configDir(), `${name}.json`);
  if (!existsSync(file)) return null;
  try {
    return { file, settings: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (err) {
    throw new Error(`cannot parse ${file}: ${err.message}`);
  }
}

// The held file: owner_queue.held_file, else held.jsonl in the state folder. A relative held_file is taken
// from the project root (the main checkout), so every subfolder and worktree finds the same file. With no
// project root (--project from outside the repo) a relative one throws rather than land in this folder.
function heldFileOf(oq, root, stateDir) {
  if (!oq?.held_file) return path.join(stateDir, 'held.jsonl');
  const p = expand(String(oq.held_file));
  if (path.isAbsolute(p)) return path.normalize(p);
  if (root) return path.resolve(root, p);
  throw new Error(`owner_queue.held_file "${oq.held_file}" is relative and the project root is not known here: ` +
    'run inside the repo, or set an absolute or ~/ path');
}

// { name, top, root, settings, oq, heldFile, stateDir }, or null outside a git repo with no --project.
// projectName is a settings name, as the hooks resolve it (the main checkout's folder name).
// deadline (a Date.now() time) bounds finding the git repo; past it, this throws.
export function loadContext({ cwd = process.cwd(), projectName, deadline = Infinity } = {}) {
  const here = Number.isFinite(deadline) ? projectOfBy(cwd, deadline) : projectOf(cwd);
  let name = projectName;
  let top = null;
  let root = null;
  if (name) ({ top = null, root = null } = here?.name === name ? here : {});
  else if (here) ({ name, top, root } = here);
  else return null;
  const loaded = top ? loadSettings({ name, top }) : settingsByName(name);
  const settings = loaded?.settings || {};
  const oq = settings.owner_queue && typeof settings.owner_queue === 'object' ? settings.owner_queue : null;
  const stateDir = projectStateFolder(name);
  const heldFile = heldFileOf(oq, root || top, stateDir);
  return { name, top, root, settings, oq, heldFile, stateDir };
}

export function idleMsOf(oq) {
  const h = Number(oq?.idle_hours);
  return (Number.isFinite(h) && h >= 0 ? h : DEFAULT_IDLE_HOURS) * HOUR;
}

// Checks on a pull request head

// statusCheckRollup entries (CheckRun or StatusContext) into passed, skipped, failed and pending names
export function summarizeChecks(entries) {
  const sum = { count: 0, passed: [], skipped: [], failed: [], pending: [] };
  for (const c of Array.isArray(entries) ? entries : []) {
    sum.count++;
    if (c.__typename === 'StatusContext' || ('state' in c && !('conclusion' in c))) {
      const state = String(c.state || '').toUpperCase();
      const name = c.context || c.name || 'status';
      if (state === 'SUCCESS') sum.passed.push(name);
      else if (state === 'PENDING' || state === 'EXPECTED' || !state) sum.pending.push(name);
      else sum.failed.push(name);
      continue;
    }
    const name = c.name || 'check';
    if (String(c.status || '').toUpperCase() !== 'COMPLETED') { sum.pending.push(name); continue; }
    const conclusion = String(c.conclusion || '').toUpperCase();
    if (conclusion === 'SUCCESS' || conclusion === 'NEUTRAL') sum.passed.push(name);
    else if (conclusion === 'SKIPPED') sum.skipped.push(name);
    else sum.failed.push(name);
  }
  return sum;
}

const names = list => [...new Set(list)].slice(0, 3).join(', ') + (new Set(list).size > 3 ? ', ...' : '');

// R1: one class per pull request, with a short reason
export function classify(pr, now, idleMs) {
  const checks = summarizeChecks(pr.statusCheckRollup);
  const conflict = String(pr.mergeable || '').toUpperCase() === 'CONFLICTING';
  const idle = now - Date.parse(pr.updatedAt);
  const draft = pr.isDraft ? 'draft, ' : '';
  if (conflict || checks.failed.length) {
    const why = [conflict && 'merge conflict', checks.failed.length && `failed check: ${names(checks.failed)}`].filter(Boolean);
    return { class: 'blocked', reason: draft + why.join('; ') };
  }
  if (checks.pending.length) return { class: 'in_progress', reason: `${draft}checks pending: ${names(checks.pending)}` };
  const green = checks.count ? 'checks green' : 'no checks';
  if (idle >= idleMs) return { class: 'waiting', reason: `${draft}${green}, idle ${duration(idle)}` };
  return { class: 'in_progress', reason: `${draft}${green}, updated ${duration(idle)} ago` };
}

const scanRepos = oq => (Array.isArray(oq?.repos) ? [...new Set(oq.repos.map(String).filter(r => /^[\w.-]+\/[\w.-]+$/.test(r)))] : []);

const authorOf = ctx => (ctx?.oq?.author ? String(ctx.oq.author) : '@me');

// What one repo's cached scan depends on: the repo, the author (the hook passes the gh login in place of @me)
// and idle time, and the gh program
export function repoKey(ctx, repo, author = authorOf(ctx)) {
  return JSON.stringify({ repo, author, idle_ms: idleMsOf(ctx?.oq), gh: process.env.OWNER_QUEUE_GH || 'gh' });
}

// One repo's open pull requests by the author, each with its class. Throws on a gh error.
// Returns { items, incomplete: a reason when the repo reached PR_LIMIT, else null }.
function scanRepo(ctx, gh, repo, now, author = authorOf(ctx)) {
  const idleMs = idleMsOf(ctx.oq);
  const prs = ghJson(gh, ['pr', 'list', '--repo', repo, '--author', author, '--state', 'open', '--limit', String(PR_LIMIT),
    '--json', 'number,title,url,isDraft,mergeable,updatedAt,statusCheckRollup']);
  const list = Array.isArray(prs) ? prs : [];
  const items = list.map(pr => {
    const c = classify(pr, now, idleMs);
    return {
      repo, number: pr.number, title: pr.title || '', url: pr.url || `https://github.com/${repo}/pull/${pr.number}`,
      draft: Boolean(pr.isDraft), class: c.class, reason: c.reason, updated_at: pr.updatedAt,
    };
  });
  const incomplete = list.length >= PR_LIMIT ? `${repo}: ${PR_LIMIT} or more open pull requests, only the ${PR_LIMIT} newest were checked` : null;
  return { items, incomplete };
}

// R1: the scan. Never throws: { generated_at, items, error?, errors?, incomplete?, incomplete_reason? }
// Each repo stands alone: one that fails is listed in errors ({ repo, error }) and the others still count.
// error joins those into one line. gh lists at most PR_LIMIT open pull requests per repo; a repo that reaches
// it makes the scan incomplete.
export function scan(ctx, gh, now = nowMs()) {
  const res = { generated_at: iso(now), items: [] };
  const incomplete = [];
  const errors = [];
  for (const repo of scanRepos(ctx?.oq)) {
    try {
      const r = scanRepo(ctx, gh, repo, now);
      res.items.push(...r.items);
      if (r.incomplete) incomplete.push(r.incomplete);
    } catch (err) {
      errors.push({ repo, error: err.notStarted ? 'not checked: time budget used up' : oneLine(err.message) });
      if (err.timedOut) res.timedOut = true;
    }
  }
  if (incomplete.length) Object.assign(res, { incomplete: true, incomplete_reason: incomplete.join('; ') });
  if (errors.length) Object.assign(res, { error: errors.map(e => `${e.repo}: ${e.error}`).join('; '), errors });
  return res;
}

// Held items: one JSON object per line, folded by id. The file is only ever appended to: add writes an item,
// and check and resolve write patch lines ({ id, status, cleared_at } or { id, status, resolved_at }). Nothing
// is rewritten, so two writers, or two machines that sync one file, never lose each other's lines.

const RANK = { held: 0, cleared: 1, resolved: 2 };
const CONDITIONS = [
  ['pr-merged', /^pr-merged:([\w.-]+\/[\w.-]+)#(\d+)$/],
  ['checks-green', /^checks-green:([\w.-]+\/[\w.-]+)#(\d+)$/],
  ['workflow-success', /^workflow-success:([\w.-]+\/[\w.-]+)@(.+)\/([^/]+)$/],
];

// "manual", "pr-merged:o/r#12", "checks-green:o/r#12", "workflow-success:o/r@branch/file-or-name", or null
export function parseUnblock(text) {
  const s = String(text || '').trim();
  if (s === 'manual') return { kind: 'manual' };
  for (const [kind, re] of CONDITIONS) {
    const m = re.exec(s);
    if (!m) continue;
    if (kind === 'workflow-success') return { kind, repo: m[1], branch: m[2], workflow: m[3].trim() };
    return { kind, repo: m[1], number: Number(m[2]) };
  }
  return null;
}

// Fold lines by id. A status never moves back (held, cleared, resolved), so line order after a sync merge
// does not matter; the first cleared_at is kept. A line that does not parse, or has no id, is skipped and
// counted, and stays in the file. Returns { items (in first-seen order), skipped }.
export function parseHeld(text) {
  const byId = new Map();
  let skipped = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { skipped++; continue; }
    if (!o || typeof o !== 'object' || Array.isArray(o) || !o.id) { skipped++; continue; }
    const prev = byId.get(o.id);
    if (!prev) { byId.set(o.id, { ...o }); continue; }
    const merged = { ...prev, ...o };
    if ((RANK[prev.status] ?? 0) > (RANK[o.status] ?? 0)) merged.status = prev.status;
    if (prev.cleared_at) merged.cleared_at = prev.cleared_at;
    byId.set(o.id, merged);
  }
  return { items: [...byId.values()], skipped };
}

export const foldHeld = text => parseHeld(text).items;

const readText = file => (existsSync(file) ? readFileSync(file, 'utf8') : '');
export const readHeld = file => foldHeld(readText(file)).filter(i => i.question);

// How many lines of the held file could not be read as items
export const skippedLines = ctx => parseHeld(readText(ctx.heldFile)).skipped;

// Does a non-empty file end without a newline? Reads its last byte only.
function endsWithoutNewline(file) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (!size) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Append lines in one write. A file that a sync left without a final newline gets one first.
function appendLines(file, objs) {
  if (!objs.length) return;
  mkdirSync(path.dirname(file), { recursive: true });
  const prefix = endsWithoutNewline(file) ? '\n' : '';
  appendFileSync(file, prefix + objs.map(o => `${JSON.stringify(o)}\n`).join(''));
}
const appendLine = (file, obj) => appendLines(file, [obj]);

const hostName = () => os.hostname().split('.')[0] || 'unknown-host';

// Returns the new id. Throws on a missing question or link, or an unknown condition.
export function addHeld(ctx, { link, question, unblock = 'manual' }, now = nowMs()) {
  if (!String(question || '').trim()) throw new Error('--question is required: the item is the question to ask again');
  if (!String(link || '').trim()) throw new Error('--link is required: the pull request, issue or run the question is about');
  if (!parseUnblock(unblock)) {
    throw new Error(`unknown --unblock condition "${unblock}". Use manual, pr-merged:<owner/repo>#<n>, checks-green:<owner/repo>#<n> or workflow-success:<owner/repo>@<branch>/<workflow file or name>`);
  }
  const stamp = iso(now).replace(/[-:]/g, '').slice(0, 13); // 20260310T1500
  const id = `h-${stamp}-${randomBytes(3).toString('hex')}`;
  appendLine(ctx.heldFile, {
    id, added_at: iso(now), link: String(link).trim(), question: oneLine(question), unblock: String(unblock).trim(),
    status: 'held', host: hostName(),
  });
  return id;
}

// Marks the item resolved by appending a patch line; the file is never rewritten. Throws on an unknown id.
export function resolveHeld(ctx, id, now = nowMs()) {
  const it = readHeld(ctx.heldFile).find(i => i.id === id);
  if (!it) throw new Error(`no held item with id ${id}`);
  const patch = { id, status: 'resolved', resolved_at: iso(now) };
  appendLine(ctx.heldFile, patch);
  return { ...it, ...patch };
}

// Cleared first, then held; never resolved. items: what checkHeld returned, else the file is read.
export function listHeld(ctx, items = readHeld(ctx.heldFile)) {
  return [...items.filter(i => i.status === 'cleared'), ...items.filter(i => i.status === 'held' || !i.status)];
}

const FAILED_RUN = ['failure', 'timed_out', 'startup_failure'];

const isoSec = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const lower = s => String(s || '').toLowerCase();
const outOfTime = () => Object.assign(new Error(NOT_CHECKED), { notStarted: true });

// workflow-success on the runs read so far, newest first: false when they already rule it out, else true.
// The latest run by start time, queued and running ones included, must itself have finished with success,
// after the item was added. A failure counts from when it finished, so no older run may still be going (it
// could fail later), and none may have failed at or after the success. Older pages only add older runs, so a
// false here is final.
function runsAllowSuccess(runs, addedAt) {
  const [latest, ...older] = runs;
  if (!latest || lower(latest.status) !== 'completed' || lower(latest.conclusion) !== 'success') return false;
  const doneAt = Date.parse(latest.updatedAt) || 0;
  if (doneAt <= addedAt) return false;
  return older.every(r => lower(r.status) === 'completed' &&
    !(FAILED_RUN.includes(lower(r.conclusion)) && (Date.parse(r.updatedAt) || 0) >= doneAt));
}

// workflow-success: reads every run that could matter, a page of RUN_PAGE at a time, newest first. GitHub
// cancels any run after 35 days, so a run that started more than 35 days before the item was added ended
// before it, and before any success that counts: the pages stop there (--created), or at a page that already
// reaches back that far. The next page asks for runs created up to the oldest one seen, that second included,
// and runs already seen are dropped. A full page with no new run means every run on it started in that one
// second: that second is read whole (up to TIE_LIMIT runs), and the pages go on below it. Past until it throws
// (not checked this time); a second with TIE_LIMIT runs or more, or a gh that ignores --created, cannot be
// proven and throws too.
function workflowSucceeded(cond, item, gh, until) {
  const addedAt = Date.parse(item.added_at) || 0;
  const since = addedAt - MAX_RUN_MS;
  const seen = new Set();
  const runs = [];
  const read = (created, limit) => {
    if (Date.now() >= until) throw outOfTime();
    const page = ghJson(gh, ['run', 'list', '--repo', cond.repo, '--branch', cond.branch, '--workflow', cond.workflow,
      '--created', created, '--limit', String(limit), '--json', 'databaseId,status,conclusion,createdAt,updatedAt']);
    const list = Array.isArray(page) ? page : [];
    let added = 0;
    for (const r of list) {
      const key = r.databaseId ?? JSON.stringify(r);
      if (seen.has(key)) continue;
      seen.add(key);
      runs.push(r);
      added++;
    }
    runs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return { list, added };
  };
  let created = `>=${isoSec(since)}`;
  let tied = null;
  for (;;) {
    const { list, added } = read(created, RUN_PAGE);
    if (!runsAllowSuccess(runs, addedAt)) return false;
    const oldest = Math.min(...list.map(r => Date.parse(r.createdAt) || 0));
    if (list.length < RUN_PAGE || oldest < since) return true;
    if (added) {
      created = `${isoSec(since)}..${isoSec(oldest)}`;
      continue;
    }
    if (tied === oldest) { // the same second again: this gh does not filter on --created
      throw Object.assign(new Error(`cannot read further back: a full page of ${RUN_PAGE} runs of ${cond.workflow} on ` +
        `${cond.branch} held no run not seen before; use checks-green, or resolve it by hand`), { unproven: true });
    }
    tied = oldest;
    if (read(`${isoSec(oldest)}..${isoSec(oldest)}`, TIE_LIMIT).list.length >= TIE_LIMIT) {
      throw Object.assign(new Error(`cannot read further back: ${TIE_LIMIT} or more runs of ${cond.workflow} on ` +
        `${cond.branch} started in one second; use checks-green, or resolve it by hand`), { unproven: true });
    }
    if (!runsAllowSuccess(runs, addedAt)) return false;
    created = `${isoSec(since)}..${isoSec(oldest - 1000)}`;
  }
}

// Is the condition true now? Throws on a gh error, and past until.
function conditionMet(cond, item, gh, until = Infinity) {
  if (cond.kind === 'manual') return false;
  if (cond.kind === 'pr-merged') {
    const pr = ghJson(gh, ['pr', 'view', String(cond.number), '--repo', cond.repo, '--json', 'state,mergedAt']);
    return String(pr.state || '').toUpperCase() === 'MERGED' || Boolean(pr.mergedAt);
  }
  if (cond.kind === 'checks-green') {
    const pr = ghJson(gh, ['pr', 'view', String(cond.number), '--repo', cond.repo, '--json', 'statusCheckRollup']);
    const sum = summarizeChecks(pr.statusCheckRollup);
    return sum.count > 0 && !sum.failed.length && !sum.pending.length;
  }
  if (cond.kind === 'workflow-success') return workflowSucceeded(cond, item, gh, until);
  return false;
}

const conditionKey = (cond, it) => (cond.kind === 'workflow-success' ? `${it.unblock}|${it.added_at}` : it.unblock);

// Is a cached result still good? 10 minutes for an answer, 2 for an error.
const fresh = (entry, now, ttl) => Boolean(entry?.at) && now - Date.parse(entry.at) < ttl;
const freshCondition = (entry, now) => fresh(entry, now, entry?.error ? ERROR_CACHE_MS : CACHE_MS);

// The next number in the cache's "last tried" order, shared by conditions and repos
function nextSeq(cache) {
  cache.seq = (Number(cache.seq) || 0) + 1;
  return cache.seq;
}

const seqOf = entry => Number(entry?.seq ?? -1);

function remember(cache, key, data, now) {
  cache.conditions = { ...cache.conditions, [key]: { at: iso(now), seq: nextSeq(cache), ...data } };
}

const NOT_CHECKED = 'not checked: time budget used up';

// R2: evaluate held items. Items that share a condition are checked once. The held file is read once (or
// opts.items, what the caller just read), and the cleared lines for every condition now true are appended in
// one write at the end.
// With opts.cache (an object this updates), each condition keeps its own result: a fresh one is reused, and
// the least recently checked condition goes first. An item added after that result is checked fresh, once.
// A fresh success clears items added since only for pr-merged, which cannot change back; checks-green and
// workflow-success can turn red, so they are checked again. opts.until is a Date.now() time after which no
// check starts and no more items are cleared; the ones left wait for the next call. One workflow-success
// condition may use at most WORKFLOW_SHARE of the time left. A condition cut off by the time budget is "not
// checked", caches no result, and goes after the others next time when it used any time.
// Returns { cleared, errors: [{ id, error, gh }], notChecked: [{ id, error }], timedOut, skipped, items }. gh is
// true for a gh failure in this call, false for a condition that cannot be read or proven. notChecked lists the
// items the time budget left out. cleared holds only items still cleared after this call's write, so an item
// another session resolved meanwhile is not reported. items is every item of the file after that write, as
// readHeld returns it, so a caller need not read the file again. Never throws on a gh error.
export function checkHeld(ctx, gh, now = nowMs(), { cache = null, until = Infinity, items = null } = {}) {
  const res = { cleared: [], errors: [], notChecked: [], timedOut: false, skipped: 0, items: items ?? readHeld(ctx.heldFile) };
  const patches = [];
  const later = it => res.notChecked.push({ id: it.id, error: NOT_CHECKED });
  const clear = g => {
    for (const it of g.items) {
      if (Date.now() >= until) { later(it); continue; }
      const patch = { id: it.id, status: 'cleared', cleared_at: iso(now) };
      patches.push(patch);
      res.cleared.push({ ...it, ...patch });
    }
  };
  const skip = g => {
    res.skipped++;
    g.items.forEach(later);
  };
  const groups = new Map();
  for (const it of res.items) {
    if (it.status && it.status !== 'held') continue;
    const cond = parseUnblock(it.unblock);
    if (!cond) { res.errors.push({ id: it.id, error: `unknown condition "${it.unblock}"`, gh: false }); continue; }
    if (cond.kind === 'manual') continue;
    const key = conditionKey(cond, it);
    if (!groups.has(key)) groups.set(key, { key, cond, items: [] });
    groups.get(key).items.push(it);
  }
  const order = [...groups.values()];
  if (cache) order.sort((a, b) => seqOf(cache.conditions?.[a.key]) - seqOf(cache.conditions?.[b.key]));
  for (const g of order) {
    const last = cache?.conditions?.[g.key];
    if (cache && freshCondition(last, now)) {
      // items added since a merge clear without asking gh again; a success that can change back is checked
      // again; a failure or error is reused unless an item was added after it
      if (last.met === true && g.cond.kind === 'pr-merged') { clear(g); continue; }
      const added = g.items.some(it => (Date.parse(it.added_at) || 0) > Date.parse(last.at));
      if (last.met !== true && !added) continue;
    }
    if (Date.now() >= until) { skip(g); continue; }
    let met;
    let used = false;
    const left = until - Date.now();
    const condUntil = g.cond.kind === 'workflow-success' && Number.isFinite(left) ? Date.now() + WORKFLOW_SHARE * left : until;
    // every gh call of this condition ends by its own share of the time, not the whole budget
    const counted = args => {
      const r = gh(args, condUntil);
      if (!r.notStarted) used = true;
      return r;
    };
    try {
      met = conditionMet(g.cond, g.items[0], counted, condUntil);
    } catch (err) {
      if (err.notStarted || err.timedOut) {
        // the time budget ran out: not checked this time, no result kept, and the others go first next time
        if (err.timedOut && !err.notStarted) res.timedOut = true;
        skip(g);
        if (cache && used) cache.conditions = { ...cache.conditions, [g.key]: { ...last, seq: nextSeq(cache) } };
        continue;
      }
      const error = oneLine(err.message);
      if (err.unproven) {
        for (const it of g.items) res.errors.push({ id: it.id, error, gh: false });
        if (cache) remember(cache, g.key, { met: false, note: error }, now);
        continue;
      }
      for (const it of g.items) res.errors.push({ id: it.id, error, gh: true });
      if (cache) remember(cache, g.key, { error }, now);
      continue;
    }
    if (cache) remember(cache, g.key, { met }, now);
    if (met) clear(g);
  }
  if (cache?.conditions) {
    cache.conditions = Object.fromEntries(Object.entries(cache.conditions).filter(([k]) => groups.has(k)));
  }
  if (patches.length) {
    appendLines(ctx.heldFile, patches);
    res.items = readHeld(ctx.heldFile); // lines another session wrote meanwhile count too
    const status = new Map(res.items.map(i => [i.id, i.status]));
    res.cleared = res.cleared.filter(i => status.get(i.id) === 'cleared');
  }
  return res;
}

// The owner/repo#n of an item's own link (a pull request or an issue), or null
export function refOf(item) {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/.exec(item.link || '');
  return m ? `${m[1]}#${m[2]}` : null;
}

// A link without a trailing slash or a comment anchor, so .../pull/12/ and .../pull/12#issuecomment-1 are
// the same link as .../pull/12
const bareLink = link => String(link || '').trim().replace(/#issuecomment-\d+$/i, '').replace(/\/+$/, '');

// Where a link in text ends: the end of the text, a space, a bracket or quote, or sentence punctuation that is
// itself followed by one of those. So ".../release." names .../release, and ".../releaseNotes" or
// ".../release.html" do not.
const LINK_END = '(?=$|[\\s<>()\\[\\]{}"\'`]|[.,;:!?*_~]+(?:$|[\\s<>()\\[\\]{}"\'`]))';
const AFTER_LINK = new RegExp(`^/?(?:#issuecomment-\\d+)?${LINK_END}`);
const AFTER_REF = /^(?!\d)/;

// Does needle occur in s with no name character just before it and the text after it matching after? A plain
// string search, so a link of any length is matched without building a pattern from it.
function standsAlone(s, needle, after) {
  for (let at = s.indexOf(needle); at >= 0; at = s.indexOf(needle, at + 1)) {
    if (at > 0 && /[\w.-]/.test(s[at - 1])) continue;
    if (after.test(s.slice(at + needle.length))) return true;
  }
  return false;
}

// Does the text name the item? Its whole link (a trailing slash or a comment anchor allowed), or the
// owner/repo#n of that link, standing on its own: no name character just before it (other-org/app#1 is not
// org/app#1), and no more link after it (.../release is not .../releaseNotes) or digit after the ref (#12 is
// not #1). Naming only the blocker does not count: it says nothing about the question.
export function mentions(text, item) {
  const s = String(text || '');
  const link = bareLink(item.link);
  if (link && standsAlone(s, link, AFTER_LINK)) return true;
  const ref = refOf(item);
  return Boolean(ref) && standsAlone(s, ref, AFTER_REF);
}

// Digest (R4)

// Text from GitHub or a question goes to Slack as plain text: no "<", so no link syntax and no mention.
export const slackSafe = s => oneLine(s).replace(/</g, '‹').replace(/>/g, '›');

function dateLine(now, oq) {
  let tz = oq?.timezone ? String(oq.timezone) : undefined;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); } catch { tz = undefined; }
  const fmt = opts => new Intl.DateTimeFormat('en-CA', { timeZone: tz, ...opts }).format(new Date(now));
  return `${fmt({ weekday: 'short' })} ${fmt({ year: 'numeric', month: '2-digit', day: '2-digit' })}`;
}

const MAX_PROBLEM_LINES = 5;

// The digest when it could not run at all (settings that do not parse, no project): the date line and one
// "_Could not check: ..._" line, so a scheduler that skips an empty digest still posts the failure.
export function digestFailure(what, now = nowMs()) {
  return `*Waiting on you: ${dateLine(now, null)}*\n\n_Could not check: ${slackSafe(what)}_\n`;
}

// Slack mrkdwn for the owner's self-DM, or '' when nothing waits and every check ran. Runs check first, then
// the scan. A repo or held check that failed or that the time budget left out, a scan that hit the limit, or
// lines of the held file that cannot be read (one line with their count) add a "_Could not check: ..._" line, and that line alone is enough to print the digest, so a failure never
// reads as an empty queue.
export function digest(ctx, gh, now = nowMs(), until = Infinity) {
  const checked = checkHeld(ctx, gh, now, { until });
  const scanned = scan(ctx, gh, now);
  const idleMs = idleMsOf(ctx.oq);
  const held = listHeld(ctx); // read again after the scan: a question resolved meanwhile is not shown
  const open = new Set(held.map(i => i.id));
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = scanned.items.filter(i => i.class === 'waiting');
  const blocked = scanned.items.filter(i => i.class === 'blocked');
  const oldHeld = stillHeld.filter(i => now - (Date.parse(i.added_at) || now) >= idleMs);
  const unreadable = skippedLines(ctx);
  const problems = [
    ...(unreadable ? [`${unreadable} line(s) of the held file, which are not valid items (they stay in the file; see held.mjs list)`] : []),
    ...(scanned.errors || []).map(e => `pull requests in ${e.repo} (${e.error})`),
    ...(scanned.incomplete ? [`every pull request (${scanned.incomplete_reason})`] : []),
    ...[...checked.errors, ...checked.notChecked].filter(e => open.has(e.id)).map(e => `held question ${e.id} (${e.error})`),
  ];
  if (!cleared.length && !waiting.length && !blocked.length && !oldHeld.length && !problems.length) return '';
  const lines = [`*Waiting on you: ${dateLine(now, ctx.oq)}*`];
  const section = (label, rows) => {
    if (!rows.length) return;
    lines.push('', `_${label}_`, ...rows);
  };
  const bullet = (title, url, reason) => `• ${slackSafe(title)} ${slackSafe(url)} (${slackSafe(reason)})`;
  section('Blocker cleared, ask again', cleared.map(i => bullet(i.question, i.link, `blocker cleared: ${i.unblock}`)));
  section('Green and idle, waiting on you', waiting.map(i => bullet(i.title, i.url, i.reason)));
  section('Blocked', blocked.map(i => bullet(i.title, i.url, i.reason)));
  section('Still held on a question', stillHeld.map(i => bullet(i.question, i.link, `held ${duration(now - (Date.parse(i.added_at) || now))}`)));
  if (problems.length) {
    lines.push('', ...problems.slice(0, MAX_PROBLEM_LINES).map(p => `_Could not check: ${slackSafe(p)}_`));
    if (problems.length > MAX_PROBLEM_LINES) lines.push(`_Could not check: ${problems.length - MAX_PROBLEM_LINES} more_`);
  }
  return lines.join('\n') + '\n';
}

// Hook

const HELD_CLI = path.join(HARNESS_ROOT, 'scripts', 'held.mjs');
const SCAN_CLI = path.join(HARNESS_ROOT, 'scripts', 'owner-queue.mjs');
// A session's state file name: a hash of its whole id, so ids that differ only in punctuation or letter case
// never share state
const sessionName = s => createHash('sha256').update(String(s || 'no-session')).digest('hex').slice(0, 32);

function writeJson(file, obj) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(obj) + '\n');
}

const freshRepo = (entry, now) => fresh(entry, now, entry?.error ? ERROR_CACHE_MS : CACHE_MS);

// Whose pull requests the hook scans: owner_queue.author, else the gh login, so a cached scan of one gh
// account is never shown after a switch to another. null when there is nothing to scan or gh cannot say.
function scanAuthor(ctx, gh) {
  if (ctx.oq?.author) return String(ctx.oq.author);
  if (!scanRepos(ctx.oq).length) return null;
  const r = gh(['api', 'user', '--jq', '.login']);
  return (r.ok && oneLine(r.out)) || null;
}

// Is any repo's scan due? Not without repos, and not while every repo's result or error is fresh.
function scanIsDue(ctx, cache, now, author) {
  return scanRepos(ctx.oq).some(repo => !freshRepo(cache.repos?.[repoKey(ctx, repo, author)], now));
}

// The scan through the cache, one entry per repo (keyed on the repo and the settings that shape its result).
// A fresh entry is reused; the least recently tried repo goes first. A repo that fails keeps its last items,
// whatever their age, and is reported; a repo the time budget left out keeps them too and waits for the next
// call. One repo never hides another's result. With no author (gh did not say who is logged in) every repo
// is reported as not scanned. Returns { items, error? }.
function cachedScan(ctx, gh, now, cache, author) {
  const repos = scanRepos(ctx.oq);
  const entries = { ...cache.repos };
  const keys = new Map(repos.map(r => [r, repoKey(ctx, r, author)]));
  const errors = [];
  const order = [...repos].sort((a, b) => seqOf(entries[keys.get(a)]) - seqOf(entries[keys.get(b)]));
  for (const repo of order) {
    const key = keys.get(repo);
    const last = entries[key];
    if (freshRepo(last, now)) continue;
    try {
      if (!author) throw new Error('could not read the gh login (gh api user)');
      entries[key] = { at: iso(now), seq: nextSeq(cache), items: scanRepo(ctx, gh, repo, now, author).items };
    } catch (err) {
      if (err.notStarted) continue;
      const error = oneLine(err.message);
      errors.push(`${repo}: ${error}`);
      entries[key] = { at: iso(now), seq: nextSeq(cache), items: last?.items || [], error };
    }
  }
  cache.repos = Object.fromEntries([...keys.values()].filter(k => entries[k]).map(k => [k, entries[k]]));
  delete cache.scan; // the single-entry cache of an earlier version
  delete cache.scan_error;
  return { items: repos.flatMap(r => entries[keys.get(r)]?.items || []), ...(errors.length ? { error: errors.join('; ') } : {}) };
}

const clip = (s, n) => {
  const t = oneLine(s);
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};

// Rows in order while they fit under the limit; a row that does not fit is left out and the next ones are
// still tried, so one long row cannot hide the rest. Rows left out are counted in a "+N more" line that says
// where to see them. Returns { text, shown: the keys (else ids) of the rows shown, in order }.
function fitRows(head, rows, tail, limit) {
  const more = n => `+${n} more: run node "${HELD_CLI}" list` +
    (rows.some(r => r.pr) ? ` (and node "${SCAN_CLI}" scan for pull requests)` : '');
  const room = limit - head.length - tail.length - more(rows.length).length - 2;
  const lines = [];
  const shown = new Set();
  let used = 0;
  for (const r of rows) {
    if (r.capped || used + r.line.length + 1 > room) continue;
    lines.push(r.line);
    used += r.line.length + 1;
    if (r.key || r.id) shown.add(r.key || r.id);
  }
  if (lines.length < rows.length) lines.push(more(rows.length - lines.length));
  return { text: [head, ...lines].join('\n') + tail, shown };
}

// A link longer than LINK_LIMIT is shown as the owner/repo#n of its pull request or issue, else as its start.
// The row's id still leads to the full link (held.mjs list), and the owner/repo#n still counts as naming it.
function linkText(link) {
  const l = oneLine(link);
  if (l.length <= LINK_LIMIT) return l;
  const ref = refOf({ link: l });
  return ref ? `${ref} (long link shortened, see held.mjs list)` : `${l.slice(0, LINK_LIMIT - 3)}...`;
}

const prKey = i => `pr:${i.url}`;

// Cleared questions first, in the order given, filling at most CLEARED_SHARE of the notice. Then waiting pull
// requests and held questions: those this session has not been shown first, then the least recently shown
// (shownOrder: keys, oldest first), so a queue too long for one notice comes through in turn and nothing is
// left out for good, however many questions cleared.
function noticeText(cleared, waiting, held, now, shownOrder = []) {
  let clearedRoom = Math.floor(CLEARED_SHARE * CONTEXT_LIMIT);
  const clearedRow = i => {
    const line = `- blocker cleared, ask again now: ${clip(i.question, QUESTION_LIMIT)} ${linkText(i.link)} (id ${i.id})`;
    const capped = line.length + 1 > clearedRoom;
    if (!capped) clearedRoom -= line.length + 1;
    return { id: i.id, line, capped };
  };
  const pos = new Map(shownOrder.map((k, n) => [k, n]));
  const rest = [
    ...waiting.map(i => ({ pr: true, key: prKey(i), line: `- ${i.repo}#${i.number} ${clip(i.title, QUESTION_LIMIT)} ${linkText(i.url)} (${i.reason})` })),
    ...held.map(i => ({ id: i.id, key: i.id, line: `- held: ${clip(i.question, QUESTION_LIMIT)} ${linkText(i.link)} (waiting for ${i.unblock}, held ${duration(now - (Date.parse(i.added_at) || now))}, id ${i.id})` })),
  ].sort((a, b) => (pos.get(a.key) ?? -1) - (pos.get(b.key) ?? -1));
  const rows = [
    ...cleared.map(clearedRow),
    ...rest,
  ];
  const tail = '\n\nStart your next status update with these items and their links. ' +
    (cleared.length ? 'Ask each question whose blocker cleared again now. ' : '') +
    `When the owner answers a held question, run: node "${HELD_CLI}" resolve <id>`;
  return fitRows('Waiting on you:', rows, tail, CONTEXT_LIMIT);
}

function stopReason(items, now) {
  const rows = items.map(i => ({
    id: i.id,
    line: `- ${clip(i.question, QUESTION_LIMIT)} ${linkText(i.link)} (blocker cleared: ${i.unblock}, ${duration(now - (Date.parse(i.cleared_at) || now))} ago; id ${i.id})`,
  }));
  const head = `owner-queue: ${items.length === 1 ? 'a held question is' : 'held questions are'} unblocked and not yet asked again in this session.`;
  const tail = '\n\nPut each question to the owner again now, at the top of your reply, with its link. ' +
    `When the owner answers, run: node "${HELD_CLI}" resolve <id>. This check blocks only once in a row.`;
  return fitRows(head, rows, tail, REASON_LIMIT).text;
}

// The held file, read for the hook. A read that ends past the deadline (a stalled synced folder) throws, so the
// hook adds nothing and never blocks this time; the questions wait for the next call.
function readHeldBy(ctx, deadline) {
  const items = readHeld(ctx.heldFile);
  if (Date.now() >= deadline) throw new Error('time budget used up reading the held file');
  return items;
}

// When this process started: the time budget covers loading settings and finding the repo too.
export const startedAt = () => Math.min(Date.now(), Math.floor(performance.timeOrigin || Date.now()));

// One hook call. Returns the JSON to print, or null. warn(line) reports a problem that did not stop the call.
export function ownerQueueHook(input, warn = () => {}) {
  if (String(process.env.AGENT_HARNESS_OWNER_QUEUE || '').toLowerCase() === 'off') return null;
  const event = input.hook_event_name;
  if (!['SessionStart', 'UserPromptSubmit', 'Stop'].includes(event)) return null;
  const budget = budgetMs(HOOK_BUDGET_MS);
  const deadline = startedAt() + budget;
  // gh calls end a little before the deadline, so a hung gh call still leaves time for the last held-file read
  const ghUntil = deadline - Math.round(READ_SHARE * budget);
  const ctx = loadContext({ cwd: input.cwd || process.cwd(), deadline });
  if (!ctx || ctx.oq?.enabled === false) return null;
  const now = nowMs();
  const cacheFile = path.join(ctx.stateDir, 'owner-queue-cache.json');
  const cache = readJson(cacheFile, {});
  const sessionFile = path.join(ctx.stateDir, 'owner-queue-sessions', `${sessionName(input.session_id)}.json`);
  const session = readJson(sessionFile, {});

  if (event === 'Stop') {
    // A block is followed by one free stop (stop_hook_active, or the marker), so it never blocks twice in a
    // row. Only a message that names an item marks it raised; a block alone does not.
    const marker = path.join(ctx.stateDir, 'owner-queue-sessions', `${sessionName(input.session_id)}.blocked`);
    const message = input.last_assistant_message || '';
    const raised = new Set(session.raised || []);
    const markRaised = items => {
      for (const i of items) if (mentions(message, i)) raised.add(i.id);
    };
    if (input.stop_hook_active === true || existsSync(marker)) {
      rmSync(marker, { force: true });
      markRaised(readHeld(ctx.heldFile).filter(i => i.status === 'cleared'));
      writeJson(sessionFile, { ...session, raised: [...raised] });
      return null;
    }
    const checked = checkHeld(ctx, makeGh(ghUntil), now, { cache, until: ghUntil, items: readHeldBy(ctx, deadline) });
    writeJson(cacheFile, cache);
    // A question this message names counts as raised even when another check failed below.
    const cleared = checked.items.filter(i => i.status === 'cleared');
    markRaised(cleared);
    writeJson(sessionFile, { ...session, raised: [...raised] });
    const failed = checked.errors.filter(e => e.gh);
    if (failed.length) throw new Error(`no stop check, a held question could not be checked: ${failed[0].id}: ${failed[0].error}`);
    if (checked.timedOut) throw new Error('no stop check: a held check ran out of time');
    let due = cleared.filter(i => !raised.has(i.id));
    if (!due.length) return null;
    // Another session may have resolved one while gh ran: block only on what the file still says is cleared.
    const status = new Map(readHeld(ctx.heldFile).map(i => [i.id, i.status]));
    due = due.filter(i => status.get(i.id) === 'cleared');
    if (!due.length) return null;
    if (Date.now() >= deadline) throw new Error('no stop check: time budget used up');
    writeJson(marker, { at: iso(now) });
    return { decision: 'block', reason: stopReason(due, now) };
  }

  // Part of the budget is kept for the scan when it is due, so slow held checks cannot starve it.
  const gh = makeGh(ghUntil);
  const author = scanAuthor(ctx, gh);
  const checksUntil = scanIsDue(ctx, cache, now, author) ? ghUntil - Math.round(SCAN_SHARE * budget) : ghUntil;
  const checked = checkHeld(ctx, gh, now, { cache, until: checksUntil, items: readHeldBy(ctx, deadline) });
  const scanned = cachedScan(ctx, gh, now, cache, author);
  writeJson(cacheFile, cache);
  const failed = checked.errors.filter(e => e.gh);
  if (failed.length || scanned.error) {
    warn(`could not check ${[failed.length && `${failed.length} held question(s) (${failed[0].error})`, scanned.error && `pull requests (${scanned.error})`].filter(Boolean).join(' or ')}`);
  }
  // Read the held file again: a question another session resolved while gh ran is not shown, and a read that
  // ends past the deadline (this one, or an earlier one in checkHeld) means no notice and no notice record.
  const held = listHeld(ctx, readHeldBy(ctx, deadline));
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = scanned.items.filter(i => i.class === 'waiting');
  if (!cleared.length && !waiting.length && !stillHeld.length) return null;
  const sent = new Set(session.sent_cleared || []);
  // Items not yet shown in this session go first, so a long queue comes through over a few notices.
  const ordered = [...cleared.filter(i => !sent.has(i.id)), ...cleared.filter(i => sent.has(i.id))];
  if (event === 'UserPromptSubmit') {
    const recent = session.last_notice_at && now - Date.parse(session.last_notice_at) < NOTICE_EVERY_MS;
    if (recent && !ordered.some(i => !sent.has(i.id))) return null;
  }
  const { text, shown } = noticeText(ordered, waiting, stillHeld, now, session.shown || []);
  for (const i of ordered) if (shown.has(i.id)) sent.add(i.id);
  // The rotation order of pull requests and held questions: the ones just shown move to the end.
  const current = new Set([...waiting.map(prKey), ...stillHeld.map(i => i.id)]);
  const order = [...(session.shown || []).filter(k => current.has(k) && !shown.has(k)), ...[...shown].filter(k => current.has(k))];
  writeJson(sessionFile, { ...session, last_notice_at: iso(now), sent_cleared: [...sent], shown: order });
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

export async function runHook() {
  const warnings = [];
  try {
    const out = ownerQueueHook(JSON.parse((await readStdin()) || '{}'), line => warnings.push(line));
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
    if (warnings.length) process.stderr.write(`owner-queue: ${oneLine(warnings.join('; '))}\n`);
  } catch (err) {
    process.stderr.write(`owner-queue: skipped (${oneLine(err.message)})\n`);
  }
  process.exitCode = 0;
}

export { CLI_BUDGET_MS };

if (isMain(import.meta.url)) await runHook();
