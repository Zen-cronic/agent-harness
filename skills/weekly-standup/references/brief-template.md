# Brief template

Keep the brief to about 500 words outside the feature briefs under "Worked on". Keep each
feature brief concise enough to rehearse from one page, usually 150 to 250 words, with
technical depth behind links. Use these sections in this order. Leave a top-level section
out only when it would be empty, and say so in "Sources and gaps". Missing evidence within
a feature brief stays visible as unknown, not verified, or not applicable with a reason.

```markdown
# <Project> weekly standup, <YYYY>-W<ww>
<Window start> to <window end> · <Name>

<Notice lines for missing or unauthorized sources, if any>

## Worked on

- **<Feature or experiment>: <intended result or observed outcome>** (PR #N and state, or no PR). Write-up: [<page title>](<url>), or no write-up.
  - **Before building:** <user/problem; intended result and who or what consumes it; scope/non-goals; agreed and unresolved decisions, with owner if known>.
  - **Before presenting:**
    - **Approach and behavior:** <entry point, what happens next, relevant automation/limits, and what was built or measured>.
    - **Data and access:** <what is read, where it travels, what is stored, who can use it, and relevant retention/delete behavior; or why not applicable>.
    - **Results and example:** <one evidenced success and what it demonstrates; sample/conditions for measurements; or no successful example verified>.
    - **Limit and decision needed:** <one important limitation and the specific decision/help needed, with owner if known; or no decision needed and why>.
    - **Engineering answers:** <window and caps; cadence and trigger; duplicates; retries; third-party limits and cost; which values are configurable. Each with a source, or "not decided" (owner)>. Not applicable when nothing is fetched, synced, stored or sent.
  - **Before releasing:** Code: <state>; tests: <result and head/build>; backend: <deployment state>; enablement: <state>; released app/artifact: <version/state>; end-to-end: <result/environment>. Next gate: <owner/action; rollout/containment when relevant>.
  - **After release:** <observed user outcome and evidence, or unreleased/not measured; next validation; recurring problem and proposed reusable test/workflow when relevant>.
- **<Routine housekeeping with no product change>:** one line with the outcome. (source)

## Succeeded

- What shipped, merged, passed review, or was confirmed working. (source)

## Failed or stuck

- What broke, was reverted, is blocked, or is waiting on someone. Say on what. (source)

## Key takeaways

- 2 to 4 findings a teammate would want to know, as facts with numbers where they exist.

## Personal learnings

- 2 to 4 first-person bullets from corrections, retries and surprises in the transcripts
  ("I assumed X; it was Y, so next time I will Z").

## Next steps and recommendations

- Concrete next actions, owner first when it is not the user. Carry forward unresolved
  commitments; distinguish confirmed "not started" from "not reverified".

## Collaboration

- **Done:** who the user worked with and on what (reviews, pairing, handoffs).
- **Needed:** who the user needs something from, what, and by when if known.

## Sources and gaps

- One line per source: what was read (counts), and what was missing or empty.
- Previous documents: dates and paths/links of briefs or assessments used, or none found.
```

## Worked on: product preparation for every stream

- One feature brief per meaningful stream, usually 3 to 7 streams when supported by the
  evidence, with the most important outcome/decision first. Do not invent or pad streams.
- Every feature, experiment, benchmark, evaluation or substantive fix uses all four stages,
  including planned, blocked and unreleased work with no PR or measured results. Only
  routine housekeeping with no product impact can stay one line. Related PRs for one
  outcome may share a brief, but preserve distinct dependencies and release states.
- **Before building** is the product contract, not a claim that approval happened. Name
  the consumer: storing data, displaying it, letting an agent query it, and using it for a
  qualification decision are distinct capabilities. Present unapproved choices as open.
- **Before presenting** is a rehearsal-ready explanation, not just an implementation list.
  Include Approach and Results, but explain the user journey and data/access boundary too.
  Label an example as observed, synthetic or proposed. If no successful example is
  supported, say so and propose one; do not manufacture success to satisfy the format.
- **Before releasing** always separates the six milestones in the template. Tie tests and
  reviews to their checked head/build; do not carry an older LGTM forward as current proof.
  A backend deployment does not prove enablement, an app release or end-to-end success.
  Use not applicable with a reason for stages an experiment or project does not need.
- **After release** compares the intended result with observed user value. Before release,
  state the next validation instead. Label tests/workflow improvements as implemented or
  proposed based on evidence. Do not invent an owner, deadline, rehearsal or user outcome.
- Take numbers from the write-up or the PR description, never from memory. Keep their
  conditions: fictional or synthetic data, held-out or development set, local run or CI.
  Add what the write-up says they do not prove.
- Link the write-up by its page title: a Notion page first, else a Claude artifact, else a
  Codex or ChatGPT link. The digest lists these as `write-up:` under each PR. Slack briefs
  often add one after "notion page:".
- With no write-up, cite the PR, take Approach and Results from its description, and say
  "no write-up".
- Do not repeat full feature briefs in later sections. Succeeded, Failed or stuck, Next
  steps and Collaboration summarize cross-cutting outcomes, blockers and decisions.

## Citations

Use previous documents for continuity, not as a substitute for current status evidence.
In the existing sections, make changes since the last brief clear. Do not repeat old results
as this week's achievements; label necessary historical comparisons with their dates.

End each bullet with its source in parentheses, shortest form that lets a reader find it:
`(PR #142)`, `(Codex, Oct 16)`, `(Claude session, Oct 14)`, `(sync, Oct 13)`,
`(#team, Oct 15)`, `(Notion: eval notes, part 4)`, `(commit 1a2b3c4)`. A stream that names its
write-up as a link in its headline needs no repeated citation for facts that page supports.
Cite a different or newer source next to any claim it supplies, especially release status,
changed decisions, current-head checks and user outcomes. The headline link does not
substitute for that evidence.

## Fictional example stream

This illustrates the format only. Its scenario and results are not facts to reuse in a
real standup.

```markdown
- **Receipt experiment: inspect normalized purchase facts** (local prototype, no PR). Write-up: no write-up; fictional fixture report.
  - **Before building:** Users miss purchases made on another device. This prototype tests a local receipt list, not agent search or survey qualification. The first user-facing consumer remains undecided.
  - **Before presenting:**
    - **Approach and behavior:** A developer runs a rule extractor on fictional receipts and inspects the resulting local records. No background mailbox sync.
    - **Data and access:** Fixtures only, read and stored locally; no live mailbox or remote transfer. Production access and retention rules are undecided.
    - **Results and example:** A fictional payment notice yields the expected payment record. This demonstrates one extraction case, not real-mail accuracy or ownership.
    - **Limit and decision needed:** Missing cancellation notices leave current purchase status unknown. Decide whether a local list is the first useful deliverable; decision owner not yet identified.
  - **Before releasing:** Code: prototype, unmerged; tests: fixture example only, full suite not verified; backend: not applicable, local-only; enablement: not applicable, no app integration; released app/artifact: none; end-to-end: fixture-only. Next gate: agree on the consumer and pilot acceptance criteria.
  - **After release:** Unreleased; no observed user benefit yet. Next validation is an approved user task comparing the proposed list with the current workflow. Proposed regression: incomplete status evidence must remain unknown.
```

## Writing rules

- Lead each bullet with the outcome, then the detail. One idea per bullet, one or two
  sentences.
- Plain words. No em or en dashes. No arrows. No filler such as "worked hard on".
- Numbers only when they change what a reader does.
- Expand an uncommon acronym the first time.
- No names the team does not use: refer to work by PR, feature or document name.
