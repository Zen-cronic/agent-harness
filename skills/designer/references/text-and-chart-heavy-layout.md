# Text- and chart-heavy layout

A reference for laying out pages that carry many numbers, charts and explanations: a report, a dashboard-style results page, a FAQ with videos, a landing page that has to prove a claim. Each rule has a number and a way to apply it. The numbers were measured from computed styles and bounding boxes (read with Playwright at 1440 and 390 px) on a well-made data product, then rebuilt in a layout study.

Never copy a reference's words, fonts, palette or assets into a product, and never name it in the product repo.

## Type and measure

| Rule | How to apply |
|---|---|
| **Four text sizes do almost all the work on a report.** Section label 20 px caps (weight 700, tracking about 2.8 px, accent colour), card title 18 px/600, body 14 to 15 px, meta 12 to 13 px. A KPI figure is about 28 px, the page title about 44 px (32 at 390). | Fix these as tokens before building. Inside one card use at most three: title, the finding line and meta. A fifth size inside a card is a sign the card is doing two jobs. |
| **Body text runs 60 to 80 characters a line, never wider.** FAQ answers at 15 px and about 612 px wide give 64 to 81 characters. Card body at 14 px and about 504 px gives 62 to 69. A hero lead at 17 px and about 525 px gives about 58. | Cap paragraph width at about 40em (600 to 640 px at 15 px). A full-width card holds only a one-line summary, never a paragraph. |
| **Statement headlines are one sentence, about 36 px, at most three lines.** Every landing section after the hero uses one, under a 2 to 6 word caps eyebrow. | Write each section as eyebrow (topic) plus statement (the claim, in a full sentence a stranger understands). No body paragraph under it. The visual carries the detail. |
| **Numbers use tabular figures everywhere.** `font-variant-numeric: tabular-nums` on the body, so columns of money and counts line up. | Set it once on `body`. Right-align numeric table columns. |

## Report frame and density

| Rule | How to apply |
|---|---|
| **Report frame: a 200 px sticky section nav, 24 px gap, about 1088 px main, cards in two 536 px columns with a 16 px gap.** The nav lists the sections with item counts ("Brands 96"), then tools (Ask, Settings, Export), then a video list. Sections sit 32 px apart, each starting with its caps label 16 px above the cards. | Use this frame for any results page with more than about 4 sections. Counts in the nav tell the reader how big each section is before they scroll. |
| **At 390 the nav becomes a horizontal tab strip and every grid becomes one column.** Wide tables keep `min-width: 720px` and scroll inside their card, so the page itself never scrolls sideways. | Write the tab-strip version with the frame, not later. Use `minmax(0, 1fr)` for every collapsing grid track: a bare `1fr` lets a 720 px table push the page wider than the screen. |
| **KPI header: a progress ring plus four figures, each with a caps label above and one plain gloss below** ("Committed $101,000, agreed or later"). At 390 the ring takes the left column of a 2x2 grid. | Give every headline number a gloss in plain words. A figure without one fails the cold-reader check. Four figures is the limit before the row needs a second line. |
| **Density is high per section, low per card.** A section can carry 20 to 70 figures, but no paragraph on the page runs past about 46 words, and each card holds one finding sentence and one chart or list. | Budget per card, not per page: one title, one finding sentence, one visual, at most one note. Over about 60 words of body text with no visual is a density finding (`SKILL.md`, density check). |
| **Lists become named rows with a one-line reason, a chip, or a table with the rank under the score.** "Rank 3 of 57 for this audience" as a chip. Table cells "92" over "#3 of 57". Interests become chip clouds grouped under 12 px headings. | Never write a paragraph that lists things. Convert it: a row per item (name, tier on the right, one reason of 30 words or fewer), a chip row, or a table. |
| **A comparison is two lists of the same shape, with a summary strip that states the counts first.** A full-width strip ("Of the usual tool's 16 picks: 1 is on our list ...") sits above two cards, one tagged amber ("Not checked"), the other green ("Ranked"). | Lead any "us versus the usual way" section with one sentence of counts, then two identical-shape lists so the eye compares row by row. Colour only the status tag, not the whole card. |

