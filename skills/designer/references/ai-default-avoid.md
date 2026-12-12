# Avoid: AI-default layout, component and copy patterns

Patterns that pass a font and colour grep and still make a page read as generated. Each came from a built screen that had already passed its brief and `banned-defaults.md`.

**Who runs it:** the implementing worker with `banned-defaults.md` before returning screenshots. The coordinator again in the polish pass, before each critic call and before `DESIGN_VERIFIED`.

**Exception rule:** same as `banned-defaults.md`. Allowed only when the accepted brief names it with a reason.

## The list

| Pattern | Why it is out | Do this instead |
|---|---|---|
| The default set: one sans everywhere, a near-black page with one bright accent button, three identical feature cards side by side | Each piece is a model's first pick. Together they make a page any generator could make | Fonts from the brief. A palette from the domain with more than one surface value and an accent that marks the one thing to act on. Show the real product, a worked example or a comparison instead of three equal cards. When items are parallel, vary size or order by importance |
| Tilted or rotated badges, stamps and labels | A stock trick for "personality" | Keep labels square to the grid. Give them weight with fill, contrast, size or placement. A spinner or a turning disclosure chevron is a state change and stays |
| A standalone action styled as underlined text | It reads as a link to another page, not an action | Buttons: filled for the primary action, outlined for the rest. Underline only inline links inside a sentence |
| Coined terms for labels, states, sections or navigation ("stamps", "held", "slip") | A new reader has seconds per screen and will not learn a private vocabulary | The standard industry word ("status", "not stated", "this week's order"). Keep real terms of art from the domain. A coined term only when the user asks for it |
| A domain word used for something else on screen ("card" for a UI panel in a payments product) | Readers take the domain meaning | Keep the domain meaning only. Name the panel by what it holds |
| Jargon labels for measured categories ("hedges", "disfluency", "qualifier") | A term of art reads as private vocabulary | Everyday words with an example in the UI ("unsure words, such as 'maybe'"). Change display text only. Keep data and API keys |
| Model-written copy that breaks the UI rules (jargon, dot separators, ids, long text) | A renamed label comes back through the model if its prompt still uses the old word | Put the house style in every user-facing system prompt: the everyday words, no middle dots, no evaluation jargon, no ids, a length cap. Add a test that the prompt carries the list and a recorded sample output has no banned term. Read one live output after each deploy |
| An arrow glyph on a link or button, straight or slanted, as an "external" or "go" cue | A reflexive decoration that reads as generated UI | The link text says where it goes. If an external signal is needed, use a word ("opens the vendor's page") or a drawn icon in the product's own stroke |
| A font family copied from another site | The product reads as a copy | Borrow the role (a condensed display face, a data mono), choose a different family |
| A wordy, crammed page, or a bland one where every card is the same off-white | Both halves come together in review | Subtract first (sentences, data points, elements), then colour by status: each card or row takes its status colour as a fill or a strong edge, and one visual replaces a paragraph |
| An API result shown raw: a button that opens JSON, a link labelled with an endpoint path | Not a user interface | Render results in a component or page with plain labels. Raw JSON, if needed, behind a secondary "View raw JSON" link |
| Filler on pages and frames: "demo", "sample data", "fictional company", "sandbox", "no login needed", "read-only", "not legal advice", a "Limits" section, dates and "updated" lines, environment tags on every screen | They spend the reader's first seconds on caveats and process | Keep pages free of them. State honest limits once, in the README or the help text next to the claim they qualify. A line stays on screen only when a user would act wrongly without it |
| Four sharp corner marks on a card or frame | A stock decorative frame | If a corner motif is used, two diagonal corners with a visible radius, the same on every surface |
| Stock AI sample names (Dana Whitfield, Sarah Chen, Alex Rivera, Priya Patel, Jordan Lee, Maya, Marcus, John or Jane Doe, Acme) | They mark a demo as generated the moment they show | Plain, ordinary names that are easy to say, varied across projects. Rename across fixtures, tests and scripts together |
| Middle dot separators (`40 words · 166 wpm`) | The stock separator in generated UI | Words, a comma, a line break, or two labels |
| Semicolons in on-screen text and captions | Hard to scan at a glance | Two sentences, a comma or "and" |
| Evaluation jargon and bare numbers in user-facing copy ("F1 0.94", "held-out", "baseline", "n=88") | Means nothing to a user | Say what the number means: "caught about 9 in 10". Metric names belong in technical docs, after a plain sentence |
| Filler metadata: file sizes, record-kind labels, access notes, ids, controls a visitor cannot use | Overwhelms the reader | Keep only what helps act or understand. Then tighten the layout the removal frees |
| An italic display serif added as an "elegant" second line | A stock flourish. It makes a film or card look like a different product | Use only the product's own fonts |
| A metaphor where a plain phrase exists ("its twin is on your shelf") | The reader has to decode it | Say the fact: "you already own one that does the same job" |
| A finished state still showing test controls and ids | Reads as cluttered or contradictory | After the outcome, the card shows the outcome only. Detail goes on the detail page |
| A failure state with no reason ("Payment declined.") | The user cannot act | Every failure says why in one plain clause and what to do next |
| A footer that is one long row of bold route names | Reads as a sitemap dump | A real product footer: wordmark and tagline, link columns under clear headings, a short "Built with" line in plain text, a copyright line. Columns on desktop, a stacked list on phone |
| An olive or oak green-brown as the primary field or theme colour | Reads as a muddy default theme | A palette from the domain (`palette.md`) |
| A screen that is a message someone receives (a notice, an approval request, an email, a text) drawn as a narrow column in the middle of the page | A bare narrow column reads as a broken or mobile-only layout | Frame it as the message: a clear container (an email or phone frame) with the sender, the recipient, the subject or purpose and the action button. Keep the sender's evidence (logs, receipts) on its own view |
| A request to approve or act that only appears as a page in the app | The reader asks how the person learns there is something to do | Deliver it on a real channel (an email or a text through the product's own messaging service) and show it arriving in a product video |
| A person named without a role ("Odette approves") | The reader meets the name cold on every page | Introduce every person with their role at first mention on each page and in a video: "Odette, who approves changes at the hardware shop" |
| A time that needs decoding: "one second past two", a mix of 24-hour and am/pm times, no time zone | The reader has to work out when it is | One clock convention per product. Spoken and captioned times use am/pm ("2:00 pm"), and the time zone is stated once per page or scene |
| Public URLs ending in `.html` (`/start.html` in links, the README or a video end card) | A file extension reads as a prototype | The bare domain opens the start view, and links read `/start`. A CDN or host rewrite is enough. `design-lint` warns on a relative `.html` link (`html-link`) |
| A status badge that contradicts its row ("Contract rules allow the step" with a "Denied" badge) | The reader can't tell which is true and reads it as a bug | Derive the row's title and its badge from one status field, and add a unit test that renders every status and checks the title's verb against the badge |
| Infrastructure detail as the explanation ("the policy engine keeps its own clock", "default parameter group and logical replication") | A lay reader cannot follow it | Say what it does for the user ("refuses the step outside the customer's change window"). Keep the term of art in the README or the architecture notes |

## Plain terms: example mappings

Name each state or object the way the industry already does. These pairs show the shape of a fix. Choose the words that fit the product in hand.

| Coined term | Standard term |
|---|---|
| Stale | Outdated |
| Confirm | Needs review |
| Held | Not stated |
| Still true | Verified |
| "stamps" | statuses |
| "the catch" | the finding |
| "pack" | buyer report |
| "slip" (the list a person approves) | this week's order |
| "line" (one entry on it) | item, or the product's name |
| price guard | price protection |
| "twin" (an item you already own that does the same job) | one that does the same job |
| hedges (a measured speech category) | unsure words ("I think", "maybe"), chip "1 unsure word" |

## How to check

`design-lint.mjs` covers arrows, middle dots, zero padding, filler lines, stock names, `.html` links, tilt and underline (the last two as warnings). Also, from the front-end root:

```bash
# tilt: any rotation or skew on a badge, stamp, label or tag (spinners and disclosure chevrons are exempt)
grep -rnE "rotate\(|(^|[\s\"'])-?rotate-[0-9]|skew\(|skew-[xy]-" src
# underlined actions: every hit must be an inline link inside a sentence
grep -rnE "text-decoration(-line)?:\s*underline|(^|[\s\"'])underline([\s\"']|$)" src
# arrows: no ↗ ↘ ⤴ → › » glyph (literal, HTML entity or CSS/JS escape) on a link, button or cue
grep -rnE '↗|↘|⤴|→|›|»|&#8599;|&#x2197;|\\2197|\\u2197|&rarr;|&#8594;|&#x2192;|\\2192|\\u2192|&rsaquo;|&raquo;' src
# reference fonts: no family the brief records as a reference site's face (fill in the brief's list)
grep -rnE "font-family:[^;]*(<ref family 1>|<ref family 2>)" src
# raw API output and endpoint-path labels in the default view
grep -rnE "JSON\.stringify\(|<pre[ >]|href=[\"']/api/" src
# filler, limits, test-tag, access, provenance and dates lines on pages, app screens and video frames
# (one "made up" disclosure per page or header, and one early in a video, is allowed. A second one is a hit)
grep -rniE "fictional|illustrative|made-up|sandbox|no login|no key needed|not legal advice|honest limits|>\s*limits\s*<|text only|test answer|read-only|doesn.t prove|updated (on |at )?[a-z]{3} [0-9]" src
# middle-dot separators (U+00B7, the HTML entity and the CSS/JS escape)
grep -rnE '·|&middot;|&#183;|&#xB7;|\\00B7|\\u00B7' src
# semicolons in visible copy and captions (code punctuation is exempt)
grep -rnE '[A-Za-z)]; [A-Za-z(]' src <caption files>
# evaluation jargon in visible copy
grep -rniE 'held[- ]out|\bF1\b|precision|recall\b|baseline|adjudicat' src
# the same terms over every user-facing system prompt and recorded model outputs.
# A hit inside a prompt's own "never say" list is expected. A hit in a sample output is a failure.
grep -rniE "held[- ]out|\bF1\b|·" <prompt files> <recorded outputs>
```

Then check the screenshots by eye:

- Every standalone action (primary call to action, card action, header action) looks like a button, filled or outlined.
- No near-black page with one bright button. No section of three same-size cards with the same structure.
- No label at an angle. No arrow glyph on any link or cue. Its text says where it goes.
- The footer has headed link columns (a stacked list on phone), a plain "Built with ..." line and a copyright line, and the start-here route is a button in the footer and the top nav.
- No wall of text. Status cards carry their status colour.
- Every result appears in a component, not as raw JSON or an endpoint.
- No filler, sample-data, sandbox, read-only or dates line on any page or frame, outside the one allowed disclosure.
- One live model output uses the same words, separators and length as the UI.
- No sample person or company uses a stock AI-default name.
- The first screen has one message and one action. Identical rows are collapsed, no row repeats its time column, and hashes and method sit behind an expand.
- Every person is introduced with their role. Every time uses the product's one clock convention, with the zone stated once.
- A message screen is framed as a message, and the request also arrives on a real channel.
- Every status badge agrees with its row. Nav, footer and button labels are standard product words. No public link ends in `.html`.
- All visible copy in scope passes the recorded cold-reader check (`cold-reader.md`), including FAQ answers, controls, settings and error states. A self-review is not an independent test.
- Copy inventory: every heading, label, status, tab and button is a standard word a first-time reader in that industry would know, unless the author asked for the coined term, and every measured-category label has an example next to it. Rename an invented term in the UI, the README and the captions together, so the product says one thing everywhere.
