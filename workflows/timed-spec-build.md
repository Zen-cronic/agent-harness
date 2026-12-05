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

When one person builds alone against the clock and the result is cloned and scored from the repo, work happens on `main`. There is no branch, no PR and no human merge. The `acceptance-judge` agent is optional (use it when a gate has time to spare); code review is not, and follows `review-after-change.md`. What replaces the PR is the gate: every commit is green, and every green commit is pushed.

Before the clock starts:

- Create the empty event repo, then copy the harness in: `install.sh vendor <repo> event`. It writes real files (skills, agents, hooks, `AGENTS.md`, a `.claude/settings.json` with project-relative hook paths, and an `.agent-harness.json` with a 180-second test timeout and `compose_env: "none"`). Read the diff, commit it as `chore(harness): add the agent harness`, and push if the rules allow it. If the stack will not be Node, the human edits the test command in `.agent-harness.json` (the agent cannot).
- Start the coding agent with the event repo as its working folder. Claude Code files a session's transcript under the folder it started in, and a sub-agent's transcript under the session that spawned it, so a session started elsewhere cannot be exported with the repo's logs. With sub-agents, this is the lead session.
- Keep the session clean: default output style (the vendored settings set it), and see `log-scrub`, "A session whose logs will be handed in". Put private words in the private term list before the export.
- For node:test, write the test script with a quoted glob, `node --test --test-force-exit --test-timeout=60000 "tests/**/*.test.mjs"`, and run it once on this machine: a bare `tests/` folder fails on Node 22 and later.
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
| E-1h to E-40m | `log-scrub`: export every session with its sub-agents as Markdown (`.claude/skills/log-scrub/scripts/export-logs.sh export --tool all --session all --include-subagents --out logs`), read the output, run the secret scan over `logs/`, commit it. This is the last content commit. | Logs committed |
| E-40m to E-20m | Final compose gate on a fresh clone of the pushed repo: `compose-check.sh --no-env --repo <pushed url>`, health 2xx, own tests against it. Then hand in the link. | Handed in |
| E-20m to E | Buffer. If anything changed after the final gate, run the gate again. | |

Rules for the day: never commit red (the ship gate enforces it); push after every green commit; three failed attempts at one problem means stop and take the simplest version that passes; if Docker breaks, keep the app running natively for your own tests, but never claim the compose gate passed without running it.

## Three agents: test writer, builder, reviewer

One lead session (you, or the session you drive) runs three sub-agents. The test writer and the builder start from the spec alone and run in parallel; the reviewer runs after each phase. In a practice run, two short reviews found both serious bugs that several hundred tests missed, and the test writer cost no wall-clock time because it ran alongside the builder.

**Owned paths.** Each agent writes only its own paths, and stages only those:

| Agent | Writes | Never touches |
|---|---|---|
| Lead session | `SPEC.md` and the change text, `package.json`'s test script, `TIMELINE.md`, the open-question answers in `DECISIONS.md` | app code |
| Test writer | `tests/`, `docs/TRACE.md` | `src/`, Docker files, `package.json` |
| Builder | `src/`, `Dockerfile`, the compose file, `.env.example`, the other docs, `load/`, `reports/`, `FACTS.md` | `tests/` (it reports a test it thinks is wrong) |
| Reviewer | nothing (it reports) | everything |

**Rules.**

- `git add <own paths>`, never `git add -A` or `git add .`: two agents share one working tree. If `git` reports `.git/index.lock`, wait a few seconds and retry; never delete the lock while another agent may be committing.
- The test writer commits its tests before the builder reads them, and the builder reads only committed tests (`git log -- tests/` shows them), so the history shows tests first. The ship gate lets a commit of `tests/` and `docs/TRACE.md` alone through without running the tests (`commands.test_paths`).
- One owner for the running stack: the builder. The test writer may run its black-box tests against the live app, but only once the builder says the stack is up; otherwise it only checks that its files load. Give the builder its own compose project name for rebuilds if both need a stack.
- Do not parallelise the review and fix loop, the change triage (the lead session reads the change first and decides the open questions, about ten minutes, then both agents start again as at kickoff), or anything in a shared file.
- Review every significant landing, and every fix to authentication, money or serialization code, as `review-after-change.md` says: a fix can open a new hole. Confirm each finding by hand (a curl or a test) before briefing a fix; the test writer adds a regression test, the builder fixes it.
- **A fix brief carries the finding and the constraint, never a design.** "Anyone can lock out any user by email; the owner must still log in from another address" lets the builder choose; "limit per email, never per IP" was a design, and it was the bug.
- Budget the lead session: about ten relays over the day (start agents, read reports, confirm findings, brief fixes, release the change), 30 to 60 minutes in all.

## Many builders: worktrees and one landing queue

When the spec splits into modules and several builders work at once, each builder gets its own git worktree on a `build/<module>` branch, and `harness/scripts/land.sh` is the only way onto `main` (`land.sh --help`). Set its `land` block in `.agent-harness.json` before the first builder starts: how to list and run one test file, the setup command that starts the worktree's stack, and `app_paths`, so a docs or tests commit on `main` does not force every queued landing to retest.