## Charts

| Rule | How to apply |
|---|---|
| **Every chart card has the same five parts in the same order:** a title (18 px) with a right-aligned grey scope or source note, a one-sentence finding with the key values bolded ("Leans most to **25 to 29**, least to 35 to 44."), the chart, category labels, and, when the unit isn't obvious, a boxed how-to-read note ("from -100 to +100, with 0 as average. Not the share of the audience."). | Make this a component. The finding sentence is the line a reader reads. The chart is the evidence for it. Write the "not the share of ..." clause whenever an index could be mistaken for a percentage. |
| **Bars carry their value on top and drop the y-axis.** Value above each bar, category and an "n of m" count under each, faint gridlines for scale, the whole bar a button that opens that group. A screen-reader table sits beside it. | Use direct labels for 6 bars or fewer and skip the axis. Give long category names a fixed two-line label height so the bars keep one baseline. |
| **"More or less than average" is a diverging bar around a zero line, in two hues, with signed values** (+43, -71). A single lean ("No clear lean") is a one-axis meter with an "Even" marker in the middle. | Use a diverging chart only for an index with a meaningful zero. Above-zero and below-zero hues come from a validated chart palette (skill `dataviz` when available), never the status red. |
| **A pipeline is one 12 px stacked bar over a 3-column legend of swatch, label and right-aligned count** (2 columns at 390). | Use it for stages that sum to a whole. Put the total in the card's right-aligned note ("17 deals, $101,000 committed"). |
| **An estimate the user can change sits in an inset panel: a slider, three preset chips and one line saying what moving it does.** | When a number is an assumption, show it as a control with named presets and state the consequence of changing it, instead of a footnote. |
| **One chart per card, two cards per row, no chart wider than about 536 px on desktop.** | A chart that needs the full width is usually a table. |

## Landing narrative

| Rule | How to apply |
|---|---|
| **Section order tells one story:** claim, scale, problem, video, worked example, proof, use, map, try, pricing, closing call to action. | Reuse the order for any data product: hero claim with a working input, "works at any size", the old way struck through, a short video, one worked example step by step, the comparison proof, where it runs, pricing, one closing band. |
| **Hero: 2 columns, a 72 px headline in three lines, a 17 px lead at about 525 px, then a working input box with two buttons** (sample, run), and sample result cards on the right. | Put the product's own input in the hero, prefilled with a realistic example, so the first screen is a working product, not a description. |
| **At most two pinned scroll scenes carry the explanation.** A scale ladder moves a row of number-led cards sideways while a big accent number matches the card in focus. A step scene pins a 5-step list on the left beside a panel that swaps content per step, and the active step expands to one sentence. | Use at most two pinned scenes, five steps or fewer, one sentence per step. Each panel state must stand alone as a screenshot. |
| **The problem section is struck-through rows plus one pull sentence.** Up to four rows of label, old way struck, new way. Then one sentence with two figures and a "Source:" line. | One row per thing that changes, at most four. The pull sentence holds the only numbers in the section, and they carry a source. No arrow glyph between the old and new way. |

## FAQ and video

| Rule | How to apply |
|---|---|
| **FAQ: questions grouped under 13 px caps eyebrows, each group one rounded card of about 46 px hairline rows with a "+" toggle and an "Expand all" control.** About 4 questions a group (2 to 7). | Group by the reader's task ("Getting started", "Scores and prices"), not by feature. Write questions the way a user asks them. |
| **Answers are short and end in one action.** Median about 49 words, longest rarely past 100, usually one action at the end ("Open a sample board"). | Aim for 30 to 60 words, explain the behaviour before the implementation, and end with one button to the place the answer is about (a button, not an underlined link, per `ai-default-avoid.md`). Split any answer over about 100 words. |
| **Video column beside the FAQ: about 360 px, sticky about 96 px from the top, beside a 652 px question column** (40 px gap). Each item is a 144x80 branded thumbnail, a meta line ("Start here, 2:38", "1 of 9, 1:21") and a 15 px title. A click opens a full-width modal player with "Close" at the top right. | Give the main video the "Start here" label and chapters "n of N, duration". Make thumbnails branded frames with the chapter title, not video stills. Return focus to the thumbnail when the modal closes. |

