#!/usr/bin/env node
// Wraps fake-gh.mjs so one kind of call can hang or fail while the rest answer normally.
//   SLOW_GH_MATCH=<text>[|<text>...]   a call whose arguments, joined by spaces, contain one of these waits
//                                      SLOW_GH_SLEEP seconds (default 30) before it answers;
//   FAIL_GH_MATCH=<text>[|<text>...]   such a call fails like an API error (exit 1);
//   SLOW_GH_RUN=<JSON argv>            a call that matches SLOW_GH_MATCH first runs that command to completion,
//                                      after its wait, so "another session" can act while gh is running.
// Every other variable (FAKE_GH_DATA, FAKE_GH_LOG, ...) goes through to the fake.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const joined = args.join(' ');
const hit = name => String(process.env[name] || '').split('|').filter(Boolean).some(t => joined.includes(t));

if (hit('SLOW_GH_MATCH')) await new Promise(r => setTimeout(r, Number(process.env.SLOW_GH_SLEEP || 30) * 1000));
if (hit('SLOW_GH_MATCH') && process.env.SLOW_GH_RUN) {
  const [cmd, ...rest] = JSON.parse(process.env.SLOW_GH_RUN);
  const other = spawnSync(cmd, rest, { encoding: 'utf8' });
  if (other.status !== 0) process.stderr.write(`slow-gh: the other command failed: ${other.stderr}\n`);
}
if (hit('FAIL_GH_MATCH')) {
  process.stderr.write('HTTP 502: Bad Gateway (https://api.github.com/graphql)\n');
  process.exit(1);
}
const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-gh.mjs');
const r = spawnSync(process.execPath, [fake, ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);
