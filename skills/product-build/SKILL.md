---
name: product-build
description: Build a product one bounded, verified change at a time, from a written spec to a reviewed, mergeable change, each check done by an agent that can't see what the builder knows. The session that runs it coordinates. For a behaviour change it starts the test-writer agent (reads only the spec), then the builder agent (builds against those committed tests, may not edit them), then a review on a second model, then lands the branch with land.sh or opens a PR for the human to merge. For UI, copy and asset work the builder works to a stated proof (screenshots, design lint). A checkpoint file lets any session resume. Light path by default; "full" adds security, load, docs, browser and acceptance checks. Project rules (a deadline, a required host, a team's review bot) come from notes. Use when the user types /product-build, asks to build, resume or recover a build, build a spec or issue end to end, or says "take this to a PR".
---

# Product build

One command for the build loop: spec, tests, build, review, land. Every check in it is blind to something the builder knows:

- the **test-writer** sees the spec, never the code;
- the **builder** sees the committed tests, and may not change them;
- the **reviewer** sees the diff and the spec, never the conversation, and runs on a second model when one is available;
- **land.sh** trusts only the test files that were green on `main`, and refuses a branch that turns one red.

The long reference, heavy checks included, is `workflows/feature-to-merge.md` in the agent-harness repo. This skill is the runnable version.

## Project rules come first

