// Tests for skills/e2e-browser/scripts. The sandbox guard refuses live keys, production hosts, key values
// in settings and an unignored artifacts folder, and never prints a value. Reconcile turns what the
// screen showed and what was recorded into a PASS or FAIL report the done-check hook accepts as evidence.
// No network: the fetchers' host check is tested on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { checkSandbox, assertSandbox } from '../skills/e2e-browser/scripts/sandbox-guard.mjs';
import {
  buildReport, compareCheck, formatMinor, fromPaypal, fromStripe, getJson, renderReport, toMinor,
} from '../skills/e2e-browser/scripts/reconcile.mjs';
import { hasCheckEvidence } from '../hooks/done-check.mjs';

const GUARD = path.join(ROOT, 'skills', 'e2e-browser', 'scripts', 'sandbox-guard.mjs');
const RECONCILE = path.join(ROOT, 'skills', 'e2e-browser', 'scripts', 'reconcile.mjs');
// Built here so no live-looking key sits in a tracked file
const LIVE_SECRET = 'sk_' + 'live_' + '51FAKEexampleKEY0000000000';
const TEST_SECRET = 'sk_' + 'test_' + '51FAKEexampleKEY0000000000';
const ignored = () => true;
const settings = { e2e: { provider: 'stripe', base_url: 'http://localhost:3000', allowed_hosts: ['preview.example.com'], production_hosts: ['shop.example.com'] } };
const okEnv = { E2E_SANDBOX: '1', STRIPE_SECRET_KEY: TEST_SECRET };
const check = (env, s = settings, isIgnored = ignored) => checkSandbox({ env, settings: s, isIgnored });

function tempRepo(files = {}) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'harness-e2e-')));
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  for (const [rel, content] of Object.entries(files)) writeFileSync(path.join(dir, rel), content);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// Sandbox guard

test('the guard passes a sandbox key, a local app and an ignored artifacts folder', () => {
  const r = check(okEnv);
  assert.equal(r.ok, true, r.problems.join('\n'));
  assert.equal(r.provider, 'stripe');
  assert.equal(r.artifactsDir, 'e2e-artifacts');
});

test('the guard refuses without the E2E_SANDBOX opt-in', () => {
  const r = check({ STRIPE_SECRET_KEY: TEST_SECRET });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /E2E_SANDBOX is not 1/);
});

test('the guard refuses a live Stripe key in any variable and never prints it', () => {
  for (const env of [{ ...okEnv, STRIPE_SECRET_KEY: LIVE_SECRET }, { ...okEnv, SOME_OTHER_VAR: LIVE_SECRET }, { ...okEnv, NEXT_PUBLIC_KEY: 'pk_' + 'live_abc' }]) {
    const r = check(env);
    assert.equal(r.ok, false);
    const text = r.problems.join('\n');
    assert.match(text, /looks like a Stripe live key/);
    assert.doesNotMatch(text, /51FAKEexampleKEY/);
  }
});

test('the guard refuses a Stripe secret that is not sandbox shaped', () => {
  assert.match(check({ ...okEnv, STRIPE_SECRET_KEY: 'whatever' }).problems.join('\n'), /not a sandbox key/);
  assert.match(check({ E2E_SANDBOX: '1' }).problems.join('\n'), /STRIPE_SECRET_KEY is not set/);
});

test('the guard refuses a PayPal live host and a live mode', () => {
  const paypal = { e2e: { ...settings.e2e, provider: 'paypal', paypal: { base_url: 'https://api-m.paypal.com' } } };
  const r = check({ E2E_SANDBOX: '1', PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 'secret' }, paypal);
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /not the sandbox/);
  const sandbox = { e2e: { ...settings.e2e, provider: 'paypal', paypal: { base_url: 'https://api-m.sandbox.paypal.com' } } };
  assert.equal(check({ E2E_SANDBOX: '1', PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 'secret' }, sandbox).ok, true);
  assert.match(check({ ...okEnv, PAYPAL_BASE_URL: 'https://api-m.paypal.com/v2' }).problems.join('\n'), /PAYPAL_BASE_URL .*PayPal live API host/);
  assert.match(check({ ...okEnv, PAYPAL_ENV: 'live' }).problems.join('\n'), /PAYPAL_ENV is set to live/);
});

test('the guard refuses production and unknown app hosts, and allows listed preview hosts', () => {
  assert.match(check({ ...okEnv, E2E_BASE_URL: 'https://shop.example.com' }).problems.join('\n'), /production host/);
  assert.match(check({ ...okEnv, E2E_BASE_URL: 'https://elsewhere.example.org' }).problems.join('\n'), /not local and not in e2e.allowed_hosts/);
  assert.equal(check({ ...okEnv, E2E_BASE_URL: 'https://preview.example.com' }).ok, true);
});

