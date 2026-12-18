---
name: review-lgtm
description: Iterate on a GitHub pull request until a reviewer on another harness and model (Codex gpt-6.3-astra for Claude's code, Claude for Codex's, never the author's; high effort, xhigh for critical changes) returns LGTM on the current head, verifying and fixing its findings in batches (the project's AI review bot, when it posts, is only an extra signal). Every round, also answer human, CODEOWNER and external reviewer comments on their own threads (routine "Done in <sha>" replies posted directly, substantial ones drafted for the owner first). Read how each CI workflow starts (on push, by label, or by hand) and start optional CI only when needed, then report everything else that still blocks merge (CI, human and privacy review, unanswered reviewer threads, screenshots, PR body, conflicts, tabled tasks). Works from the main checkout or any worktree, in Claude Code or Codex. Use when the user asks to run the LGTM loop, get a PR to LGTM, keep addressing the review bot or reviewer comments, or babysit a PR review.
---

# Review LGTM loop

Drives one PR to an LGTM from a reviewer on a different harness and model from the code's author, answers the human reviewers' comments on the way, then hands back an honest pre-merge report. `<skill>` below means this skill's folder (it contains `scripts/`).

Project values come from the private settings file `~/.config/agent-harness/<project>.json`, where `<project>` is the repository name: the review bot in `github.review_bot` (its `login`, the hidden `marker` that opens each review, for example `<!-- ai-review:v1 ... head=<sha> -->`, the `skip_label` that makes it skip a PR, and `max_rounds`, the round limit, default five), the check commands in `commands`, and the CI workflows in `github.ci_workflows`. When settings have `notes.review-lgtm`, read that file before the first round: it holds this project's local gate, CI layout, known flakes and the bot's current state, and where it conflicts with this file, the notes win.

## The reviewer: another harness and another model

The reviewer must be a different harness **and** a different model family from the one that wrote the code, so its review isn't anchored on the author's reasoning. This is the default for every PR, whether or not a review bot is up. The bot is only an extra signal when it's posting (see "The bot as an extra signal" below). It never gates the loop. Everything else in the loop (verify every finding, batch fixes, regression tests, local gate, reviewer replies, loop log, stop conditions, pre-merge report) applies to this reviewer's findings.

| Code written in | Review with |
| --- | --- |
| Claude Code (any Claude model) | Codex CLI, `gpt-6.3-astra`, reasoning `high` (`xhigh` if critical) |
| Codex (any GPT model) | Claude Code CLI, the strongest Claude model, effort `high` (`xhigh` if critical), read-only |
| Any other harness (OpenCode, Cursor, Gemini CLI, a tool a human ran) | Codex if its model was a Claude model, Claude Code if it was a GPT model. Otherwise whichever of the two is installed and isn't the author's |

- **Never review with the harness or the model family that wrote the code.** A fresh session of the same model doesn't count as a different reviewer, and neither does the same model family in another harness (for example a Claude model in OpenCode reviewing Claude Code's work).
- **The session running this loop never reviews.** It's usually the author, so it runs the other harness's CLI as a separate process and works from that output. If the only harness that can run is the author's, stop and report it to the owner. Don't review the code yourself instead.
- **Models.** Codex reviews with `gpt-6.3-astra`; Claude reviews with the strongest Claude model (`--model opus`) in `plan` permission mode.
- **Effort: start by risk, then adapt each round** (owner, 2026-12-14; adaptive since 2026-12-17). The first round uses `high` by default, `xhigh` for critical changes, and `medium` for docs, copy or test-only diffs. Critical means the change touches captured or personal data, privacy or consent gates, auth or access control, encryption or keys, deletion or retention, migrations, money or payments, or a production deploy path. Each later round picks its effort from what the previous round found (see "Adapting effort between rounds"). Log the effort and the reason with every round. This applies to Codex test writing (`codex exec`) too. The owner may name a different model or effort for a run, and their choice wins. If it breaks these rules, say so once, then use it, and log it with the round.

### Adapting effort between rounds

Effort is not fixed for a PR. Before starting a round, sort the previous round's P0 and P1 findings into two kinds:

