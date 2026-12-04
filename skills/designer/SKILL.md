---
name: designer
description: Design or redesign a product interface end to end: a short interview and brief, an identity (palette, type, motif) derived from the product's own domain, concept art, implementation, a separate agent's screenshot critique, and a final polish pass. A lint and a commit or deploy gate keep generic AI-default patterns out. Use for new UI, redesigns, landing pages, dashboards, design systems, visual critique or polish of an existing interface. Use its brief phase alone when only a brief is wanted.
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: 'node "$HOME/.agents/skills/designer/scripts/design-gate.mjs"'
---

# Designer

<!-- hard-rules:start (copied from skills/designer/hard-rules.md by scripts/sync-agents.mjs. Edit that file, not this block) -->
## Designer hard rules

These rules bind every designer session, every design worker and every design critic. `scripts/sync-agents.mjs` copies this file into the designer SKILL.md and into the design-critic agent, so it is in context the moment either starts. The reasons and the checks are in `references/` (banned-defaults.md, ai-default-avoid.md, palette.md). An item on this list is allowed only when the user or the accepted brief names it with a reason. Record that exception in the design checkpoint and in the repo's `.design-lint.json` allow list.

### Colour
- No purple in any form: violet, indigo, lavender, plum, purple gradients (hue about 250 to 320 degrees), and no blue plus pink pair that reads purple. Screen generated images and sample photos for a purple cast too.
- No orange or lime green as the lone loud accent.
- No warm cream, sand or beige page with a rust, brick, terracotta or oxblood accent, whatever the font.
- No Tailwind slate plus indigo, no stock component-library neutral with one blue accent, no near-black page whose only colour is one bright button.
- No neon glow on black, no rainbow or mesh gradient blobs, no gradient text.
- No low-contrast grey body text. Body text passes WCAG AA on its background. No grid-pattern background with blurred colour orbs.
- Every colour change starts as a 2 to 4 option comparison sheet, never a direct implementation. Name colours in the user's own words.
- A theme picker's swatch shows the page colour and the accent, not only the accent.

### Type
- No Inter, Geist, Roboto, Poppins, DM Sans, Space Grotesk, Manrope or system-ui as the working face, and no browser faces (Georgia, Times New Roman, Arial, Helvetica, Verdana) as a design's fonts, including when they come from a draft.
- Pair a display face with a text face. One family for every role is a default.
- Never copy another site's exact font family. Borrow the role, not the face.
- No italic display serif added as an "elegant" second line.

### Glyphs and copy
- No arrow glyphs on links, buttons or cues: no right arrows, slanted arrows or chevron quote marks. The link text or the clickable card says where it goes. Never tell a worker a straight arrow is fine.
- No middle dot as a separator, and no semicolons in on-screen text.
- No zero-padded numbering (01, 02, 03, Step 01, 01 / 04). Use 1, 2, 3 or no number.
- No filler lines: demo, sample, fictional, illustrative, limits, access, read-only, provenance or dates lines, and no name-and-city taglines. Every caption, chip and label must help the reader act or understand.
- Plain standard terms for labels, states, sections and navigation. No coined metaphors and no domain-jargon labels without an example.
- No AI-default sample names for people, companies, buildings or places, in personas, fixtures, seed data, tests, scripts and on screen. These are the full names a model reaches for first, such as Sarah Chen, Alex Rivera, Priya Patel, Jordan Lee, Dana Whitfield, or John and Jane Doe. The problem is the default, not the name: any real person can have any name. Companies and places count too: Acme, Contoso, Northwind, Globex, Initech, Apex, Summit, Pinnacle, Horizon, Evergreen, anything Harbor, and Maple, Oak or Cedar plus Street or Lane. Test a name: would a model pick it first, or pick it to look diverse? Then pick again. Use plain, specific names a real person or small business would have, and rename everywhere in one change (fixtures, tests, recordings, docs).
- Copy makes sense to a cold reader: name the actor, the action and the result. Lead a tagline with an action.

- No made-up numbers: no count-up counters, unsourced percentage chips or progress bars that track nothing. No invented testimonials or logo strips of companies that do not use the product.
- No stock marketing phrases ("It's not just X, it's Y", "seamless", "at scale", "rapidly evolving landscape").

