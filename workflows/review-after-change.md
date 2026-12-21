# Workflow: review after every significant change

Every significant change is reviewed by a model that did not write it and never saw the conversation that produced it. The review starts when the change lands, whoever made it: a builder sub-agent, a background agent, or the main session itself. Nobody has to remember to ask for it, and a significant change is not done until its review has started.

A change lands when it is committed where others build on it: `main` in solo mode, the working branch in `feature-to-merge.md`.

Updated 2026-12-05. Record the reviewer, range and findings as static review. The subfeature builder separately invokes an executor for the [milestone runs](feature-to-merge.md#execute-each-runnable-milestone) and [integrated freeze](feature-to-merge.md#6-acceptance). Only commands that the named executor ran on the target revision count toward runtime acceptance. Reproducing one review finding supplies evidence for that case. The other planned cases still need their own observations.

## What counts as significant

A change to any of these:

- application code;
- the database schema or a migration;
- the Dockerfile, the compose file or other deploy config;
- an authentication, authorization or tenancy check;
- money, stock, balances or anything else counted;
- input parsing, serialization, uploads or outbound requests;
- a gate script, a hook or the check commands.

Not significant: a commit that only adds or changes tests, only changes docs, or only reformats. A commit that mixes these with any of the above is significant.

## Who reviews

| Reviewer | Default model and effort | How it starts |
|---|---|---|
| Fresh-context Claude | The `reviewer` agent (`agents/reviewer.md`; vendored at `.claude/agents/reviewer.md`) on the strongest Claude model available, Claude Fable 5.2 by default, at high effort | The main session starts it with the commit range, the spec path and the test command. |
| Second model family | The Codex CLI, `gpt-6.3-astra` in a read-only sandbox, at `high` effort to start (`xhigh` for critical changes, `medium` for docs or tests), then adapted each round (see below) | `scripts/review.sh <base> [<head>]` (vendored at `harness/scripts/review.sh`). |

The model names are defaults. A project overrides the Codex model and effort with `REVIEW_MODEL` and `REVIEW_EFFORT` in the environment that runs `review.sh` (for example `REVIEW_MODEL=<model> scripts/review.sh <base>`), and the Claude model with the model the main session picks when it starts the `reviewer` agent, or with `claude_model` in `agents/reviewer.md`. Write the project's choice in `DECISIONS.md`, so every session uses the same one.

Effort adapts between rounds: sort the previous round's P0/P1 findings into direct defects (normal use, or one failure or timing condition) and composed chains (two or more injected failures, or a kill between writes). Keep the effort while findings are direct defects; step down one level when they are mostly chains or the counts stop falling after two rounds; use `medium` for a small fix-only round; step back up when a lower-effort round finds a direct P0. Never below `medium` for code, and a critical change gets one round at `high` or above on its final head. The full table is in `skills/review-lgtm/SKILL.md`, "Adapting effort between rounds".

How to choose:

- Every landed change gets one review from a model that did not write it. Prefer a different model family from the author: Codex for code Claude wrote, the Claude reviewer for code Codex wrote.
- A change to authentication, authorization, tenancy, money, uploads or outbound requests gets both reviewers.
- A change the main session makes itself gets its review started before the main session moves on.
- The reviewer never shares a conversation with the author.

## What the reviewer is given

- The commit range (`<base>..<head>`), or the whole tree for a full review.
- The spec (`SPEC.md` or the path the project uses, passed to `review.sh` as `REVIEW_SPEC`) and the decisions file (`DECISIONS.md`). Updated 2026-12-21: keep the spec in a durable folder, not a session temp folder: `review.sh` stops with exit 2 when `REVIEW_SPEC` names a missing file.
- The reviewer instructions in the `reviewer` agent definition.
- The project's own risk list, when it has one (below).

Never the author's reasoning, its chat or its summary of why the change is right. A reviewer told why the code is right tends to agree.

### The project's risk list (optional)

A project may add `harness/review-focus.md` (or `review-focus.md` at the repo root, or any path in `REVIEW_FOCUS`). `review.sh` adds it to the brief, and the main session passes it to the Claude reviewer. Keep it short: a heading, then a numbered list of what to look for first, most costly first. Each item names the risk and how to spot it in this codebase, for example:

```markdown
# Review focus

1. **<Risk>.** What going wrong looks like, and where in the code it would show (a helper every route must use, a table that must stay append-only).
2. **<Risk>.** ...
```

Write it from the spec and the scoring notes, not from the code: it says what must hold, and the reviewer checks whether it does.

## What happens to a finding

1. The main session reads the report when the reviewer finishes, or at its next check-in, whichever is first. `review.sh` prints the report path; reports are under `<git common dir>/agent-harness/reviews/`.
2. A verifier that is neither the author nor the reviewer reproduces each finding with a failing test or a short sequence of requests, before anyone is asked to fix it. It says how many rounds it ran and how many showed the fault. A finding that cannot be reproduced is dropped or kept as an open question; a finding confirmed in a different form from the one reported is restated in the form that was shown.
3. Each finding gets a ruling, written in the review log: **fix**, **record as a decision** (in `DECISIONS.md`, with the reason, when the behaviour is a defensible reading of the spec or the cost of the fix is higher than the risk), or **skip** (with the reason: not reproducible, already fixed, out of scope).
4. A fix never goes beyond what the spec's words allow. A review may call input the spec accepts suspicious; a fix that refuses it breaks hidden tests that send exactly that input. When the safe behaviour and the spec's words differ, record the choice as a decision and follow the words.
5. A finding ruled "fix" becomes a fix brief for the module's owner. **The brief carries the finding and the constraint the fix must meet, never a design.** "Anyone can lock out any user by email; the owner must still be able to log in" lets the builder choose; "limit per email" is a design, and can be the next bug. When the verifier found an ordering or a condition the fix must keep, the brief carries it as a constraint.
6. The fix lands with a regression test that fails without it, through the same gates, so it gets its own review. When no test can fail first (it would need a stopped process, a special resolver or a timing the test cannot force), the builder says so plainly and says how the fix was shown instead: a manual sequence, a log line, a reading of the code. A fix to authentication, money or serialization code is reviewed as new code, not as "the finding is closed".
7. Add one row to the review log: time, commit range, reviewer and model, findings, confirmed, the ruling for each, fixed in. The log is a table in the doc the project names for it, `REVIEWS.md` at the repo root by default. `review.sh` also appends a machine row to `<git common dir>/agent-harness/reviews/log.tsv`, which is not committed.

**Evidence that lives only in a session does not exist.**

- Every finding marked P0 or P1 gets a recorded verdict in the review log within the same hour: fixed (commit and test), ruled (decision row), refuted (file and line), duplicate (of which), or open. A ruling made in chat and not written down is open.
- An empty, failed or refused review means the range is unreviewed. Have a different model review that range.
- Every verification run (acceptance, conformance, second tool, security, load) commits its scripts and a short report to the repository as it finishes, not at the end, before it counts. Scripts in a scratch folder are not evidence.
- The review log is brought up to date by a triage agent on a timer while the build runs, not at the end.

**When to stop reviewing a module in rounds.** Review, fix and review again while reviews keep producing findings the verifier can reproduce. When a round's findings stop being reproducible, or are only questions and low-severity items, stop the rounds for that module and move the review effort to modules with fresh landings.

## Limits

- At most one review per landing per reviewer. A range that only rebases commits already reviewed is not reviewed again.
- A review never blocks a commit; the ship gate and the checks do that. A confirmed P0 or P1 finding blocks the merge or the hand-in until it is fixed or the human accepts it in writing.
- When one reviewer is unavailable (no `codex` CLI, `review.sh` exits 2; no Claude sub-agents, or a quota is spent), the other covers every landing, and the review log says which reviewer ran. When neither is available, the main session reviews in a fresh context with only the diff and the spec, and labels it a self-review.
- Every review is read within minutes of being written, by the main session or by a triage agent on a timer, and each serious finding is routed to its owner with a constraint at once. Keep a list of every review and verifier report that is expected, and check it at every check-in: a report nobody reads is the same as no review.
- When reports arrive faster than the main session can read them, a read-only triage agent sorts them (duplicate, already ruled, part of work in progress, fix now, fix if cheap, record) and the main session rules on its sorted list.
- Budget: a review of one landing should take minutes. Review a range of landings at once when they come faster than reviews finish, but never skip one.
