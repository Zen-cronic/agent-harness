---
name: attempts-log
description: Keep ATTEMPTS.md, a short log of each approach tried on a problem (problem, approach, result, why), and read it before similar work so failed approaches are not repeated. Enforces the retry cap of 3 attempts per failing check before handing back to the human. Use whenever a check fails and you try a fix, when resuming work after a break or compaction, before starting work that resembles an earlier problem, or when the user asks what has been tried.
---

# Attempts log

`ATTEMPTS.md` at the repo root (or where the project's settings say) is the memory of what has been tried. It is short, factual and append-only.

## Rules that always hold

- **Read it first.** Before working on a failing check, a bug, or anything that looks like an earlier problem, search `ATTEMPTS.md` for the error text, file or feature. Do not repeat an approach logged as failed for the same reason unless something material changed, and say what changed.
- **Log every attempt**, including the one that worked, right after the check result is known. Not later.
- **Retry cap: 3 attempts per problem.** An attempt is one change followed by the check that should pass. After the third failed attempt on the same problem, stop, write the hand-back entry, and give the human: what was tried, what each result showed, your best next idea, and what you need from them.
- **Facts, not stories.** Quote the command and the key error line. No secrets, tokens, personal data or full logs.
- Never rewrite or delete earlier entries. Mark a wrong conclusion as corrected in a new entry.

## Entry format

Newest at the bottom of each problem's block. One block per problem.

```markdown
## P-2026-11-29-a: login test times out in CI only

Check: `npm test -- auth/login.test.ts` (passes locally, fails in CI)

### Attempt 1: raise the test timeout to 10s
- Result: failed. Same timeout at 10s (`Timeout - Async callback was not invoked within 10000 ms`).
- Why: not a slow machine; the request never completes.

### Attempt 2: mock the email service in the test setup
- Result: passed locally and in CI (run 4821).
- Why: CI has no SMTP host; the real client hung on connect.
- Keep: the test must never reach a real network service.

Status: solved by attempt 2 (commit a1b2c3d)
```

A hand-back after three failures ends the block with:

```markdown
Status: handed back after 3 attempts. Next idea: <one line>. Needed from the human: <decision, access or information>.
```

## When to start a new problem id

A new id when the failing check, error or root cause is different. The same id when a fix moves the failure but the check and goal are the same; that still counts toward the cap.

## Using the log

- At session start or after a compaction, read the open blocks (no `Status:` line) and continue from there.
- When a pattern repeats across problems (the same kind of mistake twice), propose a rule for `AGENTS.md` or a scar for the `prompt-scars` skill. Do not edit those without the human's approval.