### Components
- A standalone action is a button, never underlined text.
- No tilted or rotated badges, stamps or labels.
- No grid of identical icon-title-two-line cards, no sparkle or wand icons for AI, no emoji icons, no pill badges on everything, no four sharp corner marks on a frame.
- No raw API output, endpoint paths or JSON in the default view.
- No pulsing live-status dot or status line with no real state behind it.
- No eyebrow pill above the hero ("Introducing v2") and no hype badges ("Most popular", "AI-powered"). A badge states a fact the reader can check.
- No gradient or shimmering buttons, rotating border beams, hover lift on every card, cards nested in cards, or a cursor spotlight.
- No coloured left stripe whose hue changes card to card. A status edge with one meaning per hue is fine.
- No bento grid that only breaks plain text into boxes, and no fake terminal window or "ask AI anything" bar the product does not need.
- A filled or outlined pill that starts a left-aligned row sits about a fifth of its radius past the text edge, so it reads as aligned. Only a text-only button aligns by its label.
- A product footer looks like a real product's, with link columns and a copyright line.

### Motion and effects
- No zoom on hover or entrance, no scroll-driven zoom or parallax, no staggered fade-up on every section, no slow pan-and-zoom on stills.
- No glassmorphism or backdrop blur, no glow or coloured shadows, no heavy rounded shadow on every card.
- Every motion has a reduced-motion version and comes from the product's own world.

### Images
- No stock 3D blobs, isometric illustrations or generic AI hero art. A generated or sample image that drifts to purple or neon gets trimmed, recoloured or swapped.

### Process
- Read every reference file the brief names before designing. In a worker brief, quote each ban whole and never grant an allowance the rules do not give.
- Run `node ~/.agents/skills/designer/scripts/design-lint.mjs <repo root>` before returning screenshots, before every critic call, and before any commit or deploy. Fix every hit or add it to `.design-lint.json` with the reason.
- A critic checks every rule above against the screenshots and never proposes a banned pattern as a fix.
- Apply a change to every page and surface, and when a feature, section or name is removed, remove every mention of it.
- Show variants on the real pages for the user to pick. Compare look options on the product's real key screen, side by side at one scale with the same content. The pick is binding.
- Taste calls belong to the user. At each decision point (references, palette and type, the hero look, whether an output looks on-brand, what to show first), stop that line of work and bring 2 or 3 options as images with full paths, one line each on the trade-off, your recommendation, and what stays blocked until the pick. Keep doing independent work while you wait. Never mark an output "approved" or "on-brand" yourself.
- Every designer report ends with a "Pending decisions" list: each open decision, its options, your recommendation and what it blocks, or "None pending".
- Never write the name of a site used as inspiration into the product repo: code, comments, commits, README or docs.
<!-- hard-rules:end -->

Turn the user's taste and the product's world into a distinctive, useful interface, with visible proof at each step. `<skill>` is this skill's folder.

## Start at the right phase

- **Brief only:** interview, identity options and the brief. Stop at `BRIEF_READY`. Do not implement.
- **Design, redesign, build:** all phases below.
- **Critique or polish an existing UI:** read its current state and accepted brief first. Keep its purpose and the user's earlier choices. Do not force a new identity.

Record the deliverable, scope, earlier approvals, phase, budget and available tools in the checkpoint (`references/checkpoint.md`). Reuse approvals and answers. Product code stays in the product repo. Design notes go in its `docs/design/`.

## 1. Brief

Interview the user with `references/interview.md`: a medium round on overall look, feel and motion, then a high round on components, states, micro-interactions and transitions. Honour `quick`, `medium` or `high` depth, and "stop", "go deeper" or "skip". Then write the brief with `references/brief.md`: audience and primary task, intended feeling, likes and dislikes, composition, component inventory with realistic content, states, motion, assets, accessibility, and a proof plan (routes, viewports, states to capture).

## 2. Identity from the product's domain

Derive the identity from the product's own world, not from a gallery: the artefacts its users handle (forms, instruments, signage, packaging, maps, receipts, uniforms), where the task happens, and any real brand colours.

