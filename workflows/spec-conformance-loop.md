# Workflow: spec conformance loop

While a build is under way, one agent checks the implementation and the documents against the spec on a timer, and acts on what it finds by starting specialised agents. It catches what no test pins: a sentence nobody wrote a test for, two rules that interact, a README command that no longer works, an API description that drifted.

## The timer

- One conformance agent, briefed once from `templates/conformance-agent-brief.md`, is resumed every 20 to 30 minutes while the build runs. How each tool schedules a recurring tick is in `tools/<tool>.md`.
- **The lead's tick:** if the agent is idle, resume it; tell it what landed since its last round and any ruling the lead made on its earlier findings; relay its report into the lead's log. If it is still running, leave it.
- **At the freeze** the agent runs one last round that reports only, and the timer is deleted, so no commit trails after the final one.

## Each round

1. **Pick areas.** Split the spec into areas once (by section or module). Each round covers about a third of them, so everything on the main branch is covered every three rounds, plus whatever changed since the last round (`git log <last round's commit>..main`).
2. **Compare three things** for each area: the spec text, change requests included; the running service on the main branch; the documents (README, walkthrough, API description, architecture, decisions).
3. **Check mechanically** what can be checked mechanically: every route, field and status code in the API description against the spec and against the running service; every command in the README run as written.
4. **Walk behaviour sentences** with its own small scripts, kept outside the repository. Spend the time on sentences no test pins, on combinations of two rules (a limit and a refund, a role and a filter), and on recent changes. Do not repeat a check an earlier round passed unless its code changed.

## Sorting findings

| Kind | Meaning | Who acts |
|---|---|---|
| Real difference | The spec is clear and no recorded decision covers the behaviour | test writer, then one fixer |
| Decision | A recorded decision covers it. List it, and say whether the spec's words leave room for it | nobody: the loop never changes a decision; the lead may |
| Documentation only | The service matches the spec; a document does not | a docs agent |
| Test gap | The service matches the spec; no test pins the sentence | a test writer |

## Acting

- **Documentation only:** start a docs agent (`docs-pass`) with the exact corrections: file, line, the wrong text and the right text.
- **Test gap:** start a test writer (`test-writer`, `spec-to-tests`) on a different model from the area's builder, with the sentence and the area.
- **Real difference:** reproduce it twice from a clean start. A test writer writes a test that fails first. Then one fixer agent, in a reusable worktree with its own stack (`scripts/new-worktree.sh`), gets the finding, the spec sentence and the constraint the fix must meet, never a design, and lands through the gate (`land.sh`). At most one fixer and one landing per round. The per-landing review (`review-after-change.md`) still runs.

**Limits.**

- Never touch a part another owner is still building: send the finding to the lead.
- Never change a recorded decision or a schema.
- Hold anything that would take more than a small time budget (about 15 minutes) for the lead's ruling.
- Before starting a fixer, check that nobody is already on the same thing (the lead's log, open branches, running agents).
- At the freeze, report only.

## The report, each round

```text
round: <n>  main at: <commit>  areas: <list>  changed since last round: <commits>
checked: <mechanical checks run, with results>
findings:
  - kind: real difference | decision | documentation only | test gap
    sentence: <spec text, word for word>
    observed: <request and response, or the document line>
    action: <agent started, with its brief in one line> | sent to the lead | held for a ruling
started: <agents started this round>
landed: <commits from agents of earlier rounds>
next round: <areas>
```
