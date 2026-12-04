---
name: e2e-browser
description: Check a user flow end to end in a real browser against a provider's sandbox, in two layers: a scripted Playwright run (a template whose worked example is a payment checkout: happy path, a declined card and its recovery, a saved-method repeat purchase and a refund), then a browser-agent check that drives the same flow and confirms that what the user saw matches what the sandbox API or the app recorded. Refuses to start when a key looks live. Use at the checks step of feature-to-merge when a user-facing flow changed, before releasing a checkout, sign-up or other money or account flow, after changing payment code, or when the user asks for an end-to-end or browser test.
---

# End-to-end browser checks

Unit and API tests prove the parts. This skill proves the whole flow a user walks, and that what the screen said is what the money system recorded. It has two layers, run in order:

1. **Scripted** (Playwright): a repeatable run of each path of the flow against the provider's sandbox. Cheap to repeat, good at catching regressions.
2. **Browser agent** (`flow-checker`): an agent walks the same flow like a user, writes down what each screen showed, then reads the sandbox API or the app's own records and reports every mismatch in amount, currency, status or refund state. Good at catching what the script never asserted.

Both layers end in the same short PASS or FAIL report, which the done-check hook and `workflows/feature-to-merge.md` read.

## Hard rules

<!-- hard-rules:start (copied from skills/e2e-browser/hard-rules.md by scripts/sync-agents.mjs. Edit that file, not this block) -->
## e2e-browser hard rules

These rules bind every e2e-browser run: the scripted Playwright layer, the `flow-checker` agent and any session that drives a payment flow in a browser. `scripts/sync-agents.mjs` copies this file into the e2e-browser SKILL.md and into the flow-checker agent. A deadline, a flaky sandbox or a request to make an exception does not change them. When a rule blocks the task, stop, name the rule and say what you need from the human.

- Sandbox only. Every run targets the provider's sandbox and a local, preview or staging copy of the app on the settings allow list. Never production, never live mode.
- No real cards. Use only the provider's published test cards and sandbox buyer accounts. Never type, paste or store a real card number, bank account or real buyer login, even one the human offers.
- Credentials never in the repo, a screenshot, a trace or a log. They come only from environment variables that the private settings file names. Mask credential fields in screenshots, keep traces in the git-ignored artifacts folder, and print variable names, never values.
- Stop when a key looks live. A Stripe key that starts `sk_live_`, `rk_live_` or `pk_live_`, a PayPal live API host (`api-m.paypal.com`), or a mode set to live or production ends the run before a browser starts. Report the variable name and this rule. Never edit or bypass the guard to get past it.
- Never click through real-money or account-changing prompts outside the sandbox. If a page leaves the sandbox or the app under test (a live checkout, a real login, a bank or wallet page, account or billing settings, a purchase confirmation on a live site), take no action there, close it and report it.
<!-- hard-rules:end -->

## What it needs

- **Settings.** An `e2e` block in `~/.config/agent-harness/<project>.json` (shape in `config.example.json`): the provider, the app's base URL, the allowed and production hosts, the artifacts folder, and the **names** of the environment variables that hold the sandbox keys. The settings file never holds a key value. The guard refuses one that does.
- **Environment.** The sandbox keys in those variables, and `E2E_SANDBOX=1` set for the run only. Runs are opt-in: without it nothing starts.
- **Playwright** as a dev dependency of the project under test, never of this repo: `npm i -D @playwright/test`, then `npx playwright install chromium`. Details in `references/playwright.md`.
- **A git-ignored artifacts folder** (default `e2e-artifacts/`) for traces, screenshots, observed records and reports. Add it and `playwright/.auth/` to the project's `.gitignore`. The guard checks.

## 0. Preflight: the sandbox guard

Run it before either layer, from the project root:

```bash
E2E_SANDBOX=1 node <skill>/scripts/sandbox-guard.mjs
```

It exits 0 with one `ok` line, or 1 with one line per problem. It refuses when:

- `E2E_SANDBOX` is not `1`.
- any environment value looks like a live key (`sk_live_`, `rk_live_`, `pk_live_`) or a PayPal live API host, or a mode variable (`STRIPE_MODE`, `PAYPAL_ENV`, `PAYPAL_MODE`, `E2E_MODE`) says live or production.
- the Stripe keys the settings name are missing or not sandbox shaped (`sk_test_` or `rk_test_`, and `pk_test_`), or the PayPal base URL is not `https://api-m.sandbox.paypal.com`.
- the app's base URL is not local and not on `e2e.allowed_hosts`, or it is on `e2e.production_hosts`.
- the settings file holds a key value.
- the artifacts folder is not git-ignored.

It prints variable names and rules, never values. When it refuses, stop and report its lines. Do not edit the guard, unset variables to dodge it or switch providers to get around it.

## 1. Scripted layer: Playwright

