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

## Event mode: solo, on `main`, graded from the repo

When one person builds alone against the clock and the result is cloned and scored from the repo, work happens on `main`. There is no branch, no PR and no human merge, and the `reviewer` and `acceptance-judge` agents are optional (use them when a gate has time to spare). What replaces the PR is the gate: every commit is green, and every green commit is pushed.

Before the clock starts:

- Create the empty event repo, then copy the harness in: `install.sh vendor <repo> event`. It writes real files (skills, agents, hooks, `AGENTS.md`, a `.claude/settings.json` with project-relative hook paths, and an `.agent-harness.json` with a 180-second test timeout and `compose_env: "none"`). Read the diff, commit it as `chore(harness): add the agent harness`, and push if the rules allow it. If the stack will not be Node, the human edits the test command in `.agent-harness.json` (the agent cannot).
- Start the coding agent with the event repo as its working folder. Claude Code files a session's transcript under the folder it started in, so a session started elsewhere cannot be exported with the repo's logs.
- Check that Docker runs and that the scanner and load images are pulled (`zricethezav/gitleaks`, `aquasec/trivy`, `grafana/k6`), so no install eats build time.

### Time boxes

Times are from the start of the build window (T) to its end (E), for a window of about eight hours. Scale them to the real window, and move every one earlier if the hand-in closes before E.

| When | Do | Done when |
|---|---|---|
| T to T+30m | Copy the spec in as `SPEC.md`. `spec-to-tests`: numbered requirements, `DERIVED` and `ASSUMED` rows, open questions. The stack choice and one alternative in `DECISIONS.md`. Take the open questions to whoever decides now. | `docs/TRACE.md` and `DECISIONS.md` committed |
| T+30m to T+1h15 | Acceptance tests from the spec only, run, seen failing for the right reason, committed as expected failures (`spec-to-tests`, "Committing tests before the code"). The test script has its force-exit and timeout flags from the first commit. | Tests committed, tree green |
| T+1h15 to T+1h45 | Skeleton: health route, Dockerfile and compose file written for this project, `.env.example`. First compose gate: `compose-check.sh --no-env`. | Healthy from a fresh clone with no `.env`, pushed |
| T+1h45 to the change | Build by requirement group, the riskiest write last. Commit and push at every green group, and at least every 45 minutes. Write each `DECISIONS.md` entry when the call is made, and the README quick start as soon as there is one command to run. | Each group green and pushed |
| The change (often around the middle) | Stop at the last green commit. Copy the new text in. `change-request`: the old and new table and the impact (stored data, defaults for existing rows) in `DECISIONS.md`, then tests, then code. Box it at 90 minutes: past that, ship the parts that pass and list the rest as known gaps. | Change tests green, pushed |
| E-2h30 | **Feature freeze.** After this only fixes for failing tests or gates. | |
| E-2h30 to E-1h45 | `security-pass` with the scanners in Docker (gitleaks, trivy on the files and the image), fix what is fixable, write `SECURITY.md`. `load-pass` with k6 in Docker, including the concurrent-write scenario and the read-back invariants. | `SECURITY.md` and load results committed |
| E-1h45 to E-1h | `docs-pass`: finish what was written during the build. README quick start (one command), ARCHITECTURE with the diagrams and the concurrency design, DECISIONS including how the change was handled, FACTS with `check_facts.py` passing. | Docs pushed |
| E-1h to E-40m | `log-scrub`: export every session, read the output, run the secret scan over `logs/`, commit it. This is the last content commit. | Logs committed |
| E-40m to E-20m | Final compose gate on a fresh clone of the pushed repo: `compose-check.sh --no-env --repo <pushed url>`, health 2xx, own tests against it. Then hand in the link. | Handed in |
| E-20m to E | Buffer. If anything changed after the final gate, run the gate again. | |

Rules for the day: never commit red (the ship gate enforces it); push after every green commit; three failed attempts at one problem means stop and take the simplest version that passes; if Docker breaks, keep the app running natively for your own tests, but never claim the compose gate passed without running it.

## 1. First 30 minutes: read, ask, map

- Read the whole spec and every scoring note. List what each criterion literally names (`spec-to-tests`, "Before the first test").
- Ask the person who decides what a great result looks like. Write the answer in `DECISIONS.md`.
- Map each scoring axis to a check and write the check commands into the project settings (`commands.test`, `commands.health_url`, `commands.compose_file`), so the hooks and scripts find them.
- Pick a boring stack you can run from a fresh clone. Record the choice in `DECISIONS.md`.

## 2. Skeleton that starts clean

Before any feature: a health route, one passing test, `.env.example`, a compose file written from `skills/compose-check/references/compose-reference.md`, and a README quick start. Run `scripts/compose-check.sh`, with `--no-env` when the reader will run `docker compose up` and nothing else (the event profile sets this by default). A skeleton that starts from a fresh clone is the floor everything else builds on.

## 3. Tests first, then the build loop

- `spec-to-tests`: number the requirements, add the derived cases graders usually test (validation, status codes, error shape, auth, idempotency, concurrency), write them failing, start `docs/TRACE.md`.
- Build one requirement at a time with the loop in `feature-to-merge.md` (in event mode, without its branch, PR and merge steps). Commit on every green checkpoint with a small conventional commit, and push it. Keep the retry cap and `ATTEMPTS.md`.
- Every hour or so: full tests, the secret scan and `compose-check`. A red checkpoint is fixed before new work starts.

## 4. The change partway through

Follow `change-request`, "A change that lands mid-build": commit what passes, re-read the whole spec, triage for ten minutes, ask about anything unclear, keep old behaviour that may still be checked behind config, tests first, then code. Record it in `DECISIONS.md`. Re-run security, load and the fresh-clone start afterwards.

## 5. Final gates (start at least an hour before the end)

Run each, fix what it finds, and commit between them:

1. `security-pass`: secret scan over the history, dependency audit, static analysis, authz on every route, input validation, rate limits.
2. `load-pass`: a short k6 run written for the project's routes, plus concurrent identical requests to prove idempotency and unique constraints hold.
3. `compose-check`: fresh clone, `up --wait`, health 2xx, tear down. `--no-env` when graders get no `.env`.
4. `docs-pass`: README quick start that a stranger can follow, ARCHITECTURE with one diagram, DECISIONS including the change, FACTS where each claim names a passing test.
5. `log-scrub`, when the session logs are part of the hand-in: `scripts/export-logs.sh export --tool all --session all --out logs`, read the output, then run the secret scan over `logs/`. Last, because every later commit adds to the session.
6. A last `git status` and a fresh-clone run of the README's own commands, on the pushed repo.

## 6. Hand-in

Name the commit you hand in, the checks you ran with their results, what is known to be missing, and the decisions a reader should know. Report a partial result as partial.
