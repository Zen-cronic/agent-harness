#!/usr/bin/env node
// Compare what the user saw in the browser with what the payment sandbox (or the app) recorded, and
// write a short PASS or FAIL report. Read-only: it sends GET requests only, to the Stripe API with a
// sandbox key, to the PayPal sandbox host (plus PayPal's sandbox token call), or to the app's own test
// records endpoint on a local or allowed host.
//
//   node reconcile.mjs --observed FILE --recorded FILE [--out DIR]       compare with a records file
//   node reconcile.mjs --observed FILE --fetch stripe|paypal|app [--out DIR] [--settings FILE]
//
// Observed file (written by the Playwright spec or the flow-checker agent):
//   { "flow": "checkout", "provider": "stripe", "checks": [ { "id": "happy-path", "ref": "pi_...",
//     "ui": { "amount": "25.00", "currency": "USD", "status": "paid", "label": "Payment received",
//             "refunded": "0.00" }, "evidence": "e2e-artifacts/agent/happy-path.png" } ] }
// ui.status is one of STATUSES. ui.label is the text the screen showed. ui.refunded is optional.
// Records file: { "records": { "<ref>": { "amount": "25.00" or "amount_minor": 2500, "currency": "usd",
//   "status": "paid", "refunded": "0.00" or "refunded_minor": 0 } } }
//
// Writes <out>/e2e-report.md and <out>/e2e-report.json (default out: the observed file's folder) and
// prints the report. Exit codes: 0 pass, 1 a check failed, 2 usage error or the sandbox guard refused.
// Plain Node 20 or later (global fetch), no dependencies.

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { checkSandbox, isLocalHost, loadSettings, PAYPAL_SANDBOX_HOSTS } from './sandbox-guard.mjs';

export const STATUSES = ['paid', 'failed', 'pending', 'requires_action', 'canceled', 'refunded', 'partially_refunded'];

// Digits after the decimal point, per ISO 4217. Anything not listed has 2.
const EXPONENT = { BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0, BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3 };
export const exponentOf = currency => EXPONENT[String(currency || '').toUpperCase()] ?? 2;

