# Site system: motion, colour and assets

What a whole marketing-plus-app site does with motion, colour and images, written as rules to reuse. The numbers come from measuring a well-made reference site (its compiled CSS, computed colours of every visible text element, a DOM watch of animated parts, and the image inventory after a full scroll) and rebuilding it in a study. It complements `text-and-chart-heavy-layout.md`, which covers grid, type, charts and FAQ.

Terms: a **pinned scene** is a section that sticks to the screen while you scroll and changes its content with scroll position. **View-range** means CSS scroll-driven animation (`animation-timeline: view()`) that plays as an element crosses the viewport, so scrolling back plays it in reverse.

## 1. Motion

### Motion tokens

| Token | Rule |
|---|---|
| Easing | One house ease-out for every entrance and state change, for example `cubic-bezier(.16, 1, .3, 1)`. A second curve only for one hero moment. Never `ease` or `linear` on UI state |
| Durations | Three steps: 150 ms hover and press, 200 ms small state, 300 to 320 ms anything that enters the screen (dialog, drawer, pane). Charts and count-ups 0.6 to 1.1 s |
| Reduced motion | Gate scroll effects twice: by motion preference and by width (`@supports (animation-timeline: view())` and `(min-width: 900px) and (prefers-reduced-motion: no-preference)`). Write the static layout for each scene, not only a global kill switch |

### Patterns and verdicts

