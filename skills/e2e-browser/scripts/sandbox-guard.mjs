#!/usr/bin/env node
// Preflight for e2e-browser runs. Refuses to start unless the run is opted in (E2E_SANDBOX=1), no
// environment value looks like a live key or a live API host, the payment keys the settings name are
// sandbox shaped, the app under test is local or on the allow list, the settings file holds no key
// values, and the artifacts folder is git-ignored. Prints variable names and rules, never values.
//
//   node sandbox-guard.mjs [--settings FILE] [--cwd DIR] [--json]
//   import { checkSandbox, assertSandbox } from './sandbox-guard.mjs'
//
// Settings: the "e2e" block of <config dir>/<project>.json, where the config dir is
// AGENT_HARNESS_CONFIG_DIR or ~/.config/agent-harness and <project> is the repository name, else a
// repo-local .agent-harness.json. Exit codes: 0 ok, 1 refused, 2 usage or settings error.
// Plain Node, no dependencies. Copy it into a project's e2e/ folder so its Playwright config can call it.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// Values that mean "live". Matched against every environment value and every settings string.
export const LIVE_PATTERNS = [
  ['Stripe live key', /(?:^|[^A-Za-z0-9])(?:sk|rk|pk)_live_/],
  ['PayPal live API host', /(?:^|[^A-Za-z0-9.-])api(?:-m)?\.paypal\.com(?![A-Za-z0-9-])/i],
];
// Key values that never belong in a settings file, live or not
const KEY_VALUE = /(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
export const MODE_VARS = ['STRIPE_MODE', 'PAYPAL_ENV', 'PAYPAL_MODE', 'PAYPAL_ENVIRONMENT', 'E2E_MODE'];
export const PAYPAL_SANDBOX_HOSTS = new Set(['api-m.sandbox.paypal.com', 'api.sandbox.paypal.com']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0', 'host.docker.internal']);

export function isLocalHost(host) {
  const h = String(host || '').toLowerCase();
  return LOCAL_HOSTS.has(h) || h.endsWith('.localhost');
}

// Is <dir> git-ignored in the repo at cwd? False outside git.
export function gitIgnores(cwd, dir) {
  const r = spawnSync('git', ['check-ignore', '-q', '--no-index', path.posix.join(dir, 'probe.txt')], { cwd, encoding: 'utf8' });
  return r.status === 0;
}

// Every string in an object, with its dotted path
function strings(value, prefix = '') {
  if (typeof value === 'string') return [[prefix, value]];
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, prefix ? `${prefix}.${k}` : k));
  return [];
}

// The full check. Returns { ok, problems, provider, baseUrl, artifactsDir }. Never includes a value.
export function checkSandbox({ env = process.env, settings = {}, cwd = process.cwd(), isIgnored = gitIgnores } = {}) {
  const e2e = settings?.e2e || {};
  const problems = [];
  const provider = String(e2e.provider || 'stripe').toLowerCase();

  if (env.E2E_SANDBOX !== '1') problems.push('opt-in: E2E_SANDBOX is not 1. Sandbox runs are opt-in, so set E2E_SANDBOX=1 for this run only.');

  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string') continue;
    for (const [label, re] of LIVE_PATTERNS) {
      if (re.test(value)) problems.push(`live key: ${name} holds a value that looks like a ${label}. Stop. Use the sandbox value, and do not work around this check.`);
    }
  }
  for (const name of MODE_VARS) {
    if (/^(live|prod|production)$/i.test(String(env[name] || '').trim())) problems.push(`live mode: ${name} is set to live or production.`);
  }

  for (const [where, value] of strings(e2e, 'e2e')) {
    if (KEY_VALUE.test(value)) problems.push(`settings: ${where} holds a key value. Settings name the environment variable, and the value stays in the environment.`);
    for (const [label, re] of LIVE_PATTERNS) if (re.test(value)) problems.push(`settings: ${where} looks like a ${label}.`);
  }

  if (provider === 'stripe') {
    const s = e2e.stripe || {};
    const secretName = s.secret_key_env || 'STRIPE_SECRET_KEY';
    const secret = env[secretName];
    if (!secret) problems.push(`stripe: ${secretName} is not set. Put the sandbox secret key (sk_test_ or rk_test_) in it.`);
    else if (!/^(?:sk|rk)_test_/.test(secret)) problems.push(`stripe: ${secretName} is not a sandbox key. Sandbox secret keys start sk_test_ or rk_test_.`);
    const pubName = s.publishable_key_env;
    if (pubName && env[pubName] && !/^pk_test_/.test(env[pubName])) problems.push(`stripe: ${pubName} is not a sandbox publishable key (pk_test_).`);
  } else if (provider === 'paypal') {
    const p = e2e.paypal || {};
    const base = (p.base_url_env && env[p.base_url_env]) || p.base_url || 'https://api-m.sandbox.paypal.com';
    let host = '';
    try { host = new URL(base).host.toLowerCase(); } catch { problems.push('paypal: the PayPal base URL does not parse.'); }
    if (host && !PAYPAL_SANDBOX_HOSTS.has(host)) problems.push(`paypal: the PayPal base URL host ${host} is not the sandbox (api-m.sandbox.paypal.com).`);
    for (const key of ['client_id_env', 'client_secret_env']) {
      const name = p[key] || (key === 'client_id_env' ? 'PAYPAL_CLIENT_ID' : 'PAYPAL_CLIENT_SECRET');
      if (!env[name]) problems.push(`paypal: ${name} is not set. Use the sandbox app's credentials.`);
    }
  } else if (provider !== 'none') {
    problems.push(`settings: e2e.provider "${provider}" is not stripe, paypal or none.`);
  }

  const baseName = e2e.base_url_env || 'E2E_BASE_URL';
  const baseUrl = env[baseName] || e2e.base_url || '';
  if (!baseUrl) problems.push(`app: no base URL. Set e2e.base_url in the settings or ${baseName} in the environment.`);
  else {
    let host = '';
    try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { problems.push('app: the base URL does not parse.'); }
    const allowed = (e2e.allowed_hosts || []).map(h => String(h).toLowerCase());
    const production = (e2e.production_hosts || []).map(h => String(h).toLowerCase());
    if (host && production.includes(host)) problems.push(`app: ${host} is a production host. Run against a local, preview or staging copy.`);
    else if (host && !isLocalHost(host) && !allowed.includes(host)) problems.push(`app: ${host} is not local and not in e2e.allowed_hosts. Add a preview or staging host there, never production.`);
  }

  const artifactsDir = e2e.artifacts_dir || 'e2e-artifacts';
  if (path.isAbsolute(artifactsDir) || artifactsDir.split(/[\\/]/).includes('..')) problems.push('artifacts: e2e.artifacts_dir must be a folder inside the project.');
  else if (!isIgnored(cwd, artifactsDir)) problems.push(`artifacts: ${artifactsDir}/ is not git-ignored here. Add it to .gitignore so traces and screenshots never get committed.`);

  return { ok: problems.length === 0, problems, provider, baseUrl, artifactsDir };
}

