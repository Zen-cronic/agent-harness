#!/usr/bin/env node
// Stops review loops that only turn up minor findings. Runs as a PreToolUse hook on shell commands.
//
// Rule: when the last review round of a pull request had no P0 and no P1, no further round may start.
// P2 and P3 findings become follow-ups. Rounds that find a P0 or P1 may go on up to round 5
// (REVIEW_MAX_ROUNDS); if round 5 still finds one, stop and report to the owner. Only the owner can
// allow one more round past either stop.
//
// Each pull request has a small record in ~/.agents/state/review-lgtm/rounds/. Starting a review adds a
// round; `record` saves what it found; the next start is checked against that.
//
//   REVIEW_PR=<owner>/<repo>#<number> codex review --base origin/main ...    start a round
//   node hooks/review-rounds.mjs record <owner>/<repo>#<number> --p0 0 --p1 1 --p2 3 --p3 0
//   node hooks/review-rounds.mjs status <owner>/<repo>#<number>
//   node hooks/review-rounds.mjs allow <owner>/<repo>#<number> "<reason>"    the owner, in a terminal
//   node hooks/review-rounds.mjs allow <owner>/<repo>#<number> "<reason>" --owner-ok "<their words>"
//     the main session, after the owner approved this round in chat. Never a subagent.
//
// A branch with no pull request uses <owner>/<repo>@<branch>. Split reviews of one round share
// REVIEW_ROUND=<n>. Best-effort text matching, not a security boundary; an internal error lets the
// command through.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { withoutQuotes } from './lib.mjs';

const KEY = /^[\w.-]+\/[\w.-]+(?:#\d+|@[\w./-]+)$/;
const maxRounds = () => Number(process.env.REVIEW_MAX_ROUNDS) || 5;
const dir = () => process.env.REVIEW_ROUNDS_DIR || path.join(os.homedir(), '.agents', 'state', 'review-lgtm', 'rounds');
const fileOf = key => path.join(dir(), `${key.replace(/[^\w.-]+/g, '-')}.json`);

export function load(key) {
  return existsSync(fileOf(key)) ? JSON.parse(readFileSync(fileOf(key), 'utf8')) : { pr: key, rounds: [] };
}
function save(key, record) {
  mkdirSync(dir(), { recursive: true });
  writeFileSync(fileOf(key), `${JSON.stringify(record, null, 2)}\n`);
}

// Drop heredoc bodies and quoted text, so a command that only mentions a review does not match
const bare = command => withoutQuotes(command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, ''));

export function isReview(command) {
  const text = bare(command);
  const at = String.raw`(?:^|[\n;&|(]|\$\()\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:(?:env|nohup|time|exec)\s+)*(?:\S*\/)?`;
  if (new RegExp(`${at}codex\\b[^\\n;&|]*\\sreview\\b`).test(text)) return true;
  const runs = new RegExp(`${at}(?:codex\\b[^\\n;&|]*\\sexec\\b|claude\\b[^\\n;&|]*\\s(?:-p|--print)\\b)`).test(text);
  return runs && /\breview/i.test(command) && !/\bNOT_A_REVIEW=1\b/.test(text);
}

