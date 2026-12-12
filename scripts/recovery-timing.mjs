#!/usr/bin/env node
// Time how fast a Docker Compose stack starts and recovers, as numbers rather than "it came back".
//
//   node scripts/recovery-timing.mjs --app api --db db [--health http://localhost:8080/health]
//        [--check 'curl -fsS -X POST http://localhost:8080/api/orders -d @order.json']
//        [--file compose.yaml] [--project name] [--timeout 60]
//        [--startup-ms 2000] [--recovery-ms 1000]
//
// Run it against a stack that is already up (for example one started by compose-check --keep, or
// the project's own `docker compose up -d --wait`). It never starts or removes a stack.
//
// Three timings. Each first causes the failure (untimed), checks that the check now fails, then
// times from the start command to the first passing check:
//   startup     stop the app service cleanly, then start it
//   db-restart  stop the database service, then start it: how fast the app's pool reconnects
//   app-kill    SIGKILL the app container (no clean shutdown, stale connections left in the
//               database), then start it, as an orchestrator restarting a crashed process would.
//               Docker ignores a restart policy after `docker kill`, so the script starts it.
//
// The check is a GET of the health URL (2xx), or, with --check, any shell command that exits 0.
// Prefer a check that writes (place an order, create a record): a health route can answer while
// writes still fail. Targets default to 2 s for startup and 1 s for each recovery.
// Exit code 1 when a timing misses its target or never passes.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    out[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}

const opt = args(process.argv.slice(2));
if (opt.help || !opt.app) {
  console.log('usage: recovery-timing.mjs --app <service> [--db <service>] [--health <url>] [--check <cmd>] [--file <compose>] [--project <name>] [--timeout <s>] [--startup-ms <ms>] [--recovery-ms <ms>]');
  process.exit(opt.help ? 0 : 2);
}

let health = opt.health;
if (!health && existsSync('.agent-harness.json')) {
  try { health = JSON.parse(readFileSync('.agent-harness.json', 'utf8')).commands?.health_url; } catch {}
}
if (!health && !opt.check) {
  console.error('recovery-timing: give --health <url> or --check <cmd> (or commands.health_url in .agent-harness.json)');
  process.exit(2);
}

const timeoutMs = Number(opt.timeout || 60) * 1000;
const targets = { startup: Number(opt['startup-ms'] || 2000), recovery: Number(opt['recovery-ms'] || 1000) };
const compose = ['compose', ...(opt.file ? ['-f', opt.file] : []), ...(opt.project ? ['-p', opt.project] : [])];

function docker(...rest) {
  const r = spawnSync('docker', [...compose, ...rest], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`docker ${[...compose, ...rest].join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

// Runs a docker compose command without blocking, so polling starts at once.
function dockerAsync(...rest) {
  return new Promise((resolve, reject) => {
    const p = spawn('docker', [...compose, ...rest], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => (code === 0 ? resolve() : reject(new Error(`docker ${rest.join(' ')} failed: ${err.trim()}`))));
  });
}

async function passes() {
  if (opt.check) return spawnSync('sh', ['-c', opt.check], { stdio: 'ignore' }).status === 0;
  try {
    const res = await fetch(health, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch { return false; }
}

// Polls every 50 ms from t0 until the check passes; returns elapsed ms, or null on timeout.
async function timeToPass(t0) {
  while (Date.now() - t0 < timeoutMs) {
    if (await passes()) return Date.now() - t0;
    await new Promise(r => setTimeout(r, 50));
  }
  return null;
}

// After the untimed failure step, the check must fail, or the step proves nothing.
async function failsNow(ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (!(await passes())) return true;
    await new Promise(r => setTimeout(r, 50));
  }
  return false;
}

const results = [];
async function measure(name, target, breakIt, startCmd) {
  if (!(await passes())) {
    results.push({ name, ms: null, target, note: 'the check failed before the step; is the stack up?' });
    return;
  }
  breakIt();
  const down = await failsNow();
  const t0 = Date.now();
  const started = dockerAsync(...startCmd);
  const ms = await timeToPass(t0);
  await started.catch(e => results.push({ name: `${name} (start)`, ms: null, target, note: e.message }));
  results.push({ name, ms, target, note: down ? '' : 'the check still passed while it was down, so it does not exercise this part' });
}

await measure('startup', targets.startup, () => docker('stop', opt.app), ['start', opt.app]);
if (opt.db) await measure('db-restart', targets.recovery, () => docker('stop', opt.db), ['start', opt.db]);
await measure('app-kill', targets.recovery, () => docker('kill', '-s', 'SIGKILL', opt.app), ['start', opt.app]);

let failed = false;
console.log('step        time      target   result');
for (const r of results) {
  const ok = r.ms !== null && r.ms <= r.target;
  if (!ok) failed = true;
  const time = r.ms === null ? 'never' : `${r.ms} ms`;
  console.log(`${r.name.padEnd(11)} ${time.padEnd(9)} ${`${r.target} ms`.padEnd(8)} ${ok ? 'pass' : 'FAIL'}${r.note ? `  (${r.note})` : ''}`);
}
console.log(`check: ${opt.check ? `command: ${opt.check}` : `GET ${health}`}`);
process.exit(failed ? 1 : 0);