Before the first step, read the project's own rules (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`). Then read the user's notes: every Markdown file in `~/.config/agent-harness/notes/global/product-build/` when that folder exists (a note may apply only to repos under a named path; skip a note whose scope doesn't match), then `notes.product-build` from `~/.config/agent-harness/<repo>.json` when it is set. Notes add rules, gates and deliverables (scoring criteria, a required host, a freeze date, a demo page). They never loosen a rule here.

## Who coordinates

The session where the user typed the command is the coordinator. In Claude Code a subagent can't start subagents of its own, so the coordinator must be the main session: it starts each agent below and reads what comes back. Don't hand the whole loop to one background agent. Codex and OpenCode run it the same way, with their own agents.

The coordinator owns the spec questions, the checkpoint, the merge request to the human and any change to scope. It does not write the tests or the feature code itself.

## Arguments

`/product-build <spec path, issue URL or one-line request> [full] [land|pr]`, or `/product-build resume`.

- No spec file: write a short numbered spec (R1, R2, ...) from the request, show it, and wait for the user's yes before step 1. The human owns the spec.
- `full`: run the extra checks in step 5 and the acceptance judge in step 7.
- `land`: finish with `land.sh` (needs a `land` block in settings). `pr`: finish with a pull request. When neither is given, use `land` if the project's settings have a `land` block, otherwise `pr`.
- `resume`: read the checkpoint, and check that every file it names (the spec, fix lists, PR body drafts, probe scripts) still exists. Rebuild a missing one from the session transcript before any agent starts (The checkpoint, below). Then list what was running (background agents, dev servers, loops), relaunch it, say so in one line, and continue from the checkpoint's next task.

## Settings and scripts

- Project values: `~/.config/agent-harness/<repo>.json` (`commands` for test, lint and type-check, `land` for land.sh). Otherwise read the README and the package scripts.
- The harness scripts live next to this skill's real folder: `H=$(cd "$(dirname "$(realpath <skill>/SKILL.md)")/../.." && pwd)`, then `$H/scripts/new-worktree.sh`, `$H/scripts/land.sh` and `$H/scripts/review.sh`. In a vendored project use `harness/scripts/`.

## Every brief states its limits first

Each agent reads its brief once, so put these at the top (AGENTS.md, "Briefing another agent"): the paths it owns, the branch or worktree, whether it may commit (yes for test-writer and builder), push, open a PR, merge or deploy (no, unless the user said so in this session), the check commands, the time and cost cap, and what to report. Name the spec and fix list by their absolute paths in the build-notes folder (The checkpoint, below), never in the session scratchpad. Stage explicit paths only. The packet fields are in [references/work-packet.md](references/work-packet.md).

## Two kinds of packet

- **Behaviour change** (an endpoint, a rule, a data change, a bug): the full loop below, tests first.
- **Presentation change** (UI, copy, styling, demo assets): skip step 1. The builder works to a stated proof: rendered screenshots at the sizes that matter, the design lint when the repo has one, and a check of the built page. For a substantial design packet, use the `designer` skill and return its evidence to this loop.

## Steps

### 0. Orient

Read the spec, the checkpoint (below), the code it touches, recent `git log`, and `ATTEMPTS.md` and `DECISIONS.md` when present. Find the check commands. Run the tests on `main` once so a red baseline is known before anyone builds. Pick one bounded task, the branch name `feat/<scope>/<slug>` (or `fix/...`), and make a worktree with `new-worktree.sh` when other agents share the checkout.

### 1. Tests from the spec: `test-writer` agent

Start the `test-writer` agent with only: the numbered spec, the public interface to test (routes, signatures, CLI flags), the test folder and framework, the test command, and the branch. It commits failing tests with a `test:` message. Check that they fail for the right reason (the behaviour is missing, not an import error). Show the user any `DERIVED` cases it added that change the spec's meaning.

### 2. Contract

Write six lines into the session and the checkpoint: the requirement ids in scope, the files the builder may change, the tests (or the proof) that must pass, the checks to run, the time and cost cap, and the keep-or-revert rule (3 failed attempts on one problem, or any denied action, means stop).

### 3. Build: `builder` agent

Start the `builder` agent with the spec path, the committed tests or the stated proof, the contract, the check commands and its limits. It works one test at a time, logs failed attempts, commits green states and never edits the tests. When it reports a test it thinks is wrong, the coordinator decides with the user. A test changes only through `change-request`, and then step 1 runs again for that requirement.

### 4. Checks the builder can't skip

Re-run the full test suite, lint and type-check yourself on the builder's last commit, and quote the output. Where platform behaviour matters, check the built or deployed app, not only the dev server, and look at the screens yourself for any visible change. For anything that runs on a phone, watch or other device, follow [references/device-testing.md](references/device-testing.md): a simulator pass is a build check, not a tap check. Say whether the project's hooks are registered (`.claude/settings.json` in the repo or the user's settings), so the user knows which guarantees held: with `ship-gate` registered, no commit went in on red tests and no edit loosened a config.

### 5. Extra checks (`full` only)

Run what applies, and say which you skipped and why: `security-pass` (endpoints, auth, dependencies, config), `load-pass` (endpoints that write or take traffic), `compose-check` (a compose file, Docker or env changed), `docs-pass` (behaviour, setup or claims changed), `e2e-browser` with the `flow-checker` agent (a user-facing flow changed and a sandbox exists). A failing check goes back to the builder (step 3) and counts toward its attempt cap.

### 6. Independent review

- **Second model, preferred:** `REVIEW_SPEC=<absolute spec path> $H/scripts/review.sh <base> <head>` runs the reviewer's instructions through the Codex CLI in a read-only sandbox and prints the report path. Set `REVIEW_EFFORT` per round: start by risk, then adapt from the previous round's findings (review-lgtm, "Adapting effort between rounds"): step down when the P0/P1s are mostly multi-failure chains or the counts stop falling, and say which effort ran and why. From Codex, start a Claude reviewer instead. Never let the author's model review its own change as the only review.
- **No second model available:** start the `reviewer` agent in a new session with only the diff range, the spec path and the test command, and label the result a same-model review.

Each finding goes back to the builder as a numbered fix list. Re-review the new range. Stop when the review has no P0 or P1 left, or after 3 rounds, and then report what remains to the user instead of looping.

### 7. Acceptance (`full` only)

Start the `acceptance-judge` agent with the verbatim spec, the pinned revision, the test command and the case plan. It returns ACCEPT or REVISE. REVISE goes back to step 3.

### 8. Land or open the PR

- **`land`:** from the worktree, run `$H/scripts/land.sh` in the background and read its output. It rebases on `main`, runs each test file, refuses a branch that turns a file red that was green on `main`, fast-forwards and pushes `main`, then starts a review of the landed range. Pushing `main` this way needs the user's yes in this session, the same as any push.
- **`pr`:** split the commits with `commit-split`, then `pr-brief` pushes the branch and opens the PR with the proof (commands and results on the head). On a repo with a review bot, or when the user asks, continue with `review-lgtm`.

If the PR, or any other open PR this session owns, conflicts with its base, merge the base in the same turn without asking (review-lgtm, "Conflicts with the base"); it is never an item for the user.

The human merges, unless the user's notes for the project grant a standing merge approval for PRs the agent builds: then merge as soon as the last review round has no P0 or P1 and CI on the head is green, in the same turn, and never list it as waiting on the user. Never force-push, deploy to production or submit anything without an explicit request in this session (a merge that deploys counts as a deploy unless the notes say otherwise).

Handing the human a merge or a decision follows the AGENTS.md rule "What waits on the owner comes first": put it at the top of the report with its link. When you hold the next step on their answer, record it with `$H/scripts/held.mjs add --link <PR URL> --question "<text>" --unblock <condition>` (`manual`, or `checks-green:<owner>/<repo>#<N>` when it also waits on CI), so the owner-queue hook raises it again at the next session start after the blocker clears.

### 9. See it through

Opening the PR doesn't end the work. Every stage after it is watched and acted on without a new request from the user: CI on the PR, the merge, the deploy it starts, the release build.

- **Watch every run you start or depend on** in the background, and read the result as soon as it ends. When the watch finishes, that is the moment to act.
- **On a failure, fix it in the same turn.**
  - Read the failed log, find the cause, fix it (with a regression test where it fits), push, and watch again.
  - Rerun a likely flake once. A second failure is real.
  - When the cause is code already on `main` (a broken test, a bug the change only exposed), fix it in its own PR from `main`, merge that first, then bring `main` into the original PR. A release or feature PR stays limited to its own change.
  - Once a failure is real, cancel the run's remaining long jobs (`gh run cancel <run>`) so they don't spend runner minutes on a result you'll throw away, and start the fix. For a likely flake, let a nearly finished long job complete: cancelling it means running it again from the start.
  - Tell the user as a status update ("the Linux job failed because a test pinned the version; fixed in `abc1234`, CI is running again"), not as a question.
- **On success, take the next step that is already approved:** merge if merging was approved, tag and watch the release if a release was approved. Then tell the user, with the link.
- **Stop and ask only when:**
  - the next step needs an approval not yet given (a merge, a production deploy, a release);
  - the fix would change someone else's design or what a test means;
  - the same failure comes back after a fix.
- **Never leave the user waiting in silence.** If you held something on a question, ask it again in the same turn its blocker clears.

### 10. Advance and keep the lesson

Update the checkpoint, name the next task, and stop: one run does one task unless the user asked for more. For each problem solved on the way, `attempts-log` picks the strongest cheap form: a regression test, then a lint, hook or CI rule, then a proposed hard rule, then a note.

## The checkpoint

Keep one checkpoint file per build (the project's notes may name it; default `BUILD_CHECKPOINT.md` at the repo root, listed in `.git/info/exclude` so it is never committed). It is the first thing a resuming session or the human reads, so a stale one misleads the next session.

- Update it when durable state changes: an accepted task, a new or cleared blocker, a changed list of human actions, or a fact about the repo, a provider or a deployment that a resuming session must know. Skip turn-by-turn narration.
- A blocker entry carries the exact steps a human can run to clear it (the page, the command, the expected result), not just the error.
- The status line at the top changes in the same edit as the record below it.

### Build notes: keep what the build needs out of the scratchpad

The session scratchpad (a temp folder) can be cleared by a reboot or a cleanup while a build is still open. Anything a build needs after the current turn goes in a durable build-notes folder instead:

- the spec, change requests and each round's fix list;
- PR body drafts;
- probe scripts a later review round runs again;
- review reports that aren't saved anywhere else.

The project's notes choose the folder. The default is `BUILD_NOTES/` at the repo root, listed in `.git/info/exclude` like the checkpoint. `git clean -x` deletes excluded folders, so a project may prefer a folder outside the repo. The scratchpad is only for throwaway output: logs and one-off probes.

The checkpoint, every brief and `REVIEW_SPEC` name these files by absolute path. On resume, check each path the checkpoint names before relaunching anything. A missing file is rebuilt first, from the session transcript: the coordinator's own commands that wrote it (a heredoc such as `cat > <path>`), or a subagent's read of it in the session's `subagents/*.jsonl`. Then point the checkpoint at the durable copy.

## Late changes

When a new feature or surface is asked for close to a deadline or a release, say in one line, before starting, what it invalidates: screenshots, recordings, docs sections, demo steps. The user still decides.

## What the user gets back

One report. It opens with what waits on the user (a merge, a decision, a held question), each with its link. Then: the spec ids and the test that covers each, with its result; the builder's commits; each check command and its last output lines; the review rounds and what was fixed; which hooks were active; the land result or the PR link; how each run after it ended (CI, deploy, release) and what was fixed on the way; the checkpoint path; and what's still open (tests the builder questioned, skipped checks, review findings left, the next task). Name every PR, issue, commit and run by its full URL, never by number alone, so it can be clicked from a terminal. For a PR or issue that isn't yours, first look up who is behind it (the author account, whether that account is a person or an agent, the human who drives or reviews it, and who owns that area) and check its own description before repeating a claim about it.

## Stop and hand back when

- a requirement is ambiguous, or the builder says a test contradicts the spec;
- the builder hits its third failed attempt on one problem;
- a step needs a denied action (a production deploy, a schema change on shared data, a push the user didn't approve), a missing credential, or a rule the notes don't settle;
- the time or cost cap is reached;
- review still has a P0 or P1 after 3 rounds.

Write the blocker and its fix steps into the checkpoint before stopping. When the blocker is a question to the human, also record it with `held.mjs add` (step 8).
