# Avoid: AI-default layout, component and copy patterns

Patterns that pass a font and colour grep and still make a page read as generated. Each came from a built screen that had already passed its brief and `banned-defaults.md`.

**Who runs it:** the implementing worker with `banned-defaults.md` before returning screenshots; the coordinator again in the polish pass, before each critic call and before `DESIGN_VERIFIED`.

**Exception rule:** same as `banned-defaults.md`. Allowed only when the accepted brief names it with a reason.

## The list

| Pattern | Why it is out | Do this instead |
|---|---|---|
| The default set: one sans everywhere, a near-black page with one bright accent button, three identical feature cards side by side | Each piece is a model's first pick; together they make a page any generator could make | Fonts from the brief. A palette from the domain with more than one surface value and an accent that marks the one thing to act on. Show the real product, a worked example or a comparison instead of three equal cards; when items are parallel, vary size or order by importance |
| Tilted or rotated badges, stamps and labels | A stock trick for "personality" | Keep labels square to the grid. Give them weight with fill, contrast, size or placement. A spinner or a turning disclosure chevron is a state change and stays |
| A standalone action styled as underlined text | It reads as a link to another page, not an action | Buttons: filled for the primary action, outlined for the rest. Underline only inline links inside a sentence |
| Coined terms for labels, states, sections or navigation ("stamps", "held", "slip") | A new reader has seconds per screen and will not learn a private vocabulary | The standard industry word ("status", "not stated", "this week's order"). Keep real terms of art from the domain. A coined term only when the user asks for it |
| A domain word used for something else on screen ("card" for a UI panel in a payments product) | Readers take the domain meaning | Keep the domain meaning only; name the panel by what it holds |
| Jargon labels for measured categories ("hedges", "disfluency", "qualifier") | A term of art reads as private vocabulary | Everyday words with an example in the UI ("unsure words, such as 'maybe'"). Change display text only; keep data and API keys |
| Model-written copy that breaks the UI rules (jargon, dot separators, ids, long text) | A renamed label comes back through the model if its prompt still uses the old word | Put the house style in every user-facing system prompt: the everyday words, no middle dots, no evaluation jargon, no ids, a length cap. Add a test that the prompt carries the list and a recorded sample output has no banned term. Read one live output after each deploy |
| An arrow glyph on a link or button, straight or slanted, as an "external" or "go" cue | A reflexive decoration that reads as generated UI | The link text says where it goes. If an external signal is needed, use a word ("opens the vendor's page") or a drawn icon in the product's own stroke |
| A font family copied from another site | The product reads as a copy | Borrow the role (a condensed display face, a data mono), choose a different family |
| A wordy, crammed page, or a bland one where every card is the same off-white | Both halves come together in review | Subtract first (sentences, data points, elements), then colour by status: each card or row takes its status colour as a fill or a strong edge, and one visual replaces a paragraph |
| An API result shown raw: a button that opens JSON, a link labelled with an endpoint path | Not a user interface | Render results in a component or page with plain labels. Raw JSON, if needed, behind a secondary "View raw JSON" link |
| Filler on pages and frames: "demo", "sample data", "fictional company", "sandbox", "no login needed", "read-only", "not legal advice", a "Limits" section, dates and "updated" lines, environment tags on every screen | They spend the reader's first seconds on caveats and process | Keep pages free of them. State honest limits once, in the README or the help text next to the claim they qualify. A line stays on screen only when a user would act wrongly without it |
| Four sharp corner marks on a card or frame | A stock decorative frame | If a corner motif is used, two diagonal corners with a visible radius, the same on every surface |
| Stock AI sample names (Dana Whitfield, Sarah Chen, Alex Rivera, Priya Patel, Jordan Lee, Maya, Marcus, John or Jane Doe, Acme) | They mark a demo as generated the moment they show | Plain, ordinary names that are easy to say, varied across projects. Rename across fixtures, tests and scripts together |
| Middle dot separators ("40 words · 166 wpm") | The stock separator in generated UI | Words, a comma, a line break, or two labels |
| Semicolons in on-screen text and captions | Hard to scan at a glance | Two sentences, a comma or "and" |
| Evaluation jargon and bare numbers in user-facing copy ("F1 0.94", "held-out", "baseline", "n=88") | Means nothing to a user | Say what the number means: "caught about 9 in 10". Metric names belong in technical docs, after a plain sentence |
| Filler metadata: file sizes, record-kind labels, access notes, ids, controls a visitor cannot use | Overwhelms the reader | Keep only what helps act or understand. Then tighten the layout the removal frees |
| An italic display serif added as an "elegant" second line | A stock flourish; it makes a film or card look like a different product | Use only the product's own fonts |
| A metaphor where a plain phrase exists ("its twin is on your shelf") | The reader has to decode it | Say the fact: "you already own one that does the same job" |
| A finished state still showing test controls and ids | Reads as cluttered or contradictory | After the outcome, the card shows the outcome only; detail goes on the detail page |
| A failure state with no reason ("Payment declined.") | The user cannot act | Every failure says why in one plain clause and what to do next |
| A footer that is one long row of bold route names | Reads as a sitemap dump | A real product footer: wordmark and tagline, link columns under clear headings, a short "Built with" line in plain text, a copyright line. Columns on desktop, a stacked list on phone |

## How to check

`design-lint.mjs` covers arrows, middle dots, zero padding, filler lines, stock names, tilt and underline (the last two as warnings). Also, from the front-end root:

```bash
# raw API output and endpoint-path labels in the default view
grep -rnE "JSON\.stringify\(|<pre[ >]|href=[\"']/api/" src
# semicolons in visible copy and captions (code punctuation is exempt)
grep -rnE '[A-Za-z)]; [A-Za-z(]' src <caption files>
# evaluation jargon in visible copy
grep -rniE 'held[- ]out|\bF1\b|precision|recall\b|baseline|adjudicat' src
# the same terms over every user-facing system prompt and recorded model outputs
grep -rniE "held[- ]out|\bF1\b|·" <prompt files> <recorded outputs>
```

Then check the screenshots by eye:

- Every standalone action looks like a button.
- No near-black page with one bright button; no section of three same-size cards.
- No label at an angle; no arrow glyph on any link or cue.
- No wall of text; status cards carry their status colour.
- Every result appears in a component, not as raw JSON or an endpoint.
- No filler, sample-data, sandbox, read-only or dates line on any page or frame.
- One live model output uses the same words, separators and length as the UI.
- Copy inventory: every heading, label, status, tab and button is a standard word a first-time reader in that industry would know, and every measured-category label has an example next to it.
