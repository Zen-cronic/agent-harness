---
name: feature-to-merge
description: Take one feature or fix from a written spec to a reviewed, mergeable change in one command, with each check done by an agent that can't see what the builder knows. The session that runs it coordinates. It starts the test-writer agent (reads only the spec), then the builder agent (builds against those committed tests and may not edit them), then an independent review on a second model. Then it lands the branch with land.sh or opens a PR for the human to merge. Default is the light path; "full" adds the security, load, docs, browser and acceptance checks. Use when the user types /feature-to-merge, asks to build a spec or issue end to end, says "take this to a PR", or wants the test, build, review and merge steps run without starting each skill by hand.
---

# Feature to merge

One command for the loop that is otherwise run skill by skill: spec, tests, build, review, land. The point of the loop is that every check is blind to something the builder knows:

- the **test-writer** sees the spec, never the code;
- the **builder** sees the committed tests, and may not change them;
- the **reviewer** sees the diff and the spec, never the conversation, and runs on a second model when one is available;
- **land.sh** trusts only the test files that were green on `main`, and refuses a branch that turns one red.

The full step-by-step reference, including the heavy checks, is `workflows/feature-to-merge.md` in the agent-harness repo. This skill is the runnable version.

## Who coordinates

The session where the user typed the command is the coordinator. In Claude Code a subagent can't start subagents of its own, so the coordinator must be the main session: it starts each agent below and reads what comes back. Don't hand the whole loop to one background agent. Codex may run it the same way, with its own agents.

The coordinator owns the spec questions, the merge request to the human, and any change to scope. It does not write the tests or the feature code itself.

## Arguments

`/feature-to-merge <spec path, issue URL or one-line request> [full] [land|pr]`

- No spec file: write a short numbered spec (R1, R2, ...) from the request, show it, and wait for the user's yes before step 1. The human owns the spec.
- `full`: run the extra checks in step 5.
- `land`: finish with `land.sh` (needs a `land` block in settings). `pr`: finish with a pull request. When neither is given, use `land` if the project's settings have a `land` block, otherwise `pr`.

## Settings and scripts

- Project values: `~/.config/agent-harness/<repo>.json` (`commands` for test, lint and type-check, `land` for land.sh, `notes.feature-to-merge` for this project's rules, read first when set). Otherwise read the README and the package scripts.
- The harness scripts live next to this skill's real folder: `H=$(cd "$(dirname "$(realpath <skill>/SKILL.md)")/../.." && pwd)`, then `$H/scripts/new-worktree.sh`, `$H/scripts/land.sh` and `$H/scripts/review.sh`. In a vendored project use `harness/scripts/`.

## Every brief states its limits first

Each agent reads its brief once, so put these at the top (AGENTS.md, "Briefing another agent"): the paths it owns, the branch or worktree, whether it may commit (yes for test-writer and builder), push, open a PR or merge (no, unless the user said so in this session), the check commands, and what to report. Stage explicit paths only.

## Steps

### 0. Orient

Read the spec, the code it touches, recent `git log`, and `ATTEMPTS.md` and `DECISIONS.md` when present. Find the check commands. Run the tests on `main` once so a red baseline is known before anyone builds. Pick the branch name `feat/<scope>/<slug>` (or `fix/...`), and make a worktree with `new-worktree.sh` when other agents share the checkout.

### 1. Tests from the spec: `test-writer` agent

Start the `test-writer` agent with only: the numbered spec, the public interface to test (routes, signatures, CLI flags), the test folder and framework, the test command, and the branch. It commits failing tests with a `test:` message. Check that they fail for the right reason (the behaviour is missing, not an import error). Show the user any `DERIVED` cases it added that change the spec's meaning.

### 2. Contract

Write five lines into the session (and the PR draft later): the requirement ids in scope, the files the builder may change, the test files that must pass, the checks to run, and the stop rule (3 failed attempts on one problem, or any denied action).

### 3. Build: `builder` agent

Start the `builder` agent with the spec path, the committed test files, the contract, the check commands and its limits. It works one test at a time, logs failed attempts, commits green states and never edits the tests. When it reports a test it thinks is wrong, the coordinator decides with the user. A test changes only through `change-request`, and then step 1 runs again for that requirement.

### 4. Checks the builder can't skip

Re-run the full test suite, lint and type-check yourself on the builder's last commit, and quote the output. When the project's hooks are registered, `ship-gate` already blocked any commit on red tests and any edit that loosened a config. Say whether they are registered (`.claude/settings.json` in the repo or the user's settings), so the user knows which guarantees held.

### 5. Extra checks (`full` only)

Run what applies, and say which you skipped and why: `security-pass` (endpoints, auth, dependencies, config), `load-pass` (endpoints that write or take traffic), `compose-check` (a compose file, Docker or env changed), `docs-pass` (behaviour, setup or claims changed), `e2e-browser` with the `flow-checker` agent (a user-facing flow changed and a sandbox exists). A failing check goes back to the builder (step 3) and counts toward its attempt cap.

### 6. Independent review

- **Second model, preferred:** `$H/scripts/review.sh <base> <head>` runs the reviewer's instructions through the Codex CLI in a read-only sandbox and prints the report path. From Codex, start a Claude reviewer instead. Never let the author's model review its own change as the only review.
- **No second model available:** start the `reviewer` agent in a new session with only the diff range, the spec path and the test command.

Each finding goes back to the builder as a numbered fix list. Re-review the new range. Stop after the review has no P0 or P1 left, or after 3 rounds, and then report what remains to the user instead of looping.

### 7. Acceptance (`full` only)

Start the `acceptance-judge` agent with the verbatim spec, the pinned revision, the test command and the case plan. It returns ACCEPT or REVISE. REVISE goes back to step 3.

### 8. Land or open the PR

- **`land`:** from the worktree, run `$H/scripts/land.sh` in the background and read its output. It rebases on `main`, runs each test file, refuses a branch that turns a file red that was green on `main`, fast-forwards and pushes `main`, then starts a review of the landed range. Pushing `main` this way needs the user's yes in this session, the same as any push.
- **`pr`:** split the commits with `commit-split`, then `pr-brief` pushes the branch and opens the PR with the proof (commands and results on the head). On a repo with a review bot, or when the user asks, continue with `review-lgtm`.

The human merges. Never merge, force-push or deploy without an explicit request in this session.

### 9. Keep the lesson

For each problem solved on the way, `attempts-log` picks the strongest cheap form: a regression test, then a lint, hook or CI rule, then a proposed hard rule, then a note.

## What the user gets back

One report: the spec ids and the test that covers each, with its result; the builder's commits; each check command and its last output lines; the review rounds and what was fixed; which hooks were active; the land result or the PR link; and what's still open (tests the builder questioned, skipped checks, review findings left).

## Stop and hand back when

- a requirement is ambiguous, or the builder says a test contradicts the spec;
- the builder hits its third failed attempt on one problem;
- a step needs a denied action (a production deploy, a schema change on shared data, a push the user didn't approve);
- review still has a P0 or P1 after 3 rounds.
