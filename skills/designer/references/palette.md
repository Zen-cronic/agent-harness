# Palette and type: derive from the domain, avoid the AI default

AI-built interfaces converge on a few looks, and people notice: "it looks like every other AI app". A fuzzy vision produces a look-alike product. The fix is a palette and type pairing that come from the product's own world, checked against a short list of presumed defaults.

## Presumed AI defaults

Do not propose these as a starting point:

- **Purple in any form:** violet, indigo, lavender or purple fields, accents and gradients (hue about 250 to 320 degrees), on dark or light. A blue plus pink pair counts when the blue leans violet or the two blend: push the blue to a true or cobalt blue and check the pair does not read purple.
- **Orange or lime as the lone loud accent:** one orange or neon green signature on a neutral base. Offer another signature instead (a hot pink, a true red, a cobalt, a warm yellow, a deep green) or go near-monochrome.
- **The "warm paper" look:** cream or sand background, old-style serif headings, rust or terracotta accent. Brick, rust, terracotta or oxblood on warm sand, cream or beige counts even with a sans font. A true red on a cool neutral is the safe red. When a theme switcher lets any colour meet any font, rate each colour by its worst pairing.
- **Framework defaults:** Tailwind slate plus indigo, or a stock component-library neutral with one blue accent.
- **Neon on black:** cyan, magenta or green glow, glow shadows, grid-on-black.
- **Rainbow or mesh gradient blobs** as the hero background.
- **Inter or system sans for everything** with no type decision behind it.
- **A near-black page whose only colour is one bright button.**
- **An olive or oak green-brown as the main field.**
- **Arrow glyphs (→) as decoration** on links and buttons. Draw a chevron in the product's own stroke instead (`motifs.md`), or let the link text say where it goes.

Image models drift to purple and neon too, so screen generated images, textures and backgrounds for these colours as well as the tokens. The recipe for generated art that holds a palette (hex-locked endpoints, a style reference, a measured hue check, then snapping to the tokens) is in `generated-art-off-default.md`. After implementation, `banned-defaults.md` checks the built interface.

These are presumed defaults, not banned colours. An option may use one of these hues when the product's own domain calls for it (a real brand colour, a material, an industry convention), it differs clearly in use and pairing, and the reason is written down. If the user picks one knowingly, record it and do not argue again. A user's explicit request ("pastel nudes and beige") counts the same way. Build it as asked, with AA contrast checked on every text pair. A client's AI-generated draft is not such a request: audit its palette like any other.

## Derive from the domain

1. **Collect colour evidence** from the product's world before choosing: the customer's or the product's own brand, physical artefacts the users handle (forms, instruments, signage, packaging, maps, uniforms, paper stock, tools), the environment where the task happens, and inspected references from `discovery.md`. Name each source.
2. **Pull candidate colours** from that evidence, then build a full semantic set: background, surface (two or three steps), text, muted text, border, primary action, focus, success, warning, danger, plus a dark variant only when the product needs one.
3. **Give each hue one meaning.** Status hues mark status. The accent marks the one thing to act on, not every button. Budget the accent to a handful of elements per screen.
4. **Pair type with the same world:** a display or heading face, a body face, and a mono or numeric face when data matters. Say why the type fits, beyond its name. Never copy another site's exact family. Borrow the role.

## Present 3 to 4 options

```markdown
### Option <n>: <name from its source, e.g. "Survey chart">
Derived from: <specific artefacts or brand>
Tokens: bg #...  surface #...  text #...  muted #...  border #...
        primary #...  on-primary #...  focus #...  success #...  warning #...  danger #...
Type: heading <family, weight>; body <family>; numeric or mono <family>
Contrast (WCAG 2.x): text/bg <ratio> AA pass|fail; muted/bg <ratio>;
        on-primary/primary <ratio>; focus/bg and focus/surface <ratio> (at least 3:1 non-text)
Why it is not an AI default: <the closest default and the concrete difference>
Risk: <where it could fail: legibility, brand clash, dark mode, print>
```

Compute contrast with a real calculation (a script or a checker), never by eye. AA needs 4.5:1 for body text, 3:1 for large text (24 px, or 18.66 px bold) and 3:1 for UI components and focus indicators against their neighbours. Fix or drop any option whose core text pairs fail. Make the options clearly different in temperature, value structure or accent role. Three hue swaps of one layout are not a choice.

Let the user pick, combine or reject. If they delegate, choose one, state the trade-off and record that it was delegated. Write the chosen tokens into the brief and the run record. After the first rendered screen, check it against the defaults again: a palette that looked distinct in hex can still read as generic once laid out.

For a dark, data-heavy interface: three surface steps, three text greys, one accent, status colours, a named chart series and a grey ramp. Derive the ramp in OKLCH from the brand hue so steps look even.
