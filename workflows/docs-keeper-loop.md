# Workflow: docs-keeper loop

While a build runs, one long-lived docs agent keeps the documentation true to what has landed. The lead resumes it on a timer. `skills/docs-pass` is the one-off pass this loop repeats in small steps; the final pass at the end belongs to the lead.

## The timer

- Brief the agent once from `templates/docs-keeper-brief.md`. Resume it every 15 to 20 minutes while building. How each tool sets the timer is in `tools/<tool>.md`.
- At the feature freeze the loop gets one last round and then stops: delete the timer.

## Each round

1. **Read what landed** since the last round: the landing log, `git log <last round's commit>..main`, new folders and files.
2. **Keep the front page short.** The README is an index: what it is, how to run it, what is built, where to look, and known limitations in at most six lines with a link to the full list.
3. **Keep the detailed index complete:** every doc, script, report folder and decision file listed where the project keeps its index.
4. **Fix every broken pointer** until the link checker reports zero (`check-doc-links.mjs`, run by `docs-pass`), and every duplicate decision id.
5. **Counts and status from the code and the landing log, never from memory:** numbers of tests, routes, modules, and whether a part is "on main".
6. **Nothing is recorded as fixed without a commit to point to.**
7. **Check the known limitations** against the decision rows and reports, and drop each one that is fixed.
8. **Commit only documentation,** by explicit path, directly on the main branch (documentation needs no landing gate), and push.

## Rules

- **Hold off files a waiting branch changes.** While a feature branch is in the landing gate, do not edit shared index files or any file that branch also changes: the edit costs the branch its slot through a rebase conflict. Draft the edit, and commit it after the branch lands.
- **A rewrite by someone else wins.** When another agent rewrites the front page, the keeper's queued edits are superseded: re-check each against the new text before applying it.
- **No code, tests or settings.** A difference between the docs and the code that the docs cannot settle goes to the lead.
