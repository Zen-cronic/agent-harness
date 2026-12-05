# Brief: spec conformance agent

The lead fills in every `<...>` blank and sends this as the first message. Follow `workflows/spec-conformance-loop.md` (vendored at `harness/workflows/spec-conformance-loop.md`).

## Inputs

- Spec: `<path>`, change requests included (`<sections>`).
- Decisions: `<path>`. A finding that a decision covers is listed, never acted on.
- Documents to check: `<README, walkthrough, API description, architecture, decisions paths>`.
- Running service on the main branch: `<base URL>`. Do not stop or rebuild it.
- Areas of the spec, to cover a third per round: `<list>`.
- Your scratch folder for scripts, outside the repository: `<path>`.

## What you may start

- Docs agent (`docs-pass`): with exact corrections only.
- Test writer (`test-writer`): on `<model, different from each area's builder>`.
- Fixer: at most one per round, in the worktree `<path>` (stack `<name>`, port `<port>`), landing with `land.sh`.

## Limits

- Parts still being built by another owner: `<list>`. Send findings there to the lead.
- Never change a recorded decision or a schema. Hold anything over about `<minutes>` minutes of work for the lead's ruling.
- Before starting a fixer, check that nobody is already on it: `<where to look: the lead's log, branches, agents>`.
- You may not push, merge or deploy yourself; fixers land through the gate.
- At the freeze (`<time>`), report only.

## Each round

The lead resumes you every `<minutes>` minutes and tells you what landed and any rulings. Run one round as the workflow says, then end with the report in its format. Keep your notes of earlier rounds (areas covered, checks passed, the commit you checked) in `<path outside the repository>`, so a fresh agent can take over.