- **Palette:** `references/palette.md`. Present 3 to 4 options, each with hex tokens for the full semantic set, computed WCAG contrast results, the domain sources it comes from, and why it is not an AI default. The user picks.
- **Type:** a display face and a text face (plus a numeric or mono face when data matters) that fit the same world, with the reason.
- **Motif:** one signature move from the domain (a texture, a shape, a way content moves) that serves the task. Starting points in `references/motifs.md`.
- **Words:** a vocabulary table of plain, standard terms for every label, state and section (`references/cold-reader.md`).

## 3. Concept art

Before building, make one or two concept frames of the representative screen when imagery or a strong visual idea is in play: generated images (`references/media.md`, `references/tools.md`) or a quick static mock. Check each against the hard rules (purple cast, generic AI art, baked-in text) and show it to the user. Keep an asset manifest for anything that ships.

## 4. Build

Build one representative working surface first, then expand. Delegate bounded implementation to a worker with the accepted brief, the owned paths, realistic content and the checks. Every worker brief quotes the hard rules whole and pastes the relevant rule text rather than pointing at this skill. Workers preserve other agents' changes and return screenshots and receipts. The coordinator writes the checkpoint. When a recorder or test suite drives the surface, keep its element ids, field names and test hooks stable.

Run `node <skill>/scripts/design-lint.mjs <repo root>` (opt in with a `.design-lint.json` at the repo root, even an empty `{}`) and the eye checks in `references/banned-defaults.md` and `references/ai-default-avoid.md` before returning screenshots.

## 5. Independent critique

Follow `references/iteration-policy.md`. Each assessment is a **new session** with only the fixed prompt in `references/critic-prompt.md`, the current screenshots named by absolute path, and neutral labels. Use the `design-critic` agent when available: it carries the hard rules and returns `rule_hits`. Never pass it code, the brief, earlier critiques, scores or your target. Default cap: an initial assessment plus two revision rounds. Run every suggested fix through the hard rules before it reaches a worker. Keep the idea and drop a banned form.

A screenshot cannot prove working controls, accessibility or smooth motion. Verify those separately.

## 6. Polish and deliver

- **Subtract first:** redundant explanation, repeated labels, extra containers, competing accents, decoration that hides the task. Then colour status by meaning and replace a paragraph with one visual where it helps.
- **Site-wide by default:** "more colour", "too bland", "too much text" and "crammed" apply to every page. List the routes and capture each after the change. A section with more than about 60 words of body text and no visual is a finding.
- **Sweep on every rule or product change:** when a rule, label, name or feature changes, grep every user-facing source (UI, model prompts that write user-facing text, README, captions) in the same turn and report hits before and after.
- **Cold-reader check** on all visible copy in scope (`references/cold-reader.md`).
- **Verify** the primary task, responsive layouts at the target viewports (no horizontal scroll on phones), keyboard and focus, loading and error states, console errors, media fallbacks, reduced motion, and the project's build and tests.

Return the paths or preview, concise changes and reasons, before and after screenshots, checks run (including whether the critique was independent), remaining gaps, and the checkpoint status. A critic score is a subjective craft signal, never a usability study.

## Gate

`scripts/design-gate.mjs` is a hook run before each Bash command. In a repo with a `.design-lint.json`, it blocks `git commit`, `git push` and production deploy commands (`vercel --prod`, `vercel deploy`, `netlify deploy --prod`, `fly deploy`, `wrangler deploy`, `firebase deploy`) while the lint has blocking hits. The frontmatter above registers it when this skill is invoked in Claude Code. To make it permanent for a project, add the same hook to `.claude/settings.json` (README, "Hooks"). Fix a hit, or add an allow entry with a reason to `.design-lint.json`.

## References

| File | Use |
|---|---|
| `references/interview.md` | Interview rounds and depth |
| `references/brief.md` | Brief template |
| `references/palette.md` | Domain-derived palette options and contrast |
| `references/banned-defaults.md` | Build-time default check, with greps |
| `references/ai-default-avoid.md` | Layout, component and copy patterns that read as AI-made |
| `references/motifs.md` | Reusable motif patterns |
| `references/media.md`, `references/tools.md` | Concept art, image and video generation, asset manifest |
| `references/critic-prompt.md` | The fixed critic prompt |
| `references/iteration-policy.md` | Critique rounds, caps and stop rules |
| `references/cold-reader.md` | Copy check for first-time readers |
| `references/checkpoint.md` | The design run record |
