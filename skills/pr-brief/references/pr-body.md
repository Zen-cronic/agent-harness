# PR description conventions

## New PR

Check the branch is not the default branch and has commits ahead of `origin/<default>`, push it with a normal push if needed, fill the template into BODY.md, then `gh pr create`. Never force push. Opening the PR does not authorize labels, reviewers or comments.

Fill every section of the repo's template (`github.pr_template` in settings). When the repo has no template, use:

- **Intent:** one paragraph. Say what it is not.
- **Scope** bullets and **Non-goals**.
- **Proof:** commands and exact results (`npm test: 412 tests passed on <sha>`). State what was not run and why.
- **Risk:** what could break, and any privacy, storage, migration, permission or deployment impact. A docs or tooling PR says product behavior did not change.
- Disclose AI assistance and end with the session's attribution lines.

## Update an existing PR

The author or another session may own the text. Change only what is stale.

- Add a dated section at the top of the update history (`## Nov 26 update (bda4fffb)`) instead of rewriting older ones.
- Relabel claims that no longer hold: "current head" becomes "earlier head `<sha>`". Never move a bot verdict or CI result to a head it did not cover.
- Update checklist lines and the test-count line in Proof.
- Keep links to runs and jobs. Name failing tests and whether the PR touches them.

## Facts every update must check

Run `python3 -I <skill>/scripts/pr_facts.py <PR> --since <last-known-head>` and use only what it reports for:

- head SHA and commits since the last update;
- the review bot verdict whose marker has `head=<current head>`;
- CI runs on that head, per workflow, job and failing step. Settings say how each workflow starts (`github.ci_workflows[].start`: `push`, `label` or `manual`). A push-started workflow often cancels the run of an older head, so report only the run on the current head. Start a manual workflow only when the user asks;
- mergeability and how far the base is ahead;
- changed areas, to say whether a failure is in this PR's files.

## Editing safely

```
python3 -I <skill>/scripts/pr_body.py fetch <PR> --out BASE.md
# write EDITS.json: [{"old": "exact text", "new": "replacement"}, ...]
python3 -I <skill>/scripts/pr_body.py apply <PR> --base BASE.md --edits EDITS.json --out AFTER.md
python3 -I <skill>/scripts/pr_body.py apply <PR> --base BASE.md --edits EDITS.json --out AFTER.md --write
```

The first `apply` is a dry run that prints the diff. If an `old` string occurs twice, the script stops; lengthen it or set `"count"`.
