---
name: security-pass
description: Run a security pass on a TypeScript or Python project before merge or release: secret scanning (gitleaks), static analysis (semgrep), dependency audit (npm audit, pip-audit), container image scan (trivy), plus checks that authorization, rate limits and input validation are tested and that secrets come only from the environment, a payments checklist when a change touches checkout, charges, refunds, saved cards or payment webhooks, and a ledger checklist for apps that keep balances, transfers or holds themselves. Use at the checks step of feature-to-merge, before a release or deploy, after adding a dependency or endpoint, or when the user asks for a security review.
---

# Security pass

A repeatable pass with tools first, then the checks tools cannot do. Report findings with severity, evidence and a fix. Fix only what the user approves or what the task already covers.

## Rules that always hold

- **Never print a secret.** Run scanners with redaction (`gitleaks --redact`). Report the file, line and rule, never the value. If a real secret is found in history, tell the human to rotate it first. Removing it from git does not make it safe.
- **Secrets only from the environment or a secret store.** Any key, token, password or connection string in code, tests, fixtures, docs, Dockerfiles or compose files is a finding. `.env.example` holds names and placeholders only.
- **Read-only by default.** Do not run `npm audit fix`, upgrade packages, or rewrite history without approval. Propose the change with its risk.
- **A tool that is not installed is a gap, not a pass.** Say which tools ran, with versions, and which did not.
- Do not send code to a third-party service the user has not approved. `semgrep scan --config auto` fetches rules from the Semgrep Registry and sends the project URL to it. Offer `--config p/default` with metrics off, or a local rules file, when that matters.

## 1. Tools

Run what applies. Commands and install lines are in `references/tools.md`.

| Area | Command | Finding when |
|---|---|---|
| Secrets in history | `gitleaks git --redact -v .` | any leak |
| Secrets in the tree (incl. untracked) | `gitleaks dir --redact -v .` | any leak |
| Static analysis | `semgrep scan --config p/default --metrics off` (or `--config auto` if approved) | error and warning results in changed code |
| Node dependencies | `npm audit --audit-level=high` (or `pnpm audit`, `yarn npm audit`) | high or critical with a fix path |
| Python dependencies | `pip-audit` (or `pip-audit -r requirements.txt`, `pip-audit .`) | any known vulnerability |
| Container image | `trivy image --severity HIGH,CRITICAL <image>` | high or critical with a fixed version |
| Files, IaC and Dockerfiles | `trivy fs --scanners vuln,secret,misconfig .` | misconfig high or critical |
| API input and contract (HTTP services) | `schemathesis run <openapi file> --url <base> -H "Authorization: Bearer $TOKEN_A" --checks all`, once per tenant | any 5xx, schema mismatch or stack trace |
| Cross-tenant access (multi-tenant apps) | the project's own two-tenant matrix script (`references/tools.md`) | any cell that differs from the spec, or any change in the other tenant |

Call these well-known tools rather than writing scanners of your own. Run scanner images by a pinned digest, never as `latest`. Replay every finding twice from a clean start before reporting it. A tool that sends code or responses to a paid or hosted service needs the owner's yes for each run. Details in `references/tools.md`.