// A displayed amount ("$1,234.50", "1.234,50 EUR", "500") in minor units, without floating point
export function toMinor(value, currency) {
  if (typeof value === 'number' && Number.isInteger(value) && exponentOf(currency) === 0) return value;
  const exp = exponentOf(currency);
  let s = String(value ?? '').replace(/[^0-9.,-]/g, '');
  if (!/[0-9]/.test(s)) return null;
  const negative = s.startsWith('-');
  s = s.replace(/-/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let sep = -1;
  if (lastDot >= 0 && lastComma >= 0) sep = Math.max(lastDot, lastComma);
  else if (lastDot >= 0 || lastComma >= 0) {
    const i = Math.max(lastDot, lastComma);
    const ch = s[i];
    const digitsAfter = s.length - i - 1;
    // One separator: a decimal point when it is the only one of its kind and is followed by 1 to 3 digits
    // that are not a thousands group (a lone "1,000" with exponent 2 is one thousand)
    const count = s.split(ch).length - 1;
    if (count === 1 && digitsAfter > 0 && (digitsAfter !== 3 || exp === 3)) sep = i;
  }
  const whole = (sep >= 0 ? s.slice(0, sep) : s).replace(/[.,]/g, '') || '0';
  let frac = sep >= 0 ? s.slice(sep + 1).replace(/[.,]/g, '') : '';
  if (frac.length > exp) {
    if (/[1-9]/.test(frac.slice(exp))) return null; // more precision than the currency has
    frac = frac.slice(0, exp);
  }
  const minor = Number(whole) * 10 ** exp + Number(frac.padEnd(exp, '0') || 0);
  return negative ? -minor : minor;
}

export function formatMinor(minor, currency) {
  if (minor === null || minor === undefined) return '?';
  const exp = exponentOf(currency);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  if (!exp) return `${sign}${abs}`;
  const s = String(abs).padStart(exp + 1, '0');
  return `${sign}${s.slice(0, -exp)}.${s.slice(-exp)}`;
}

// A record from any source, normalised: { amount_minor, currency, status, refunded_minor }
export function normaliseRecord(r) {
  if (!r) return null;
  const currency = String(r.currency || '').toUpperCase();
  const amount_minor = Number.isInteger(r.amount_minor) ? r.amount_minor : toMinor(r.amount, currency);
  const refunded_minor = Number.isInteger(r.refunded_minor) ? r.refunded_minor : (r.refunded !== undefined ? toMinor(r.refunded, currency) : undefined);
  return { amount_minor, currency, status: String(r.status || '').toLowerCase(), refunded_minor };
}

// Stripe PaymentIntent (with latest_charge expanded) to a normalised record
export function fromStripe(pi) {
  const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const refunded = charge ? charge.amount_refunded || 0 : 0;
  let status = {
    succeeded: 'paid', processing: 'pending', requires_action: 'requires_action', requires_confirmation: 'pending',
    requires_capture: 'pending', canceled: 'canceled',
  }[pi.status] || 'pending';
  if (pi.status === 'requires_payment_method') status = pi.last_payment_error ? 'failed' : 'pending';
  if (charge?.refunded || (refunded > 0 && refunded >= pi.amount)) status = 'refunded';
  else if (refunded > 0) status = 'partially_refunded';
  return { amount_minor: pi.amount, currency: String(pi.currency || '').toUpperCase(), status, refunded_minor: refunded };
}

// PayPal Orders v2 order to a normalised record
export function fromPaypal(order) {
  const unit = order.purchase_units?.[0] || {};
  const currency = String(unit.amount?.currency_code || '').toUpperCase();
  const amount_minor = toMinor(unit.amount?.value, currency);
  const capture = unit.payments?.captures?.[0];
  let status = { CREATED: 'pending', SAVED: 'pending', APPROVED: 'pending', PAYER_ACTION_REQUIRED: 'requires_action', VOIDED: 'canceled', COMPLETED: 'paid' }[order.status] || 'pending';
  let refunded_minor;
  if (capture) {
    status = { COMPLETED: 'paid', PENDING: 'pending', DECLINED: 'failed', FAILED: 'failed', REFUNDED: 'refunded', PARTIALLY_REFUNDED: 'partially_refunded' }[capture.status] || status;
    if (capture.status === 'REFUNDED') refunded_minor = amount_minor;
    if (capture.status === 'COMPLETED') refunded_minor = 0;
  }
  return { amount_minor, currency, status, refunded_minor };
}

// Compare one observed check with its record. Returns { id, ref, ok, diffs, ui, record, evidence }.
export function compareCheck(check, recordRaw) {
  const uiCurrency = String(check.ui?.currency || '').toUpperCase();
  const ui = {
    amount_minor: toMinor(check.ui?.amount, uiCurrency || recordRaw?.currency),
    currency: uiCurrency,
    status: String(check.ui?.status || '').toLowerCase(),
    refunded_minor: check.ui?.refunded !== undefined ? toMinor(check.ui.refunded, uiCurrency) : undefined,
    label: check.ui?.label,
  };
  const record = normaliseRecord(recordRaw);
  const diffs = [];
  if (!STATUSES.includes(ui.status)) diffs.push({ field: 'ui status', ui: ui.status || '(none)', record: `one of ${STATUSES.join(', ')}` });
  if (!record) diffs.push({ field: 'record', ui: check.ref || '(no ref)', record: 'not found' });
  else {
    if (ui.amount_minor === null || ui.amount_minor !== record.amount_minor) diffs.push({ field: 'amount', ui: formatMinor(ui.amount_minor, ui.currency), record: formatMinor(record.amount_minor, record.currency) });
    if (ui.currency !== record.currency) diffs.push({ field: 'currency', ui: ui.currency || '(none)', record: record.currency || '(none)' });
    if (ui.status !== record.status) diffs.push({ field: 'status', ui: ui.status, record: record.status });
    if (ui.refunded_minor !== undefined && record.refunded_minor !== undefined && ui.refunded_minor !== record.refunded_minor) {
      diffs.push({ field: 'refunded', ui: formatMinor(ui.refunded_minor, ui.currency), record: formatMinor(record.refunded_minor, record.currency) });
    }
  }
  return { id: check.id, ref: check.ref, ok: diffs.length === 0, diffs, ui, record, evidence: check.evidence };
}

export function buildReport(observed, records, source) {
  const results = (observed.checks || []).map(c => compareCheck(c, records[c.ref]));
  if (!results.length) results.push({ id: '(none)', ok: false, diffs: [{ field: 'observed', ui: 'no checks', record: 'at least one check' }] });
  const failed = results.filter(r => !r.ok).length;
  return {
    status: failed ? 'FAIL' : 'PASS', failed, total: results.length, flow: observed.flow || 'flow',
    provider: observed.provider || 'unknown', source, results,
  };
}

const money = x => (x ? `${formatMinor(x.amount_minor, x.currency)} ${x.currency || '?'} ${x.status || '?'}` : 'none');

export function renderReport(report) {
  const head = report.status === 'PASS'
    ? `e2e-browser: PASS (${report.total} of ${report.total} checks passed)`
    : `e2e-browser: FAIL (${report.failed} of ${report.total} checks failed)`;
  const lines = [head, `flow: ${report.flow}  provider: ${report.provider} sandbox  records: ${report.source}`];
  for (const r of report.results) {
    if (r.ok) lines.push(`PASS ${r.id}  ui ${money(r.ui)}  record ${money(r.record)}${r.ref ? `  (${r.ref})` : ''}`);
    else {
      const what = r.diffs.map(d => `${d.field}: ui ${d.ui}, record ${d.record}`).join('  ');
      lines.push(`FAIL ${r.id}  ${what}${r.evidence ? `  evidence: ${r.evidence}` : ''}`);
    }
  }
  return lines.join('\n');
}

// Network: GET only, to hosts that cannot touch live money

export async function getJson(url, headers = {}, allowedHosts = new Set()) {
  const u = new URL(url);
  if (u.host !== 'api.stripe.com' && !PAYPAL_SANDBOX_HOSTS.has(u.host) && !isLocalHost(u.hostname) && !allowedHosts.has(u.hostname)) {
    throw new Error(`refusing to call ${u.host}: not a sandbox API host or an allowed app host`);
  }
  const r = await fetch(u, { method: 'GET', headers });
  if (!r.ok) throw new Error(`GET ${u.host}${u.pathname} returned ${r.status}`);
  return r.json();
}

async function fetchStripe(refs, env, e2e) {
  const name = e2e.stripe?.secret_key_env || 'STRIPE_SECRET_KEY';
  const key = env[name];
  if (!/^(?:sk|rk)_test_/.test(key || '')) throw new Error(`${name} is not a sandbox key`);
  const headers = { Authorization: `Bearer ${key}` };
  const out = {};
  for (const ref of refs) {
    if (/^cs_/.test(ref)) {
      const s = await getJson(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(ref)}?expand[]=payment_intent.latest_charge`, headers);
      if (s.payment_intent && typeof s.payment_intent === 'object') out[ref] = fromStripe(s.payment_intent);
    } else if (/^pi_/.test(ref)) {
      out[ref] = fromStripe(await getJson(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(ref)}?expand[]=latest_charge`, headers));
    } else throw new Error(`stripe ref ${ref} is not a PaymentIntent (pi_) or Checkout Session (cs_) id`);
  }
  return out;
}

