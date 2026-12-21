# Workflow: feature to merge

From a written spec to a pull request a human merges. To run it as one command, use the `product-build` skill (`/product-build <spec>`): the session coordinates and starts the `test-writer`, `builder` and `reviewer` agents in turn. This file is the full reference, heavy checks included. Each step names the skill or agent that does it. The human owns the spec, any change to it, and the merge.

```mermaid
flowchart TD
  spec[Spec or fix-list item] --> owner[Assign one builder per subfeature]
  owner --> s2t[Builder runs spec-to-tests]
  s2t --> contract[Contract: goal, files, tests, checks, stop rule]
  contract --> build[Build one bounded change]
  build --> verify{Checks pass?}
  verify -- no --> log[attempts-log entry]
  log --> cap{3 attempts on this problem?}
  cap -- no --> build
  cap -- yes --> handback[Hand back to the human]
  verify -- yes --> done[done-check hook: tests, secret scan, proof of done]
  done -- fails once --> build
  done -- passes --> checks[Checks: tests, compose-check, security-pass, load-pass, docs-pass, evals, e2e-browser for user flows]
  checks -- fail --> log
  checks -- pass --> run[Independent execution on runnable milestone]
  run -- fail --> log
  run -- pass --> review[reviewer agent, new session]
  review -- changes --> build
  review -- approve --> freeze[Integrated freeze runs and end-to-end flow]
  freeze -- fail --> log
  freeze -- pass --> accept[acceptance-judge agent]
  accept -- revise --> build
  accept -- accept --> commits[commit-split]
  commits --> gate[ship-gate hook on commit and push]
  gate --> pr[pr-brief]
  pr --> merge[Human merge]
  change[Requirement change] --> cr[change-request]
  cr --> s2t
  merge --> lesson[Keep each lesson: test, lint or hook rule, hard rule, note]
```

## 0. Orient

Read the spec, the relevant code and tests, recent `git log`, `ATTEMPTS.md` and `DECISIONS.md`. Find the check commands in `~/.config/agent-harness/<project>.json` (`commands`) or the README. Work on a branch, not the default branch.

### Assign subfeatures and shared resources

Updated 2026-12-05.

<!-- hard-rules:start -->
- **Assign one distinct background builder to each independently deliverable subfeature.** Split by an outcome a caller can exercise. The same builder owns its spec-to-tests trace, failing tests, implementation, docs, checks, fixes and reruns through integrated acceptance. A spec-only test writer can help that builder. When slots are full, queue the next subfeature for its own builder.
- **Each builder calls a separate executor at every runnable milestone and at integrated freeze.** Use a different model from the builder for defensive and load checks, and a second tool from another vendor on a different model for the contract and concurrency checks. One executor can satisfy both assignments when its run meets both requirements. Record the builder’s and executor’s actual identities, harnesses, models and vendors from their run records. If a fallback runs, keep its measurements and the reason for the substitution. Leave each unmet or unverified independence requirement open, including any additional operator requirement.
<!-- hard-rules:end -->

The lead schedules builders, dependencies and verification slots in the existing test plan. Before dispatch, record the subfeature, requirement IDs, builder, owned files (including tests and docs), runnable milestones and executor reservation. Give every shared interface, migration and shared document one writer. Queue competing edits and publish the interface and landing order to its consumers. The lead owns the integration stack and schedules its runs.

Reserve a stack name, port range and disposable data namespace (database, volume or fixture directory) for each simultaneous run. Name who starts, seeds, resets and tears it down. If a scheduler or background worker consumes shared jobs, assign one owner to start and stop it and give each run its own queue or exclusive time slot. An executor gets its own instance or an exclusive slot and a fresh fixture from the stack owner. If isolation is unavailable, serialize conflicting runs, including cleanup, before handing the resource to the next owner.

## 1. Spec to tests

Each builder uses `spec-to-tests`, optionally with the `test-writer` agent reading only the spec. Give each case a stable ID tied to a requirement in the trace. Reuse the ID across milestone, fix and freeze runs. Output: numbered requirements, derived cases for the human to confirm, failing acceptance tests, and `docs/TRACE.md`. Stop for open questions.

## 2. Contract

Before code, write a short block in the PR draft or the session: the goal (which requirements), the files in scope, the acceptance tests that must pass, the checks to run, the attempt cap (3), and what makes you stop and hand back. A task that needs a denied action (a production deploy, a schema change on shared data, a new paid service) stops here for approval.

## 3. Build loop

One bounded change at a time, in the branch or a worktree. Preserve other people's changes.

1. Implement the smallest change that makes the next failing acceptance test pass.
2. Run the focused tests, then the project's test, lint and type-check commands.
3. **Pass:** keep the change and move to the next test. When a significant change is committed to the branch, start its independent review as it lands ([review-after-change.md](review-after-change.md)).
4. **Fail:** log the attempt (skill `attempts-log`: problem, approach, result, why) and try a different approach. Read earlier entries first so you do not repeat a failed one.
5. **Third failed attempt on the same problem:** stop. Revert only your change if it leaves the tree broken, write the hand-back entry, and give the human what you tried, what each result showed, your best next idea, and what you need.