export function prOf(command) {
  const named = command.match(/\bREVIEW_PR=(['"]?)([^\s'"]+)\1/);
  if (named) return KEY.test(named[2]) ? named[2] : null;
  const url = command.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/);
  return url ? `${url[1]}/${url[2]}#${url[3]}` : null;
}

// Returns a reason to refuse, or null after noting the new round
export function startRound(command, now = new Date(), subagent = false) {
  if (/review-rounds\.mjs['"]?\s+allow\b/.test(bare(command))) {
    if (subagent) return 'Only the main session may unlock a review round, after the owner approved it. Report that it is waiting.';
    if (/--owner-ok(?:=|\s+)(?:"[^"]*\S[^"]*"|'[^']*\S[^']*')/.test(command)) return null;
    return 'The owner allows another review round. If they approved this one in chat, add --owner-ok "<their words>". Otherwise ask them.';
  }
  if (!isReview(command)) return null;
  const key = prOf(command);
  if (!key) {
    return 'Name the pull request so its review rounds can be counted: start the command with '
      + 'REVIEW_PR=<owner>/<repo>#<number> (or <owner>/<repo>@<branch> before there is one). '
      + 'If this command is not a code review, start it with NOT_A_REVIEW=1.';
  }
  const record = load(key);
  const last = record.rounds.at(-1);
  const label = Number(command.match(/\bREVIEW_ROUND=(\d+)/)?.[1]) || null;
  if (last && !last.found) {
    if (label === last.round) return null;
    return `Round ${last.round} of ${key} has no recorded result. Record it first: node hooks/review-rounds.mjs `
      + `record ${key} --p0 N --p1 N --p2 N --p3 N (or record ${key} --void if it never finished). `
      + `A second part of the same round starts with REVIEW_ROUND=${last.round}.`;
  }
  if (last && last.found.p0 + last.found.p1 === 0 && !record.allowed) {
    return `No more review rounds for ${key}: round ${last.round} found no P0 or P1 `
      + `(${last.found.p2} P2, ${last.found.p3} P3). List what is left as follow-ups and finish. `
      + 'Only the owner can allow another round. Do not run the review another way.';
  }
  if (last && last.round >= maxRounds() && !record.allowed) {
    return `No more review rounds for ${key}: round ${last.round} still found `
      + `${last.found.p0} P0 and ${last.found.p1} P1, and ${maxRounds()} rounds is the limit. `
      + 'Report the open findings to the owner and wait. Only the owner can allow another round. '
      + 'Do not run the review another way.';
  }
  const round = { round: (last?.round ?? 0) + 1, started: now.toISOString() };
  if (record.allowed) round.allowed = record.allowed;
  delete record.allowed;
  record.rounds.push(round);
  save(key, record);
  return null;
}

export function recordResult(key, args) {
  const record = load(key);
  if (args.includes('--void')) {
    if (record.rounds.length && !record.rounds.at(-1).found) record.rounds.pop();
    save(key, record);
    return 'Removed the unfinished round.';
  }
  const found = {};
  for (const level of ['p0', 'p1', 'p2', 'p3']) {
    const value = args[args.indexOf(`--${level}`) + 1];
    if (!args.includes(`--${level}`) || !/^\d+$/.test(value ?? '')) throw new Error(`--${level} needs a count`);
    found[level] = Number(value);
  }
  if (!record.rounds.length || record.rounds.at(-1).found) {
    record.rounds.push({ round: (record.rounds.at(-1)?.round ?? 0) + 1, started: null });
  }
  record.rounds.at(-1).found = found;
  save(key, record);
  if (found.p0 + found.p1 === 0) return 'Recorded. No P0 or P1, so this was the last round: list the rest as follow-ups.';
  if (record.rounds.at(-1).round >= maxRounds()) {
    return `Recorded. Round ${record.rounds.at(-1).round} still found a P0 or P1, and ${maxRounds()} rounds is the limit: `
      + 'report the open findings to the owner before another round.';
  }
  return 'Recorded. Fix the P0 and P1 findings in one batch; one more round may follow.';
}

function main() {
  const [verb, key, ...rest] = process.argv.slice(2);
  if (verb) {
    if (!['record', 'status', 'allow'].includes(verb) || !KEY.test(key ?? '')) {
      console.error('usage: review-rounds.mjs record|status|allow <owner>/<repo>#<number> ...');
      process.exit(2);
    }
    if (verb === 'record') console.log(recordResult(key, rest));
    if (verb === 'status') console.log(JSON.stringify(load(key), null, 2));
    if (verb === 'allow') {
      const at = rest.indexOf('--owner-ok');
      const reason = (at < 0 ? rest : rest.slice(0, at)).join(' ');
      if (!reason) throw new Error('allow needs a reason');
      save(key, { ...load(key), allowed: at < 0 ? reason : `${reason} (owner: ${rest.slice(at + 1).join(' ')})` });
      console.log(`One more review round is allowed for ${key}.`);
    }
    return;
  }
  let reason = null;
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const command = input.tool_input?.command;
    // Codex sets review_only when it replays a recorded call that will not run: no round starts
    // agent_id is set only when the hook fires inside a subagent
    if (typeof command === 'string' && !input.review_only) reason = startRound(command, new Date(), Boolean(input.agent_id));
  } catch (err) {
    console.error(`review-rounds: ${err.message}`);
  }
  if (reason) {
    console.log(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