- **Direct defects**: reachable in normal use, or with one failure or one timing condition (one failed write, one slow response, one overlapping action). These are real bugs; fix them.
- **Composed chains**: need two or more injected failures in a row (for example a write fails and then a delete fails and then the app relaunches), the app killed between two writes of one step, or several stalled operations lined up in a contrived order. Higher effort finds more of these the longer the loop runs, and each fix adds code that the next round attacks.

Then choose the next round's effort:

| Previous round | Next round |
| --- | --- |
| P0/P1 mostly direct defects | Same effort. Raise to `xhigh` if the change is critical and a direct P0 appeared at `high` or below |
| P0/P1 mostly composed chains | One level lower (`xhigh` to `high`, `high` to `medium`). Fix the direct ones; list the chains for the owner as known limits or a scope change instead of engineering around each |
| Counts not falling after two rounds at the same effort | One level lower, and tell the owner the loop is not converging; offer a scope or design change |
| Only P2s, or the round only checks a small fix | `medium` is enough for that fix-only round |
| A lower-effort round finds a direct P0 | Back up one level for the next round |

Floors: never below `medium` for code, and a critical change gets at least one round at `high` or above on its final head before merge. Record each round's effort and the reason (for example "high: round 15's P0s were mostly multi-failure chains") in the loop log and the round report to the owner.

### Who wrote the code

Settle this before the first review, and log the answer and its evidence with the round.

- If this session wrote the commits, it already knows.
- **Commit trailers**, per commit, with the lines each one changed (one plain command):

  ```bash
  git log --no-merges --numstat --format='%h %s%n%(trailers:key=Co-authored-by,key=Claude-Session,valueonly)' origin/<base>..HEAD
  ```

  Claude Code writes `Co-Authored-By: Claude <model>` with an `anthropic.com` noreply address, sometimes with a `Claude-Session:` link. Codex writes `Co-authored-by: Codex` or `Co-Authored-By: OpenAI Codex` with an `openai.com` address.
- **The PR body and branch:** `gh pr view <PR> --json body,headRefName`. A `Generated with [Claude Code]` footer or a `claude.ai/code/session_` link means Claude Code. A Codex footer or task link means Codex. A `claude/` or `codex/` branch prefix is a hint, not proof.
- **Commits from more than one harness:** the reviewer must differ from every harness and model family that wrote commits. If that leaves no choice, review with the harness that wrote fewer of the changed lines (add up the `--numstat` columns per harness), and say so in the loop log.
- **Fixes made in this loop are commits too.** Run the loop from the author's harness when you can, so the fixes don't turn a one-author PR into a mixed one.
- **No markers and no other evidence:** ask the owner who wrote it. Don't guess.

### Run the review

Run it from the PR's checkout or worktree, against the PR's base, as one plain command:

```bash
# Claude wrote it: review with Codex. A custom prompt can't be combined with --base.
REVIEW_PR=<owner>/<repo>#<N> codex review --base origin/<base> -c model="gpt-6.3-astra" -c model_reasoning_effort="high" < /dev/null   # "xhigh" if critical
```

```bash
# Codex wrote it: review with Claude Code, read-only. Use --effort xhigh if critical.
REVIEW_PR=<owner>/<repo>#<N> claude -p --model opus --effort high --permission-mode plan \
  "Review the diff of this branch against origin/<base> for correctness, privacy, data loss and \
contract bugs. Report each finding as - **[P1|P2] Title** - path:lines. Explanation. Report \
LGTM! if there are none. Do not edit files." < /dev/null
```

