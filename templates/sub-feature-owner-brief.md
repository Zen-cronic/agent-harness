# Brief: owner of sub-feature <name>

The lead fills in every `<...>` blank and sends this as the first message. Limits go here, not in a later message.

## Scope

- Spec section, word for word:

  > <paste the section>

- Requirement and case IDs: <IDs>. Runnable milestones: <revisions or how the lead pins each one>.
- Independent executor and reserved slot: <agent, model, harness, isolated fixture>. Operator requirements for an additional vendor, model or suite author: <requirements or none>.
- Readings already recorded for it: `DECISIONS.md` <ids>.
- Paths you may change: <paths>. Paths you must not change: <paths>.
- Worktree: <path>, branch `build/<name>`, stack `<compose project name>`, port <port>. Ports that belong to other work: <ports>. Never stop or rebuild a stack you do not own.

## What already works stays working

- New settings default to the existing behaviour.
- No test that is green on the main branch may go red. The landing gate refuses it.

## Order

- Depends on: <sub-features or seams, or "none">. Their names: <functions, routes, fields, or "sent when fixed">.
- Others depend on you for: <seam, or "nothing">. Send its exported names to the lead the moment they are fixed, and land it alone, first, with `land.sh --urgent`.
- Target: <time>. Cut-off: <time>. After the cut-off the sub-feature stays on its branch and is left out.

## Steps

Follow `workflows/feature-to-merge.md`, "One owner per sub-feature", steps 1 to 7. Own the spec-derived tests and trace. A spec-only test writer can assist. Follow the test audit in `spec-to-tests`. At each runnable milestone and on the pinned integrated freeze, call a separate executor for functional, defensive and bounded concurrency checks. Prefer a different harness. If unavailable, record the reason and credit a fresh agent on the available harness only for cases it actually ran. A required second vendor stays pending until it executes. Fix confirmed findings with failing regressions and request independent reruns. Land through the gate and update the docs and decision file.

## Limits

- You may commit on your branch and land with `land.sh`. You may not push other branches, merge by hand or deploy.
- Give verifiers the spec section, revision, entry point, cases, fixture, commands, limits and expected results. Keep your reasoning out of the brief.
- Record a refusal as blocked and stop that path. Continue independent permitted work.
- Keep your work recoverable: commit often, save a patch to <path> before a risky step.

## Report

Append results by case ID and revision with the actual executor, harness, command, expected and observed outcomes and output reference. Keep the original evidence intact. Each report ends with: what landed (commits), what ran with its results, every finding with its ruling (fix, decision, skip), what is open, and exact resume steps for a fresh agent.
