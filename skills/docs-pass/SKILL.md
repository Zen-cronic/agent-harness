---
name: docs-pass
description: Bring a project's docs up to date with the code: README (setup that works from a fresh clone), ARCHITECTURE with Mermaid diagrams, DECISIONS (why things are the way they are) and FACTS (every claim backed by a named, passing test). Use at the checks step of feature-to-merge, before a release or handover, when the user asks to write or refresh docs, or when a change makes README claims, diagrams or numbers stale.
---

# Docs pass

Docs that a new person can follow, and claims a reader can check. While a build runs, `workflows/docs-keeper-loop.md` repeats this pass in small steps on a timer. `<skill>` is this skill's folder. Templates are in `<skill>/assets/`. They show the sections a good doc has. Write the project's own docs from them, about its real code, rather than copying a template and filling blanks.

## Rules that always hold

<!-- hard-rules:start -->
- **Every factual claim about behavior or numbers lives in `FACTS.md` and names the test that proves it.** The README links to `FACTS.md` instead of repeating numbers. `python3 -I <skill>/scripts/check_facts.py FACTS.md` must pass: each row names a test file that exists and a test name found in it.
- **A claim with no test is removed or rewritten** as an aim ("designed to"), or a test is added through `spec-to-tests`.
- **Setup steps are run, not imagined.** Follow the README's quick start from a fresh clone (`compose-check` does this for Docker projects) and fix what fails.
- **Diagrams match the code.** Every box in a diagram is a real service, module or store you can point to. Delete boxes with no job.
- **No secrets, internal hostnames, personal data or private links** in docs. Use placeholders. Before a repo goes public, read the copied spec and every imported document for third parties' personal data (a person's own email address or phone number in a brief) and replace it with a neutral phrase such as "the spec's author"; a pattern scan does not find every name.
- Plain words, short sentences, no decorative arrow glyphs in prose (Mermaid arrows inside diagrams are fine).
- **Keep checkpoint and final evidence separate.** Score an addendum from the results on each measured revision.
<!-- hard-rules:end -->

## Steps

1. **Inventory.** Read the README, any `docs/`, the package manifests, entry points, env var usage (`.env.example`), the compose file, CI workflows and the test layout. List what is stale, missing or wrong.
2. **README** (template `assets/README.template.md`): one sentence on what it is and who it is for. Quick start (prerequisites with versions, install, configure env, run, test) that works from a fresh clone. Configuration table of env vars (name, required, default, meaning, never the value), common tasks, project layout, links to ARCHITECTURE, DECISIONS and FACTS, license.
3. **ARCHITECTURE** (template `assets/ARCHITECTURE.template.md`): a context diagram (users, the system, external services), a container or module diagram (processes, stores, queues), and one sequence diagram for the main flow, all in Mermaid. Then one sentence per box: its job, where its code lives, what it stores. Note trust boundaries and where data leaves the system.
4. **DECISIONS** (template `assets/DECISIONS.template.md`): one entry per significant choice (framework, database, auth approach, a trade-off), newest first. A requirement change gets the template's change entry, with the old and new wording side by side in a table. Never rewrite an old entry. Supersede it.
5. **SECURITY**, when security is scored or the repo is handed to others (template `assets/SECURITY.template.md`): the tools run with their versions and results, the checks tools cannot do with the test behind each, and the findings with their status. Results come from `security-pass`.
6. **Pointers.** Run `node harness/scripts/check-doc-links.mjs` (`scripts/check-doc-links.mjs` in the harness repo): every path, heading link, decision or scenario id, script and commit id the docs name must exist. Put real false alarms in `.doc-links-allow`, one per line.
7. **FACTS** (template `assets/FACTS.template.md`): each claim, the test that proves it, and the date it was last verified. Run the named tests, update the dates, and run `check_facts.py`.
8. **Verify.** Render the Mermaid diagrams (GitHub renders them, locally `npx -y @mermaid-js/mermaid-cli -i ARCHITECTURE.md -o /tmp/arch.svg` or an editor preview) and fix syntax errors. Click every relative link.

## Score addendum evidence

Updated 2026-12-05. Keep the original spec, build revision and results as the historical baseline. Report the amended build checkpoint and final revision separately. Name the two responsible runtime executors in the test plan before the build checkpoint. For each phase, record the executor and harness, its own run identifier and clean fixture, plus the suite author and sealed revision. Separate executors can independently run the same sealed suite. If the plan also calls for independently authored suites, verify their authors and revisions separately.

For each affected existing operation and each new operation, record the phase, build and driver revisions, fixture, command, expected result, observation and status. For normal and scaled valid workloads, retain the rate, duration, latency and independent read-back total. For a role change, distinguish the synthetic user's access after role removal, an active user's access and tenant isolation. A setup error leaves the dependent measurement unmeasured.

Report static analysis separately from observations of runtime behavior. Preserve a failing result alongside its rerun and the independent review of the fix. If a planned final execution is missing, identify its executor and mark the hand-in incomplete, even when both passed at the checkpoint.

## Report

What changed in each file, claims removed or moved into FACTS, tests added or still needed, setup steps that failed and how they were fixed, and the `check_facts.py` result.
