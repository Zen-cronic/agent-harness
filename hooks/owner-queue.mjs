#!/usr/bin/env node
// Owner queue: nothing that waits on the owner stays unseen. This file is both the hook and the shared code
// behind scripts/owner-queue.mjs (scan, digest) and scripts/held.mjs (held questions).
//
// Hook events (Claude Code and Codex read the same stdin and stdout shapes):
//   - SessionStart, any source: adds context that starts with "Waiting on you:" and lists held questions whose
//     blocker cleared, then the owner's green and idle pull requests, then questions still held.
//   - UserPromptSubmit: the same list at most once every 30 minutes per session, sooner when a held question
//     cleared since the last notice. Nothing when the list is empty.
//   - Stop: blocks once when a held question cleared and this session has not asked it again: the last
//     message holds neither its link nor its owner/repo#n. Never blocks twice in a row.
// gh results are cached for 10 minutes in the state folder. Each call has a time budget (8 s, or
// OWNER_QUEUE_BUDGET_MS); when it runs out the hook uses the last cache or adds nothing.
// It fails open: on any error it writes one line to stderr and exits 0 without a block.
// Off switches: AGENT_HARNESS_OWNER_QUEUE=off, or "owner_queue": { "enabled": false } in the settings.
// For tests: OWNER_QUEUE_GH replaces gh, OWNER_QUEUE_NOW fixes the time, AGENT_HARNESS_STATE_DIR moves state.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { HARNESS_ROOT, configDir, expand, isMain, loadSettings, projectOf, projectStateDir, readJson, readStdin } from './lib.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CACHE_MS = 10 * MINUTE;
const NOTICE_EVERY_MS = 30 * MINUTE;
const HOOK_BUDGET_MS = 8000;
const CLI_BUDGET_MS = 120_000;
const DEFAULT_IDLE_HOURS = 4;
const CONTEXT_LIMIT = 9500;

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
    if (left <= 0) return { ok: false, timedOut: true, error: 'time budget used up' };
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
  if (!r.ok) throw Object.assign(new Error(r.error), { timedOut: r.timedOut });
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

// R1: the scan. Never throws: { generated_at, items, error? }
export function scan(ctx, gh, now = nowMs()) {
  const res = { generated_at: iso(now), items: [] };
  const repos = Array.isArray(ctx?.oq?.repos) ? ctx.oq.repos.filter(r => /^[\w.-]+\/[\w.-]+$/.test(String(r))) : [];
  if (!repos.length) return res;
  const author = ctx.oq.author ? String(ctx.oq.author) : '@me';
  const idleMs = idleMsOf(ctx.oq);
  for (const repo of repos) {
    let prs;
    try {
      prs = ghJson(gh, ['pr', 'list', '--repo', repo, '--author', author, '--state', 'open', '--limit', '100',
        '--json', 'number,title,url,isDraft,mergeable,updatedAt,statusCheckRollup']);
    } catch (err) {
      res.error = `${repo}: ${oneLine(err.message)}`;
      if (err.timedOut) res.timedOut = true;
      return res;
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

// Held items: one JSON object per line, folded by id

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
// does not matter; the first cleared_at is kept. Returns items in first-seen order.
export function foldHeld(text) {
  const byId = new Map();
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o !== 'object' || !o.id) continue;
    const prev = byId.get(o.id);
    if (!prev) { byId.set(o.id, { ...o }); continue; }
    const merged = { ...prev, ...o };
    if ((RANK[prev.status] ?? 0) > (RANK[o.status] ?? 0)) merged.status = prev.status;
    if (prev.cleared_at) merged.cleared_at = prev.cleared_at;
    byId.set(o.id, merged);
  }
  return [...byId.values()];
}

const readText = file => (existsSync(file) ? readFileSync(file, 'utf8') : '');
export const readHeld = file => foldHeld(readText(file)).filter(i => i.question);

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

function rewriteHeld(file, items) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, items.map(i => JSON.stringify(i)).join('\n') + (items.length ? '\n' : ''));
  renameSync(tmp, file);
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

// Marks the item resolved with an atomic rewrite of the folded file. Throws on an unknown id.
export function resolveHeld(ctx, id, now = nowMs()) {
  const all = foldHeld(readText(ctx.heldFile));
  const it = all.find(i => i.id === id);
  if (!it) throw new Error(`no held item with id ${id}`);
  it.status = 'resolved';
  it.resolved_at = iso(now);
  rewriteHeld(ctx.heldFile, all);
  return it;
}

