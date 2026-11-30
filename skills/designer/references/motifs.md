# Motif library

Reusable motif patterns that hold up on shipped products. Check this list before inventing a texture, glyph or scroll scene, then adapt the motif to the new product's own tokens and marks. Copy the idea and its guard rails, never another product's colours or copy.

Each entry gives what it is for, when to use it, how it goes wrong, and how to build it.

## Grain dissolve canvas

- **For:** a hand-made, tactile ground behind a hero or closing band, instead of a gradient blob.
- **Use when:** the page needs warmth or texture and the brand has two or three colours of its own to paint with.
- **Goes wrong:** borrowed or glow hues; texture behind anything that carries meaning (a status, a number); a texture image that becomes the largest paint and slows the page; a logo or small text sitting on the stipple.
- **How:** paint once on a `<canvas>` after first paint (idle callback; repaint only when the width changes). A colour sweep fades through a mask; near the mask's edge, keep or drop each pixel by comparing the mask with deterministic hash noise, so the colour breaks into stipple. Paint at half the CSS pixel size so each grain is about 2 px. Read colours from the token file at paint time, keep the canvas `pointer-events: none` and below the copy, and fade it in with opacity.
- **Lesson:** when the user likes a texture's shape but not its colours, change only the colours.

## Clear space for a mark over texture

- **For:** keeping a logo or small text legible on a busy ground (clear space and figure-ground contrast).
- **How:** set the lockup on a small plate (a pill in the card colour with a hairline ring), move the mark to a clear part of the band, or mask the texture under it.

## A drawn chevron instead of a text arrow

- **For:** link and button affordances that look designed rather than generated, when a "go" cue is truly needed.
- **Goes wrong:** a font arrow that changes with the typeface, sits off the baseline, or repeats on every link.
- **How:** an inline SVG chevron in a 16 px box (path `M6 3.5 10.5 8 6 12.5`), `stroke: currentColor`, round caps and joins to echo the product's mark, `aria-hidden="true"` and `focusable="false"`. Nudge it 2 px on hover. Prefer no cue at all when the text already says where it goes.

## Scattered inputs that gather into one view

- **For:** a hero that shows the product's raw material (messages, receipts, lines of conversation) and then gathers it into the thing the product makes from it.
- **Use when:** the story is "many small inputs become one useful view", and a sticky panel below can receive them.
- **Goes wrong:** cards left half transparent when a scroll timeline records them mid-entrance; cards over the headline; motion on phones or with reduced motion.
- **How:** absolutely placed text-only cards with a slow idle drift. One scrubbed scroll timeline fades the hero copy and moves each card to the panel's centre with fixed start values. Run it only when motion is allowed and on wide screens (`matchMedia`).

## Hub and tiles

- **For:** several surfaces or devices that share one core, so the section reads as a system rather than a four-up feature grid.
- **How:** the product mark as the hub, a line from it, and one tile per surface with a small icon drawn in the same stroke as the mark. Two columns, then one, on narrow screens.

## One thing per step

- **For:** step-throughs and live panels a visitor reads in seconds.
- **How:** each step shows only what it needs: the content, one count and one plain sentence. Secondary stats move out. The panel's layout stays fixed between steps.

## Tokens from the product, and colour as meaning

- **For:** a marketing page, film or thumbnail that must not drift from the app.
- **How:** generate the page's CSS custom properties from the app's theme file with a script that has a `--check` mode, and fail the build when they differ. Give each hue one meaning (do this, not yet, verified). Decoration and captions stay neutral.
- **Watch for:** comments and docs that still describe an old colour after a change.
