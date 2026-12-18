#!/usr/bin/env node
// Owner queue: nothing that waits on the owner stays unseen. This file is both the hook and the shared code
// behind scripts/owner-queue.mjs (scan, digest) and scripts/held.mjs (held questions).
//
// The hook runs on SessionStart only, any source (Claude Code and Codex read the same stdin and stdout shapes).
// It checks the held questions, scans the owner's pull requests, and adds context that starts with
// "Waiting on you:": held questions whose blocker cleared, then green and idle pull requests, then questions
// still held. Nothing when all three are empty.
// One deadline bounds each run: 8 s (OWNER_QUEUE_BUDGET_MS) from the process start, finding the repo included.
// gh calls run a few at a time, with a slot kept for each kind (held checks, scan), and every call still running
// at the deadline is stopped with its process group; the process exits once its output is written. A check the
// deadline cut off is "not checked this time", never a failure; it is checked again on the next run.
// It fails open: on any error it writes one line to stderr and exits 0. A held file that cannot be read or
// appended to is one such line, and the pull requests still show.
// Off switches: AGENT_HARNESS_OWNER_QUEUE=off, or "owner_queue": { "enabled": false } in the settings.
// For tests: OWNER_QUEUE_GH replaces gh, OWNER_QUEUE_NOW fixes the time, AGENT_HARNESS_STATE_DIR moves state.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import {
  HARNESS_ROOT, configDir, expand, isMain, loadSettings, projectOf, projectOfBy, projectStateFolder, readStdin,
} from './lib.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const HOOK_BUDGET_MS = 8000;
export const CLI_BUDGET_MS = 120_000;
const GH_AT_ONCE = 4; // gh calls running at the same time
const GH_PER_KIND = GH_AT_ONCE - 1; // of those, the most one kind (held checks or the scan) may take
const GH_OUTPUT_LIMIT = 32 * 1024 * 1024;
const DEFAULT_IDLE_HOURS = 4;
const CONTEXT_LIMIT = 9500;
const CLEARED_SHARE = 0.5; // of a notice, the most that cleared questions may fill
const QUESTION_LIMIT = 300; // characters of a question in a notice
const LINK_LIMIT = 500; // characters of a link in a notice
const PR_LIMIT = 1000; // open pull requests listed per repo
const NOT_CHECKED = 'not checked: time budget used up';
const NO_AUTHOR = 'not scanned: set owner_queue.author to your GitHub login to scan pull requests';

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

// When this process started: the deadline covers loading settings and finding the repo too.
export const startedAt = () => Math.min(Date.now(), Math.floor(performance.timeOrigin || Date.now()));

// gh

const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

// One gh call, stopped at the deadline. Resolves { ok, out } or { ok: false, error, timedOut? }; never rejects.
// gh runs in its own process group, and the whole group is stopped, so a child of gh that holds its output
// cannot outlive the call; our ends of its pipes are closed too, for a child that left the group.
function runGh(bin, args, deadline) {
  return new Promise(resolve => {
    const left = Math.floor(deadline - Date.now());
    if (left <= 0) { resolve({ ok: false, timedOut: true, error: NOT_CHECKED }); return; }
    let settled = false;
    let timer;
    const done = r => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    let child;
    const stop = () => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      child.stdout.destroy();
      child.stderr.destroy();
    };
    try {
      child = spawn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
      });
    } catch (e) {
      done({ ok: false, error: oneLine(e.message) });
      return;
    }
    timer = setTimeout(() => {
      stop();
      done({ ok: false, timedOut: true, error: NOT_CHECKED });
    }, Math.min(left, 2 ** 31 - 1));
    const out = [];
    let size = 0;
    let err = '';
    child.stdout.on('data', d => {
      size += d.length;
      if (size <= GH_OUTPUT_LIMIT) out.push(d);
      else { stop(); done({ ok: false, error: `gh ${args.slice(0, 2).join(' ')}: output too large` }); }
    });
    child.stderr.on('data', d => { if (err.length < 4096) err += d; });
    child.on('error', e => done({ ok: false, error: e.code === 'ENOENT' ? `${bin} not found` : oneLine(e.message) }));
    child.on('close', code => {
      if (code === 0) { done({ ok: true, out: Buffer.concat(out).toString('utf8') }); return; }
      const first = err.split('\n').find(l => l.trim()) || `exit ${code}`;
      done({ ok: false, error: `gh ${args.slice(0, 2).join(' ')}: ${oneLine(first)}` });
    });
  });
}

