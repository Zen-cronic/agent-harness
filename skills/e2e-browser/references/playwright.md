# Playwright for sandbox runs

Checked 2026-11-29. Playwright is a dev dependency of the project under test, never of this repo.

## Install

```bash
npm i -D @playwright/test
npx playwright install chromium
```

For a Python project, use the Node runner for these specs anyway, or port the template to `pytest-playwright` with the same guard call at session start (`subprocess.run(["node", "e2e/sandbox-guard.mjs"], check=True)`).

## Config

`assets/playwright.config.ts` sets:

| Option | Value | Why |
|---|---|---|
| `testIgnore` | sandbox specs unless `E2E_SANDBOX=1` | runs are opt-in |
| `outputDir` | `<artifacts>/test-results` | traces and screenshots land in the git-ignored folder |
| `reporter` | `list`, plus `html` into `<artifacts>/html-report` | a readable report next to the traces |
| `workers`, `fullyParallel` | `1`, `false` | the paths share one sandbox customer and run in order |
| `retries` | `0` | a payment path that passes only on a retry needs a look |
| `trace` | `retain-on-failure` | a trace for every failing test, none for passing ones |
| `screenshot` | `only-on-failure` | |
| `video` | `off` | videos show every typed field |

Allowed values, from https://playwright.dev/docs/test-use-options: `screenshot` takes `off`, `on` or `only-on-failure`. `trace` and `video` take `off`, `on`, `retain-on-failure`, `retain-on-first-failure`, `retain-on-failure-and-retries`, `on-first-retry` or `on-all-retries`. Traces, screenshots and videos go to the test output directory (`test-results` by default, `outputDir` here).

The config calls `assertSandbox()` from `e2e/sandbox-guard.mjs` at load time when `E2E_SANDBOX=1`. A refusal throws before any browser starts, and the error lists each problem by variable name.

## Artifacts are secret-bearing

- **Traces.** A trace keeps page snapshots, network traffic and console output for each step (https://playwright.dev/docs/trace-viewer). Anything typed into a field or sent in a request can be in it. Open one with `npx playwright show-trace <trace.zip>`. Keep traces local, never commit or post them, and delete them after triage.
- **Saved login state.** Playwright's guide recommends a `playwright/.auth` folder in `.gitignore` for saved browser state, and warns: "The browser state file may contain sensitive cookies and headers that could be used to impersonate you or your test account." (https://playwright.dev/docs/auth). Keep sandbox test-user state there.
- **Screenshots.** `page.screenshot({ mask: [locator] })` covers each matching element with a solid box (pink `#FF00FF` by default, `maskColor` changes it). `style` applies a stylesheet while the screenshot is taken (https://playwright.dev/docs/api/class-page#page-screenshot). Mask account emails, keys shown in a settings page and any sandbox buyer login.
- **Logs.** Never `console.log` an environment value, a request header or a full request body in a spec or a fixture. Print the variable name when something is missing.

Add to the project's `.gitignore`:

```gitignore
e2e-artifacts/
playwright/.auth/
```

## Finding selectors

`npx playwright codegen <base url>` records clicks into code, including fields inside the provider's iframes. Prefer `getByRole`, `getByLabel` and `data-testid` over CSS classes, which providers change. Payment fields from Stripe and PayPal live in cross-origin iframes, so reach them through `page.frameLocator(...)`.

## Tampering tests

Some payments checklist items need the browser to send what a real page never would. `page.route()` can rewrite a request before it leaves, for example to change the `amount` in the create-checkout body. The server must ignore it and charge its own price. See `skills/security-pass/references/payments.md`.

## In CI

- Run sandbox specs in a separate, manual or scheduled job, never on pull requests from forks. Set `E2E_SANDBOX=1` only in that job.
- Keep sandbox keys in the CI secret store and pass them as environment variables. The job still runs the guard.
- Upload `e2e-artifacts/` only on failure, as a private artifact with a short retention.
- A green sandbox run is evidence for the PR. Quote the command and its result.
