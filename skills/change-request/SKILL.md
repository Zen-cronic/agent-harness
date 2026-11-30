---
name: change-request
description: Handle a change to requirements mid-work. Diff the old and new requirements, assess the impact on tests, code, data and docs, update the tests first, then the code, and record the change in DECISIONS.md. Use when the user changes, adds or drops a requirement, when a spec is revised, when review or analytics show the spec was wrong, or when feature-to-merge must re-enter at spec-to-tests.
---

# Change request

A requirement change re-enters the feature loop at `spec-to-tests`. Never patch code first and fix the tests to match.

## Rules that always hold

- **Tests change before code.** Update or add the acceptance tests for the new requirement, see them fail, then change the code.
- **Every change is recorded** in `DECISIONS.md` in the same commit as the test change.
- **Removed requirements remove their tests on purpose**, named in the decision entry. Never delete a failing test silently.
- **Ask before widening scope.** If the change touches data already stored, a public API, or another team's code, stop and confirm with the human before editing.
- **Earlier approvals do not carry over** to the changed part. A reviewer verdict or acceptance score on the old spec no longer applies to what changed.

## Steps

1. **Pin both versions.** Get the old requirements (the trace table, the spec at its last commit) and the new ones. Number the new list in the same scheme (`R1`, `R2`, ... from `spec-to-tests`).
2. **Diff them** into a table: each requirement marked `unchanged`, `changed`, `added` or `removed`, with old and new wording side by side.
3. **Assess impact** for each changed, added or removed row:
   - tests to change, add or delete (from the trace table);
   - code paths affected (`path:line`);
   - stored data and migrations (existing rows that no longer fit);
   - public interfaces and clients (API shape, CLI flags, events);
   - docs and `FACTS.md` claims that become false;
   - effort (S, M, L) and risk.
   Show the table to the human when anything touches stored data, a public interface, or more than about a day of work.
4. **Update tests first.** Follow `spec-to-tests` for the changed rows. Run them and confirm the new ones fail for the right reason.
5. **Record the decision** in `DECISIONS.md` (template below).
6. **Change the code** through the normal build loop in `workflows/feature-to-merge.md`, including its retry cap.
7. **Update the trace table**, `FACTS.md` and docs in the same PR. Note in the PR description which earlier review or acceptance results are now stale.

## DECISIONS.md entry

Newest first. One entry per change request.

```markdown
## 2026-11-29: <short title of the change>

- **Change:** <what changed, in one or two sentences>
- **Why:** <the reason and who asked, as a role ("the product owner"), with a link to the request>
- **Requirements:** R2 changed, R5 added, R4 removed (old and new wording in the linked diff)
- **Impact:** <tests, code, data, interfaces, docs touched>
- **Alternatives considered:** <one line each, and why not>
- **Status:** accepted | proposed | superseded by <date and title>
```