async function fetchPaypal(refs, env, e2e) {
  const p = e2e.paypal || {};
  const base = new URL((p.base_url_env && env[p.base_url_env]) || p.base_url || 'https://api-m.sandbox.paypal.com');
  if (!PAYPAL_SANDBOX_HOSTS.has(base.host)) throw new Error('the PayPal base URL is not the sandbox');
  const id = env[p.client_id_env || 'PAYPAL_CLIENT_ID'];
  const secret = env[p.client_secret_env || 'PAYPAL_CLIENT_SECRET'];
  // The token call is the one POST: it reads nothing and changes nothing on the account
  const t = await fetch(new URL('/v1/oauth2/token', base), {
    method: 'POST', body: 'grant_type=client_credentials',
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  if (!t.ok) throw new Error(`the PayPal sandbox token call returned ${t.status}`);
  const { access_token: token } = await t.json();
  const out = {};
  for (const ref of refs) out[ref] = fromPaypal(await getJson(new URL(`/v2/checkout/orders/${encodeURIComponent(ref)}`, base).href, { Authorization: `Bearer ${token}` }));
  return out;
}

async function fetchApp(refs, env, e2e) {
  const cfg = e2e.app_records || {};
  if (!cfg.url || !cfg.url.includes('{ref}')) throw new Error('e2e.app_records.url must be set and contain {ref}');
  const allowed = new Set((e2e.allowed_hosts || []).map(h => String(h).toLowerCase()));
  const headers = cfg.token_env && env[cfg.token_env] ? { Authorization: `Bearer ${env[cfg.token_env]}` } : {};
  const out = {};
  for (const ref of refs) out[ref] = normaliseRecord(await getJson(cfg.url.replace('{ref}', encodeURIComponent(ref)), headers, allowed));
  return out;
}

async function main(argv) {
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const observedPath = opt('--observed');
  const fetchFrom = opt('--fetch');
  const recordedPath = opt('--recorded');
  if (!observedPath || (!fetchFrom && !recordedPath) || (fetchFrom && !['stripe', 'paypal', 'app'].includes(fetchFrom))) {
    console.error('usage: reconcile.mjs --observed FILE (--recorded FILE | --fetch stripe|paypal|app) [--out DIR] [--settings FILE]');
    return 2;
  }
  let observed;
  try { observed = JSON.parse(readFileSync(observedPath, 'utf8')); } catch (err) { console.error(`reconcile: cannot read the observed file: ${err.message}`); return 2; }
  const refs = [...new Set((observed.checks || []).map(c => c.ref).filter(Boolean))];
  let records;
  let source;
  try {
    if (recordedPath) {
      records = JSON.parse(readFileSync(recordedPath, 'utf8')).records || {};
      source = `file ${path.basename(recordedPath)}`;
    } else {
      const { settings } = loadSettings(process.cwd(), opt('--settings'));
      const guard = checkSandbox({ settings, cwd: process.cwd() });
      if (!guard.ok) {
        console.error(`e2e-browser: BLOCKED (the sandbox guard refused)\n${guard.problems.map(p => `  - ${p}`).join('\n')}`);
        return 2;
      }
      const e2e = settings.e2e || {};
      records = await { stripe: fetchStripe, paypal: fetchPaypal, app: fetchApp }[fetchFrom](refs, process.env, e2e);
      source = fetchFrom === 'app' ? 'app records' : 'sandbox API';
    }
  } catch (err) {
    console.error(`reconcile: ${err.message}`);
    return 2;
  }
  const report = buildReport(observed, records, source);
  const text = renderReport(report);
  const out = opt('--out') || path.dirname(observedPath);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'e2e-report.md'), '```text\n' + text + '\n```\n');
  writeFileSync(path.join(out, 'e2e-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(text);
  return report.status === 'PASS' ? 0 : 1;
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) main(process.argv.slice(2)).then(code => { process.exitCode = code; });