## Mobile and capture

| Rule | How to apply |
|---|---|
| **At 390, a video list placed after all the questions starts thousands of pixels down the page.** | Move the "Start here" video above the questions at phone width. It is the fastest answer on the page. |
| **Pinned scroll scenes come out empty in full-page captures.** | Capture gallery images and critic screenshots per viewport while scrolled, not as one full-page shot. Give every pinned scene a static layout for reduced motion and phones (stack the steps, let the card row scroll). |
| **Fixed side tabs and floating buttons cover body text at 390.** | Keep fixed controls out of the reading column on phones, or dock them in the header. |

## Rebuilding a whole site

| Rule | How to apply |
|---|---|
| **Enumerate routes by crawling links, not by guessing.** A same-origin crawl from the landing page often finds several times the templates a first look does, including views that no navigation menu shows (`?record=`, `?view=board`). `robots.txt` names more. | Before scoping a whole-site rebuild or a site-wide change, crawl and list every template with its query-string states. Put the list in the README and the checkpoint. |
| **Inject one shell from one script.** The notice strip, header, side tabs, footer, drawers and dialogs come from one shared script, set per page by `body` data attributes. Many pages stay consistent while several workers build them in parallel. | For a multi-page static build, write the shell and tokens first, then split pages by group, each worker owning its own files and stylesheet. Only the coordinator edits the shared files. |
| **A fixed hero photo bleeds behind every later section.** | Fade a fixed background layer with scroll position (opacity from 1 to 0 over the hero's height), or give later sections a solid ground. Check a mid-page capture, not only the first screen. |
| **Section spacing must set block padding only.** A `.band { padding: 64px 0 }` utility silently removes the side padding of `.col` on the same element, so at 390 headings touch the screen edge. | Write section rhythm as `padding-block` (or `padding-top` and `padding-bottom`), never the shorthand, when the same element also carries the column's inline padding. |
| **Type inside a frame that resizes on scroll needs container units.** Captions sized in `vw` stay big while the frame is still half width. | Put `container-type: inline-size` on the frame and size its text in `cqw`. |
| **Generated photos can fill every image role at small cost.** One batch can make posters, crowd shots, video frames and backgrounds that together weigh under half a megabyte as WebP at quality 72. | Batch all image roles in one generation pass with a shared mood line ("no text, no logos", plus the palette), then convert with `cwebp -q 72 -resize`. Overlay titles in HTML so the words stay editable. |

## Don't copy

Things a well-made data site may still do that the hard rules reject. Leave them out or replace them:

- A demo-mode strip across every page and an "for illustration only" line under each section: filler and limits lines (`ai-default-avoid.md`).
- A rotated stamp: tilted badges.
- Underlined standalone actions: standalone actions are buttons.
- A near-black ground with one high-vis accent as the whole identity: the default set. Borrow the role ladder (page, card, inset, one accent), not the colours.
- Middle-dot separators in labels.
- 3D extruded bars: decoration that adds no data. Flat bars with direct labels read the same.
- Zero-padded feature numbers ("01, 02, ...").
- Its font, name, mascot, logo, photos, video, copy and section names.

When a near-black ground with one bright accent is acceptable: the page has three distinct surface steps, more than one text grey, status colours with one meaning each and a named chart series, and the accent stays on about 5 elements per screen. A dark ground with one glowing button and nothing else is still the default set.