test('the guard refuses a settings file that holds a key value', () => {
  const s = { e2e: { ...settings.e2e, stripe: { secret_key_env: TEST_SECRET } } };
  assert.match(check(okEnv, s).problems.join('\n'), /e2e\.stripe\.secret_key_env holds a key value/);
});

test('the guard refuses an artifacts folder that is not git-ignored', () => {
  assert.match(check(okEnv, settings, () => false).problems.join('\n'), /e2e-artifacts\/ is not git-ignored/);
  assert.match(check(okEnv, { e2e: { ...settings.e2e, artifacts_dir: '../outside' } }).problems.join('\n'), /inside the project/);
});

test('assertSandbox throws with every problem, before anything else runs', () => {
  assert.throws(() => assertSandbox({ env: { STRIPE_SECRET_KEY: LIVE_SECRET }, settings, isIgnored: ignored }), /refused the run[\s\S]*live key/);
  assert.equal(assertSandbox({ env: okEnv, settings, isIgnored: ignored }).ok, true);
});

test('the guard CLI checks .gitignore for real and exits 1 on a live key without printing it', () => {
  const repo = tempRepo({ '.gitignore': 'e2e-artifacts/\n', 'settings.json': JSON.stringify(settings) });
  try {
    const run = env => spawnSync(process.execPath, [GUARD, '--settings', 'settings.json'], { cwd: repo.dir, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    const ok = run(okEnv);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /sandbox-guard: ok \(stripe sandbox, app at localhost:3000/);
    const live = run({ ...okEnv, STRIPE_SECRET_KEY: LIVE_SECRET });
    assert.equal(live.status, 1);
    assert.match(live.stderr, /refused/);
    assert.doesNotMatch(live.stdout + live.stderr, /51FAKEexampleKEY/);
    writeFileSync(path.join(repo.dir, '.gitignore'), 'node_modules/\n');
    assert.match(run(okEnv).stderr, /not git-ignored/);
  } finally {
    repo.cleanup();
  }
});

// Reconcile

test('toMinor reads displayed amounts in minor units for each currency exponent', () => {
  assert.equal(toMinor('$1,234.50', 'USD'), 123450);
  assert.equal(toMinor('1.234,50 EUR', 'EUR'), 123450);
  assert.equal(toMinor('12,5', 'EUR'), 1250);
  assert.equal(toMinor('1,000', 'USD'), 100000);
  assert.equal(toMinor('500', 'JPY'), 500);
  assert.equal(toMinor('1.250', 'KWD'), 1250);
  assert.equal(toMinor('25.005', 'USD'), 2500500, 'three digits after one separator read as a thousands group');
  assert.equal(toMinor('no amount', 'USD'), null);
  assert.equal(formatMinor(2500, 'USD'), '25.00');
  assert.equal(formatMinor(500, 'JPY'), '500');
});

test('Stripe and PayPal records map to the same statuses', () => {
  assert.deepEqual(fromStripe({ amount: 2500, currency: 'usd', status: 'succeeded', latest_charge: { amount_refunded: 0, refunded: false } }),
    { amount_minor: 2500, currency: 'USD', status: 'paid', refunded_minor: 0 });
  assert.equal(fromStripe({ amount: 2500, currency: 'usd', status: 'succeeded', latest_charge: { amount_refunded: 2500, refunded: true } }).status, 'refunded');
  assert.equal(fromStripe({ amount: 2500, currency: 'usd', status: 'succeeded', latest_charge: { amount_refunded: 1000 } }).status, 'partially_refunded');
  assert.equal(fromStripe({ amount: 2500, currency: 'usd', status: 'requires_payment_method', last_payment_error: { code: 'card_declined' } }).status, 'failed');
  const order = status => ({ status: 'COMPLETED', purchase_units: [{ amount: { currency_code: 'USD', value: '25.00' }, payments: { captures: [{ status }] } }] });
  assert.deepEqual(fromPaypal(order('COMPLETED')), { amount_minor: 2500, currency: 'USD', status: 'paid', refunded_minor: 0 });
  assert.equal(fromPaypal(order('REFUNDED')).status, 'refunded');
  assert.equal(fromPaypal(order('DECLINED')).status, 'failed');
});

test('a mismatch in amount, currency, status or refund state fails with evidence', () => {
  const ui = { amount: '25.00', currency: 'USD', status: 'refunded', refunded: '25.00', label: 'Refunded' };
  const ok = compareCheck({ id: 'refund', ref: 'pi_1', ui }, { amount_minor: 2500, currency: 'USD', status: 'refunded', refunded_minor: 2500 });
  assert.equal(ok.ok, true, JSON.stringify(ok.diffs));
  const bad = compareCheck({ id: 'refund', ref: 'pi_1', ui, evidence: 'e2e-artifacts/agent/refund.png' }, { amount_minor: 2000, currency: 'EUR', status: 'partially_refunded', refunded_minor: 1000 });
  assert.deepEqual(bad.diffs.map(d => d.field), ['amount', 'currency', 'status', 'refunded']);
  assert.equal(compareCheck({ id: 'x', ref: 'pi_missing', ui }, undefined).diffs[0].field, 'record');
  assert.equal(compareCheck({ id: 'x', ref: 'pi_1', ui: { ...ui, status: 'all good' } }, { amount_minor: 2500, currency: 'USD', status: 'refunded' }).ok, false);
});

test('the report is short, says PASS or FAIL first, and counts as check output for done-check', () => {
  const observed = { flow: 'checkout', provider: 'stripe', checks: [
    { id: 'happy-path', ref: 'pi_1', ui: { amount: '25.00', currency: 'USD', status: 'paid' } },
    { id: 'refund', ref: 'pi_2', ui: { amount: '25.00', currency: 'USD', status: 'refunded' }, evidence: 'e2e-artifacts/agent/refund.png' },
  ] };
  const records = { pi_1: { amount: '25.00', currency: 'usd', status: 'paid' }, pi_2: { amount_minor: 2500, currency: 'usd', status: 'partially_refunded' } };
  const report = buildReport(observed, records, 'file records.json');
  const text = renderReport(report);
  assert.equal(report.status, 'FAIL');
  assert.match(text.split('\n')[0], /^e2e-browser: FAIL \(1 of 2 checks failed\)$/);
  assert.match(text, /PASS happy-path {2}ui 25\.00 USD paid {2}record 25\.00 USD paid/);
  assert.match(text, /FAIL refund {2}status: ui refunded, record partially_refunded {2}evidence: e2e-artifacts\/agent\/refund\.png/);
  assert.ok(hasCheckEvidence('Ran the browser check.\n\n```text\n' + text + '\n```'));
  assert.equal(buildReport({ checks: [] }, {}, 'x').status, 'FAIL', 'no checks is not a pass');
});

test('reconcile CLI compares with a records file, writes both report files, and exits 1 on a mismatch', () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'harness-reconcile-')));
  try {
    const observed = path.join(dir, 'observed.json');
    const recorded = path.join(dir, 'records.json');
    writeFileSync(observed, JSON.stringify({ flow: 'checkout', provider: 'stripe', checks: [{ id: 'happy-path', ref: 'pi_1', ui: { amount: '$25.00', currency: 'USD', status: 'paid' } }] }));
    writeFileSync(recorded, JSON.stringify({ records: { pi_1: { amount_minor: 2500, currency: 'usd', status: 'paid' } } }));
    const pass = spawnSync(process.execPath, [RECONCILE, '--observed', observed, '--recorded', recorded], { encoding: 'utf8' });
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /e2e-browser: PASS \(1 of 1 checks passed\)/);
    assert.match(readFileSync(path.join(dir, 'e2e-report.md'), 'utf8'), /^```text\ne2e-browser: PASS/);
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'e2e-report.json'), 'utf8')).status, 'PASS');
    writeFileSync(recorded, JSON.stringify({ records: { pi_1: { amount_minor: 2400, currency: 'usd', status: 'paid' } } }));
    const fail = spawnSync(process.execPath, [RECONCILE, '--observed', observed, '--recorded', recorded], { encoding: 'utf8' });
    assert.equal(fail.status, 1);
    assert.match(fail.stdout, /FAIL happy-path {2}amount: ui 25\.00, record 24\.00/);
    assert.equal(spawnSync(process.execPath, [RECONCILE, '--observed', observed], { encoding: 'utf8' }).status, 2, 'needs a records source');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reconcile --fetch is blocked by the guard before any request', () => {
  const repo = tempRepo({ '.gitignore': 'e2e-artifacts/\n', 'settings.json': JSON.stringify(settings), 'observed.json': JSON.stringify({ checks: [{ id: 'a', ref: 'pi_1', ui: {} }] }) });
  try {
    const r = spawnSync(process.execPath, [RECONCILE, '--observed', 'observed.json', '--fetch', 'stripe', '--settings', 'settings.json'],
      { cwd: repo.dir, encoding: 'utf8', env: { PATH: process.env.PATH, E2E_SANDBOX: '1', STRIPE_SECRET_KEY: LIVE_SECRET } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /e2e-browser: BLOCKED/);
    assert.doesNotMatch(r.stdout + r.stderr, /51FAKEexampleKEY/);
  } finally {
    repo.cleanup();
  }
});

test('the fetcher refuses hosts that could touch live money', async () => {
  await assert.rejects(getJson('https://api-m.paypal.com/v2/checkout/orders/1'), /refusing to call api-m\.paypal\.com/);
  await assert.rejects(getJson('https://shop.example.com/api/test/payments/1'), /refusing to call shop\.example\.com/);
});
