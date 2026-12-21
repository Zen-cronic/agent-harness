# Product-build work packet

The fields a coordinator gives an agent before one build task starts. A project's notes may add fields (scoring criteria, a required host, a deadline).

## Before the task

- The repository or worktree, and the branch the agent may use.
- The spec, the requirement ids in scope, and the one task this run does. The spec and any fix list are named by absolute path in the build-notes folder, never the session scratchpad.
- The deploy target, when the task deploys anything (a preview, never production unless the user said so).
- The paths the agent may change, and the actions it may not take.
- The acceptance tests, or for a presentation change the stated proof (screenshots at named sizes, a lint, a check of the built page).
- The check commands.
- The time and cost cap, and the attempt cap (3 failed attempts on one problem).
- Where the checkpoint is and what goes in it, and the build-notes folder for files that must outlive the turn (PR body drafts, probe scripts a later round reruns).

## What comes back

- Status: `succeeded`, `failed`, `blocked` or `awaiting_approval`.
- Changed files and the commit ids, or a draft PR link.
- Each check: the command, its exit status and where its output is.
- The screens or recordings looked at, and what was seen.
- A preview URL when one was made, and the host it runs on.
- The cost, blockers, risks left, and the proposed next task.

Never return secret values. A missing proof is a failed check, not a reason to report success.