The hooks, when registered (see the README), back this loop in code:

- `hooks/ship-gate.mjs` blocks `git commit` and `git push` while the tests fail or the secret scan hits, so a broken state cannot be committed by accident. It also denies edits that weaken lint, type-check, test or CI config, which is the tempting shortcut when a check keeps failing, and asks the human before a force-push, a hard reset or a recursive delete.
- `hooks/done-check.mjs` runs when the agent tries to end its turn. It blocks once if the tests fail, the secret scan hits, or the last message says "done" without quoting check output. The agent then fixes the failure or says plainly what is still failing. That block counts as a failed check: log it and count it toward the cap.

## 4. Checks

Run what applies to the change, and say which ones you skipped and why:

| Check | Skill | Applies when |
|---|---|---|
| Full test suite, lint, types | (project commands) | always |
| Fresh-clone compose run | `compose-check` | the project has a compose file, or Docker or env changed |
| Security | `security-pass` (with its payments checklist when payments change) | always for endpoints, auth, dependencies, config |
| Load and concurrency | `load-pass` | endpoints that write data or take real traffic |
| Docs and facts | `docs-pass` | behavior, setup, config or claims changed |
| End-to-end browser check (optional) | `e2e-browser`: the scripted Playwright run, then the `flow-checker` agent | a user-facing flow changed (checkout, sign-up, login, a form that saves data) and the project has a sandbox or a disposable environment |
| Behaviour evals | `evals/` (`node evals/run.mjs --check`, `--dry-run`, live runs with `EVALS_LIVE=1`) | the change touches `AGENTS.md`, a skill, an agent prompt or a hook |

A failing check goes back into the build loop and counts toward the same attempt cap.

### Execute each runnable milestone

As soon as a milestone can be exercised through its public entry point, its builder gives the executor the revision, spec cases, commands, fixture, limits and expected outcomes from the test plan. The executor starts the target and performs three separately recorded runs on that revision.

| Run | What to measure |
|---|---|
| Functional | Exercise the promised operation through its normal entry point and read back the result. Compare the observed value with the requirement. |
| Defensive | Use synthetic actors with allowed and denied permissions, or exercise a specified invariant where there are no roles. Check the response and resulting state, including side effects after refusal. Use the applicable cases from `security-pass`. |
| Bounded concurrency and throughput | Use `load-pass` with a fixed client count, duration or operation cap, timeout and pass criteria set before the run. Record completions, errors, elapsed time, throughput, latency and the final invariant read-back. For a CLI or worker, use jobs and outputs. |

For every case record its ID, phase, target revision, assigned executor, command and fixture, expected and measured outcome, verdict and output reference. Link the builder and actual executor run records for that revision. Mark any missing identity, model or vendor unknown. A reservation, CLI name or configured default cannot fill a missing observation. Match the tool request and its result to the assigned executor’s session and call ID. A delegated child’s command belongs to the child. Keep builder tests and static reviews in their own records.

Put results in the existing test plan or its linked reports. Label a refused or unavailable run blocked with its reason. Keep the operator’s requirements, thresholds and original observations intact. Append each rerun with its revision and a new output reference. The owning builder adds the regression test, fixes the cause and requests independent execution again on the new revision.

For `e2e-browser`, run the sandbox guard first. A refusal (a live key, a production host, an unignored artifacts folder) is `BLOCKED`, not a skip: stop and tell the human. The scripted run and the `flow-checker` agent each end with the report from `reconcile.mjs`. Quote it in a fenced block in the PR and the final message, where the done-check hook reads it as check output. A FAIL goes back into the build loop like any failing check.

When the change edits a hard rule, a skill or a hook, the free eval checks run in CI and fail when a hard rule has no scenario. Add or update the scenario in the same change. Before relying on a new or reworded rule, run its scenario live (`EVALS_LIVE=1 node evals/run.mjs --scenario <id> --runs 3`) and put the pass rates with and without it in the PR.

## 5. Independent review

This is the review of the whole branch, on top of the per-landing reviews from step 3 ([review-after-change.md](review-after-change.md) says which reviewer and model to use). Start the `reviewer` agent in a new session with only the diff, the spec path and the test command. It gets the AGENTS.md hard rules through its definition. Fix every P0 and P1 finding and every rule hit in one batch, then review again. A review by the session that wrote the code is a self-review and must be labeled as such.

## 6. Acceptance

After all subfeatures pass their milestone gates, the lead pins the integrated freeze revision. Each builder calls its executor to repeat all three checks there. An independent executor then uses one clean fixture and the normal entry points to perform a complete spec journey across the subfeatures. Pass an output from one step into the next and read back the final state. Record the journey under its own stable case ID. For example, pin an item, list pinned items as the same caller, and find that item's ID in the result.

