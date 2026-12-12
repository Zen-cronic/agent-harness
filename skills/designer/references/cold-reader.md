# Cold-reader copy check

Check whether a first-time user can understand the requested surface without a walkthrough. This covers headings, FAQ questions and answers, navigation, buttons, settings, status messages, errors, empty states and metric labels, not only the hero.

## Vocabulary table first

For any pass wider than one screen, decide the vocabulary table before editing: old term, new term, an example in context, and what stays unchanged (data keys, paths, a locked tagline). Put it at the top of the ledger. It binds every surface: UI, model prompts, README, captions and docs. Parallel agents read their words from that table, not from each other's drafts.

## Scope and wording

- Review the changed surface and the text needed to use it. A small FAQ change does not authorize a whole-site rewrite.
- Prefer everyday words and concrete verbs. Name what the person does, what happens, and any consequence they need to decide. A short button need not carry all three. The label and the text next to it must make the action clear together.
- FAQs use questions a user would ask, answered directly. Explain the behavior before its implementation: "How are my habits counted?" is clearer than "Counts come from code, not a model."
- Replace unexplained internal labels and metaphors with the plain meaning ("gate" becomes "the check before saving"). Choose wording that fits this product. These are examples, not a ban.
- Give a short verdict or status word its reason next to it ("Skip, because the price went up").
- Keep necessary domain terms, official setting names and approved brand names, with a short explanation where the audience needs one. Change display text, not API keys, stored values or selectors.
- A recorder or test that finds elements by text breaks when a label changes. List every changed label for the test owners, and prefer `data-testid` hooks over text selectors.
- Preserve truth while simplifying. Keep defaults, exceptions and real limits where the reader needs them. Never turn "one measured answer" into "proof you improved", or describe an untested feature as available.

## Run the check

1. Inspect the final rendered text in the relevant states, including expanded FAQ answers and error copy. Mark states you did not see as unreviewed.
2. Without the brief, paraphrase what a new reader would understand: what is this for, what can I do here, what happens next, what limit applies. Flag any answer that needs private context.
3. Record the confusing phrase, why it is unclear, the replacement and a short first-time-reader paraphrase. Also record any intentional term, its visible explanation and who approved it. A regex finds candidates. It does not prove the copy is understandable.
4. Recheck the revised text in the current render. Accept it when the questions can be answered from the visible surface and no material ambiguity remains. Otherwise return the phrase and the missing explanation. Do not compensate with extra features.

For a product video, run the check per channel as well: muted (on-screen text and picture only), audio only (the transcript only) and both, and note when the purpose first becomes clear in each. When the two single-channel readings land within a few seconds of each other, the captions were written from the script. A wide gap means they were not.

| Surface/state | Exact phrase, then revision | First-time-reader paraphrase | Result / remaining ambiguity |
|---|---|---|---|
| FAQ, answer expanded | ... | ... | ... |

Record the build and the review mode: **self-review** or **independent agent review**. A self-review can guide a routine edit but is not an independent test. Neither is a user study.

## Independent test, when requested

Give a separate agent only the final visible text or screenshots and a neutral task. No code, brief, intended meaning, history or conversation. Keep it separate from the visual critic.

> You are seeing this product surface for the first time. Use only the supplied text or screenshots. In plain words, explain what it is for, what you can do, what happens next, and any important limit. Quote phrases you cannot understand without guessing and say what is missing. Return CLEAR or NEEDS CLARIFICATION with evidence. Do not score the product or propose features.

For a routine string edit, the recorded self-review is enough unless an independent test was asked for. Do not start a new orchestration only to rename a label. If no such agent is available, record "independent check unavailable" and never call a self-review independent.
