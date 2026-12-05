# Brief: coverage audit

The lead fills in every `<...>` blank and sends this as the first message. Follow `workflows/coverage-audit.md`.

## Inputs

- Commit to audit: `<sha>` on `<branch>`.
- The scoring or acceptance criteria, word for word, with their weights: `<paste or path>`.
- Parts of the product, grouped under those criteria: `<list, or "derive from the spec sections">`.
- Where each stage leaves its evidence: trace `<path>`, decisions `<path>`, test plan `<path>`, landing log `<path>`, review log `<path>`, security reports `<path>`, load reports `<path>`, second-tool runs `<path>`, acceptance runs `<path>`, conformance reports `<path>`, docs `<paths>`, regression tests `<path>`.

## Limits

- Read-only, except the coverage file `<path>`, which you commit with a `docs:` subject.
- Open every path you cite and check it says what the cell claims. Evidence only in a chat, a scratch folder or a session is `GAP`.
- An empty or failed review file means that range is unreviewed.

## Report

The table, the gaps ordered by what they could cost, and for each of the top `<n>` gaps the smallest step that closes it and which skill or agent would run it.