// Cleared first, then held; never resolved
export function listHeld(ctx) {
  const items = readHeld(ctx.heldFile);
  return [...items.filter(i => i.status === 'cleared'), ...items.filter(i => i.status === 'held' || !i.status)];
}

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
    const done = (Array.isArray(runs) ? runs : []).filter(r => String(r.status).toLowerCase() === 'completed')
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const latest = done[0];
    if (!latest || String(latest.conclusion).toLowerCase() !== 'success') return false;
    // A failure counts from when it finished, so a slow failed run that ends after the success still holds it.
    const failedAt = Math.max(0, ...done.filter(r => ['failure', 'timed_out', 'startup_failure'].includes(String(r.conclusion).toLowerCase()))
      .map(r => Date.parse(r.updatedAt) || 0));
    return Date.parse(latest.updatedAt) > Math.max(Date.parse(item.added_at) || 0, failedAt);
  }
  return false;
}

// R2: evaluate every held item. Appends a cleared line for each condition now true.
// Returns { cleared: [items], errors: [{ id, error }], timedOut }. Never throws on a gh error.
export function checkHeld(ctx, gh, now = nowMs()) {
  const res = { cleared: [], errors: [], timedOut: false };
  const memo = new Map();
  for (const it of readHeld(ctx.heldFile)) {
    if (it.status && it.status !== 'held') continue;
    const cond = parseUnblock(it.unblock);
    if (!cond) { res.errors.push({ id: it.id, error: `unknown condition "${it.unblock}"` }); continue; }
    if (cond.kind === 'manual') continue;
    const key = cond.kind === 'workflow-success' ? `${it.unblock}|${it.added_at}` : it.unblock;
    let met;
    try {
      if (!memo.has(key)) memo.set(key, conditionMet(cond, it, gh));
      met = memo.get(key);
    } catch (err) {
      if (err.timedOut) res.timedOut = true;
      res.errors.push({ id: it.id, error: oneLine(err.message) });
      continue;
    }
    if (met) {
      const patch = { id: it.id, status: 'cleared', cleared_at: iso(now) };
      appendLine(ctx.heldFile, patch);
      res.cleared.push({ ...it, ...patch });
    }
  }
  return res;
}

// owner/repo#n forms of an item, from its link and its condition
export function refsOf(item) {
  const refs = new Set();
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/.exec(item.link || '');
  if (m) refs.add(`${m[1]}#${m[2]}`);
  const c = parseUnblock(item.unblock);
  if (c?.number) refs.add(`${c.repo}#${c.number}`);
  return [...refs];
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Does the text name the item: its link, or its owner/repo#n (not a longer number)?
export function mentions(text, item) {
  const s = String(text || '');
  return [item.link, ...refsOf(item)].filter(Boolean).some(k => new RegExp(`${escapeRe(k)}(?!\\d)`).test(s));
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

// Slack mrkdwn for the owner's self-DM, or '' when nothing waits. Runs check first, then the scan.
export function digest(ctx, gh, now = nowMs()) {
  checkHeld(ctx, gh, now);
  const scanned = scan(ctx, gh, now);
  const idleMs = idleMsOf(ctx.oq);
  const held = listHeld(ctx);
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = scanned.items.filter(i => i.class === 'waiting');
  const blocked = scanned.items.filter(i => i.class === 'blocked');
  const oldHeld = stillHeld.filter(i => now - (Date.parse(i.added_at) || now) >= idleMs);
  if (!cleared.length && !waiting.length && !blocked.length && !oldHeld.length) return '';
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
  if (scanned.error) lines.push('', `_Could not list every pull request: ${slackSafe(scanned.error)}_`);
  return lines.join('\n') + '\n';
}

// Hook

const HELD_CLI = path.join(HARNESS_ROOT, 'scripts', 'held.mjs');
const safeId = s => String(s || 'no-session').replace(/[^\w.-]/g, '_');

function writeJson(file, obj) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(obj) + '\n');
}

// Run check unless the last one, over the same held ids, is under 10 minutes old
function refreshHeld(ctx, gh, now, cacheFile) {
  const open = readHeld(ctx.heldFile).filter(i => (!i.status || i.status === 'held') && parseUnblock(i.unblock)?.kind !== 'manual');
  if (!open.length) return;
  const key = open.map(i => i.id).sort().join(',');
  const cache = readJson(cacheFile, {});
  if (cache.check && cache.check.key === key && now - Date.parse(cache.check.at) < CACHE_MS) return;
  const res = checkHeld(ctx, gh, now);
  if (!res.errors.length) writeJson(cacheFile, { ...readJson(cacheFile, {}), check: { at: iso(now), key } });
}

