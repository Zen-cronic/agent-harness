---
name: review-lgtm
description: Iterate on a GitHub pull request until the project's AI review bot returns LGTM on the current head commit, verifying and fixing its findings in batches, reading how each CI workflow starts (on push, by label, or by hand) and starting optional CI only when needed, then report everything else that still blocks merge (CI, human and privacy review, screenshots, PR body, conflicts, open follow-ups). Works from the main checkout or any worktree, in Claude Code or Codex. Use when the user asks to run the LGTM loop, get a PR to LGTM, keep addressing the review bot, or babysit a PR review.
---

# Review bot LGTM loop

Drives one PR to an LGTM from the review bot, then hands back an honest pre-merge report. `<skill>` means this skill's folder.

The bot's identity comes from `github.review_bot` in `~/.config/agent-harness/<project>.json`: its `login`, the hidden `marker` that opens each review (for example `<!-- ai-review:v1 ... head=<sha> -->`), the `skip_label` that makes it skip a PR, and `max_rounds`. If the block is missing, ask the user for the bot's login and marker, and suggest adding them to settings.

## What a typical review bot does

Check these against the project's own bot before relying on them, and note differences in the loop log.

- **It reviews only PRs that are ready for review.** A draft is never reviewed. Converting to draft mid-loop stops reviews.
- **A push is the usual trigger.** Re-requesting the bot, commenting or mentioning it usually does nothing. Do not do those unless the bot's docs say they work.
- **It may skip PRs silently:** drafts, the skip label, and very large diffs.
- **It reviews whatever head exists at its tick**, so intermediate commits get skipped. Merging the base changes the head and triggers a new review.
- **The verdict is in the body**, not the review state: either `LGTM` or findings written as `- **[P1|P2] Title** ... \`path:lines\``, followed by the hidden marker with `head=<sha>`. The scripts key on that marker's `head=`, so a review of an older commit never counts.
- **LGTM does not mean ready.** A deeper human or `/code-review` pass can still find real bugs. Suggest one for risky PRs.

## Ground rules

- **Invoking this skill authorizes** commits and normal pushes of fixes to this PR's branch, plus starting CI under section 4. Never force-push, rebase shared history, merge, close, approve, re-request review, or convert to or from draft. Never add labels or post comments unless asked. A human owns merge.
- **Verify every finding before changing code.** P0 and P1 block. A P2 blocks only for a concrete, likely defect. Style and speculative points get noted, not fixed.
- **Batch fixes.** One finding per round turns a PR into a dozen reviews. Fix every valid finding of a round in one push. Do not push unrelated commits mid-round: the same finding comes back on the new head. Any push after LGTM starts a new round.
- **Retry cap.** The same finding returning after your fix counts as a failed attempt. Log it with `attempts-log`. Three failed attempts on one finding: stop and hand back.
- **Worktree sessions** may refuse compound shell commands around git or gh. Run each script as one plain `python3 -I <skill>/scripts/<name>.py ...` command.
- **Keep a loop log** at the path `review_state.py` prints (`~/.agents/state/review-lgtm/<owner>-<repo>-pr-<N>.md`, outside every checkout). Append one block per round: head SHA, each finding and its classification, fixes, tests run, CI starts, timestamps. Read it first when you resume after a compaction or restart.

## 1. Preflight

```bash
python3 -I <skill>/scripts/review_state.py [PR]          # Markdown report
python3 -I <skill>/scripts/review_state.py [PR] --json   # the same, as JSON
```

**Stop and tell the user** if: the PR is closed or merged; the PR is a draft (ask the author before `gh pr ready`, because it notifies reviewers); it has the skip label or an oversized diff; this checkout is not on the PR branch; or there are uncommitted changes you did not make (never stash them). Note in the log if the branch is behind the base. Updating it is the user's call.

## 2. One round

1. **LGTM on the current head:** go to section 5.
2. **No review of the current head:** if local commits are unpushed, run the local gate, push, log the SHA, then wait (section 3).
3. **Findings on the current head:**
   1. Read each finding and its code. Classify it **valid**, **already fixed**, **invalid** (with the reason) or **needs the user** (a product, privacy or contract decision).
   2. Fix all valid findings in one batch. Behavior fixes get a regression test that fails without the fix.
   3. **Local gate** before every push: the project's `commands.test`, `commands.lint` and `commands.typecheck` from settings, or what the merge-gate CI runs. Read the output for failure lines, not only the summary. Never trust an exit code that comes through a pipe.
   4. If a fix changes UI, refresh the PR screenshots and the body's image links.
   5. Commit with a conventional subject and the session's trailer, push, and log it.
   6. Tell the user: round N, each finding and its classification, what changed, tests run.
   7. Wait (section 3).
4. **Unparsed review:** read it with `gh pr view <PR> --json reviews`, and handle it as findings or ask the user.

## 3. Wait for the next review

```bash
python3 -I <skill>/scripts/wait_review.py [PR] --timeout 1500
```

It polls once a minute, follows new pushes, and exits: `0` LGTM, `10` findings, `3` PR closed or merged, `4` PR is a draft, `2` timed out.

- **Claude Code:** run it as a background Monitor. Don't poll by hand.
- **Codex:** run it in the foreground and repeat after a timeout.
- **After a timeout:** `python3 -I <skill>/scripts/bot_last_seen.py` shows when the bot last posted anywhere in the repo and which open heads it has not reviewed. If it posted elsewhere recently, this PR may be skipped: recheck draft, label and size. If it has been silent across the repo for about 45 minutes, stop and report a bot-host problem for whoever runs the bot.

## 4. CI

`review_state.py` reads each workflow's `on:` triggers and reports it as **merge-gate** (runs on every push, possibly path-filtered), **label-gated** (a `pull_request` `labeled` trigger; the report names the label) or **manual only** (`workflow_dispatch`). Never add a label the report does not name as label-gated CI.

Merge-gate CI needs no action: read its result. Label-gated or manual CI is slow, so do not start it every round. Start it once on the final head after LGTM, or earlier when the user asks or a fix touches risky areas.

**Start it yourself, without asking, only when all hold:** the PR is the user's (`author == viewer`); that workflow has no run on the current head; you have started label-gated or manual CI at most twice in this loop. Otherwise confirm first, and always confirm before retrying a red check that looks like a flake.

```bash
gh workflow run <file> --ref <head branch>      # manual only
gh pr edit <PR> --add-label <label>             # label-gated; remove and re-add if already present
gh run list --workflow <file> --branch <head branch> --limit 1
gh run view <run id> --log-failed
```

## 5. Stop conditions

Stop, cancel any monitor, and report when: LGTM on the current head with a clean tree (the goal); `max_rounds` (default 5) bot rounds without LGTM, or the same finding returns after three fixes; a finding needs a product, privacy or contract decision; the bot is silent across the repo for about 45 minutes; an unrelated CI failure persists after one rerun; the PR is closed or merged; or the user says stop.

## 6. Pre-merge report (always, even on LGTM)

Run `review_state.py` again. Wait for merge-gate CI on the final head, or report it pending. Then list what the LGTM does **not** cover. The script flags: failing, pending or missing checks per workflow; no human approval yet, and changed paths in sensitive areas that need human review (`github.sensitive_paths` overrides the default pattern); unresolved human review threads; unchecked PR template items; behind the base or conflicting; uncommitted or unpushed work, and screenshots older than the last UI change.

Add what only you know: checks not run locally, PR body claims now out of date, deferred follow-ups, unsent chat drafts, dependent PRs in other repos, and the worktree to remove after merge. Close with the PR URL, the loop log path, and the decision the user owns next.