| Pattern | Measured shape | What it says | Reduced-motion fallback | Verdict |
|---|---|---|---|---|
| Rotating hero word (the headline's last word typed, held, deleted, replaced) | About 70 to 95 ms a letter to type, 40 to 60 ms to delete, a hold of about 2 s, so about 2.6 s a word. Caret blinks 1 s `step-end` | One product, many audiences or verbs | First word, static | **Reuse** with limits: 3 to 4 words, each a true sentence, the `h1`'s accessible text stays the first full sentence (no `aria-live`), hold at least 1.8 s |
| Count-up figures | About 1,100 ms, cubic ease-out `1 - (1 - p)^3`, once, at an IntersectionObserver threshold of .4. A progress ring draws by `stroke-dasharray` in about 1.2 s | "This number is the point" | Final value at once | **Reuse** on up to 4 real headline figures per screen, with `tabular-nums` so width doesn't jitter. Never on table cells or every card, and never on an invented number (`slop-patterns.md`, 11) |
| Typing input | About 38 ms a letter, then each requirement row fades in with a .4 s opacity and 6 px rise | Shows the real input before the output | Full text and all rows shown | **Reuse** once per page, on the product's own input. No shimmer ring |
| Pinned scenes | Sticky pin = viewport minus header. Progress = `-top / (height - viewport)`. Active item = `floor(progress x count)`. Panes enter with a .45 s rise of 10 to 14 px | Walks a reader through a sequence at their own pace | Static stack. A card row becomes a horizontal scroll-snap row | **Reuse at most two.** Five steps or fewer, each pane a standalone screenshot |
| Widening stage frame | A frame tilted and scaled flat on scroll | The output, shown where it will be used | Full width | **Tilt plus scale breaks the hard rules** (a scroll zoom). Grow layout width instead, never `transform: scale`, or show the frame full width and light its screens in sequence |
| Card entrances | Rises with a scale-in on every card and section title | "Something arrived" | Visible at once | **Scale-ins break the hard rules**, and a fade-up on every section is a banned default. Use a 10 to 14 px rise without scale, about .6 s, only on content that genuinely arrives (a result list, a comparison count) |
| Strike and squiggle | The old way struck with a 1 px line (`background-size` 0 to 100%), a hand-drawn underline that draws in, then turns to the status red | "This is the old way. This number is the cost" | Already struck and drawn | **Reuse.** Motion carries meaning here. One pull sentence, at most two underlined figures |
| Hover states | Cards lift 1 to 2 px with a shadow and one surface step lighter. Buttons darken with `filter: brightness(.92)` in .15 s | "This is clickable" | Colour change only | **Reuse** colour, outline and surface step. No scale hover, and no lift on every card (`slop-patterns.md`, 8) |
| Globe | An idle spin, easing to a focused place | "Works in many places" | Jumps to the place, no spin | **Rarely.** Only when the data is about places. A list or map of real locations is cheaper |
| Dialog open and close | Backdrop fade about .2 s, panel rise of 12 to 16 px in about .3 s, focus returned to the opener | Focus moves to one task | No animation, focus still returns | **Reuse** the rise and focus return. No scale |
| Drawer | A side panel about 440 to 560 px wide sliding in over .24 to .32 s, backdrop fade .2 s | A side tool that keeps the page in view | Appears in place | **Reuse** |
| Ambient loops | Blurred glows drifting over 14 to 26 s, posters floating 6 px over about 7 s, a mascot bob of about 3 s | Atmosphere, liveness | All stopped | **Use sparingly**: translate-only drift, below the copy, low opacity, off on reduced motion. No glow scaling, no mascot tilt, no glow on black |
| Chart draw | Bars grow `scaleY` 0 to 1 in about .6 s, a pace line draws in about .45 s | Data arriving | Static chart | **Reuse** once per chart. A bar growing from its baseline is a data move, not a zoom |

### Top reusable motion rules

1. One ease-out curve and three durations (150, 200, 320 ms) cover all UI. Charts and count-ups get 0.6 to 1.1 s.
2. Motion that carries meaning stays: count-up on real headline figures, the strike through the old way, the underline that turns red, bars growing from the baseline, the typed product input.
3. Entrances rise 10 to 14 px with opacity, never scale. Play them once per element, and only on content that arrives.
4. At most two pinned scenes per page, five steps or fewer, each step a standalone screenshot, with a static stack for phones and reduced motion.
5. Gate every scroll effect by `prefers-reduced-motion` and by width (`min-width: 900px`), and write each scene's static layout as part of building it.

## 2. Colour

### Token structure for a dark, data-heavy set

| Role | Target | Rule |
|---|---|---|
| Ground, card, inner card (plus a darker well) | Each step about 1.07 to 1.10:1 above the last | Three surface steps a few lightness points apart. They separate by value, not borders, so keep a hairline where cards touch |
| Text, three greys | Title about 16:1, body about 10:1, meta at least 5:1 on the lightest surface it sits on | Title, body, meta |
| One accent, with its own ink | Accent on ground well above 4.5:1, ink on accent above 10:1 | One meaning: the action or the number that matters. Text on it is a near-black of the same hue |
| Status | Each above 6:1 on the card | Separate from the accent and from chart series. Tags use an 18% tint fill with the full colour as text |
| Named series | Each 3:1 or more against the card | Named after real-world objects in the domain (metals for tiers), so the legend reads itself |
| Grey ramp | Five steps | For "everything else" in a chart. Steps that fail 3:1 are tracks or empty slots only, never a series with meaning |

### Where the accent is spent

Count every visible element whose text, fill, stroke or background is the accent. Sites that put the accent on a notice strip, every section label, every side tab and the primary button end up with 15 or more per first screen, and then nothing on the screen is primary.

**Rule: an accent budget of about 5 per screen.** Spend it on the one primary action, the one figure or series the screen is about, the focus ring and the current item in navigation. Move section labels and eyebrows to the second grey in caps. Put notice strips and side tabs on a surface step with an accent dot at most. Colour chart emphasis with the series palette, not the accent.

### When "near-black with one bright accent" is acceptable

This structure is on the AI-default list (`palette.md`, `ai-default-avoid.md`). It is acceptable only when all of these hold, and the brief names it as an exception with the reason:

- **The domain supplies it.** Night, stage haze, high-visibility gear, LED screens. Write down the artefacts it comes from. "Looks premium" is not a reason.
- **Photos carry most of the colour.** The accent is a small share of the colour on screen.
- **More than one surface value and real data colours** (status, a named series, a grey ramp), so the page is not "black plus one colour".
- **The accent has one job** and stays within the budget above.
- **No glow on black**: no neon shadows, no glowing text.

To avoid the default look: tint the greys toward the brand hue instead of neutral grey, keep the accent chroma moderate, consider a light ground with a dark band for the one dramatic section, and run the rendered first screen against `ai-default-avoid.md` before showing anyone.

### Recipe: a similar token set from any brand colour

Use OKLCH (lightness, chroma, hue) with the brand's hue `h`. Checked numerically for a teal (h 195) and a coral (h 35):

1. Surfaces: ground `oklch(.17 .012 h)`, card `.205 .013`, inner card `.24 .014`, hairline `.30 .012`. Each step sits about 1.07:1 above the last. Use hairlines where cards touch.
2. Text: `oklch(.965 .004 h)`, `(.84 .01 h)`, `(.69 .015 h)`. That gives about 16, 11 and 6.4:1 on the card.
3. Accent: the brand at lightness .86, chroma .13 to .15. Text on it `oklch(.25 .05 h)` (about 9 to 10.6:1). A cyan, magenta or green brand pushed this bright on near-black is the banned neon look: lower the chroma, or move to a light ground.
4. Status and series: pick status hues away from the accent hue, name series after real objects in the domain, and validate them against the card colour (skill `dataviz` when available). Add a five-step grey ramp for "other".
5. Put everything in `:root`, check every text pair at 4.5:1 and every non-text mark at 3:1, then count accent elements on the first rendered screen (5 or fewer).

## 3. Assets throughout the page

| Asset | Its job | How to make it |
|---|---|---|
| Hero background photo | Sets the place and mood behind the hero, fading as you scroll | A generated photo at about 1600 px wide, WebP around 20 KB, under gradient scrims. Pick a crop with dark space where the text sits, and check it at 390 |
| Sample result cards or posters | Show results a visitor can open | Photos at 3:4, WebP 10 to 50 KB. Title, date and tag are HTML over the art |
| Scale cards | Show the product works from small to large | Photos at 4:5. The giant number, icon and figures are HTML or SVG. The card in focus is marked by brightness, not scale |
| Video poster and chapter thumbnails | The main video and "1 of N" chapters | 1280 x 720 main, 640 x 360 chapters, a few KB each. Logo, chapter number and title overlaid in HTML with `cqw` sizes, so the words stay editable |
| The output in use | The product shown where it is used | A photo prompted with blank screens in a symmetric composition, so HTML screens can sit at fixed percentages |
| Closing band | Calm ground behind the last call to action | A wide 3:1 photo at low opacity with a ground gradient over one side |
| Logo and mascot | Identity. The mascot gives empty states a face | Inline SVG, poses chosen with a data attribute |
| Partner logos and flags | Lists of partners or places | Neutral letter squares in one fill unless the product has the rights and the logo is the data. Rainbow letter squares are noise |
| Icons | Navigation, cards, controls | Inline SVG, `stroke: currentColor` |
| Maps | Where something is, with floating fact cards | An SVG map from a seeded generator (jittered grid, roads, river, park) with accent dots, unless real map data is the point |
| Grain | Takes the flat digital edge off big dark areas | A fixed SVG `feTurbulence` tile (about 160 px, base frequency .9, 2 octaves) at opacity .06, `mix-blend-mode: overlay` |
| Glows | Light behind the hero | Radial gradients at low opacity with translate-only drift, never on black as neon |
| Dotted grounds | Texture on feature cards or one comparison column | Dots about 1 px on a 6 to 9 px grid at low opacity, on part of the card |
| Underline squiggle | Marks the cost figures in one sentence | An SVG path drawn once by `stroke-dashoffset`, round caps, in the status red |
| Tier finishes | Higher tiers look more valuable without a new colour | A metal gradient into the card colour (foil, platinum). No sheen sweep loop |

Weight: a long landing page can carry 18 generated photos in about 320 KB (WebP, `cwebp -q 72 -resize`), from one batch, inspected on a contact sheet before use. Draw everything else (logo, mascot, icons, map, grain, glows, dots, squiggle, finishes) in SVG, CSS or canvas, so it costs almost nothing and recolours with the tokens.

### Prompt patterns that keep a batch consistent

- **One shared mood line on every prompt**, ending "no text, no logos". The batch reads as one shoot.
- **One named colour cast per image**, drawn from the palette and never inside the purple ban, so a row of cards varies while staying in one world. The photos carry colour that a single accent can't.
- **Leave room for the interface:** "lots of empty dark space on the left half" for a hero, "very dark left third" for a video poster.
- **Ask for blanks where HTML goes:** "three large blank screens", "blank sticky notes", "no readable text", plus "symmetric composition" when overlays sit at fixed positions.
- **State the scene's size in people** ("about forty people", "thousands of people") so the photo matches the number printed on it.
- **Generate at the display aspect** (3:4 posters, 4:5 cards, 16:9 thumbnails, 3:1 band), at 1.2 to 1.5 times the largest rendered size.

### Asset-planning checklist

1. List every section and the job of its image: place, scale, proof, the output in use, or calm ground. A section with no job for an image gets none.
2. Decide per asset: generated photo, drawn (SVG, CSS, canvas) or real product capture. Draw anything that must recolour with the tokens or carry data (maps, icons, charts, finishes).
3. Write one mood line for the whole batch, one colour cast per image, and the empty space each image must leave for copy.
4. Keep every word in HTML over the image (titles, dates, chapter numbers, prices), never baked in.
5. Generate the batch at its display aspects, inspect a contact sheet, then inspect each image in the layout at 1440 and 390, with copy over it.
6. Convert to WebP or AVIF at the rendered size. Budget about 350 KB of photos for a long landing page. Lazy-load below the first screen.
7. Give each fixed or full-bleed background a scrim or fade so it doesn't bleed behind later sections or under paragraphs.
8. Replace third-party logos and flags with neutral marks unless the product has the rights and the logo is the data.
9. Record each asset in the manifest (`media.md`): path, purpose, size, model, prompt, date, rights.
10. Check reduced motion and phone widths: ambient loops stop, pinned scenes stack, the hero photo still leaves the copy readable.