When the project has a test plan (`docs/TEST-PLAN.md`, from the `load-pass` skill's `assets/TEST-PLAN.template.md`), run its security rows and report against their ids.

## 2. Checks tools cannot do

Read the code for each item and point at the test that covers it. No test means a finding.

- **Authorization.** Every route or handler that reads or writes user data checks that the caller owns it or has the role. There is a test where user A tries user B's resource by id and gets 403 or 404. Admin routes have a test for a non-admin caller.
- **Authentication.** Missing, expired and malformed tokens are rejected (test each). Sessions and tokens have an expiry. Passwords are hashed with a slow hash (bcrypt, scrypt, argon2), never logged.
- **Rate limits.** Login, signup, password reset, OTP and any expensive or paid endpoint have a limit, and a test shows the 429 with `Retry-After`.
- **Input validation.** Every external input is validated by a schema (zod, valibot, pydantic, marshmallow) at the boundary. SQL uses parameters or the ORM, never string building. HTML output is escaped. File uploads check type and size. Server-side requests to user-given URLs block internal addresses.
- **Secrets from env.** Config reads secrets from environment variables (`process.env`, `os.environ`, a settings class) with a clear error when missing. No defaults that look like real keys. The front-end bundle contains no server secrets (check `NEXT_PUBLIC_`, `VITE_` and similar prefixes).
- **Transport and headers.** Cookies are `HttpOnly`, `Secure`, `SameSite`. CORS is not `*` with credentials. Security headers are set where the framework does not set them.
- **Errors and logs.** Errors return no stack traces or SQL to clients. Logs carry no tokens, passwords or personal data.
- **Dependencies.** Lockfile committed. No packages installed from unpinned git URLs. New dependencies in this change are named and justified.
- **Fairness between tenants.** List every shared resource: queues, worker slots, connection pools, export or report slots, webhook senders, caches, rate-limit buckets. For each, show that one slow or noisy tenant cannot delay another: per-tenant queues or round-robin over tenants, and per-tenant caps that cannot add up to the global cap. A per-tenant cap alone is not isolation when the global cap is the sum of a few tenants' caps. Webhook delivery is the usual miss: at a scored build day, 7 of 15 apps delivered every tenant's webhooks from one queue, so one tenant's slow endpoint delayed all the others. Test it with one tenant whose endpoint answers in 10 s and another whose deliveries must still arrive on time.
- **Limits on one request's size.** Any field that multiplies work or stock (quantity, items per order, recipients, rows per import) has a maximum, enforced at the boundary, with a test. An order for 10,000 tickets in one request is a finding even when stock allows it.
- **Rate limits that hold under a burst.** A limiter that reads the count and then writes it in two steps lets a parallel burst through. Count with one atomic step (`INCR` with expiry, an `UPDATE … RETURNING`, a unique row per attempt). Test it with 60 parallel wrong-password logins and assert no more than the limit were checked against the password hash. Key login limits on the account and the client address, never the email alone, or anyone can lock a user out.
- **Public responses carry only what a public client needs.** For every unauthenticated or public route, a test asserts the exact set of keys in the response, so a new internal field (a tenant id, an internal team or user id, a cost, a flag) fails a test instead of leaking. When the spec's wording seems to require an internal id in a public response, record the conflict in `DECISIONS.md`, ask whoever owns the spec, and default to leaving it out until they answer.
- **Secrets at rest.** Secrets the app stores for its users (webhook signing secrets, API keys, OAuth tokens) are encrypted in the database with a key from the environment, or stored only as a hash when the app never needs the value again. Show the column holds ciphertext, and the key never appears in the database or the image.
- **Ledgers.** When the app keeps money itself (balances, transfers, holds, refunds, currency conversion, a ledger of entries), load `references/ledger.md` and walk every item: integer money, big-integer serialization, locking order, double entry, idempotency, ownership, rounding, state machines, and login throttling that cannot lock a user out. Each item names its test or probe.
- **Payments.** When the change touches payments (checkout, charges, captures, refunds, saved payment methods, payouts, subscription billing, or a payment provider's webhooks or keys), load `references/payments.md` and walk every item: server-side amounts, idempotency keys, verified webhooks, clean rollback, server-issued sessions, and no secrets or card data in logs. Each item names its test. The end-to-end tests run through the `e2e-browser` skill, against the provider's sandbox only.

## Rights changed while requests are in flight

For each kind of rights change the product has (a caller removed, demoted, their group moved or deleted), run it while the caller keeps sending requests. No answer may carry data the caller could not see both before and after the change. Run a control first that proves the detector finds such data when it is planted, so a pass means something. Rights built from two reads are the usual cause (the `reviewer` agent's "Access built from two reads").

## After a change request

A change to the spec gets its own security rows before its code is written (the "Change request" section of `docs/TEST-PLAN.md`): an authorization matrix for the new roles including sideways and upward access, object references to the new resources across tenants, mass assignment on the new routes, every way the change could be used to gain access, cost of bad input, and isolation of anything it makes per-user. Include each earlier feature's permission rules applied to the new feature's data, listed explicitly: every existing role, scope and visibility rule, asked of every new record and route. Holes appear where two features meet, and neither feature's own tests look there. Extend the two-tenant matrix script and the fuzzer's OpenAPI file while the change is built. When it lands, and again at the freeze, run by a different model or tool from the one that wrote it: the base security rows once on the changed code, then the change's rows.

## 3. Report

A table: severity (critical, high, medium, low), area, `path:line` or package, evidence (rule id, CVE, missing test), and the fix. Then: tools run with versions, tools not run and why, and the top three fixes. For accepted risks, the human's decision goes in `DECISIONS.md`.

Add missing tests through `spec-to-tests` (as derived requirements) rather than ad hoc, so they show in the trace table.