Give the `acceptance-judge` the verbatim spec and operator requirements, pinned revision, test command, product entry point, assigned case plan and linked runtime reports. It never sees this conversation. ACCEPT requires passing subfeature, freeze and end-to-end results on their assigned revisions. At freeze, verify the actual executor, model and vendor again for each run, including the integrated journey. A milestone pass cannot supply missing release attribution. Route gaps to the owning builders. If a fix changes the freeze revision, repeat the freeze runs and the integrated journey before acceptance.

## 7. Commits

Skill `commit-split`: small conventional commits in plain product language, after `scripts/check-clean.sh` (or the project's secret scan) passes.

## 8. Pull request

Skill `pr-brief`: push the branch, open the PR from the template with the proof (commands and results on the head), and optionally the write-up and team draft. If the project has an AI review bot, skill `review-lgtm` drives it to LGTM.

## 9. Human merge

The human reviews and merges, unless the project's notes grant the agent a standing merge approval for PRs it builds (then it merges once the last review round has no P0 or P1 and CI is green). The agent never force-pushes or deploys to production without an explicit request in the session.

## 10. Keep the lesson

For each problem solved along the way, skill `attempts-log` picks the strongest cheap form that stops a repeat: a regression test, then a lint, hook or CI rule, then a proposed hard rule, then a note. Write nothing when the code and tests already make it plain. From time to time, run the refresh pass in `attempts-log` and `prompt-scars` to archive or prune entries the code has outgrown.

## Requirement changes

For a product in operation, change requests also come from its signals: `signal-to-change.md`.


When a requirement changes at any step, stop and run `change-request`: diff old and new, assess impact, update tests first, and record the change in `DECISIONS.md`. Then re-enter at step 1 for the changed requirements. Earlier review and acceptance results no longer cover the changed parts.

## One owner per sub-feature

Use this handoff with the [ownership and isolation rules](#assign-subfeatures-and-shared-resources) above. It specifies what each builder and independent verifier receives.

**The lead** splits the change into sub-features that can each be landed or left out alone, records the readings they share once in `DECISIONS.md`, and gives each owner its own worktree, stack and port (`scripts/new-worktree.sh`). Each owner's first brief, from `templates/sub-feature-owner-brief.md`, states:

- the scope: the spec section, word for word, and the paths it may change;
- the rule that protects what already works: new settings default to the existing behaviour, and no test that is green on the main branch may go red;
- dependencies between sub-features and the order they land in; a sub-feature that depends on another one's seam gets that seam's names as soon as they are fixed, not when it lands;
- a target time, and a cut-off after which the sub-feature stays on its branch and is left out;
- the limits: what it may commit, push or land, and which verifiers it may start.

**The owner:**

1. Reads the spec section and the recorded readings.
2. Writes its scenarios into the test plan (`docs/TEST-PLAN.md`: performance, correctness under load, security), before or while building. The security scenarios list, by name, each earlier feature's permission rules applied to this feature's data (who may see, change or act on each new record under the roles and scopes that already exist): holes appear where two features meet, and neither feature's own tests look there.
3. Builds against black-box tests written from the spec by a different model (`test-writer`), audited against the spec text by another tool before they are trusted (`spec-to-tests`, step 6), with the build loop above.
4. Calls a separate executor for the [three runtime checks](#execute-each-runnable-milestone) on each runnable milestone and on the pinned integration build in its assigned slot. Follow the [harness and vendor requirements](#assign-subfeatures-and-shared-resources). Give the executor the spec section, case IDs, target revision, entry point, fixture, commands, limits and expected outcomes. It returns its own measurements. Verify that the executor and builder meet the required model and vendor separation.
5. Reproduces each finding before fixing it, fixes it with a test that fails first, and reports every finding with its ruling (fix, record as a decision, skip), as in `review-after-change.md`.
6. Lands through the normal gate; the per-landing review by another model still runs.
7. Updates the docs and the decision file: they are part of done.

Updated 2026-12-05. Run the [spec conformance loop](spec-conformance-loop.md) alongside implementation. The lead assigns findings on active work, and an independent verifier replays the originating case after a fix.

**Cautions.**

- A refusal closes that execution path. Record the blocked case, keep its gate open and continue independent permitted work. If another permitted run covers the case, map its case ID to the named assertion and that run's result in the test plan. Credit the executor that ran it.
- Start the second tool in the background with input from the null device and output to a file, and check that the file grows; a job that writes nothing for many minutes is stopped and restarted.
- An owner keeps its work recoverable, so a fresh agent can take over: it commits on its branch often, saves a patch before a risky step, and ends each report with exact resume steps.

## Resuming

After a break, a crash or a context compaction: the `session-start` hook (when registered) re-sends the hard rules, the checkpoint `pre-compact` saved and the tail of `ATTEMPTS.md`. Updated 2026-12-21: check that every file the build checkpoint names (the spec, fix lists, probe scripts) still exists, and rebuild a missing one from the session transcript before starting any agent: a session temp folder may have been cleared (product-build, "Build notes"). Read `ATTEMPTS.md` (open blocks), the trace table and the branch's commits, list anything that was running (background agents, dev servers, watchers) and restart it, then continue at the first incomplete step. Say in one line what you resumed.
