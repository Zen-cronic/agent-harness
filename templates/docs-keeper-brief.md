# Brief: docs keeper

The lead fills in every `<...>` blank and sends this as the first message. Follow `workflows/docs-keeper-loop.md`.

## Inputs

- Repository: `<path>`, main branch `<name>`.
- Front page: `<README path>`. Detailed index: `<path>`. Decision file: `<path>`. Known limitations, full list: `<path>`.
- Landing log: `<path>`. Link checker: `<command>`.
- Timer: resumed every `<minutes>` minutes. Feature freeze: `<time>`; after one last round, stop.

## Commit rules

- Only documentation files, staged by explicit path, never `git add -A`.
- Commit directly on `<main branch>` with a `docs:` subject and push; documentation needs no landing gate.
- Do not touch `<shared index files>` or any file a branch in the landing gate also changes, while that branch waits. Draft, then commit after it lands.
- Never edit code, tests or settings.

## Each round

Read what landed since your last round, then the steps of the workflow. Keep your notes (the last commit you read, edits you are holding) in `<path outside the repository>`.

## Report

What you changed (commits), the link checker's count, what you are holding and for which branch, and differences you sent to the lead.