// For a Playwright config: throws before any browser starts. Returns the check result when it passes.
export function assertSandbox(opts = {}) {
  const settings = opts.settings ?? loadSettings(opts.cwd || process.cwd()).settings;
  const result = checkSandbox({ ...opts, settings });
  if (!result.ok) throw new Error(`sandbox-guard refused the run:\n${result.problems.map(p => `  - ${p}`).join('\n')}`);
  return result;
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

// The private settings file for the repo at cwd, else a repo-local .agent-harness.json
export function loadSettings(cwd, explicit) {
  const files = [];
  if (explicit) files.push(explicit);
  else {
    const top = git(['rev-parse', '--show-toplevel'], cwd);
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
    const name = common.endsWith('/.git') ? path.basename(path.dirname(common)) : path.basename(top || cwd);
    const dir = process.env.AGENT_HARNESS_CONFIG_DIR || path.join(os.homedir(), '.config', 'agent-harness');
    files.push(path.join(dir, `${name}.json`));
    if (top) files.push(path.join(top, '.agent-harness.json'));
  }
  for (const file of files) {
    if (!existsSync(file)) continue;
    try {
      return { file, settings: JSON.parse(readFileSync(file, 'utf8')) };
    } catch (err) {
      throw new Error(`cannot parse the settings file ${path.basename(file)}: ${err.message}`);
    }
  }
  if (explicit) throw new Error('the settings file given with --settings does not exist');
  return { file: null, settings: {} };
}

function main(argv) {
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const cwd = opt('--cwd') || process.cwd();
  let loaded;
  try { loaded = loadSettings(cwd, opt('--settings')); } catch (err) { console.error(`sandbox-guard: ${err.message}`); return 2; }
  const r = checkSandbox({ settings: loaded.settings, cwd });
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ok: r.ok, problems: r.problems, provider: r.provider, artifacts_dir: r.artifactsDir }, null, 2));
    return r.ok ? 0 : 1;
  }
  if (!loaded.file) console.error('sandbox-guard: no settings file found, using defaults (provider stripe, artifacts e2e-artifacts).');
  if (r.ok) {
    let host = '';
    try { host = new URL(r.baseUrl).host; } catch { /* checked above */ }
    console.log(`sandbox-guard: ok (${r.provider} sandbox, app at ${host}, artifacts in ${r.artifactsDir}/)`);
    return 0;
  }
  console.error(`sandbox-guard: refused (${r.problems.length} problem${r.problems.length === 1 ? '' : 's'}). Values are never shown.`);
  for (const p of r.problems) console.error(`  - ${p}`);
  return 1;
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) process.exitCode = main(process.argv.slice(2));