- **One stack and one port range per builder.** `harness/scripts/new-worktree.sh <name> <port>` makes the worktree and its git-ignored `.env` with its own compose project name and host port. Every brief names the builder's ports and the ports that belong to other work (the integration stack on `main`, the load and security probes), so no agent stops or rebuilds a stack it does not own.
- **Landings queue.** A landing can wait many minutes for the lock: builders run `land.sh` in the background and read its output, never under a short timeout. Record a baseline (`land.sh --baseline`) on `main` before the first landing, and again after the lead changes tests. A baseline takes the landing lock like a landing; never run the suite against the main stack outside it, since a landing rebuilds that stack and the run reports false reds.
- **Direct commits to `main` take the lock.** Anyone who commits app code straight to `main` in the main checkout does it under `land.sh --hold <command>`, and never leaves a shared file half-written there: a landing rebuilds from that checkout. Tests and docs commits need no lock.
- **A script that acts on processes picks them by more than a name.** Pausing, stopping or killing processes by a name pattern (`pkill -f land`, a watcher that stops waiting landings) also hits unrelated work on the same machine that matches the pattern: another project's gate, a test suite's temporary copies. Check each process's working directory or parent as well, and print what it will act on before acting.
- **The lead never enters a planning mode that blocks edits while builders run.** In tools where it pauses the whole session, it pauses every sub-agent too, landings included. Write the plan as a file and ask for approval on it.
- **A landing others wait on goes first.** A shared seam, a fix to the gate itself, or a fix to a test file that is refusing other landings runs as `land.sh --urgent`: it goes to the front of the queue without interrupting the landing in progress. Ordinary feature landings never use it.
- **A file that is intermittently red in the gate is its owner's first priority,** ahead of feature work: it refuses other builders' landings at random. The owner fixes the test or the code, and the lead says in the next brief which it was.
- **A spec or change with several distinct sub-features** gets one owner agent per sub-feature, each with its own verifiers: `feature-to-merge.md`, "One owner per sub-feature".
- **A change that cuts across modules** gets one shared seam built and landed first; see `change-request`, "A change that cuts across modules". The seam lands alone, with `--urgent`, before its author builds anything on top of it; an author who keeps building the next piece on an unlanded seam keeps every other builder waiting. The lead asks for the seam's exported names the moment they are fixed and sends them to the waiting builders then, not when the seam lands.
- **Model pairing.** A test writer never shares a model with the builder of the same module, so the two readings of the spec are independent.
- **Run the conformance loop.** From the first landing to the freeze, one agent on a 20 to 30 minute timer checks the main branch and the docs against the spec and acts on what it finds: `spec-conformance-loop.md`. Delete its timer at the freeze.
- **Write the test plan early.** Before the first module lands, write `docs/TEST-PLAN.md` from `load-pass`'s `assets/TEST-PLAN.template.md`, and run its load and security rows as modules land, on their own stack, not only at the end.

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

### Review each landing

Each green commit that is a significant change starts an independent review as it lands: `harness/scripts/review.sh <last reviewed commit>` (or the `reviewer` agent), from a model that did not write it. What counts, which reviewer, and what happens to a finding are in [review-after-change.md](review-after-change.md).

## 4. The change partway through

Follow `change-request`, "A change that lands mid-build": commit what passes, re-read the whole spec, triage for ten minutes, ask about anything unclear, keep old behaviour that may still be checked behind config, tests first, then code. Record it in `DECISIONS.md`.

During planning, assign two independent runtime executors to run the change checks on both the first integrated revision and the final submission revision. Record who will run each check before either checkpoint.

Before code for the change starts, add its section to `docs/TEST-PLAN.md` (performance, correctness under load and security, scoped to what it changes) and brief the load and security runners to write its scripts and seed extension while it is built. As the change lands, and again at the freeze, they rerun the base scenarios once on the changed code and then the change's own scenarios; both reviewers read the shared seam and each module's use of it; the acceptance judge runs again on the spec with the change. Then the fresh-clone start.

Keep code that is not part of the scored or reviewed deliverable (a demo client, a design prototype, a scratch tool) outside the repository that will be scored: it adds files a reader or grader must understand, and changes they may review.

## 5. Final gates (start at least an hour before the end)

Run each, fix what it finds, and commit between them. With three agents, the owner is in brackets; a gate with no committed output did not happen.

1. `security-pass` (builder; reviewer for the read-through): secret scan over the history, dependency audit, static analysis, a scan of every image in the compose file (the database image included), authz on every route, input validation, rate limits, and `references/ledger.md` when the app keeps money. Output: `SECURITY.md`.
2. `load-pass` (builder): a short k6 run written for the project's routes, plus concurrent identical requests to prove idempotency and unique constraints hold, with read-back invariants. Output: `load/*.k6.js` and `reports/load.txt`.
3. `compose-check` (lead session): fresh clone, `up --wait`, health 2xx, tear down. `--no-env` when graders get no `.env`.
4. `docs-pass` (builder): README quick start that a stranger can follow, ARCHITECTURE with one diagram, DECISIONS including the change, FACTS where each claim names a passing test, checked with `check_facts.py`. Output: the docs and `FACTS.md`.
5. `log-scrub` (lead session), when the session logs are part of the hand-in: `.claude/skills/log-scrub/scripts/export-logs.sh export --tool all --session all --include-subagents --out logs` (or `scripts/export-logs.sh` in the harness repo), read the output, then run the secret scan over `logs/`. Last, because every later commit adds to the session.
6. Before the repo goes public: read the copied spec and every imported document (a brief, a template, pasted notes) for personal data of third parties, such as a person's own email address or phone number, and replace it with a neutral phrase ("the spec's author", "the support address"). `check-clean.sh` finds patterns, not every name, so this is a read, not only a scan.
7. A last `git status` and a fresh-clone run of the README's own commands, on the pushed repo.

## 6. Hand-in

For an addendum, use `docs-pass` to report checkpoint and final results separately, identifying any missing independent runtime evidence on the hand-in revision.

Name the commit you hand in, the checks you ran with their results, what is known to be missing, and the decisions a reader should know. Report a partial result as partial.
