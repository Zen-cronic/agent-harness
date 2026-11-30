---
name: prompt-scars
description: Keep a library of prompt scars (prompt rules that exist because a model failed in production once) with the failure, the exact rule text, provenance and status. Add a scar in the same sitting a prompt change fixes a model failure, but first try a stronger fix (a test, a validator or schema in code, a lint or hook rule). A scar is the note at the bottom of that ladder. Refresh the library against the current code and models to prune stale scars. Read it before writing a new agent's system prompt. Use when a model or agent misbehaves and a prompt change fixes it, when starting a new agent or LLM feature, when reviewing a system prompt, when the library feels stale after a model upgrade, or when the user asks what prompt rules to reuse.
---

# Prompt scars

A scar is a prompt rule that exists because a model failed in production once and someone paid for it. The library keeps scars so the next project inherits them instead of re-earning them. Prompt text outlives stacks: a library of hardened blocks survives a move from one framework or language to another, where code does not.

The library is `PROMPT_SCARS.md` in the project, or a shared one the user names. `references/seeded-scars.md` holds starter candidates observed in public repos.

## Pick the strongest fix first

A prompt rule only asks the model to behave. Before writing a scar, go down this list and stop at the first fix that works:

1. **A test** that reproduces the failure and fails without the fix (an eval fixture for model output, or a unit test around the code that handles it).
2. **Code that enforces it:** a schema, a validator, a parser that rejects bad output, a retry with a check, or a lint or hook rule.
3. **A hard rule** in the project's always-loaded instructions, when the failure can happen on most tasks. This costs context on every turn, so it needs the human's approval.
4. **A scar** in this library: the prompt text that mitigates what the rungs above cannot catch.

Often the answer is two rungs: a guard in code plus a scar that makes the guard fire less often. Keep the guard whatever happens to the prompt. Write no scar when the code or its tests already make the failure impossible.

## Protocol (must hold every time)

1. **Add the scar in the same sitting** a prompt change fixes a model failure. Not later. The failure is still legible now.
2. **Write the failure, not just the rule.** A rule without its failure mode gets deleted by a reader who thinks it is noise.
3. **At the start of every new agent or LLM feature,** read the library and paste the relevant blocks into the system prompt before writing the first tool.
4. **Scars are not free.** Every line costs context and can over-constrain. Prune anything that has not earned its place in two projects, and mark scars a model upgrade made obsolete. The refresh pass below is how.
5. **Cite provenance:** `[project, YYYY-MM]` for your own. `[observed: <source>]` for anything lifted from someone else's public work and not yet tested by you.
6. **Name the stronger fix.** Every scar says which test or guard backs it, or why none could.

## Format

```
### <short name>
**Failure:** <what the model actually did>
**Rule:** <the exact text to paste into the system prompt>
**Provenance:** [project, YYYY-MM] or [observed: source]
**Status:** unproven | proven-1 | proven-2+ | failed-N | obsolete-since <model>
**Backed by:** <test or code guard, or "none: why">
**Last checked:** YYYY-MM-DD against <model>
**Note:** <optional: why it works, what it does not fix>
```

Status meanings: `unproven` (not yet seen to work), `proven-1` (one bounded re-run fixed it), `proven-2+` (held in two or more projects), `failed-N` (wording tried N times and did not fix it, so fix it in code and do not seed it), `obsolete-since <model>` (a newer model no longer needs it).

## Anti-patterns

- **A general prompt-tips list.** If it did not come from a failure you or a documented source actually hit, it does not go here.
- **A dumping ground for whole system prompts.** Store the block that fixes a failure, not a project's whole instructions.
- **Immortal.** Model upgrades retire scars. Mark them `obsolete-since <model>` rather than keeping them silently: a stale constraint can degrade a newer model's output.
- **Imperatives without grounding.** "Do not hallucinate" does nothing on its own. Grounding comes from retrieved context, tool results and citation requirements.
- **A scar where a test would do.** If the failure can be caught in code, catch it there.

## Adding a scar

1. Reproduce the failure with the smallest input and save it as a fixture.
2. Try the stronger fixes above. Add the test or guard if one works.
3. Change the prompt. Re-run the fixture a bounded number of times and record the result.
4. Write the entry in the format above, with the fixture path in the Note and the test or guard in **Backed by**.
5. If the same failure appears in a second project and the rule holds, raise the status.

## Refresh

Run a refresh after a model upgrade, when the library has grown past what you would paste into a prompt, or when the user asks. For each scar:

1. **Check that its context still exists.** Search the code for the tool, agent or output shape it names. If they are gone, delete the scar unless another project still uses it.
2. **Check whether code now covers it.** If a test or guard catches the failure on its own, the scar is optional: keep it only if removing it makes the guard fire often.
3. **Re-run its fixture on the current model** when one exists. Still needed: update **Last checked**. Not needed: mark `obsolete-since <model>`. Wording failed: mark `failed-N` and move the fix into code.
4. **Prune.** Delete scars that are `obsolete-since` for more than one model generation, and `unproven` scars that never earned a place in two projects.
5. **Report** what you kept, updated and removed, in a few lines.
