# Brief: owner of sub-feature <name>

The lead fills in every `<...>` blank and sends this as the first message. Limits go here, not in a later message.

## Scope

- Spec section, word for word:

  > <paste the section>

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

Follow `workflows/feature-to-merge.md`, "One owner per sub-feature", steps 1 to 7. In short: read; write your scenarios into `docs/TEST-PLAN.md`; build against black-box tests by a different model; start your verifiers against your own stack (security and load by <model>, the second tool <command>); reproduce each finding, fix it with a test that fails first; land through the gate; update the docs and the decision file.

## Limits

- You may commit on your branch and land with `land.sh`. You may not push other branches, merge by hand or deploy.
- Verifiers get only the spec section, the base URL and their scenarios, never your reasoning.
- If the second tool declines part of a brief, do not rephrase it; report what it declined.
- Keep your work recoverable: commit often, save a patch to <path> before a risky step.

## Report

Each report ends with: what landed (commits), what ran with its results, every finding with its ruling (fix, decision, skip), what is open, and exact resume steps for a fresh agent.
