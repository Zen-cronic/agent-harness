# Banned defaults: a build-time check

`palette.md` keeps AI defaults out of the proposals. This file keeps them out of the built interface. Warning about defaults at proposal time is not enough: a build that had a good brief, its own fonts and palette, still drifts toward default fonts, colours, zoom-ins and component patterns screen by screen. The result has to be checked.

**Who runs it:** the implementing worker before returning screenshots. The coordinator again before any critic call and before `DESIGN_VERIFIED`. `design-lint.mjs` automates the lines a script can check. The rest are eye checks.

**Companion checks:** `ai-default-avoid.md` covers layout, component and wording patterns these greps miss. `slop-patterns.md` lists the stock habits of AI-made pages (ping dots, coloured left stripes, bento grids, logo marquees, fake testimonials and counters). Read it at the start of every designer run and run its eye checks at the same points.

**Exception rule:** an item is allowed only when the accepted brief names it with a reason (for example, the customer's brand font). Record each exception in the run record and in `.design-lint.json`, and don't argue an exception the user chose.

## The list

| Area | Banned unless the brief names it | Why it reads as default |
|---|---|---|
| Type | Inter, Geist, Roboto, Poppins, DM Sans, Space Grotesk, Manrope, or `system-ui` / `sans-serif` as the working face, one family for every role, browser faces (Georgia, Times New Roman, Arial, Helvetica, Verdana) as a design's fonts | The model's first pick. It shows when the brief's display or mono faces exist but are not used |
| Type | Families, weights or sizes that are not brief tokens, ad-hoc pixel font sizes outside the scale | The design system decays into defaults screen by screen |
| Colour | Hex or HSL values that are not brief tokens, Tailwind palette classes (`slate-`, `gray-`, `zinc-`, `indigo-`, `violet-`, `purple-`), stock component-library neutral with one blue accent | Default themes return through utility classes even when tokens exist |
| Colour | Purple in any form, a blue and pink pair that reads purple, orange or lime as the lone accent, neon glow on black, warm paper with a rust accent | The presumed defaults in `palette.md` |
| Motion | Zoom on hover or entrance (`scale(1.02)` to `scale(1.1)`, `hover:scale-*`), scroll-driven zoom or parallax, staggered fade-up on every section | Motion should come from the domain (a door rolling up, a dial turning), not a library preset |
| Motion (video) | Auto-zoom on every click, slow pan-and-zoom on stills, zoom-punch transitions | Zoom only where a small detail would otherwise be unreadable |
| Effects | Gradient text, glow or coloured shadows, glassmorphism (`backdrop-filter: blur`), mesh or blob backgrounds, a big rounded shadow on every card | Generic "AI app" surface |
| Components | A card grid of icon, title and two lines, sparkle or wand icons for AI, emoji as icons, any arrow glyph as decoration, pill badges on everything | Template layout that ignores the domain's own artefacts. Let the link text or the whole clickable card say where it goes |
| Numbering | Zero-padded ordinals in labels, headings, steps, list markers and captions ("01", "Step 01", "01 / 04"), CSS `decimal-leading-zero` | Use plain numerals ("1", "Step 1 of 5") or no number. Dates, times, codes, ids and file names that must sort are exempt |
| Assets | Stock 3D blobs, isometric illustrations, generic AI hero art, unlicensed logos, generated images, textures or sample photos with a purple or neon cast | Prefer real product captures, domain photos, or generated images grounded in the brief's artefacts (`media.md`) |

## How to check

`node ~/.agents/skills/designer/scripts/design-lint.mjs <repo root>` covers fonts, purple colours, Tailwind defaults, hover zoom, blur, gradient text, arrow glyphs, middle dots, zero padding, filler lines and stock names. For the rest, from the front-end root:

```bash
# every font family must be a brief token
grep -rhoE "font-family:[^;]+" src dist 2>/dev/null | sort | uniq -c | sort -rn
# raw hex outside the token file
grep -rnoE "#[0-9a-fA-F]{6}\b" src --include=*.css --include=*.tsx --include=*.ts | grep -v tokens
# grey utility classes that bypass tokens
grep -rnE "\b(bg|text|border)-(gray|zinc|neutral)-[0-9]+" src
```

Then check the screenshots: the display face, the mono face and each palette token appear where the brief puts them. A token that exists in CSS but never shows on screen is a drift, not a pass. For a film, list every zoom in the shot plan with its reason.
