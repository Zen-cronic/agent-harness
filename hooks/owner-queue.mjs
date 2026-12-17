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
//     the owner/repo#n of that link). Never blocks twice in a row. When a gh check fails, it does not block.
// Each held condition and the scan keep their own cached result in the state folder: 10 minutes, 2 minutes for
// an error. Each call has a time budget (8 s, or OWNER_QUEUE_BUDGET_MS) counted from the process start. The
// least recently checked condition goes first, and part of the budget is kept for the scan, so one slow check
// cannot starve the rest. When the budget runs out the hook uses the last cache or adds nothing.
// It fails open: on any error it writes one line to stderr and exits 0 without a block.
// Off switches: AGENT_HARNESS_OWNER_QUEUE=off, or "owner_queue": { "enabled": false } in the settings.
// For tests: OWNER_QUEUE_GH replaces gh, OWNER_QUEUE_NOW fixes the time, AGENT_HARNESS_STATE_DIR moves state.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { HARNESS_ROOT, configDir, expand, isMain, loadSettings, projectOf, projectStateDir, readJson, readStdin } from './lib.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CACHE_MS = 10 * MINUTE;
const ERROR_CACHE_MS = 2 * MINUTE;
const NOTICE_EVERY_MS = 30 * MINUTE;
const HOOK_BUDGET_MS = 8000;
const SCAN_SHARE = 0.4; // of the hook budget, kept for the scan when it is due
const CLI_BUDGET_MS = 120_000;
const DEFAULT_IDLE_HOURS = 4;
const CONTEXT_LIMIT = 9500;
const REASON_LIMIT = 4000;
const QUESTION_LIMIT = 300; // characters of a question in a notice or a stop reason
const PR_LIMIT = 1000; // open pull requests listed per repo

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

