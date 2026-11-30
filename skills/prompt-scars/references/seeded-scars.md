# Seeded scars

Everything below is `[observed]`, not yet proven by you. These were extracted from public open-source multi-agent repos studied in 2026, labelled A, B and C here. They are candidates with a real provenance trail: promote one to `proven-1` the first time it saves you, and delete any that turn out to be cargo cult.

### Tool-call malformation under code generation
**Failure:** an agent asked to emit Python source *into* a tool call kept breaking the call: nesting triple quotes inside a triple-quoted argument, unbalancing brackets, and emitting the literal string `Malformed function call` as its response.
**Rule:**
```
**VERY STRICT OUTPUT RULES**
- DO NOT use triple quotes (""") inside the generated Python code.
- Escape any double quotes properly if needed.
- Wrap the ENTIRE Python code ONLY ONCE using triple quotes when calling the tool.
- After the closing triple quotes of the code, you MUST close the dictionary `})` properly.
- Do not add or remove brackets: verify that parentheses and curly braces balance exactly.
- Do not output raw code to the user. Only call the tool.

**IMPORTANT**
- Never output `Malformed function call`.
- Never wrap code with extra quotes or brackets beyond the format above.
- Your entire response MUST consist ONLY of the tool call.
```
**Provenance:** [observed: repo B `report_generation_agent`, Sep 2025, inherited verbatim by repo C, Oct 2025]
**Status:** unproven
**Note:** the tell that this is a real scar rather than defensive boilerplate is `Never output "Malformed function call"`: a specific observed output string, which means someone watched it happen. Prefer generating code into a *file-write* tool with a single string argument over generating code into a nested-quote argument at all. This block is the mitigation when the architecture cannot change.

### Raw tool output leaking to the user
**Failure:** agents returning unformatted tool or agent payloads (SQL, JSON, whole result sets) straight into the user-facing reply.
**Rule:**
```
- DO NOT return raw tool or agent output in your final reply.
- DO NOT GIVE RAW DATA TO THE USER: present only the relevant part, and only if required.
- DO NOT show SQL to the user.
```
**Provenance:** [observed: repos A, B and C, 2025]
**Status:** unproven
**Note:** matters most on any surface a stranger sees first, such as a demo or a screenshot: a leaked JSON blob reads as unfinished.

### Orchestrator hand-off control
**Failure:** sub-agents either bouncing control onward instead of returning, or continuing to reason and call tools after their job was done.
**Rule:**
```
- ONCE FINALIZED, TRANSFER THE CONTROL TO THE PARENT AGENT.
- DO NOT TRY PASSING TO ANOTHER AGENT.
- DO NOT attempt any further reasoning or tool calls after that.
```
**Provenance:** [observed: the `finalizer_agent` of repos B and C, 2025]
**Status:** unproven

### Step-order enforcement in a multi-agent pipeline
**Failure:** an orchestrator skipping or reordering pipeline stages when the user's phrasing suggested a shortcut.
**Rule:** open the ordered section with a literal `### Strictly follow the Step-by-step flow:` header, then number the calls, then state the precedence rule for ambiguous inputs explicitly, for example *"If the query matches both (symptom + vitals), prefer `vitals_agent` since vitals provide measurable evidence."*
**Provenance:** [observed: 4 occurrences across repos A, B and C, 2025]
**Status:** unproven
**Note:** the ambiguity tie-break is the load-bearing half. A numbered list alone does not stop reordering. A stated precedence rule does.

### Session-scoped context set before any delegation
**Failure:** sub-agents running without the entity context they needed, producing plausible but unanchored answers.
**Rule:**
```
Before calling any agent you must first set the <entity> information by passing the <entity>_id
to the tool set_<entity>_information, and only then proceed with agent orchestration.
```
**Provenance:** [observed: root agents of repos B and C, 2025]
**Status:** unproven
**Note:** a state-setting precondition on the orchestrator is cheaper and more reliable than threading the id through every sub-agent signature.

### Bare `DO NOT HALLUCINATE`
**Provenance:** [observed: 7 occurrences across all three studied repos]
**Status:** suspected cargo cult. Do not seed new projects with this. Recorded because its frequency is itself the finding: it is the most-copied line in the corpus and the least likely to do anything. Grounding is bought with retrieved context, tool results and citation requirements, not with an imperative. Listed so a future reader recognizes it as noise rather than re-adopting it.
