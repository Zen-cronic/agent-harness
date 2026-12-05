# Workflow: coverage audit

A read-only agent maps every part of the product to every harness stage and marks each cell with the evidence that the stage ran on that part, or the word GAP. It answers "what has nothing behind it?" before a reader or a grader does. Run it once the main modules have landed, again after a change request lands, and once before the freeze.

## The table

Rows are the parts of the product, grouped under the project's own scoring or acceptance criteria (one group per criterion, in the order the criteria give them weight). Columns are the stages:

| Stage | Evidence that counts |
|---|---|
| Spec to tests | test files that name the part's requirements (`docs/TRACE.md` rows) |
| Decisions | the decision rows for the part's ambiguous sentences |
| Test plan | the part's rows in `docs/TEST-PLAN.md` |
| Gate and review | the landing in the landing log, and its review in the review log with a verdict for each serious finding |
| Second review | a review by the other model family, where the part needs one (`review-after-change.md`) |
| Security pass | a committed report naming the part's scenarios and results |
| Load pass | a committed report naming the part's scenarios and results |
| Second tool | the committed scripts and report of the second tool's run |
| Acceptance | the acceptance judge's run on the spec section, committed |
| Conformance | a conformance round that covered the part |
| Docs | the README, API description and architecture lines for the part, kept current by the docs-keeper loop (`docs-keeper-loop.md`) |
| Regression tests | a test for each confirmed finding on the part |

Each cell is a verified path (a file, a commit, a log row; the agent opens it and checks it says what the cell claims), or `GAP`. A cell whose evidence exists only in a chat, a scratch folder or a session is `GAP`: evidence that lives only in a session does not exist. An empty or failed review file means the range is unreviewed.

## The output

1. The table, committed (for example `docs/COVERAGE.md`), with the commit it was built from.
2. The gaps, ordered by what they could cost: the weight of the criterion, then the severity of what could hide there (permissions, money and stored data first).
3. For each of the top gaps, the smallest step that closes it and who runs it (the stage's own skill or agent).

The agent changes nothing but the coverage file. The lead decides which gaps to close.

Brief template: `templates/coverage-audit-brief.md`.