// A gh runner with a shared deadline. Each call gets the time left; a call past the deadline fails at once.
export function makeGh(deadline) {
  const bin = process.env.OWNER_QUEUE_GH || 'gh';
  return function gh(args) {
    const left = deadline - Date.now();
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

// { name, top, settings, oq, heldFile, stateDir }, or null outside a git repo with no --project.
// projectName is a settings name, as the hooks resolve it (the main checkout's folder name).
export function loadContext({ cwd = process.cwd(), projectName } = {}) {
  const here = projectOf(cwd);
  let name = projectName;
  let top = null;
  if (name) top = here?.name === name ? here.top : null;
  else if (here) ({ name, top } = here);
  else return null;
  const loaded = top ? loadSettings({ name, top }) : settingsByName(name);
  const settings = loaded?.settings || {};
  const oq = settings.owner_queue && typeof settings.owner_queue === 'object' ? settings.owner_queue : null;
  const stateDir = projectStateDir(name);
  const heldFile = oq?.held_file ? path.resolve(expand(String(oq.held_file))) : path.join(stateDir, 'held.jsonl');
  return { name, top, settings, oq, heldFile, stateDir };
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

const scanRepos = oq => (Array.isArray(oq?.repos) ? oq.repos.map(String).filter(r => /^[\w.-]+\/[\w.-]+$/.test(r)) : []);

// What a cached scan depends on: the effective repos, author and idle time, and the gh program
export function scanKey(ctx) {
  return JSON.stringify({
    repos: scanRepos(ctx?.oq), author: ctx?.oq?.author ? String(ctx.oq.author) : '@me', idle_ms: idleMsOf(ctx?.oq),
    gh: process.env.OWNER_QUEUE_GH || 'gh',
  });
}

// R1: the scan. Never throws: { generated_at, items, error?, incomplete?, incomplete_reason? }
// gh lists at most PR_LIMIT open pull requests per repo; a repo that reaches it makes the scan incomplete.
export function scan(ctx, gh, now = nowMs()) {
  const res = { generated_at: iso(now), items: [] };
  const repos = scanRepos(ctx?.oq);
  if (!repos.length) return res;
  const author = ctx.oq.author ? String(ctx.oq.author) : '@me';
  const idleMs = idleMsOf(ctx.oq);
  const incomplete = [];
  for (const repo of repos) {
    let prs;
    try {
      prs = ghJson(gh, ['pr', 'list', '--repo', repo, '--author', author, '--state', 'open', '--limit', String(PR_LIMIT),
        '--json', 'number,title,url,isDraft,mergeable,updatedAt,statusCheckRollup']);
    } catch (err) {
      res.error = `${repo}: ${oneLine(err.message)}`;
      if (err.timedOut) res.timedOut = true;
      if (err.notStarted) res.notStarted = true;
      return res;
    }
    if (Array.isArray(prs) && prs.length >= PR_LIMIT) {
      incomplete.push(`${repo}: ${PR_LIMIT} or more open pull requests, only the ${PR_LIMIT} newest were checked`);
      Object.assign(res, { incomplete: true, incomplete_reason: incomplete.join('; ') });
    }
    for (const pr of Array.isArray(prs) ? prs : []) {
      const c = classify(pr, now, idleMs);
      res.items.push({
        repo, number: pr.number, title: pr.title || '', url: pr.url || `https://github.com/${repo}/pull/${pr.number}`,
        draft: Boolean(pr.isDraft), class: c.class, reason: c.reason, updated_at: pr.updatedAt,
      });
    }
  }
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

// Append one line. A file that a sync left without a final newline gets one first.
function appendLine(file, obj) {
  mkdirSync(path.dirname(file), { recursive: true });
  let prefix = '';
  if (existsSync(file) && statSync(file).size > 0) {
    const text = readFileSync(file, 'utf8');
    if (!text.endsWith('\n')) prefix = '\n';
  }
  appendFileSync(file, `${prefix}${JSON.stringify(obj)}\n`);
}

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

// Cleared first, then held; never resolved
export function listHeld(ctx) {
  const items = readHeld(ctx.heldFile);
  return [...items.filter(i => i.status === 'cleared'), ...items.filter(i => i.status === 'held' || !i.status)];
}

const FAILED_RUN = ['failure', 'timed_out', 'startup_failure'];

// Is the condition true now? Throws on a gh error.
function conditionMet(cond, item, gh) {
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
  if (cond.kind === 'workflow-success') {
    const runs = ghJson(gh, ['run', 'list', '--repo', cond.repo, '--branch', cond.branch, '--workflow', cond.workflow,
      '--limit', '30', '--json', 'status,conclusion,createdAt,updatedAt']);
    // The latest run by start time, queued and running ones included, must itself have finished with success.
    const all = (Array.isArray(runs) ? runs : []).slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const latest = all[0];
    if (!latest || String(latest.status).toLowerCase() !== 'completed' || String(latest.conclusion).toLowerCase() !== 'success') return false;
    // A failure counts from when it finished, so a slow failed run that ends after the success still holds it.
    const failedAt = Math.max(0, ...all
      .filter(r => String(r.status).toLowerCase() === 'completed' && FAILED_RUN.includes(String(r.conclusion).toLowerCase()))
      .map(r => Date.parse(r.updatedAt) || 0));
    return Date.parse(latest.updatedAt) > Math.max(Date.parse(item.added_at) || 0, failedAt);
  }
  return false;
}

const conditionKey = (cond, it) => (cond.kind === 'workflow-success' ? `${it.unblock}|${it.added_at}` : it.unblock);

// Is a cached result still good? 10 minutes for an answer, 2 for an error.
const fresh = (entry, now, ttl) => Boolean(entry?.at) && now - Date.parse(entry.at) < ttl;
const freshCondition = (entry, now) => fresh(entry, now, entry?.error ? ERROR_CACHE_MS : CACHE_MS);

function remember(cache, key, data, now) {
  cache.seq = (Number(cache.seq) || 0) + 1;
  cache.conditions = { ...cache.conditions, [key]: { at: iso(now), seq: cache.seq, ...data } };
}

// R2: evaluate held items. Appends a cleared line for each condition now true. Items that share a condition
// are checked once.
// With opts.cache (an object this updates), each condition keeps its own result: a fresh one is reused, and
// the least recently checked condition goes first. opts.until is a Date.now() time after which no check
// starts; the ones left wait for the next call.
// Returns { cleared, errors: [{ id, error, gh }], timedOut, skipped }. gh is true for a gh failure in this
// call, false for a condition that cannot be read. Never throws on a gh error.
export function checkHeld(ctx, gh, now = nowMs(), { cache = null, until = Infinity } = {}) {
  const res = { cleared: [], errors: [], timedOut: false, skipped: 0 };
  const groups = new Map();
  for (const it of readHeld(ctx.heldFile)) {
    if (it.status && it.status !== 'held') continue;
    const cond = parseUnblock(it.unblock);
    if (!cond) { res.errors.push({ id: it.id, error: `unknown condition "${it.unblock}"`, gh: false }); continue; }
    if (cond.kind === 'manual') continue;
    const key = conditionKey(cond, it);
    if (!groups.has(key)) groups.set(key, { key, cond, items: [] });
    groups.get(key).items.push(it);
  }
  const order = [...groups.values()];
  if (cache) {
    const seqOf = g => Number(cache.conditions?.[g.key]?.seq ?? -1);
    order.sort((a, b) => seqOf(a) - seqOf(b));
  }
  for (const g of order) {
    if (cache && freshCondition(cache.conditions?.[g.key], now)) continue;
    if (Date.now() >= until) { res.skipped++; continue; }
    let met;
    try {
      met = conditionMet(g.cond, g.items[0], gh);
    } catch (err) {
      if (err.notStarted) { res.skipped++; continue; }
      if (err.timedOut) res.timedOut = true;
      const error = oneLine(err.message);
      for (const it of g.items) res.errors.push({ id: it.id, error, gh: true });
      if (cache) remember(cache, g.key, { error }, now);
      continue;
    }
    if (cache) remember(cache, g.key, { met }, now);
    if (!met) continue;
    for (const it of g.items) {
      const patch = { id: it.id, status: 'cleared', cleared_at: iso(now) };
      appendLine(ctx.heldFile, patch);
      res.cleared.push({ ...it, ...patch });
    }
  }
  if (cache?.conditions) {
    cache.conditions = Object.fromEntries(Object.entries(cache.conditions).filter(([k]) => groups.has(k)));
  }
  return res;
}

// The owner/repo#n of an item's own link (a pull request or an issue), or null
export function refOf(item) {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/.exec(item.link || '');
  return m ? `${m[1]}#${m[2]}` : null;
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Does the text name the item? Its full link, or the owner/repo#n of that link, standing on its own: no name
// character just before it (other-org/app#1 is not org/app#1) and no digit after it (#12 is not #1).
// Naming only the blocker does not count: it says nothing about the question.
export function mentions(text, item) {
  const s = String(text || '');
  return [String(item.link || '').trim(), refOf(item)].filter(Boolean)
    .some(k => new RegExp(`(?<![\\w.-])${escapeRe(k)}(?!\\d)`).test(s));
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

// Slack mrkdwn for the owner's self-DM, or '' when nothing waits and every check ran. Runs check first, then
// the scan. A scan or held check that failed, or a scan that hit the limit, adds a "_Could not check: ..._"
// line, and that line alone is enough to print the digest, so a failure never reads as an empty queue.
export function digest(ctx, gh, now = nowMs()) {
  const checked = checkHeld(ctx, gh, now);
  const scanned = scan(ctx, gh, now);
  const idleMs = idleMsOf(ctx.oq);
  const held = listHeld(ctx);
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = scanned.items.filter(i => i.class === 'waiting');
  const blocked = scanned.items.filter(i => i.class === 'blocked');
  const oldHeld = stillHeld.filter(i => now - (Date.parse(i.added_at) || now) >= idleMs);
  const problems = [
    ...(scanned.error ? [`pull requests in ${scanned.error}`] : []),
    ...(scanned.incomplete ? [`every pull request (${scanned.incomplete_reason})`] : []),
    ...checked.errors.map(e => `held question ${e.id} (${e.error})`),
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
const safeId = s => String(s || 'no-session').replace(/[^\w.-]/g, '_');

function writeJson(file, obj) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(obj) + '\n');
}

// Is a fresh scan needed? Not without repos, and not while a result or an error for these settings is fresh.
function scanIsDue(ctx, cache, now) {
  if (!scanRepos(ctx.oq).length) return false;
  const key = scanKey(ctx);
  if (cache.scan?.key === key && fresh(cache.scan, now, CACHE_MS)) return false;
  if (cache.scan_error?.key === key && fresh(cache.scan_error, now, ERROR_CACHE_MS)) return false;
  return true;
}

// The scan through the cache, which is keyed on the settings it used. A failed or unfinished scan falls back
// to the last result for the same settings, whatever its age. Returns { items, error? }.
function cachedScan(ctx, gh, now, cache) {
  if (!scanRepos(ctx.oq).length) return { items: [] };
  const key = scanKey(ctx);
  const last = cache.scan?.key === key ? cache.scan : null;
  const lastItems = last?.items || [];
  if (last && fresh(last, now, CACHE_MS)) return { items: lastItems };
  if (cache.scan_error?.key === key && fresh(cache.scan_error, now, ERROR_CACHE_MS)) return { items: lastItems };
  const res = scan(ctx, gh, now);
  if (res.error && res.notStarted) return { items: lastItems }; // no time left to start: try again next call
  if (res.error) {
    cache.scan_error = { at: iso(now), key, error: res.error };
    return { items: lastItems, error: res.error };
  }
  cache.scan = { at: iso(now), key, items: res.items };
  delete cache.scan_error;
  return { items: res.items };
}

const clip = (s, n) => {
  const t = oneLine(s);
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};

// Rows in order until the text would pass the limit. Rows left out are counted in a "+N more" line that says
// where to see them. Returns { text, shown: the ids of the held items shown }.
function fitRows(head, rows, tail, limit) {
  const more = n => `+${n} more: run node "${HELD_CLI}" list` +
    (rows.some(r => r.pr) ? ` (and node "${SCAN_CLI}" scan for pull requests)` : '');
  const room = limit - head.length - tail.length - more(rows.length).length - 2;
  const lines = [];
  const shown = new Set();
  let used = 0;
  for (const r of rows) {
    if (used + r.line.length + 1 > room) break;
    lines.push(r.line);
    used += r.line.length + 1;
    if (r.id) shown.add(r.id);
  }
  if (lines.length < rows.length) lines.push(more(rows.length - lines.length));
  return { text: [head, ...lines].join('\n') + tail, shown };
}

function noticeText(cleared, waiting, held, now) {
  const rows = [
    ...cleared.map(i => ({ id: i.id, line: `- blocker cleared, ask again now: ${clip(i.question, QUESTION_LIMIT)} ${i.link} (id ${i.id})` })),
    ...waiting.map(i => ({ pr: true, line: `- ${i.repo}#${i.number} ${clip(i.title, QUESTION_LIMIT)} ${i.url} (${i.reason})` })),
    ...held.map(i => ({ id: i.id, line: `- held: ${clip(i.question, QUESTION_LIMIT)} ${i.link} (waiting for ${i.unblock}, held ${duration(now - (Date.parse(i.added_at) || now))}, id ${i.id})` })),
  ];
  const tail = '\n\nStart your next status update with these items and their links. ' +
    (cleared.length ? 'Ask each question whose blocker cleared again now. ' : '') +
    `When the owner answers a held question, run: node "${HELD_CLI}" resolve <id>`;
  return fitRows('Waiting on you:', rows, tail, CONTEXT_LIMIT);
}

function stopReason(items, now) {
  const rows = items.map(i => ({
    id: i.id,
    line: `- ${clip(i.question, QUESTION_LIMIT)} ${i.link} (blocker cleared: ${i.unblock}, ${duration(now - (Date.parse(i.cleared_at) || now))} ago; id ${i.id})`,
  }));
  const head = `owner-queue: ${items.length === 1 ? 'a held question is' : 'held questions are'} unblocked and not yet asked again in this session.`;
  const tail = '\n\nPut each question to the owner again now, at the top of your reply, with its link. ' +
    `When the owner answers, run: node "${HELD_CLI}" resolve <id>. This check blocks only once in a row.`;
  return fitRows(head, rows, tail, REASON_LIMIT).text;
}

// When this hook process started: the time budget covers loading settings and finding the repo too.
const startedAt = () => Math.min(Date.now(), Math.floor(performance.timeOrigin || Date.now()));

// One hook call. Returns the JSON to print, or null. warn(line) reports a problem that did not stop the call.
export function ownerQueueHook(input, warn = () => {}) {
  if (String(process.env.AGENT_HARNESS_OWNER_QUEUE || '').toLowerCase() === 'off') return null;
  const event = input.hook_event_name;
  if (!['SessionStart', 'UserPromptSubmit', 'Stop'].includes(event)) return null;
  const ctx = loadContext({ cwd: input.cwd || process.cwd() });
  if (!ctx || ctx.oq?.enabled === false) return null;
  const now = nowMs();
  const budget = budgetMs(HOOK_BUDGET_MS);
  const deadline = startedAt() + budget;
  const cacheFile = path.join(ctx.stateDir, 'owner-queue-cache.json');
  const cache = readJson(cacheFile, {});
  const sessionFile = path.join(ctx.stateDir, 'owner-queue-sessions', `${safeId(input.session_id)}.json`);
  const session = readJson(sessionFile, {});

  if (event === 'Stop') {
    // A block is followed by one free stop (stop_hook_active, or the marker), so it never blocks twice in a
    // row. Only a message that names an item marks it raised; a block alone does not.
    const marker = path.join(ctx.stateDir, 'owner-queue-sessions', `${safeId(input.session_id)}.blocked`);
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
    const checked = checkHeld(ctx, makeGh(deadline), now, { cache, until: deadline });
    writeJson(cacheFile, cache);
    const failed = checked.errors.filter(e => e.gh);
    if (failed.length) throw new Error(`no stop check, a held question could not be checked: ${failed[0].id}: ${failed[0].error}`);
    const cleared = readHeld(ctx.heldFile).filter(i => i.status === 'cleared');
    markRaised(cleared);
    writeJson(sessionFile, { ...session, raised: [...raised] });
    const due = cleared.filter(i => !raised.has(i.id));
    if (!due.length) return null;
    writeJson(marker, { at: iso(now) });
    return { decision: 'block', reason: stopReason(due, now) };
  }

  // Part of the budget is kept for the scan when it is due, so slow held checks cannot starve it.
  const checksUntil = scanIsDue(ctx, cache, now) ? deadline - Math.round(SCAN_SHARE * budget) : deadline;
  const checked = checkHeld(ctx, makeGh(checksUntil), now, { cache, until: checksUntil });
  const scanned = cachedScan(ctx, makeGh(deadline), now, cache);
  writeJson(cacheFile, cache);
  const failed = checked.errors.filter(e => e.gh);
  if (failed.length || scanned.error) {
    warn(`could not check ${[failed.length && `${failed.length} held question(s) (${failed[0].error})`, scanned.error && `pull requests (${scanned.error})`].filter(Boolean).join(' or ')}`);
  }
  const held = listHeld(ctx);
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
  const { text, shown } = noticeText(ordered, waiting, stillHeld, now);
  for (const i of ordered) if (shown.has(i.id)) sent.add(i.id);
  writeJson(sessionFile, { ...session, last_notice_at: iso(now), sent_cleared: [...sent] });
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
