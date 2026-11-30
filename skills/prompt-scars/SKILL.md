---
name: prompt-scars
description: Keep a library of prompt scars - prompt rules that exist because a model failed in production once - with the failure, the exact rule text, provenance and status. Add a scar in the same sitting a prompt change fixes a model failure, and read the library before writing a new agent's system prompt. Use when a model or agent misbehaves and a prompt change fixes it, when starting a new agent or LLM feature, when reviewing a system prompt, or when the user asks what prompt rules to reuse.
---

# Prompt scars

A scar is a prompt rule that exists because a model failed in production once and someone paid for it. The library keeps scars so the next project inherits them instead of re-earning them. Prompt text outlives stacks: a library of hardened blocks survives a move from one framework or language to another, where code does not.

The library is `PROMPT_SCARS.md` in the project, or a shared one the user names. `references/seeded-scars.md` holds starter candidates observed in public repos.

## Protocol (must hold every time)

1. **Add the scar in the same sitting** a prompt change fixes a model failure. Not later. The failure is still legible now.
2. **Write the failure, not just the rule.** A rule without its failure mode gets deleted by a reader who thinks it is noise.
3. **At the start of every new agent or LLM feature,** read the library and paste the relevant blocks into the system prompt before writing the first tool.
4. **Scars are not free.** Every line costs context and can over-constrain. Prune anything that has not earned its place in two projects, and mark scars a model upgrade made obsolete.
5. **Cite provenance:** `[project, YYYY-MM]` for your own; `[observed: <source>]` for anything lifted from someone else's public work and not yet tested by you.
6. **Prefer a code fix when one exists.** A scar mitigates; a schema, validator or guard in code enforces. When a scar is paired with a code guard, keep the guard regardless of the prompt.

## Format

```
### <short name>
**Failure:** <what the model actually did>
**Rule:** <the exact text to paste into the system prompt>
**Provenance:** [project, YYYY-MM] or [observed: source]
**Status:** unproven | proven-1 | proven-2+ | failed-N | obsolete-since <model>
**Note:** <optional: why it works, what it does not fix, the code guard that backs it>
```

Status meanings: `unproven` (not yet seen to work), `proven-1` (one bounded re-run fixed it), `proven-2+` (held in two or more projects), `failed-N` (wording tried N times and did not fix it; do not seed it, fix it in code), `obsolete-since <model>` (a newer model no longer needs it).

## Anti-patterns

- **A general prompt-tips list.** If it did not come from a failure you or a documented source actually hit, it does not go here.
- **A dumping ground for whole system prompts.** Store the block that fixes a failure, not a project's whole instructions.
- **Immortal.** Model upgrades retire scars. Mark them `obsolete-since <model>` rather than keeping them silently: a stale constraint can degrade a newer model's output.
- **Imperatives without grounding.** "Do not hallucinate" does nothing on its own. Grounding comes from retrieved context, tool results and citation requirements.

## Adding a scar

1. Reproduce the failure with the smallest input and save it as a fixture.
2. Change the prompt (and the code guard, if any). Re-run the fixture a bounded number of times and record the result.
3. Write the entry in the format above, with the fixture path in the Note.
4. If the same failure appears in a second project and the rule holds, raise the status.