// A gh runner with one deadline: at most GH_AT_ONCE calls run at a time, and a call still waiting for its turn
// at the deadline never starts. gh(args, kind): one kind ('held' or 'scan') takes at most GH_PER_KIND of them,
// so calls of one kind that hang always leave the other kind a slot.
export function makeGh(deadline) {
  const bin = process.env.OWNER_QUEUE_GH || 'gh';
  let running = 0;
  const byKind = new Map();
  const queue = [];
  const busy = kind => running >= GH_AT_ONCE || (byKind.get(kind) || 0) >= GH_PER_KIND;
  return async function gh(args, kind = '') {
    while (busy(kind)) await new Promise(r => queue.push(r));
    running++;
    byKind.set(kind, (byKind.get(kind) || 0) + 1);
    try {
      return await runGh(bin, args, deadline);
    } finally {
      running--;
      byKind.set(kind, byKind.get(kind) - 1);
      queue.splice(0).forEach(r => r()); // every waiter looks again: the free slot may suit only another kind
    }
  };
}

async function ghJson(gh, args, kind) {
  const r = await gh(args, kind);
  if (!r.ok) throw Object.assign(new Error(r.error), { timedOut: Boolean(r.timedOut) });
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

export const CONFLICT_LABEL = 'Merge conflict: agent merges the base in now, pre-approved, no need to ask';

const names = list => [...new Set(list)].slice(0, 3).join(', ') + (new Set(list).size > 3 ? ', ...' : '');

// R1: one class per pull request, with a short reason
export function classify(pr, now, idleMs) {
  const checks = summarizeChecks(pr.statusCheckRollup);
  const conflict = String(pr.mergeable || '').toUpperCase() === 'CONFLICTING';
  const idle = now - Date.parse(pr.updatedAt);
  const draft = pr.isDraft ? 'draft, ' : '';
  if (conflict || checks.failed.length) {
    const why = [conflict && 'merge conflict', checks.failed.length && `failed check: ${names(checks.failed)}`].filter(Boolean);
    return { class: 'blocked', conflict, reason: draft + why.join('; ') };
  }
  if (checks.pending.length) return { class: 'in_progress', reason: `${draft}checks pending: ${names(checks.pending)}` };
  const green = checks.count ? 'checks green' : 'no checks';
  if (idle >= idleMs) return { class: 'waiting', reason: `${draft}${green}, idle ${duration(idle)}` };
  return { class: 'in_progress', reason: `${draft}${green}, updated ${duration(idle)} ago` };
}

const scanRepos = oq => (Array.isArray(oq?.repos) ? [...new Set(oq.repos.map(String).filter(r => /^[\w.-]+\/[\w.-]+$/.test(r)))] : []);

// One repo's open pull requests by the author, each with its class. Throws on a gh error.
// Returns { items, incomplete: a reason when the repo reached PR_LIMIT, else null }.
async function scanRepo(ctx, gh, repo, author, now) {
  const idleMs = idleMsOf(ctx.oq);
  const prs = await ghJson(gh, ['pr', 'list', '--repo', repo, '--author', author, '--state', 'open', '--limit', String(PR_LIMIT),
    '--json', 'number,title,url,isDraft,mergeable,updatedAt,statusCheckRollup'], 'scan');
  const list = Array.isArray(prs) ? prs : [];
  const items = list.map(pr => {
    const c = classify(pr, now, idleMs);
    return {
      repo, number: pr.number, title: pr.title || '', url: pr.url || `https://github.com/${repo}/pull/${pr.number}`,
      draft: Boolean(pr.isDraft), class: c.class, conflict: Boolean(c.conflict), reason: c.reason, updated_at: pr.updatedAt,
    };
  });
  const incomplete = list.length >= PR_LIMIT ? `${repo}: ${PR_LIMIT} or more open pull requests, only the ${PR_LIMIT} newest were checked` : null;
  return { items, incomplete };
}

// R1: the scan. Never throws: { generated_at, items, skipped?, error?, errors?, incomplete?, incomplete_reason? }
// owner_queue.author is required: without it no repo is scanned and skipped says to set it. Each repo stands
// alone: one that fails is listed in errors ({ repo, error }) and the others still count; error joins those
// into one line. A repo that reaches PR_LIMIT makes the scan incomplete.
export async function scan(ctx, gh, now = nowMs()) {
  const res = { generated_at: iso(now), items: [] };
  const repos = scanRepos(ctx?.oq);
  if (!repos.length) return res;
  const author = ctx.oq.author ? oneLine(ctx.oq.author) : '';
  if (!author) return { ...res, skipped: NO_AUTHOR };
  const results = await Promise.all(repos.map(repo => scanRepo(ctx, gh, repo, author, now).then(r => ({ repo, ...r }),
    err => ({ repo, error: oneLine(err.message) }))));
  const incomplete = results.filter(r => r.incomplete).map(r => r.incomplete);
  const errors = results.filter(r => r.error).map(({ repo, error }) => ({ repo, error }));
  res.items = results.flatMap(r => r.items || []);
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
];

// "manual", "pr-merged:o/r#12" or "checks-green:o/r#12", else null (not supported)
export function parseUnblock(text) {
  const s = String(text || '').trim();
  if (s === 'manual') return { kind: 'manual' };
  for (const [kind, re] of CONDITIONS) {
    const m = re.exec(s);
    if (m) return { kind, repo: m[1], number: Number(m[2]) };
  }
  return null;
}

// Fold lines by id. A status never moves back (held, cleared, resolved), so line order after a sync merge
// does not matter; the first cleared_at is kept. A line that does not parse, has no id, or names a status
// other than those three is skipped and counted, and stays in the file. Returns { items (first-seen order),
// skipped }.
export function parseHeld(text) {
  const byId = new Map();
  let skipped = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { skipped++; continue; }
    if (!o || typeof o !== 'object' || Array.isArray(o) || !o.id) { skipped++; continue; }
    if ('status' in o && !Object.hasOwn(RANK, o.status)) { skipped++; continue; }
    const prev = byId.get(o.id);
    if (!prev) { byId.set(o.id, { ...o }); continue; }
    const merged = { ...prev, ...o };
    if ((RANK[prev.status] ?? 0) > (RANK[o.status] ?? 0)) merged.status = prev.status;
    if (prev.cleared_at) merged.cleared_at = prev.cleared_at;
    byId.set(o.id, merged);
  }
  return { items: [...byId.values()], skipped };
}