// Scan through the 10-minute cache. On a gh error or a used-up budget, the last cache whatever its age.
function cachedScan(ctx, gh, now, cacheFile) {
  if (!ctx.oq?.repos?.length) return [];
  const cache = readJson(cacheFile, {});
  if (cache.scan && now - Date.parse(cache.scan.at) < CACHE_MS) return cache.scan.items || [];
  const res = scan(ctx, gh, now);
  if (res.error) return cache.scan?.items || [];
  writeJson(cacheFile, { ...readJson(cacheFile, {}), scan: { at: iso(now), items: res.items } });
  return res.items;
}

function noticeText(cleared, waiting, held, now) {
  const lines = ['Waiting on you:'];
  for (const i of cleared) lines.push(`- blocker cleared, ask again now: ${i.question} ${i.link} (id ${i.id})`);
  for (const i of waiting) lines.push(`- ${i.repo}#${i.number} ${i.title} ${i.url} (${i.reason})`);
  for (const i of held) lines.push(`- held: ${i.question} ${i.link} (waiting for ${i.unblock}, held ${duration(now - (Date.parse(i.added_at) || now))}, id ${i.id})`);
  lines.push('', 'Start your next status update with these items and their links. ' +
    (cleared.length ? 'Ask each question whose blocker cleared again now. ' : '') +
    `When the owner answers a held question, run: node "${HELD_CLI}" resolve <id>`);
  let text = lines.join('\n');
  if (text.length > CONTEXT_LIMIT) text = text.slice(0, CONTEXT_LIMIT - 6) + '\n[...]';
  return text;
}

function stopReason(items, now) {
  const rows = items.map(i => `- ${i.question} ${i.link} (blocker cleared: ${i.unblock}, ${duration(now - (Date.parse(i.cleared_at) || now))} ago; id ${i.id})`);
  return `owner-queue: ${items.length === 1 ? 'a held question is' : 'held questions are'} unblocked and not yet asked again in this session.\n${rows.join('\n')}\n\n` +
    'Put each question to the owner again now, at the top of your reply, with its link. ' +
    `When the owner answers, run: node "${HELD_CLI}" resolve <id>. This check blocks only once in a row.`;
}

// One hook call. Returns the JSON to print, or null.
export function ownerQueueHook(input) {
  if (String(process.env.AGENT_HARNESS_OWNER_QUEUE || '').toLowerCase() === 'off') return null;
  const event = input.hook_event_name;
  if (!['SessionStart', 'UserPromptSubmit', 'Stop'].includes(event)) return null;
  const ctx = loadContext({ cwd: input.cwd || process.cwd() });
  if (!ctx || ctx.oq?.enabled === false) return null;
  const now = nowMs();
  const gh = makeGh(Date.now() + budgetMs(HOOK_BUDGET_MS));
  const cacheFile = path.join(ctx.stateDir, 'owner-queue-cache.json');
  const sessionFile = path.join(ctx.stateDir, 'owner-queue-sessions', `${safeId(input.session_id)}.json`);
  const session = readJson(sessionFile, {});

  if (event === 'Stop') {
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
    refreshHeld(ctx, gh, now, cacheFile);
    const cleared = readHeld(ctx.heldFile).filter(i => i.status === 'cleared');
    markRaised(cleared);
    const due = cleared.filter(i => !raised.has(i.id));
    for (const i of due) raised.add(i.id);
    writeJson(sessionFile, { ...session, raised: [...raised] });
    if (!due.length) return null;
    writeJson(marker, { at: iso(now) });
    return { decision: 'block', reason: stopReason(due, now) };
  }

  refreshHeld(ctx, gh, now, cacheFile);
  const held = listHeld(ctx);
  const cleared = held.filter(i => i.status === 'cleared');
  const stillHeld = held.filter(i => i.status !== 'cleared');
  const waiting = cachedScan(ctx, gh, now, cacheFile).filter(i => i.class === 'waiting');
  if (!cleared.length && !waiting.length && !stillHeld.length) return null;
  const sent = new Set(session.sent_cleared || []);
  if (event === 'UserPromptSubmit') {
    const recent = session.last_notice_at && now - Date.parse(session.last_notice_at) < NOTICE_EVERY_MS;
    if (recent && !cleared.some(i => !sent.has(i.id))) return null;
  }
  for (const i of cleared) sent.add(i.id);
  writeJson(sessionFile, { ...session, last_notice_at: iso(now), sent_cleared: [...sent] });
  return { hookSpecificOutput: { hookEventName: event, additionalContext: noticeText(cleared, waiting, stillHeld, now) } };
}

export async function runHook() {
  try {
    const out = ownerQueueHook(JSON.parse((await readStdin()) || '{}'));
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  } catch (err) {
    process.stderr.write(`owner-queue: skipped (${oneLine(err.message)})\n`);
  }
  process.exitCode = 0;
}

export { CLI_BUDGET_MS };

if (isMain(import.meta.url)) await runHook();
