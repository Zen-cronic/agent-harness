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
   - tests to change, add or delete (from the trace table)
   - code paths affected (`path:line`)
   - stored data and migrations (existing rows that no longer fit)
   - public interfaces and clients (API shape, CLI flags, events)
   - docs and `FACTS.md` claims that become false
   - effort (S, M, L) and risk.
   Show the table to the human when anything touches stored data, a public interface, or more than about a day of work.
4. **Update tests first.** Follow `spec-to-tests` for the changed rows. Run them and confirm the new ones fail for the right reason.
5. **Record the decision** in `DECISIONS.md` (template below).
6. **Change the code** through the normal build loop in `workflows/feature-to-merge.md`, including its retry cap.
7. **Update the trace table**, `FACTS.md` and docs in the same PR. Note in the PR description which earlier review or acceptance results are now stale.

## A change that lands mid-build

When a new or changed requirement arrives partway through a timed piece of work:

1. **Commit what passes now.** A green checkpoint is the fallback if the change goes badly.
2. **Append the new text to the spec word for word,** under a dated heading, and re-read the whole spec, not just the new paragraph. A change often shifts a default, a status code or a field name elsewhere.
3. **Triage in about ten minutes:** run the diff and impact steps below and sort the rows into must do now, can follow and out of scope. Ask the person who decides about anything unclear before coding it.
4. **Keep old behaviour that may still be checked.** When it is unclear whether the earlier requirement is still tested, keep both paths behind a config value or a version, and say so in the decision entry.
5. **Add new fields exactly as worded, and everywhere.** When the change adds fields to existing responses or a column to an export, add them unconditionally, with the change's own names and defaults. Do not show them only when the new feature is used, to spare older tests: a test suite written for the whole spec expects them on every response. Record this as a decision, with what would reverse it (the change's own words making the field conditional).
6. **Find exact comparisons a new field will break.** When the change adds fields to an existing response, first find the tests that compare that object whole and exactly, and have their owners loosen them to "these keys exactly, new keys allowed with their default", before the code lands. A builder that hits such a test stops and reports it; it does not edit another author's tests.
7. **Tests first for the change,** then code, then the full suite. Re-run the checks that the change could break: security, load and the fresh-clone start.
8. **Load, stress and security for the change, planned before its code.** The change gets the same treatment as the original spec, scoped to what it changes. Before a builder starts, add a section for it to `docs/TEST-PLAN.md` (the `load-pass` template's "Change request" section): performance scenarios for the routes it touches or may slow, measured against the same route before the change; correctness-under-load scenarios for the races it introduces (for a permissions change: two writers changing the same membership at once, a right revoked while it is being used, a filtered list read while the filter's inputs change); and security scenarios (an authorization matrix for the new roles including sideways and upward access, object references to the new resources across tenants, mass assignment on the new routes, every way the change could be used to gain access, cost of bad input, isolation of anything it makes per-user). The scripts and the seed extension are written while the change is built, and run as it lands and at the freeze by the same different-model runners (`load-pass` and `security-pass`, "After a change request"). When invoked, the `acceptance-judge` scores the amended spec with the linked runtime reports. Event mode always requires the milestone and integrated freeze runs.
9. **Update the docs in the same change:** README, the trace table, `FACTS.md` and the `DECISIONS.md` entry. For each changed rule the entry says the old behaviour, the new behaviour, what happens to data already stored under the old rule, and what is kept from the old rule.

### A change with several distinct parts

When the change holds several sub-features that could each be landed or left out alone, split it and give each its own owner agent, as `workflows/feature-to-merge.md`, "One owner per sub-feature", says. Record the readings they share once, before any owner starts.

### Reading an ambiguous sentence

- **List the tests a reader could write from it,** then choose the behaviour that passes the most of them. Record the list and the choice in `DECISIONS.md`.
- **When two independently built implementations of the same spec exist** (another team's, a second model's), compare how each read the sentence before deciding. Agreement of independent readers is evidence; a disagreement is a question to settle, not a coin toss.
- **Count the readers.** Each time an independent reader (a second implementation, an outside test audit, the acceptance judge, a per-landing review) reads a recorded sentence differently, add it to the decision's "Readers who disagree" line. When three independent readers agree against a decision, change it, unless the spec's own words settle it the other way; then quote those words in the entry. Each entry says what evidence would reverse it. When a decision changes, its entry keeps a one-line history (what it was, when, what evidence changed it), and before choosing between two readings, look for a form that satisfies both.
- **An independent acceptance run that reads only the spec** (the `acceptance-judge` agent, or a second model family) runs early enough to act on, not only at the freeze. The readings it reports as open are triaged like review findings: verify, then fix, record as a decision with its reason, or skip. Record spec interpretations separately from runtime acceptance evidence.

### A change that cuts across modules

When the change touches every module (a new kind of permission, a new owner of records, a new limit), several builders patching it one by one write the rule several times, differently.

1. **Write down what the new text leaves open** and answer it in `DECISIONS.md` before any brief goes out.
2. **Build one shared seam first:** the one function or module that answers the new question, plus its migration. Land it before any module builder starts.
3. **Give every module builder the seam's names in advance** (its functions, their arguments and results), and the races the change creates that span modules, stated as constraints.
4. **Assign each module’s spec-derived cases to its owner.** When a spec-only test writer helps, use a different model from that module’s builder and give it only the amended spec and recorded decisions. Preserve any operator requirement for independent test authorship.

## DECISIONS.md entry

Newest first. One entry per change request.

```markdown
## 2026-11-29: <short title of the change>

- **Change:** <what changed, in one or two sentences>
- **Why:** <the reason and who asked, as a role ("the product owner"), with a link to the request>
- **Requirements:** R2 changed, R5 added, R4 removed, as a table with the old and new wording side by side, the tests and the code (the change entry in the `docs-pass` skill's `assets/DECISIONS.template.md`)
- **Impact:** <tests, code, data, interfaces, docs touched>
- **Alternatives considered:** <one line each, and why not>
- **Status:** accepted | proposed | superseded by <date and title>
```