// The held file's text; '' only when the file does not exist. Any other error (a path through a file, no
// permission) throws, so a broken setting never reads as an empty queue.
function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw new Error(`cannot read the held file ${file}: ${err.code || err.message}`);
  }
}

export const readHeld = file => parseHeld(readText(file)).items.filter(i => i.question);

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

const hostName = () => os.hostname().split('.')[0] || 'unknown-host';

// Returns the new id. Throws on a missing question or link, or an unknown condition.
export function addHeld(ctx, { link, question, unblock = 'manual' }, now = nowMs()) {
  if (!String(question || '').trim()) throw new Error('--question is required: the item is the question to ask again');
  if (!String(link || '').trim()) throw new Error('--link is required: the pull request, issue or run the question is about');
  if (!parseUnblock(unblock)) {
    throw new Error(`unknown --unblock condition "${unblock}". Use manual, pr-merged:<owner/repo>#<n> or checks-green:<owner/repo>#<n>`);
  }
  const stamp = iso(now).replace(/[-:]/g, '').slice(0, 13); // 20260310T1500
  const id = `h-${stamp}-${randomBytes(3).toString('hex')}`;
  appendLines(ctx.heldFile, [{
    id, added_at: iso(now), link: String(link).trim(), question: oneLine(question), unblock: String(unblock).trim(),
    status: 'held', host: hostName(),
  }]);
  return id;
}

// Marks the item resolved by appending a patch line; the file is never rewritten. Throws on an unknown id.
export function resolveHeld(ctx, id, now = nowMs()) {
  const it = readHeld(ctx.heldFile).find(i => i.id === id);
  if (!it) throw new Error(`no held item with id ${id}`);
  const patch = { id, status: 'resolved', resolved_at: iso(now) };
  appendLines(ctx.heldFile, [patch]);
  return { ...it, ...patch };
}

// Cleared first, then held; never resolved.
export function listHeld(ctx, items = readHeld(ctx.heldFile)) {
  return [...items.filter(i => i.status === 'cleared'), ...items.filter(i => i.status === 'held' || !i.status)];
}

// Is a held item's condition one this version can check? manual counts; an old or unknown one does not.
const unsupported = it => !parseUnblock(it.unblock);

