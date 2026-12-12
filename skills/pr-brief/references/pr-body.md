# PR description conventions

## New PR

When the current branch has no open PR, the skill opens one (SKILL.md section 2): check the branch is not the default branch and has commits ahead of `origin/<default>`, push it with a normal push if needed, fill the template into BODY.md, then run `gh pr create --base <default> --head <branch> --title "<title>" --body-file BODY.md`. Never force push. Opening the PR does not authorize labels, reviewers or comments.

Fill every section of the repo's template (`github.pr_template` in settings). The project notes (`notes.pr-brief`) may say what a section must contain for that repo. When the repo has no template, use:

- **Intent:** one paragraph. Say what it is not (for example "standalone experiment, not a product feature").
- **Scope** bullets and **Non-goals**.
- **Proof:** commands and exact results (`npm test: 412 tests passed on <sha>`). State what was not run and why (for example a missing signing certificate).
- **Risk:** the proof tier, and privacy, tracking, egress, storage, migration, deletion, permission, signing and deployment impact. A docs or tooling PR says product behavior did not change.
- **Screenshots** (every PR, new or updated, see "Screenshots" below).
- Disclose AI assistance and end with the session's attribution lines.

## Screenshots

Every PR that changes something a person sees shows it. A reviewer should not need to build the branch to see the change.

- **What counts as visible:** a settings row, switch, label, notice, sheet, panel, onboarding step, consent prompt, or menu bar state, including a changed default (a switch that is now on). Show the before only when the change is subtle.
- **How:** use the project's own preview or fixture mode when it has one (the project notes say how). Take **light and dark** shots of each state, and the refusal or off state too. Crop to the app window.
- **Only preview or fixture data.** Never screenshot real user data, a live install with someone's data, or a window showing someone's typing, mail or chats.
- **Where:** commit them to `.github/pr-assets/<topic>/<state>-<light|dark>.png` on the PR branch, then link them at the commit SHA so the image stays true to that head: `![Setting on, light](https://github.com/<owner>/<repo>/blob/<sha>/.github/pr-assets/<topic>/<file>.png?raw=true)`. Put them under a `### Screenshots` heading in Proof, each with a one-line caption of the state shown.
- **Agent-visible output** (CLI, MCP, JSON) gets a short fenced sample produced from a fixture, not a screenshot of a terminal, and never output from a real database.
- **Nothing visible:** say so in Proof ("No user-visible UI change, the store layer only") and leave the template's screenshot box unchecked with that reason.
- **On update:** when a later push changes the UI, retake the shots, commit them, and move the links to the new SHA. Label older images "earlier head `<sha>`" if you keep them.
- Tell the user when you could not take them (no screen recording permission, no machine that runs the app) and what stays unproven.

## Update an existing PR

The author, another agent or another session may own the text. Change only what is stale.

- Add a dated section at the top of the update history (`## Nov 26 main integration and CI (bda4fffb)`) instead of rewriting older ones.
- Relabel claims that no longer hold for the head: "current head" becomes "earlier head `<sha>`". Never move an LGTM or CI result to a head it did not cover.
- Update the checklist lines and the test-count line in Proof.
- Keep links to runs and jobs. Name failing tests, and say whether the PR touches them.

## Facts every update must check

Run `python3 -I <skill>/scripts/pr_facts.py <PR> --since <last-known-head>` and use only what it reports for:

- head SHA and commits since the last update
- the review bot verdict whose marker has `head=<current head>`
- CI runs on that head, per workflow, job and failing step. Settings say how each workflow starts (`github.ci_workflows[].start`: `push`, `label` or `manual`) and its role. A push-started workflow often has a concurrency rule that cancels the run of an older head, so a run on an earlier head often ends as cancelled: report only the run on the current head. Start a manual workflow only when the user asks, and never suggest a label that starts nothing
- mergeability and how far the base is ahead
- changed areas, to say whether a failure is in this PR's files.

## Editing safely

```
python3 -I <skill>/scripts/pr_body.py fetch <PR> --out BASE.md
# write EDITS.json: [{"old": "exact text", "new": "replacement"}, ...]
python3 -I <skill>/scripts/pr_body.py apply <PR> --base BASE.md --edits EDITS.json --out AFTER.md
python3 -I <skill>/scripts/pr_body.py apply <PR> --base BASE.md --edits EDITS.json --out AFTER.md --write
```

The first `apply` is a dry run that prints the diff. If an `old` string occurs twice (this happened with a repeated sentence), the script stops. Lengthen it or set `"count"`.
