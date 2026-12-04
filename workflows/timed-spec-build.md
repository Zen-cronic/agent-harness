# Workflow: timed spec build

One day, one written spec, a requirement change partway through, and a result scored on hidden tests, security, correctness under load and docs. Take-home challenges, timed build days and acceptance-tested contracts all have this shape. The aim is a repo that is green and explainable at every checkpoint, not one that is impressive at the last minute.

```mermaid
flowchart LR
  spec[Spec and scoring notes] --> map[Map axes to checks]
  map --> tests[spec-to-tests]
  tests --> build[Build loop]
  build --> cp{Checkpoint green?}
  cp -->|yes| commit[Commit]
  commit --> build
  change[Requirement change] --> cr[change-request]
  cr --> tests
  commit --> final[Final gates]
  final --> sec[security-pass]
  final --> load[load-pass]
  final --> fresh[compose-check]
  final --> docs[docs-pass]
  final --> logs[log-scrub]
```

All project code, Docker files included, is written during the build. The skills' templates and references are read, then the project's own files are written from them. Nothing is copied in.

## 1. First 30 minutes: read, ask, map

- Read the whole spec and every scoring note. List what each criterion literally names (`spec-to-tests`, "Before the first test").
- Ask the person who decides what a great result looks like. Write the answer in `DECISIONS.md`.
- Map each scoring axis to a check and write the check commands into the project settings (`commands.test`, `commands.health_url`, `commands.compose_file`), so the hooks and scripts find them.
- Pick a boring stack you can run from a fresh clone. Record the choice in `DECISIONS.md`.

## 2. Skeleton that starts clean

Before any feature: a health route, one passing test, `.env.example`, a compose file written from `skills/compose-check/references/compose-reference.md`, and a README quick start. Run `scripts/compose-check.sh`. A skeleton that starts from a fresh clone is the floor everything else builds on.

## 3. Tests first, then the build loop

- `spec-to-tests`: number the requirements, add the derived cases graders usually test (validation, status codes, error shape, auth, idempotency, concurrency), write them failing, start `docs/TRACE.md`.
- Build one requirement at a time with the loop in `feature-to-merge.md`. Commit on every green checkpoint with a small conventional commit. Keep the retry cap and `ATTEMPTS.md`.
- Every hour or so: full tests, the secret scan and `compose-check`. A red checkpoint is fixed before new work starts.

## 4. The change partway through

Follow `change-request`, "A change that lands mid-build": commit what passes, re-read the whole spec, triage for ten minutes, ask about anything unclear, keep old behaviour that may still be checked behind config, tests first, then code. Record it in `DECISIONS.md`. Re-run security, load and the fresh-clone start afterwards.

## 5. Final gates (start at least an hour before the end)

Run each, fix what it finds, and commit between them:

1. `security-pass`: secret scan over the history, dependency audit, static analysis, authz on every route, input validation, rate limits.
2. `load-pass`: a short k6 run written for the project's routes, plus concurrent identical requests to prove idempotency and unique constraints hold.
3. `compose-check`: fresh clone, `up --wait`, health 2xx, tear down.
4. `docs-pass`: README quick start that a stranger can follow, ARCHITECTURE with one diagram, DECISIONS including the change, FACTS where each claim names a passing test.
5. `log-scrub`, when the session logs are part of the hand-in: `scripts/export-logs.sh export --tool all --session all --out logs`, read the output, then run the secret scan over `logs/`.
6. A last `git status` and a fresh-clone run of the README's own commands.

## 6. Hand-in

Name the commit you hand in, the checks you ran with their results, what is known to be missing, and the decisions a reader should know. Report a partial result as partial.