// Is the condition true now? Throws on a gh error.
async function conditionMet(cond, gh) {
  if (cond.kind === 'pr-merged') {
    const pr = await ghJson(gh, ['pr', 'view', String(cond.number), '--repo', cond.repo, '--json', 'state,mergedAt'], 'held');
    return String(pr.state || '').toUpperCase() === 'MERGED' || Boolean(pr.mergedAt);
  }
  if (cond.kind === 'checks-green') {
    const pr = await ghJson(gh, ['pr', 'view', String(cond.number), '--repo', cond.repo, '--json', 'statusCheckRollup'], 'held');
    const sum = summarizeChecks(pr.statusCheckRollup);
    return sum.count > 0 && !sum.failed.length && !sum.pending.length;
  }
  return false;
}

// R2: check every held item. Items that share a condition are checked once, with one gh call. The cleared
// lines for every condition now true go out in one append at the end.
// Returns { cleared, errors: [{ id, error }], notChecked: [{ id, error }], unsupported: [{ id, unblock }] }.
// notChecked lists the items the deadline left out; unsupported, the items whose condition this version
// cannot check (they stay held, never fail). cleared holds only items still cleared after the write, so an
// item another session resolved meanwhile is not reported. Never throws on a gh error.
export async function checkHeld(ctx, gh, now = nowMs()) {
  const res = { cleared: [], errors: [], notChecked: [], unsupported: [] };
  const groups = new Map();
  for (const it of readHeld(ctx.heldFile)) {
    if (it.status && it.status !== 'held') continue;
    const cond = parseUnblock(it.unblock);
    if (!cond) { res.unsupported.push({ id: it.id, unblock: String(it.unblock || '') }); continue; }
    if (cond.kind === 'manual') continue;
    if (!groups.has(it.unblock)) groups.set(it.unblock, { cond, items: [] });
    groups.get(it.unblock).items.push(it);
  }
  const results = await Promise.all([...groups.values()].map(g => conditionMet(g.cond, gh).then(met => ({ g, met }),
    err => ({ g, err }))));
  const patches = [];
  for (const { g, met, err } of results) {
    for (const it of g.items) {
      if (err?.timedOut) res.notChecked.push({ id: it.id, error: NOT_CHECKED });
      else if (err) res.errors.push({ id: it.id, error: oneLine(err.message) });
      else if (met) patches.push({ id: it.id, status: 'cleared', cleared_at: iso(now) });
    }
  }
  if (patches.length) {
    appendLines(ctx.heldFile, patches);
    const after = new Map(readHeld(ctx.heldFile).map(i => [i.id, i])); // lines another session wrote meanwhile count too
    res.cleared = patches.map(p => after.get(p.id)).filter(i => i?.status === 'cleared');
  }
  return res;
}

// The owner/repo#n of an item's own link (a pull request or an issue), or null
export function refOf(item) {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/.exec(item.link || '');
  return m ? `${m[1]}#${m[2]}` : null;
}

