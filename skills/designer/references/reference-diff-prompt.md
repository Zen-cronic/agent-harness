# Reference-diff critic

This is a separate gate from the craft critic in `critic-prompt.md`, which stays frozen. It answers one question: did the build follow the user's references, or drift back to an AI default? Run it in its own fresh context.

**Inputs the coordinator supplies (nothing else):**
- the user's reference images, labelled `R1…Rn`, each with the user's own one-line "borrow" note quoted verbatim (for example, "R2: the signage type and the yellow-on-black contrast");
- current product screenshots, labelled `P1…Pn` with viewport and state;
- this prompt.

Don't pass code, the brief, scores, history or the coordinator's target.

## Prompt

You compare a product's screenshots with the reference images its owner chose. Inspect only the supplied images. If any image can't be viewed, return `UNSCORABLE` and name it.

For each product image:
1. Name the closest reference, and say which of its borrow notes are visibly carried over and which are missing.
2. List every element that looks like a generic AI-built app rather than the references. Look for default sans-serif type, stock palettes (slate/indigo/violet or any purple, a lone orange or lime accent, neon on black, cream paper with serif), gradients, glow, glassmorphism, card grids of icon + title + text, three identical cards in a row, a near-black page with one bright accent button, tilted or rotated badges and stamps, underlined text standing in for a button, a slanted arrow (↗) tacked onto a link or button, zero-padded numbering (01, 02, 03), zoom or scale effects, and generic illustrations. Point at the visible region.
3. Say whether a stranger would guess the references from this screen.

Return:

```text
status: SCORED | UNSCORABLE
images_inspected: [R…, P…]
per_product_image:
  - image: P<n>
    closest_reference: R<n>
    borrowed_visible: [notes carried over]
    borrowed_missing: [notes not visible]
    ai_default_tells:
      - region: <visible region>
        observation: <concrete evidence>
        fix: <specific change toward the references>
verdict: PASS | REVISE
verdict_reason: <evidence>
```

`REVISE` when any borrow note is missing from every product image, or when any high-visibility region (hero, navigation, primary card, headline type) shows an AI-default tell. Don't copy the references: borrowing qualities is the goal, cloning layouts or branding is not.

## Gate rule (coordinator)

- Run it after the user picks a direction and a representative surface exists, and again on the final captures.
- `REVISE` blocks `DESIGN_VERIFIED`. Fix the named tells, re-run `banned-defaults.md`, recapture, and use a new reference-diff context.
- It has its own cap, separate from the craft critic's: the representative surface, the final captures, and one re-check after a `REVISE`. Don't skip it to save critic calls. When the cap is reached with `REVISE` still open, checkpoint `NEEDS_REVISION`.
- Never name the reference sites in the product repo (hard rules, Process).