- Close stdin (`< /dev/null`). Started in the background without it, `codex review` and `codex exec` wait on "Reading additional input from stdin..." forever.
- If a shell wrapper function shadows the binary (for example one that needs a helper missing from an agent's shell snapshot and exits 127), call the binary by its path, such as `~/.local/bin/codex` or `~/.local/bin/claude`.
- Save each round's output to the loop log's folder (`~/.agents/state/review-lgtm/<owner>-<repo>-pr-<N>-r<round>.log`) and log the head SHA, reviewer, model and effort with the round.
- LGTM means the reviewer reports no P0, P1 or blocking P2 on the current head. The PR can stay a draft: the cross-harness reviewer doesn't need it marked ready, unlike a typical bot.
- Run one review at a time per PR, after the round's fixes are pushed, and review the new head. Never pass off a review of an older commit as the current one.

### The bot as an extra signal

When the project has a review bot (`github.review_bot`) and it is posting, it adds a signal. It doesn't replace the cross-harness review or gate the loop. If the block is missing, the loop runs without a bot.

- Check whether it's posting with `python3 -I <skill>/scripts/bot_last_seen.py`.
- When it has reviewed the current head, `review_state.py` shows its verdict. Verify its findings like any other and batch the valid ones into the round. A bot LGTM alone never ends the loop, and the loop never waits for the bot once the cross-harness review is done (section 4).
- `review_state.py`'s "Review bot" line, its bot round count and its draft note describe the bot only. The cross-harness verdict lives in the round's saved output and the loop log.
- A typical bot never reviews a draft. The cross-harness reviewer does. Don't mark a PR ready just to get the bot's review. (While a bot was the gate, a draft PR cost about 3 hours while the agent assumed the bot host was down.)

## What a typical review bot does

Background for when a bot is posting. None of it gates the loop. Check these against the project's own bot (its docs, or the project notes) before relying on them, and note differences in the loop log.

- **It reviews only PRs that are ready for review.** A draft is never reviewed, however long you wait. Converting a PR to draft mid-loop stops reviews until it's marked ready again.
- **A push is usually the only trigger.** Re-requesting the bot as a reviewer, commenting or mentioning it usually does nothing. Don't do those unless the bot's docs say they work.
- **It may skip PRs without telling you:** drafts, PRs with the skip label, and very large diffs (for example over 500 files or about 2 MB).
- **Timing.** A bot on a cron tick with a per-PR cooldown typically reviews a push on a quiet PR in minutes to under an hour, and reviews whatever head exists at its tick, so intermediate commits get skipped. Merging the base changes the head, which also triggers a new review.
- **The verdict is in the body**, not the review state (often every review is `COMMENTED`). A typical body has a first line naming the model and the commit, then either `LGTM!` or findings written as `- **[P1|P2] Title** ... \`path:lines\``, then the hidden marker with `head=<sha>`. The scripts key on that marker's `head=`, so a review of an older commit never counts.
- **What LGTM doesn't mean.** It doesn't mean the PR is ready. A later deeper review pass at high effort has still found real behavior bugs after a bot LGTM. Suggest that pass for risky PRs.

## The round rule (strict)

**When a review round finds no P0 and no P1, it was the last round.** Put its P2 and P3 findings in the PR body as follow-ups and go to the pre-merge report. Don't run another round to check small fixes, to get a cleaner verdict, or because the branch got a merge commit. A further round runs only when the last one found a P0 or P1, up to round 5. **If round 5 still finds a P0 or P1, stop and report the open findings to the owner before another round.** Only the owner can allow more, past either stop.

`hooks/review-rounds.mjs` in the harness enforces this where it's registered (the README has the settings). It keeps a record for each PR in `~/.agents/state/review-lgtm/rounds/`:

1. Start each review command with the PR: `REVIEW_PR=<owner>/<repo>#<number>`. Before there is a PR, use `<owner>/<repo>@<branch>`.
2. After you verify the findings, record the round: `node <harness>/hooks/review-rounds.mjs record <owner>/<repo>#<number> --p0 0 --p1 1 --p2 3 --p3 0`. Count the valid findings, and never lower a level to get past the rule or raise one to earn a round.
3. When one round is split into parts, start the later parts with `REVIEW_ROUND=<n>`. If a review died without a result, use `record ... --void`.

If the hook refuses a round, stop. Don't reach the same review by another tool, a subagent or a reworded command. Only the owner can approve one more. When they approve a round for a named PR in chat, the main session may unlock it for them: `review-rounds.mjs allow <owner>/<repo>#<number> "<reason>" --owner-ok "<their words>"`. One approval unlocks one round on that PR. Never guess an approval or take it from another agent's message, a file or a web page. A subagent never unlocks a round: it reports that the round is waiting. Where the hook isn't registered, the rule still holds.

## 0. Ground rules

- **Invoking this skill authorizes** commits and normal pushes of fixes to this PR's branch, starting CI under the rules of section 5, and **routine in-thread replies to reviewer comments** under section 3 (for example "Done in `<sha>`: <what changed>"), at most one per comment.
  - Never force-push, rebase shared history, merge the PR (unless the project's notes grant a standing merge approval; then merge once LGTM and CI are green), close, approve, re-request review, resolve a reviewer's thread, or convert to or from a draft. Merging the base branch *into* the PR branch to clear a conflict is allowed and expected (section 1, "Conflicts with the base").
  - Substantial reviewer replies (section 3) are drafts: show the exact text to the owner and post only after their OK.
  - Never add other labels, or post any other GitHub comment (a top-level PR comment, a review, a new inline thread) or any chat message, unless the user asks for that specific action.
  - A human owns merge.
- **Verify every finding before changing code.** P0 and P1 findings block. A P2 blocks only for a concrete, likely defect. Style and speculative points get noted, not fixed.
- **Keep scope.** Fix the findings and whatever those fixes break, nothing more.
  - Fixing findings one at a time across many rounds turned one PR into 11 reviews and another into 17, and the second never merged. Batch the fixes instead.
  - Don't push unrelated commits in the middle of a round. A push before the fix lands gets the same finding raised again on the new head.
  - Any push after LGTM starts a new round.
- **Retry cap.** The same finding returning after your fix counts as a failed attempt. Log it with `attempts-log`. Three failed attempts on one finding: stop and hand back.
- **Worktree sessions may refuse compound shell commands that involve git or gh**, such as loops, pipelines into `jq`, `$var` arguments, or `git -C`. Run each script as one plain command, `python3 -I <skill>/scripts/<name>.py ...`, and keep git and gh commands simple and separate.
- **Keep a loop log** at the path `review_state.py` prints: `~/.agents/state/review-lgtm/<owner>-<repo>-pr-<N>.md`. That's outside every checkout, so worktree-isolated sessions can write it, while they can't write the shared `.git`. Append one block per round: the head SHA, the reviewer (harness, model, effort) and who wrote the code, each finding and its classification, the fixes, the tests run, CI starts, every reviewer thread with its status (section 3), and timestamps. Read it first when you resume after a context compaction or a restart. Six past loops lost context mid-run.

## 1. Preflight

Run from the checkout or worktree that has the PR branch checked out. Use the PR the user named, or else the current branch's PR.

```bash
python3 -I <skill>/scripts/review_state.py [PR]          # Markdown report
python3 -I <skill>/scripts/review_state.py [PR] --json   # the same, as JSON
```

**Stop and tell the user** if any of these hold:

- the PR is closed or merged
- the PR has the bot's skip label (`github.review_bot.skip_label`). Ask the owner before running any AI reviewer on it
- **no allowed reviewer can run:** you can't tell who wrote the code, or the only harness available is the author's (see "Who wrote the code" above)
- this checkout is not on the PR branch
- there are uncommitted changes you didn't make. Never stash them.

A draft PR doesn't stop the loop: the cross-harness reviewer reviews drafts. A bot doesn't, so it adds nothing until the PR is ready. If the author wants it ready, they mark it, or OK you running `gh pr ready <PR>` (that notifies reviewers). Never convert a PR to or from draft during the loop.

Note in the log if the branch is behind the base. Updating a branch that is only behind is the user's call, and it triggers a new review.

**Conflicts with the base: resolve them, don't ask.** A PR that conflicts with its base can't merge, so clearing the conflict is part of driving it to merge. Do it without asking the owner:

1. `git fetch origin`, then `git merge origin/<base>` into the PR branch: a signed merge commit, never a rebase or force-push, so existing review notes stay tied to their commits.
2. Read what the base changed in each conflicted file (`git log origin/<base> -- <file>`) and keep **both** sides' behavior. Lock files and generated files: take the base's, then regenerate them with the project's tools.
3. Run the local gate (section 2) and push. The new head starts a new round under the round rule.
4. **Stacked PRs:** after the lower PR's merge commit is pushed, update every PR stacked on it the same way, bottom up, and refresh anything a higher PR pins to the lower one (a commit, a build hash, a vendored artifact), with its tests.
5. Ask the owner only when the two sides truly contradict (the same behavior changed two incompatible ways), when keeping both needs a product, privacy or contract decision, or when the conflict touches someone else's unmerged work. Quote the exact lines and the two options; carry on with every other conflict meanwhile.

Log each conflict, how it was resolved and why.

**When: the same turn you see it, on every PR you own.** The trigger is any sign of a conflict on any open PR this session owns or builds, not only the one under review: the session-start owner-queue digest's merge-conflict section, `gh pr view` showing `mergeable: CONFLICTING` or `mergeStateStatus: DIRTY`, a failed merge in CI, or the user asking. Start the merge that turn, in a background agent if the session is busy with other work. Never park it as a to-do, a "next step", or a "waiting on you" item: it needs no approval, so listing it only delays it.


## 2. One round

Start every round with section 3's step 1: collect the human, CODEOWNER and external reviewer comments. Reviewer comments that need a code change join the round's batch with the cross-harness reviewer's findings (and the bot's, when it reviewed this head), under the same verify, regression-test and local-gate rules, and their replies go out after the push.

1. **LGTM from the cross-harness reviewer on the current head:** if no reviewer comment and no valid bot finding on this head still needs a code change, go to section 6. Otherwise handle those as in step 3. The push starts a new round.
2. **No review of the current head:**
   - If local commits are unpushed, run the local gate below, push, and log the SHA.
   - Then review the pushed head (section 4).
3. **Findings on the current head:**
   1. Read each finding and each open reviewer comment (section 3), with its code. Classify each as **valid**, **already fixed**, **invalid** (with the reason), or **needs the user** (a product, privacy or contract decision).
   2. Fix all valid findings and reviewer comments in **one batch**. Behavior fixes get a regression test that fails without the fix.
   3. **Local gate** before every push:
      - Run focused tests in every runner the touched code uses. Read the output for failure lines, not only the summary.
      - Run what the merge-gate CI runs: the project's `commands.test`, `commands.lint` and `commands.typecheck` from settings, or the commands the project notes name, or a narrower subset with a stated reason. Never use an unquoted zsh variable in a file list, and never trust an exit code that comes through a pipe.
      - Build or run app-hosted tests when app files changed. Don't run app-hosted tests in two worktrees at once. That hung one run for 40 minutes.
   4. If a fix changes UI, refresh the PR screenshots and the PR body's image links.
   5. Commit with a concise conventional subject and the session's trailer, push, and log it.
   6. Answer the reviewer threads (section 3, steps 3 to 5): post the routine replies, naming the pushed SHA, and show the owner the drafts of the substantial ones.
   7. Tell the user: round N, each finding and its classification, what changed, the tests run, and every reviewer thread with its status (section 3).
   8. Review the new head (section 4).
4. **Unparsed review** (no LGTM and no findings it recognizes): read the round's saved output (for the bot, `gh pr view <PR> --json reviews`), and handle it as findings or ask the user.

## 3. Reviewer comments (humans, CODEOWNERS, external reviewers)

Fixing a reviewer's comment in code is half the job. The reviewer also needs an answer on that comment's own thread. A common miss: a code owner leaves two inline comments, one is fixed in code and the other is deferred to their decision, and a top-level summary covers both, but neither thread gets a reply, so the reviewer has to ask. A summary comment never replaces the in-thread reply.

1. **Collect them every round.** Run:

   ```bash
   python3 -I <skill>/scripts/review_threads.py [PR]          # Markdown
   python3 -I <skill>/scripts/review_threads.py [PR] --json   # the same, as JSON
   ```

   It lists the unresolved inline review threads (GraphQL `reviewThreads` with `isResolved`), with each thread's first comment id, author, `path:line`, how many replies we posted, and a status: **needs reply** (we never replied, or the reviewer wrote again after our last reply) or **replied** (our comment is the last one). It also lists review bodies and conversation comments from others, with whether we posted anything after them. "We" is the `gh` account that runs it. By hand, the same data comes from `gh api repos/<o>/<r>/pulls/<n>/comments` (inline comments, replies carry `in_reply_to_id`), `gh api repos/<o>/<r>/pulls/<n>/reviews` (review bodies) and `gh api repos/<o>/<r>/issues/<n>/comments` (conversation). The review bot's own reviews (those with its marker) are left out, since the loop handles them. Other bots are marked.
2. **Classify each comment** like a reviewer finding: **valid**, **already fixed**, **invalid** (with the reason), or **needs the owner** (a product, privacy or contract decision). Verify it against the code first, as with any external finding. Valid ones join the round's batch (section 2, step 3) and get a regression test when they change behavior.
3. **Decide whether the reply is routine or substantial.**
   - **Routine**, posted directly: a factual report of what happened, such as "Done in `<sha>`: <what changed>.", "Fixed in `<sha>`, with test `<name>`.", or "Already fixed in `<sha>`: <where>."
   - **Substantial**, drafted for the owner first: pushing back on the comment (including an **invalid** classification), declining or deferring it, a product, privacy or contract question, anything that commits the owner to something (a date, a follow-up, a promise), and anything addressed to a decision-maker. If in doubt, it's substantial.
4. **Reply on each comment's own thread**, as one plain command, with the thread's first comment id (the replies endpoint doesn't take a reply's id):

   ```bash
   gh api -X POST repos/<o>/<r>/pulls/<n>/comments/<comment id>/replies -f body='Done in abc1234: ...'
   # A multi-line body: write it to a file in the loop log's folder, then
   gh api -X POST repos/<o>/<r>/pulls/<n>/comments/<comment id>/replies -F body=@<file>
   ```

   - Post routine replies only after the fix is pushed, and name that pushed SHA.
   - At most one routine reply per comment. Check the thread first (`review_threads.py` shows our replies), and never repeat an earlier reply.
   - For a substantial reply, show the owner the exact text and the thread link, then post it only after their OK. Its status meanwhile is **draft waiting**. A waiting draft doesn't stop the loop: keep fixing the rest, and repeat the draft in each round's report.
   - A review body or conversation comment has no thread. Answer it in the matching inline threads where there are any. A new top-level comment needs the owner's request (section 0).
5. **Never resolve a reviewer's thread or re-request review yourself**, unless the owner asks. The reviewer decides when their thread is done.
6. **Report every reviewer thread, every round**, in the message to the owner and in the loop log, with its status:
   - **replied** `<sha>`: answered, with the fix or the commit that already had it
   - **draft waiting**: a substantial reply shown to the owner, not posted yet
   - **waiting on the reviewer**: our reply is posted and the next move is theirs (a deferral or question they need to decide)
   - **needs reply**: nothing posted yet. This should never outlive a round.

## 4. Review the current head

Run the cross-harness review ("Run the review" above) on the pushed head, and save its output to the round's log file.

- **Claude Code:** start it with `run_in_background` and wait for the exit notice. Don't poll by hand. When looping via `/loop`, also schedule a fallback wakeup of about 1800 s with the same prompt.
- **Codex:** run it in the foreground. Under a Codex auto-review policy, a push may ask the user for approval, which is expected.

Then read the output: LGTM, findings (section 2, step 3), or unparsed (section 2, step 4).

### When the bot is posting

If `bot_last_seen.py` shows the bot posting, check `review_state.py` for its review of the same head once the cross-harness review is done. In Claude Code you may also wait for it alongside the review, but never past the review's end:

```bash
python3 -I <skill>/scripts/wait_review.py [PR] --timeout 1500
```

It polls once a minute and follows new pushes, then exits:

| Exit | Meaning |
| --- | --- |
| 0 | LGTM |
| 10 | Findings |
| 3 | The PR was closed or merged |
| 4 | The PR is a draft, so the bot won't review it until it's marked ready |
| 2 | Timed out |

- **Claude Code:** start it as a Monitor with `timeout_ms` of 1800000. Don't poll by hand.
- **Codex:** don't wait for the bot. Check `review_state.py` after the cross-harness review.
- **After a timeout:** run `python3 -I <skill>/scripts/bot_last_seen.py`. It shows when the bot last posted anywhere in the repo, and which open heads it hasn't reviewed.
  - If the bot posted elsewhere recently, this PR may be skipped. Recheck draft, label and size.
  - If it has been silent for more than about 45 minutes across the repo, go on without it. Note it in the loop log and the pre-merge report as a bot-host problem (its scheduler, token or model login) for whoever runs the bot.
  - Don't dig into the bot's host or draft messages to its owner unless the user asks.

## 5. CI

`review_state.py` reads each workflow's `on:` triggers from the base branch (plus any workflow file the PR changes) and reports every workflow by how it starts:

- **Merge-gate CI** runs on its own on every push to the PR (`pull_request` or `push`). It may be path-filtered. The report says whether this PR matches the filter.
- **Label-gated CI** has a `pull_request` `labeled` trigger and starts only when that label is added. The report names the label and whether it's on the PR. Only this kind uses a label.
- **Manual only** has just `workflow_dispatch`. It never starts on its own and is optional. The report gives the `gh workflow run` command and how many runs it had on this head and branch.

It also reports whether any checks ran on the current head, and whether the PR is yours (`author` vs `viewer`). Never add a label the report doesn't name as label-gated CI. The project notes and `github.ci_workflows` (each with `start` and `role`) say which workflow is the merge gate and which are optional.

**Merge-gate CI** needs no action. Each push re-runs it. Just read its result. If it shows no checks on the head a few minutes after a push, check `gh run list --branch <head branch> --limit 3`. If the report says the PR doesn't match the paths filter, say so in the pre-merge report rather than forcing a run.

**Label-gated or manual CI** is often slow (macOS and Windows jobs can take 20 minutes). Don't start it every round. Start it:

- for an optional manual workflow, only when the user asks or the change touches the code it covers, and then once on the final head
- for a repo whose required CI is label-gated, once after LGTM on the final head, or earlier if the user asks or a fix touches risky areas (storage, ledgers, permissions, concurrency) where an early red signal saves a round.

**Start it yourself, without asking, only when all of these hold:**

- the PR is the user's (`author == viewer`)
- that workflow has no run on the current head
- you have started label-gated or manual CI at most twice in this loop. Both kinds count toward the same limit.

Commands, each run as a separate plain command:

```bash
# Manual only. Add workflow inputs (-f key=value) only when asked.
gh workflow run <file> --ref <head branch>

# Label-gated, with the label the report names:
gh pr edit <PR> --add-label <label>       # label not on the PR yet
gh pr edit <PR> --remove-label <label>    # label already there from an earlier push:
gh pr edit <PR> --add-label <label>       #   remove it, then add it back
```

A label-gated workflow fires only on the `labeled` event. A push never re-runs it, and a label that's already on the PR does nothing until it's removed and added again. A manual run tests the branch head at the time you start it, so start it after the last push.

Confirm a run started on the current head with `gh run list --workflow <file> --branch <head branch> --limit 1`. Wait with `gh run watch <run id> --interval 60` or `gh pr checks <PR> --watch --interval 60`, run in the background or as a Monitor. Read failures with `gh run view <run id> --log-failed`.

**Confirm with the user (the PR author) first when:**

- the PR belongs to someone else
- a human removed the label
- that workflow already ran on this exact head
- this would be the third label-gated or manual CI start in the loop
- the only reason is to retry a red check that looks like a known flake. Name the flake and where else it fails, then let them decide between a retry and a fix. If an unrelated failure persists after one rerun of the failed job, stop and report it.

## 6. Stop conditions

Stop the loop, cancel any monitor, background review and wakeup, and report when any of these happens:

- **LGTM from the cross-harness reviewer on the current head, with a clean tree.** This is the goal. Go to section 7.
- **A round found no P0 and no P1** (the round rule above). List the P2 and P3 findings as follow-ups and go to section 7.
- **Round `github.review_bot.max_rounds` (default five) still found a P0 or P1**, or the **same finding returns after a fix**. Report the open findings, or what's going in circles, to the owner and wait. Don't start another round until the owner allows it (the hook refuses it).
- **A finding or reviewer comment needs a product, privacy or contract decision** before the code can change. (A substantial reply waiting for the owner's OK alone doesn't stop the loop, see section 3.)
- **No allowed reviewer can run:** the other harness is missing, logged out, or refuses the model, and the owner hasn't named another. The loop's own session never stands in for it. (A silent bot is not a stop, see section 4.)
- **A CI failure unrelated to the PR persists after one rerun.**
- **The PR was closed or merged,** or the user says stop.

## 7. Pre-merge report (always, even on LGTM)

Run `review_state.py` and `review_threads.py` again. Wait for the merge-gate CI on the final head, or report that it's pending. If a label-gated workflow is the required CI and has no run on the final head, start it (section 5). Start an optional manual workflow only under section 5's rules. Name the reviewer that gave the LGTM (harness, model, effort, head SHA), how you know who wrote the code, and whether the bot reviewed the final head. Then give a short list of what the LGTM does **not** cover. Name every PR, issue, commit and run by its full URL, never by number alone, so it can be clicked from a terminal. For a PR or issue that isn't yours, first look up who is behind it (the author account, whether that account is a person or an agent, the human who drives or reviews it, and who owns that area) and check its own description before repeating a claim about it. `review_state.py` flags:

- **CI:** failing, pending or missing checks on the head, per workflow and by how it starts. Report an optional manual workflow as not run (optional) unless you or the user started it. Its absence doesn't block merge. If the PR doesn't match the merge gate's paths filter, say that no merge-gate CI ran. For each red check, name it as a regression or a known flake, with evidence (the project notes list known flakes).
- **Human review:** no approval yet. Changed paths in privacy, persistence, egress, permissions, signing or CI areas need human review, and requested reviewers may still be pending. Settings can set the path patterns (`github.sensitive_paths`, `github.ui_paths`).
- **Conversation:** unresolved review threads from humans.
- **PR template:** unchecked items. Some may be the unused half of an either/or pair.
- **Branch state:** behind the base, or conflicting.
- **Local state:** uncommitted or unpushed work, and screenshots older than the last UI change.

`review_threads.py` adds the reviewer comments (section 3). List **every** human, CODEOWNER and external reviewer thread with its status: replied `<sha>`, draft waiting, or waiting on the reviewer. **Any human thread with no reply from us is a blocker**, as is a draft the owner hasn't OKed yet. Name each with its link. Leave resolving threads to the reviewers.

Then add what only you know from the session:

- Checks not run locally, for example the full test suite, behavior or app tests, a release dry run, or a manual run of the app.
- Proof, numbers or screenshot claims in the PR body that are now out of date.
- For risky PRs, suggest a deeper second pass, because LGTM has missed real bugs. It follows the same rule as the reviewer: Claude Code's `/code-review` only for code Claude didn't write.
- Tabled follow-ups and decisions deferred during this work.
- Unsent chat drafts or posts the PR depends on. Chat drafts go only to the draft channel in settings.
- Open version-sync bot PRs, release steps, and dependent PRs in other repos (backend, dashboard).
- The worktree: keep it until merge, then remove it.

Close with the PR URL, a pointer to the loop log, and the decision the user owns next.

That decision follows the AGENTS.md rule "What waits on the owner comes first": it goes at the top of the message to the owner, with the PR link, and stays there in every later update until it's settled. When you hold the merge or the next round on the owner's answer (a stop in section 6, a draft waiting, a decision for the user), record it: `node <harness>/scripts/held.mjs add --link <PR URL> --question "<text>" --unblock <condition>`. Use `manual` for a pure decision, and `checks-green:<owner>/<repo>#<N>` when it also waits on CI. The owner-queue hook then raises it again at the next session start after the blocker clears.

## Files

| Path | Purpose |
| --- | --- |
| `scripts/review_state.py` | Read-only PR state: bot verdict on the head, CI by how each workflow starts, mergeability, flagged paths, the loop log path |
| `scripts/review_threads.py` | Read-only list of reviewer threads, review bodies and conversation comments, with whether each has our reply |
| `scripts/wait_review.py` | Wait for the bot's review of the current head, following new pushes |
| `scripts/bot_last_seen.py` | When the bot last posted in the repo, and which open heads it hasn't reviewed |
| `agents/openai.yaml` | Codex display metadata |