// Checks the held questions and scans at the same time; the two stand alone. A held file that cannot be read
// or appended to does not lose the scan: it comes back once, as heldError, with no held items. The held file is
// read again after the checks, so a question resolved meanwhile is not shown.
// Returns { checked, scanned, held (listHeld order), skipped (unreadable lines), heldError }.
async function checkAndScan(ctx, gh, now) {
  const [c, s] = await Promise.allSettled([checkHeld(ctx, gh, now), scan(ctx, gh, now)]);
  const checked = c.value || { cleared: [], errors: [], notChecked: [], unsupported: [] };
  let heldError = c.status === 'rejected' ? oneLine(c.reason?.message) : null;
  let held = [];
  let skipped = 0;
  try {
    const parsed = parseHeld(readText(ctx.heldFile));
    held = listHeld(ctx, parsed.items.filter(i => i.question));
    skipped = parsed.skipped;
  } catch (err) {
    heldError ||= oneLine(err.message);
  }
  return { checked, scanned: s.value, held, skipped, heldError };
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

// The digest when it could not run at all (settings that do not parse, no project, a held file it cannot
// read): the date line and one "_Could not check: ..._" line, so a scheduler that skips an empty digest still
// posts the failure.
export function digestFailure(what, now = nowMs()) {
  return `*Waiting on you: ${dateLine(now, null)}*\n\n_Could not check: ${slackSafe(what)}_\n`;
}

const heldFor = (it, now) => duration(now - (Date.parse(it.added_at) || now));
const NOT_SUPPORTED = 'not supported, resolve it by hand';

// Slack mrkdwn for the owner's self-DM, or '' when nothing waits and every check ran. Checks the held
// questions and scans at the same time. A repo or held check that failed or that the deadline left out, a scan
// that hit the limit or was skipped, and lines of the held file that cannot be read (one line with their count)
// add a "_Could not check: ..._" line, and that line alone is enough to print the digest, so a failure never
// reads as an empty queue. A held file that cannot be read or appended to is one more such line; the pull
// requests still show.
export async function digest(ctx, gh, now = nowMs()) {
  const { checked, scanned, held, skipped: unreadable, heldError } = await checkAndScan(ctx, gh, now);
  const idleMs = idleMsOf(ctx.oq);
  const open = new Set(held.map(i => i.id));
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = scanned.items.filter(i => i.class === 'waiting');
  const blocked = scanned.items.filter(i => i.class === 'blocked');
  const oldHeld = stillHeld.filter(i => now - (Date.parse(i.added_at) || now) >= idleMs);
  const problems = [
    ...(heldError ? [`held questions (${heldError})`] : []),
    ...(unreadable ? [`${unreadable} line(s) of the held file, which are not valid items (they stay in the file; see held.mjs list)`] : []),
    ...(scanned.skipped ? [`pull requests (${scanned.skipped})`] : []),
    ...(scanned.errors || []).map(e => `pull requests in ${e.repo} (${e.error})`),
    ...(scanned.incomplete ? [`every pull request (${scanned.incomplete_reason})`] : []),
    ...[...checked.errors, ...checked.notChecked].filter(e => open.has(e.id)).map(e => `held question ${e.id} (${e.error})`),
  ];
  if (!cleared.length && !waiting.length && !blocked.length && !oldHeld.length && !problems.length) return '';
  let lines = [`*Waiting on you: ${dateLine(now, ctx.oq)}*`];
  // concat, not push(...rows): a section may hold more rows than a function takes arguments
  const section = (label, rows) => {
    if (rows.length) lines = lines.concat('', `_${label}_`, rows);
  };
  const bullet = (title, url, reason) => `• ${slackSafe(title)} ${slackSafe(url)} (${slackSafe(reason)})`;
  section('Blocker cleared, ask again', cleared.map(i => bullet(i.question, i.link, `blocker cleared: ${i.unblock}`)));
  section('Green and idle, waiting on you', waiting.map(i => bullet(i.title, i.url, i.reason)));
  // A merge conflict is agent work, not an owner decision: merging the base into the PR branch is pre-approved
  // (review-lgtm, "Conflicts with the base"), so the label tells the agent to do it now rather than ask.
  section(CONFLICT_LABEL, blocked.filter(i => i.conflict).map(i => bullet(i.title, i.url, i.reason)));
  section('Blocked', blocked.filter(i => !i.conflict).map(i => bullet(i.title, i.url, i.reason)));
  section('Still held on a question', stillHeld.map(i => bullet(i.question, i.link,
    unsupported(i) ? `held ${heldFor(i, now)}, condition ${i.unblock} ${NOT_SUPPORTED}` : `held ${heldFor(i, now)}`)));
  if (problems.length) {
    lines.push('', ...problems.slice(0, MAX_PROBLEM_LINES).map(p => `_Could not check: ${slackSafe(p)}_`));
    if (problems.length > MAX_PROBLEM_LINES) lines.push(`_Could not check: ${problems.length - MAX_PROBLEM_LINES} more_`);
  }
  return lines.join('\n') + '\n';
}

// Hook

const HELD_CLI = path.join(HARNESS_ROOT, 'scripts', 'held.mjs');
const SCAN_CLI = path.join(HARNESS_ROOT, 'scripts', 'owner-queue.mjs');

const clip = (s, n) => {
  const t = oneLine(s);
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};

// A link longer than LINK_LIMIT is shown as the owner/repo#n of its pull request or issue, else as its start.
// The row's id still leads to the full link (held.mjs list).
function linkText(link) {
  const l = oneLine(link);
  if (l.length <= LINK_LIMIT) return l;
  const ref = refOf({ link: l });
  return ref ? `${ref} (long link shortened, see held.mjs list)` : `${l.slice(0, LINK_LIMIT - 3)}...`;
}

// The notice: cleared questions first, filling at most CLEARED_SHARE of it, then waiting pull requests, then
// held questions. A row that does not fit is left out and the next ones are still tried, so one long row
// cannot hide the rest; rows left out are counted in a "+N more" line that says where to see them.
function noticeText(cleared, waiting, held, now) {
  let clearedRoom = Math.floor(CLEARED_SHARE * CONTEXT_LIMIT);
  const rows = [
    ...cleared.map(i => {
      const line = `- blocker cleared, ask again now: ${clip(i.question, QUESTION_LIMIT)} ${linkText(i.link)} (id ${i.id})`;
      const fits = line.length + 1 <= clearedRoom;
      if (fits) clearedRoom -= line.length + 1;
      return { line, fits };
    }),
    ...waiting.map(i => ({ fits: true, line: `- ${i.repo}#${i.number} ${clip(i.title, QUESTION_LIMIT)} ${linkText(i.url)} (${i.reason})` })),
    ...held.map(i => ({
      fits: true,
      line: `- held: ${clip(i.question, QUESTION_LIMIT)} ${linkText(i.link)} (waiting for ${clip(i.unblock, QUESTION_LIMIT)}` +
        `${unsupported(i) ? `: ${NOT_SUPPORTED}` : ''}, held ${heldFor(i, now)}, id ${i.id})`,
    })),
  ];
  const head = 'Waiting on you:';
  const tail = '\n\nStart your next status update with these items and their links. ' +
    (cleared.length ? 'Ask each question whose blocker cleared again now. ' : '') +
    `When the owner answers a held question, run: node "${HELD_CLI}" resolve <id>`;
  const more = n => `+${n} more: run node "${HELD_CLI}" list` + (waiting.length ? ` (and node "${SCAN_CLI}" scan for pull requests)` : '');
  const room = CONTEXT_LIMIT - head.length - tail.length - more(rows.length).length - 2;
  const lines = [];
  let used = 0;
  for (const r of rows) {
    if (!r.fits || used + r.line.length + 1 > room) continue;
    lines.push(r.line);
    used += r.line.length + 1;
  }
  if (lines.length < rows.length) lines.push(more(rows.length - lines.length));
  return [head, ...lines].join('\n') + tail;
}

// One SessionStart run. Returns the JSON to print, or null. warn(line) reports a problem that did not stop it.
export async function ownerQueueHook(input, warn = () => {}) {
  if (String(process.env.AGENT_HARNESS_OWNER_QUEUE || '').toLowerCase() === 'off') return null;
  if (input.hook_event_name !== 'SessionStart') return null;
  const deadline = startedAt() + budgetMs(HOOK_BUDGET_MS);
  const ctx = loadContext({ cwd: input.cwd || process.cwd(), deadline });
  if (!ctx || ctx.oq?.enabled === false) return null;
  const now = nowMs();
  const { checked, scanned, held, heldError } = await checkAndScan(ctx, makeGh(deadline), now);
  const problems = [
    heldError && `held questions (${heldError})`,
    checked.errors.length && `${checked.errors.length} held question(s) (${checked.errors[0].error})`,
    checked.notChecked.length && `${checked.notChecked.length} held question(s) (${NOT_CHECKED})`,
    scanned.skipped && `pull requests (${scanned.skipped})`,
    scanned.error && `pull requests (${scanned.error})`,
  ].filter(Boolean);
  if (problems.length) warn(`could not check ${problems.join(' or ')}`);
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = scanned.items.filter(i => i.class === 'waiting');
  if (!cleared.length && !waiting.length && !stillHeld.length) return null;
  return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: noticeText(cleared, waiting, stillHeld, now) } };
}

export async function runHook() {
  const warnings = [];
  try {
    const out = await ownerQueueHook(JSON.parse((await readStdin()) || '{}'), line => warnings.push(line));
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
    if (warnings.length) process.stderr.write(`owner-queue: ${oneLine(warnings.join('; '))}\n`);
  } catch (err) {
    process.stderr.write(`owner-queue: skipped (${oneLine(err.message)})\n`);
  }
  // Exit now, whatever handles are still open, once the output is written: nothing may hold the hook open.
  await Promise.all([process.stdout, process.stderr].map(s => new Promise(r => s.write('', r))));
  process.exit(0);
}

if (isMain(import.meta.url)) await runHook();