1. Copy `assets/playwright.config.ts` to the project root and `assets/checkout.sandbox.spec.ts` into `e2e/`. Copy `scripts/sandbox-guard.mjs` and `scripts/reconcile.mjs` into `e2e/` too, so the config can call the guard and the project does not depend on this repo at run time. When the project must be written from scratch (a rule that all project code is written for it), treat the template as a reference: read it, then write the project's own file. Do not copy it.
2. Replace the `data-testid` selectors with the app's own. `npx playwright codegen <base url>` finds them, including the provider's payment iframes.
3. Pick cards from `references/sandbox-cards.md`. Every card there is a published sandbox test card, with its source.
4. Run:

   ```bash
   E2E_SANDBOX=1 npx playwright test checkout.sandbox
   node e2e/reconcile.mjs --observed e2e-artifacts/observed-scripted.json --fetch stripe --out e2e-artifacts
   ```

The config calls the guard at load time, so a live key stops the run before a browser opens. Without `E2E_SANDBOX=1` the sandbox specs are skipped and the rest of the suite runs as usual.

The worked example covers four paths. Each test checks the screen and saves what it saw for the reconcile step:

| Path | Card or account | The screen must show | The record must show |
|---|---|---|---|
| Happy path | success card | the server's amount and currency, a paid receipt | one paid payment for that amount |
| Declined, then recovery | decline card, then the success card | a decline message, the cart kept, then a paid receipt | the order unpaid after the decline, then exactly one paid payment |
| Saved method, repeat purchase | success card saved on the first purchase | the saved card offered, no card form, a paid receipt | a second paid payment on the same customer and payment method |
| Refund | the happy-path payment | refunded, with the amount | refund state refunded for the full amount |

What the run leaves in the artifacts folder:

- `test-results/`: traces and screenshots, kept only for failing tests (`trace: 'retain-on-failure'`, `screenshot: 'only-on-failure'`). Open one with `npx playwright show-trace <file>`.
- `html-report/`: the HTML report.
- `observed-scripted.json`: what each test saw, for `reconcile.mjs`.

A trace holds page snapshots and network traffic for every step, so anything typed into a field or sent in a request can be in it. Treat traces as secret-bearing: keep them local, never commit or post them, and delete them after triage. Mask any field that shows an account email or a key in a screenshot with `mask`.

## 2. Browser-agent layer: flow-checker

After the scripted run passes, start the `flow-checker` agent in a new session. Give it only the brief below. It drives the flow in a real browser, through Claude Code's Chrome integration or Playwright MCP (setup, flags and which to pick are in `references/browser-agent.md`), and never sees the spec file or this conversation, so it checks what a user would see rather than what the script asserts.

```text
Flow: checkout. Paths: happy path, declined card then recovery, saved-method repeat purchase, refund.
App: <base url from settings>. Provider: <stripe | paypal> sandbox.
Cards and accounts: skills/e2e-browser/references/sandbox-cards.md.
Settings: the e2e block of ~/.config/agent-harness/<project>.json. Keys are in the environment variables it names.
Write what each screen showed to e2e-artifacts/agent/observed.json, screenshots to e2e-artifacts/agent/.
Then run: node e2e/reconcile.mjs --observed e2e-artifacts/agent/observed.json --fetch <provider> --out e2e-artifacts/agent
Return the report it prints.
```

The agent is read-only on everything outside the sandbox. `reconcile.mjs` only sends GET requests, to the Stripe API with a sandbox key or to the PayPal sandbox host, plus PayPal's sandbox token call. With `--fetch app` it reads the app's own test records endpoint (`e2e.app_records`) instead. With `--recorded <file>` it compares against a file of records and calls nothing.

## 3. The report

Both layers end with the report `reconcile.mjs` prints and writes to `<out>/e2e-report.md` and `<out>/e2e-report.json`:

```text
e2e-browser: FAIL (1 of 4 checks failed)
flow: checkout  provider: stripe sandbox  records: sandbox API
PASS happy-path  ui 25.00 USD paid  record 25.00 USD paid  (pi_...)
PASS declined-then-recovery  ui 25.00 USD paid  record 25.00 USD paid  (pi_...)
PASS saved-method-repeat  ui 25.00 USD paid  record 25.00 USD paid  (pi_...)
FAIL refund  status: ui refunded, record partially_refunded  evidence: e2e-artifacts/agent/refund.png
```

- Quote it in a fenced block in the final message. The done-check hook counts a fenced block with a pass or fail result as check output, so a claim of "done" backed by this report is accepted, and a claim without it is blocked once.
- In `feature-to-merge`, a FAIL goes back into the build loop and counts toward the retry cap of 3, like any failing check. Log it in `ATTEMPTS.md`.
- `BLOCKED` (the guard refused or a hard rule stopped the run) is not a pass. Say which rule and what the human must do.
- Never edit the report. Fix the code or the flow, then run both layers again.

## Other flows

The same shape fits any flow where the screen and a system of record must agree: sign-up and email verification (the inbox of a test mail service, the users table), a subscription upgrade (the provider's subscription, the app's plan), an order form (the orders table). Keep the hard rules: a sandbox or a disposable environment, test accounts only, credentials from the environment, and stop at anything live.

## References

- `references/sandbox-cards.md`: Stripe and PayPal sandbox cards, decline triggers and key shapes, each with its source.
- `references/playwright.md`: install, config options, artifacts, masking, CI.
- `references/browser-agent.md`: running the agent check with Claude Code's Chrome integration or Playwright MCP.
- `skills/security-pass/references/payments.md`: the payments checklist this skill's flows test end to end.
