---
name: designer
description: Design or redesign a product interface end to end: a short interview, reference research, an identity (palette, type, motif) derived from the product's own domain, a brief, implementation, fresh-context screenshot critique with a reference-diff gate, and a final polish pass, with human decision checkpoints for taste calls. A lint and a commit or deploy gate keep generic AI-made patterns out. Use for new UI, redesigns, landing pages, dashboards, design systems, generated product imagery, visual critique or polish of an existing interface, and printed and PDF reports in the product's own theme. Use its brief phase alone when only a brief is wanted.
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

These rules bind every designer session, every designer worker and every design critic. `scripts/sync-agents.mjs` copies this file into the designer SKILL.md and into the designer and design-critic agents, so it is in context the moment any of them starts. The reasons and the checks are in `references/` (banned-defaults.md, ai-default-avoid.md, slop-patterns.md, palette.md). An item on this list is allowed only when the user or the accepted brief names it with a reason. Record that exception in the design checkpoint and in the repo's `.design-lint.json` allow list. Private notes may add bans. They never loosen one.

### Colour
- No purple in any form: violet, indigo, lavender, plum, purple gradients (hue about 250 to 320 degrees), and no blue plus pink pair that reads purple. Screen generated images and sample photos for a purple cast too.
- No orange or lime green as the lone loud accent.
- No warm cream, sand or beige page with a rust, brick, terracotta or oxblood accent, whatever the font.
- No Tailwind slate plus indigo, no stock shadcn neutral with one blue accent, no near-black page whose only colour is one bright button.
- No neon glow on black, no rainbow or mesh gradient blobs, no gradient text.
- No olive or oak green-brown as the main colour.
- Every colour change starts as a 2 to 4 option comparison sheet, never a direct implementation. Name colours in the user's own words.
- A theme picker's swatch shows the page colour and the accent, not only the accent.

### Type
- No Inter, Geist, Roboto, Poppins, DM Sans, Space Grotesk, Manrope or system-ui as the working face, and no browser faces (Georgia, Times New Roman, Arial, Helvetica, Verdana) as a design's fonts, including when they come from a client's draft.
- Pair a display face with a text face. One family for every role is a default.
- Never copy a reference site's exact font family. Borrow the role, not the face.
- No italic display serif added as an "elegant" second line.

### Glyphs and copy
- No arrow glyphs on links, buttons or cues: no → ↗ ↘ › ». The link text or the clickable card says where it goes. Never tell a worker a straight arrow is fine.
- No middle dot (·) as a separator, and no semicolons in on-screen text.
- No zero-padded numbering (01, 02, 03, Step 01, 01 / 04). Use 1, 2, 3 or no number.
- No filler lines: demo, sample, fictional, illustrative, limits, access, read-only, provenance or dates lines, and no name-and-city taglines. Every caption, chip and label must help the reader act or understand. One exception: when sample companies or people could pass for real, one plain line says they are made up, once per page or once in the header, and once early in a product video. That line is a disclosure, not filler. A sample chip on every card is still banned.
- Plain standard terms for labels, states, sections and navigation. No coined metaphors, no domain jargon labels, no "twin"-style metaphors. Header, footer, nav and button labels use the words real products use (Sign in, Account, Runs, Check again), and the account area reads as a signed-in user. No coined labels such as "Run and receipts" or "Recompute from the pinned copy".
- No AI-default names for people, companies, buildings or places in personas, fixtures, seed data, scripts, voice-over and on screen. A first name alone counts: Dana, Priya, Maya, Leah, Marcus, Sarah, Alex, Jordan, Elena, Kemi and the full stock names (Dana Whitfield, Sarah Chen, Alex Rivera, Priya Patel, Jordan Lee, Marcus Vance, Elena Rostova, Liam Thorne, John or Jane Doe). Companies and places count too: Acme, Northgate, Northwind, Contoso, Globex, Initech, Summit, Apex, Evergreen, Pinnacle, Horizon, Harbor/Harbour-anything, Maple/Oak/Willow/Cedar + Court/Street/Lane, Kettle & Crumb-style cute shop names. Test before using a name: would a model pick it first, or pick it to signal diversity? If yes, pick again. Use plain, specific, unglamorous names a real person or small business would have, and never reuse a name across concurrent projects. Rename everywhere in one change: fixtures, tests, recorded replays (re-record rather than edit recorded evidence), docs, captions and the script.
- Read what the code does before you word a button, status, error or empty state. The label promises only what the handler really does, a status names only a step that has really happened, and an error says what was and wasn't saved. If the code can't back the sentence, change the sentence or report the gap.
- Copy makes sense to a cold reader: name the actor, the action and the result. Lead a tagline with an action.
- Introduce every person with their role at first mention, on each page and in a video: "Odette, who approves changes at the hardware shop", never a bare "Odette".
- Video captions, cards, chips and end cards use the defining sentence on screen and in the voice in the same words, are written from the script, stay up for their reading time (characters / 15 + 0.5 s, at least 3 s, about 12 words at most), give one figure per claim in every channel, and define a term in the sentence that first uses it.

### Components
- A standalone action is a button, never underlined text.
- No tilted or rotated badges, stamps or labels.
- No grid of identical icon-title-two-line cards, no sparkle or wand icons for AI, no emoji icons, no pill badges on everything, no four sharp corner marks on a frame.
- No raw API output, endpoint paths or JSON in the default view.
- A filled or outlined pill that starts a left-aligned row sits about a fifth of its radius past the text edge (about 4 px on a 40 px pill), so it reads as aligned. Only a text-only button aligns by its label.
- A product footer looks like a real product's, with link columns and a copyright line.
- The first screen a user sees carries one clear message and one action. Key facts come first and scan at a glance. Secondary metrics, method, hashes and fingerprints sit behind an expand or a link. Rows that differ only by a timestamp collapse into one summary row that expands, and a row's body never repeats the time its time column shows.
- A status badge and its row text say the same thing. A row titled "Contract rules allow the step" never carries a "Denied" badge. Derive both from one status field.

### Motion and effects
- No zoom on hover or entrance, no scroll-driven zoom or parallax, no staggered fade-up on every section, no Ken Burns on stills.
- No glassmorphism or backdrop blur, no glow or coloured shadows, no heavy rounded shadow on every card.
- Every motion has a reduced-motion version and comes from the product's own world.
- An edit to a 3D model is measured from every working angle, before against after, with `visual-check.py views`, and kept only when no angle got worse. Fix the model, never the camera, the light or the crop. A rendered animation passes `visual-check.py video` before it is shown. Method: references/visual-measurement.md.

### Images
- No stock 3D blobs, isometric illustrations or generic AI hero art. A generated or sample image that drifts to purple or neon gets trimmed, recoloured or swapped, even if the client will replace it.
- Generated art (concept rounds, mascots, spot illustrations, thumbnails) is palette-locked. The palette goes in as hex values through an endpoint's colour parameters, plus an approved style reference image. Prompt the construction (flat, two-tone, no outline, plain background), never mood words or "3D", "glossy", "glow" or "vibrant". Measure the output's hues and snap it to the token hexes before it reaches a sheet. Colour stays a small share of the frame (about 0.5 to 10%). Recipe: references/generated-art-off-default.md.
- A character family shares one construction rule (one-hue body, same-hue shade, one highlight, no outline, ink limbs, the same proportions), and each member keeps its own body colour or value so the members can be told apart at 48 px. Draw every face state the product uses. Ship characters and logos as hand-built SVG from the tokens; generated images are sketches. Read the repo's real stack and theme files before naming token outputs, and generate every platform file from one `tokens.json`. Order and worked steps: references/generated-art-off-default.md, section 4.
- Photoreal product imagery (a brand's product, alone or on a generated person) is not palette-locked. It follows the brand's own photos and the fidelity, scale, realism and native-size checks in references/generated-product-imagery.md. The user, not an agent or a critic, decides that an output is on-brand.
- Compare look options on the product's real key screen, restyled side by side at one scale with the same content, and print each screen's measured colour share (`art-palette.mjs`). Don't quote an estimated share.
- Concurrent projects by the same person, which one viewer may see side by side, look clearly different: logo shape and silhouette, colour, type, thumbnail and gallery layout, video end card and diagram style. Check a new mark beside each sibling project's mark at 16, 32 and 48 px before it ships. A critic flags any pair that could pass for one family.
- Gallery and portfolio photos show whole (no crop, no zoom) up to a size cap, open full size on click, and every photo slot offers upload, restore sample and remove. Editable text offers Restore original the same way.

### Slop patterns
The catalogue of AI-made page habits (references/slop-patterns.md, 22 patterns, with the conflicts against the rules above) adds these bans:
- No pulsing live-status dot or status line with no real data behind it.
- No coloured left stripe whose hue changes card to card. A status edge with one meaning per hue is allowed.
- No gradient or shimmering button, no rotating border beam, no hover lift on every card, no card nested in a card, no cursor spotlight.
- No eyebrow pill above the hero ("Introducing v2"), no hype badges ("Most popular", "AI-powered", "10x faster").
- No low-contrast grey body text. Body text passes WCAG AA on its ground.
- No hand-drawn marker underline on one headline word, unless the product's own hand-made object world calls for it and the brief says why.
- No bento mosaic or tile grid that only breaks simple text into boxes.
- No made-up numbers, count-up counters, unsourced delta chips or progress bars tracking nothing.
- No scrolling logo strip of companies that don't use the product, no invented testimonials (nor Marcus Vance, Elena Rostova or Liam Thorne as sample names).
- No "It's not just X, it's Y" copy or stock marketing phrases ("rapidly evolving landscape", "seamless", "at scale").
- No grid-pattern background with blurred colour orbs, no five-accent colour soup.
- No emoji or sparkle at the start of headings, callouts or the brand mark, no sparkle cursor trail or click burst.
- No pricing row, fake terminal window (traffic-light dots, npm install) or "Ask AI anything" bar the product doesn't need.
- No JetBrains Mono as the default mono unless the brief names it. Never install or link a template kit that ships these patterns.

### Process
- Every designer run reads references/slop-patterns.md at its start, brief phase included, and its brief or critique states which slop patterns it checked (by number) and any the brief allows, with the reason. A critic reports a hit as "Slop: <pattern>".
- Read every reference file the brief names, by absolute path, before designing. In a worker brief, quote each ban whole and never grant an allowance the rules don't give.
- Run `node ~/.agents/skills/designer/scripts/design-lint.mjs <repo root>` before returning screenshots, before every critic call, and before any commit or deploy. Fix every hit or add it to `.design-lint.json` with the reason.
- A PDF or printed report follows references/print-and-pdf-reports.md. Run `node ~/.agents/skills/designer/scripts/pdf-lint.mjs <report.pdf>` on every rendered PDF, and give every page image to a fresh critic and an independent cold-reader pass before anyone outside the session sees it.
- A critic checks every rule above against the screenshots and never proposes a banned pattern as a fix.
- Apply a change to every page and surface, and when a feature, section or name is removed, remove every mention of it. Feedback on one project applies to every concurrent project of the same person by default: apply it to each one, or say in the same reply why one is exempt.
- Before showing screens or video frames to the user, run a cold-reader pass on each one alone: what is this screen for, who is each person, what time is it, what do I do here. Fix what a stranger would ask before the user has to.
- Show variants on the real pages for the user or client to pick. The pick is binding.
- Never write a reference site's name into the product repo: code, comments, commits, README or docs.
<!-- hard-rules:end -->

Turn the user's taste and the product's own world into a distinctive, useful interface, with visible proof at each step. `<skill>` is this skill's folder (installed at `~/.agents/skills/designer`). The method runs in three phases, Discover, Define and Deliver, with a fresh-context critic and human decision checkpoints between them. `references/` paths are relative to this skill.

## Private notes

Before the interview and the brief, read every Markdown file in `~/.config/agent-harness/notes/global/designer/` when that folder exists, in the order its README gives. Then read `notes.designer` from `~/.config/agent-harness/<project>.json` when it is set, where `<project>` is the current project's name. Notes add references, case studies and stricter bans. They never loosen a hard rule. When neither exists, run the skill as written. Never copy a note's names or quotes into the product repo.

## Start at the right phase

**Read first, every phase (brief included):** [references/slop-patterns.md](references/slop-patterns.md), the catalogue of AI-made page patterns to build against, together with [references/banned-defaults.md](references/banned-defaults.md) and [references/ai-default-avoid.md](references/ai-default-avoid.md). Read them before the first design decision of every run, including a brief-only, critique-only or polish run. The brief, the worker report and every critique state which slop patterns were checked (by number) and any the brief allows, with the reason.

- **Brief only:** interview, references, identity options and the brief. Stop at `BRIEF_READY`. Do not implement.
- **Design, redesign, build:** all phases below.
- **Critique or polish an existing UI:** read its current visual state and accepted brief first. Keep its purpose and the user's earlier choices. Do not force a new identity.

Read the project instructions, the existing implementation or diff, accepted references, and the `prompt-scars` skill's notes before writing new agent prompts. Resolve the real project git root and workspace. Product code stays in the product repo. Design notes go in its `docs/design/` unless the project names another place.

Record the deliverable, mutation scope, approvals already given, phase, reference inputs, budget and tool capabilities in the checkpoint ([references/checkpoint.md](references/checkpoint.md)). Reuse approvals and answers. A visual direction choice is separate from changing the product concept: do not reopen a locked concept. Missing optional media tooling never blocks reference research, a brief, or ordinary UI work.

When invoked as a worker, execute only the assigned packet and return to its coordinator. Do not start another designer orchestration.

## Discover

Interview the user first with [references/interview.md](references/interview.md): a medium round on overall look, feel and motion, then a high round on components, states, micro-interactions and transitions. Honour `quick`, `medium` or `high` depth (default medium then high), and "stop", "go deeper" or "skip". Reuse recorded answers. Don't re-ask.

Read [references/discovery.md](references/discovery.md). Use a screen-and-flow library for product screens, landing-page and site galleries for composition and visual range, and motion galleries for transitions, plus any sources the private notes list. Inspect the actual images and the specific sites. Present a short, linked selection saying exactly what to borrow from each. A gallery homepage alone is not a reference.

Go broad with concise design territories before detailed specs. Invite the user's reactions while direction is open, and keep doing independent reference work while you wait. A chosen aesthetic, or an instruction to choose, is enough direction to proceed. Seeds from a real random source widen variation. They do not guarantee originality. Keep bold options in the set, each with a clear way to build it.

For content-driven hero motion, guest onboarding or recommendation interfaces, motion should explain the product, onboarding should lead into the promised job, and a selected result needs a defensible reason and an honest completion state. Carry those limits into the worker brief.

## Define

Derive the identity from the product's own world, not from a gallery: the artefacts its users handle (forms, instruments, signage, packaging, maps, receipts, uniforms), where the task happens, and any real brand colours.

- **Palette:** [references/palette.md](references/palette.md). Present 3 to 4 options, each with hex tokens for the full semantic set, computed WCAG contrast results, the domain sources it comes from and why it is not an AI default. The user picks. The generic AI look is listed in the hard rules: purple in any form, orange or lime as the lone loud accent, warm paper with a rust accent, slate plus indigo, neon on black, rainbow blobs. A reviewer who calls a design "AI-made" has seen one of these.
- **Type:** a display face and a text face (plus a numeric or mono face when data matters) from the same world, with the reason.
- **Motif:** one signature move from the domain (a texture, a shape, a way content moves) that serves the task. Starting points in [references/motifs.md](references/motifs.md).
- **Words:** a vocabulary table of plain, standard terms for every label, state and section ([references/cold-reader.md](references/cold-reader.md)).

Write the brief with [references/brief.md](references/brief.md). Record each user-named reference with the user's own one-line borrow note, because the reference-diff gate reads those notes. Keep the emotional premise while deciding composition, type, density, colour, imagery and interaction. Write a concise build prompt, then build one representative working surface before expanding.

### Standing rules for copy and structure

- **Plain terms.** Labels, state names, section names, navigation and copy use standard industry vocabulary. A coined metaphor or brand term is allowed only when the author explicitly asks for it. Domain-jargon category labels count too: pair every measured-category label with an example in the UI ("1 unsure word", such as "I think" or "maybe"). Change the display text and the model prompts that write user-facing text. Keep data and API keys. Put the banned terms and house style in every user-facing system prompt, with a test (the "Model-written copy" row in `ai-default-avoid.md`).
- **Real-sounding sample names.** No stock AI-default names for people, companies or places, in personas, fixtures, scripts or placeholder data. Use simple, real-sounding names that are easy to say aloud, and vary them across projects. The list and grep are in `ai-default-avoid.md`.
- **Copy for cold readers.** A headline, tagline, section lead or thumbnail line makes sense to someone with zero context. Name the actor, the claim and the consequence. Don't write a clever compressed slogan. Read it as a stranger: if decoding it needs the product, expand it.
- **Lead the tagline with an action.** A strong hook is one plain sentence that names the action and the twist, often as verbs. Replace a passive description with what the reader does and gets.
- **One canonical one-liner.** Keep the tagline, the one-line description and the audience list in one canonical copy record (the project's README, brief or state file). The landing hero, the repository description, any store listing, the README's first line and any video title card copy it word for word. A change to one is a change to all, made in one pass, and the reply lists each surface updated. Thumbnails are on the list: when the tagline changes, re-render them with the new line. Name the general job and a broad audience, not one scenario. The pitch names the person who uses the product, not the company that sells or runs it.
- **Cut filler labels.** Every caption, chip, tag, footer line and button helps the reader act or understand. Drop file sizes, record-kind labels, access-mode notes, ids and controls a visitor can't use, then compact the layout they leave behind.
- **Outcome cards and failure states.** After an outcome, a card shows the outcome only: test controls, ids and a second test value move to the detail page, and each noun is named once per card. Every failure state says why in one plain clause. Use the plain fact over a metaphor.
- **A standard product footer.** A public app's footer looks like a real product's: the wordmark and tagline, link columns under clear headings (Product, Get started, About or Developers with the source code and licence), a short "Built with ..." line in plain text, and a copyright line. Columns on desktop, a stacked list on phones. Study 3 to 5 real product footers from the product's own category first and record what to borrow from each.
- **The start-here path is a button.** A guided start route ("Start here", "Try it in 5 steps") is a call-to-action button in the top nav and the footer, not only a text link. On phones it stays reachable without crowding the bottom nav. If the app hides its chrome in filming mode, the button hides with it.
- **Clean URLs.** The bare domain opens the start view. Links, the README and any video end card never show `.html` (`/start`, not `/start.html`). A CDN rewrite is enough (design-lint `html-link`).
- **Messages and requests to act.** A screen that is a message someone receives (a notice, an approval request, an email, a text) is framed as that message: a clear container with the sender, the recipient, the purpose and the action. It never looks like a narrow broken layout, and the sender's evidence stays on its own view. When the product asks a person to approve or act, the request also arrives on a real channel (an email or a text), and a product video shows it arriving.
- **Cold-reader acceptance check.** Apply [references/cold-reader.md](references/cold-reader.md) to all visible copy in scope: FAQ, controls, settings, statuses, errors and metric labels as well as headlines. Record each phrase and its revision, a first-time-reader paraphrase and the review mode. A routine edit needs a scoped self-review. An explicitly requested independent test needs a fresh context with only the visible copy or screenshots and a neutral task. Never call a self-review independent. For a pass across several surfaces, fix the vocabulary table first. It binds the UI, model prompts, README and captions.

### Worker briefs

Delegate bounded implementation to the `designer` agent or another implementation agent, with the accepted brief, owned paths, current constraints, realistic content and the checks. It must know other agents may be editing and must keep their changes. The coordinator writes shared checkpoints. Workers return artifacts and receipts. A worker that cannot start critics returns the capture packet to the coordinator.

- Every worker brief includes `banned-defaults.md`, `ai-default-avoid.md` and `slop-patterns.md` by absolute path, quotes the hard rules whole, and makes the brief's fonts, palette tokens and motion binding. References alone do not stop drift to AI defaults.
- When this skill already gives the answer (site-wide colour and density, the density check, the comparison sheet, plain terms), paste that rule's text into the brief. Workers act on what the brief quotes, not on a pointer.
- Quote a ban whole and never write an allowance the rules don't give. A brief that says "a straight arrow is fine" gets an arrow shipped.
- When a recorder or test suite drives the surface, freeze the interface contract: keep every element id, form-field name and class hook those consumers bind, and report the selectors and view-switching steps back. Polish within the structure. A structural DOM change forces a recorder rewrite.

### Variations and change requests

Check [references/motifs.md](references/motifs.md) before inventing a texture, glyph or scroll scene, and [references/video-and-thumbnails.md](references/video-and-thumbnails.md) when the identity carries into a video or thumbnail. Thumbnails are legible first: a short question or claim, one visual, at most 3 text elements, checked at 320 px.

- **User-named references:** record each URL with what to borrow and what not to copy. Name them only in private notes or design docs outside the product repo.
- **Variation round:** when a choice is open or a request is ambiguous, show 2 to 4 variations as side-by-side screenshots at 1440 and 375, before and after. Render them on the real pages with real content, never as a text question. Record the pick and drop the rest. When a client is choosing, ship the switcher to editors in production with a share link per combination ([references/portfolio-sites.md](references/portfolio-sites.md)).
- **Comparison first for every colour change, even unasked.** Any palette, background, band, gradient or accent change starts as a 2 to 4 option sheet, never as a direct implementation. Sheets settle in one reply. Direct colour passes come back.
- **Name colours in the user's words.** Keep a glossary in the brief and the checkpoint: token, hex and the user's word for it ("secondary green = the bright `--action` #c9ff3d"), so nobody guesses which green.
- **Change requests:** the user sends a screenshot and a short note. Quote their words in the worker brief, make one change per request, and send back before and after screenshots of that change.
- **Order:** the user picks first, then a fresh critic checks the picked direction. A critic can refine a pick, never overturn it.
- **Video uses the same loop:** frame grab and note, fix, re-render, then check the changed frames.

For a report, results page, FAQ with videos or any page heavy with numbers, charts and text, use [references/text-and-chart-heavy-layout.md](references/text-and-chart-heavy-layout.md). For a portfolio, a client-editable template or a site where a client picks the design, use [references/portfolio-sites.md](references/portfolio-sites.md). For a whole site's motion, colour tokens and image set, use [references/site-system.md](references/site-system.md). Never write a reference site's name into a product repo: not in code, comments, commit messages, README or docs.

### Fresh visual critique

Read [references/iteration-policy.md](references/iteration-policy.md) as coordinator. Each assessment is a **new context** with only the unchanged [critic prompt](references/critic-prompt.md), the current screenshots named by absolute path, optional neutral reference images and minimal labels. Use the `design-critic` agent when available: it carries the hard rules and returns `rule_hits`. Never pass it code, the brief, strategy, effort, earlier critiques, score history or your stopping target. Default cap: an initial assessment plus two revision rounds. Run every suggested fix through the hard rules before it reaches a worker. Keep the idea and drop a banned form.

**Reference-diff gate.** Separately from the craft critic, run [references/reference-diff-prompt.md](references/reference-diff-prompt.md) in its own fresh context, with the user's reference images, their borrow notes and the product screenshots. Run it on the representative surface and on the final captures. A `REVISE` verdict blocks `DESIGN_VERIFIED`. Re-run design-lint and the banned-defaults, ai-default-avoid and slop-patterns checks before each critic call.

Verify that the critic actually received and inspected the images. A screenshot cannot prove working controls, accessibility or smooth motion: verify those separately. Spend each revision on the largest observed gaps. Do not add features to raise a score.

### Images and motion

Read [references/media.md](references/media.md) when imagery or motion would strengthen the chosen direction. Consider image generation before defaulting to CSS blobs, gradients or placeholder icons. Generate palette-locked, following [references/generated-art-off-default.md](references/generated-art-off-default.md): hex values through the endpoint's colour settings, an approved style reference, a prompt that describes how it is drawn rather than a mood, then `node <skill>/scripts/art-palette.mjs <image> --palette "<hexes>"` must pass before the image reaches a sheet. Use video generation only for an animation or transition whose value is clear. Every media choice needs a static and reduced-motion version, a performance treatment and a browser check. Omit media that adds nothing.

**3D models and rendered animation are measured, not eyeballed.** Read [references/visual-measurement.md](references/visual-measurement.md) before the first model edit. Fix the camera, lens, size and light, render the same angles every round, and run `uv run --script <skill>/scripts/visual-check.py views --ref <dir> --before <dir> --after <dir> --holdout <names> --out <dir>`. Read its one sheet, not every render. For an animation or a loop, run `visual-check.py video <file> [--loop] --out <dir>`. A finding is a place to look. Fix it or say why it is meant.

An architecture diagram uses the official logo or icon of each service and a few words per box. The narration or caption carries the detail. Its shape follows the product's flow (a fork where a decision splits, two accounts side by side, numbered steps), never a chain of plain blocks. Concurrent projects get diagrams in different styles. Official icons keep their own colours, except one inside the purple ban, which takes the product's ink.

**When the generated images are the deliverable** (product photography, a model wearing a brand's items, campaign shots), read [references/generated-product-imagery.md](references/generated-product-imagery.md) before the first prompt. The images are the product: get one output that could sit among the brand's own photos before building tooling around it. Check product fidelity (colour, texture, opacity, shape, finish, shadows) against the brand's photo at 100%, scale and fit on the person, real skin, the brand's own lighting and model type, and the brand's real image size. Write the workflow so someone else can repeat it.

## Deliver

**Subtract first:** remove redundant explanation, repeated labels, extra containers, competing accents and decoration that hides the primary task. Keep necessary affordances, labels, error recovery and accessibility. Then run the greps and the screenshot and copy checks in `ai-default-avoid.md` and `slop-patterns.md`, and fix every hit unless the brief names it as an exception. When the surface will be filmed or shown as a product, strip developer and demo-mode internals (execution-mode text, provider ids, run-file paths, millisecond timings, raw state pills) and keep the human outcome as the hero. Rephrase an honest but technical panel into plain product language rather than deleting the proof.

**Colour and density requests are site-wide by default.** "More colour", "too bland", "too white", "too much text" and "crammed" refer to every public page, not only the one in the screenshot. The worker brief carries a route checklist (landing, app pages, start-here path, reports, input pages, footer and section grounds), and the report includes a capture of each route after the change. A pass that fixes only the page shown comes back.

**Density check.** On a public path, a section with more than about 60 words of body text and no visual is a finding: trim it or give it a chart, chip row or figure.

**Apply a change to every surface.** A concept study, a palette or a component fix isn't done until it ships on every public route: landing, app, start-here path, customer-facing pages, printable reports. List the routes in the checkpoint and capture each after the change. When a variation is picked, delete the unpicked variants and their switcher from the shipped code. When the same person runs concurrent projects, feedback on one applies to all of them by default, design and video alike. List each project in the reply with what changed, or why a note doesn't apply.

**A rule added mid-build is swept across every surface in the same turn.** When the user adds a copy or style rule mid-build (a banned glyph, word, label or emphasis style), grep every public source in that turn: web pages, app and native sources, model system prompts, README, store text, the video composition and its captions, and thumbnails. Fix every hit and report the count per surface before and after. "Product copy" is not an exception: a filmed app is a surface.

**When a product decision changes, sweep the copy for the old state.** Access (private to public), a dropped feature, a rename or a new host: update the canonical copy, then grep the FAQ, README, runbook, store listing, connector text and in-app titles for the old state in the same change. A removed section counts, with every tagline that mentions it. For a rename: the repository (remote and local folder), app project and display names, store and beta names, in-app titles, landing, README, connector name and logo, docs and every "formerly ..." line. Recordings are part of the sweep: when a label, name or number changes after something was filmed or rendered, list every recording that shows it (video beats, product tour, gallery images, thumbnail, architecture image) and re-shoot each one, or say in the same reply that it is stale.

**Verify** the primary task, the responsive and interaction states, keyboard and focus, loading and error recovery, readability, overflow, console and network errors, and media fallbacks. Verify at the viewport the work actually targets: if a video films the phone layout, check that one (no horizontal scroll, tap targets, reflow), not only desktop. Run checks in proportion to the change, including the project's build and tests. Inspect the final rendered artifact. If polish changes it after critique, the old score no longer applies.

Return the paths or preview, exact reference links, concise changes and reasons, before and after screenshots, the checks run (including the cold-reader ledger and whether review was independent), remaining gaps and the checkpoint status. A critic score is a subjective craft signal, never a usability study or an accessibility certification. Never label a stalled or unviewed design finished.

## Printed and PDF reports

When the deliverable is a PDF or a printed report (a briefing, a results summary, a data report a client files or forwards), read [references/print-and-pdf-reports.md](references/print-and-pdf-reports.md) before the first decision. It covers Letter and A4 geometry, the print type scale, tables, charts, links, running headers and footers, accessibility, fonts that survive a headless renderer, the formal public-service register, metadata, print tokens derived from the product's screen theme, the hard rules that bite in print, and the page checks.

- The report carries the product's own colours, fonts and layout, adapted for paper. A print palette change starts as a comparison sheet on a real report page, like any colour change.
- Delegate the template and print-style work to a report worker (the `designer` agent or another implementation agent that owns only the report templates and print styles), with the brief, the repo, the owned paths and the client's paper size, locale and page limit. It renders, runs the checks and returns page images. It never merges, pushes or deploys, and never sends a report to anyone.
- Run `node <skill>/scripts/pdf-lint.mjs <report.pdf>` on every rendered PDF. Its `.design-lint.json` `pdf` section (allowed fonts, banned terms, language, page limit, neutral producer) is documented in the reference.
- Every page image goes to a fresh `design-critic` and to an independent cold-reader pass before the report is shown to the user or a client.

## Human decision checkpoints

Taste calls belong to the user. At each checkpoint below, stop that line of work and bring one concrete choice:

- **2 or 3 options, shown as images** (screenshots, outputs or a contact sheet, with full paths), never as a text question;
- one line per option on what it trades off;
- **your recommendation** and why;
- what stays blocked until the pick.

Keep doing independent work while you wait. Record the pick in the user's words in the checkpoint record ([references/checkpoint.md](references/checkpoint.md)). A pick is binding. A critic can refine it, never overturn it.

The checkpoints:

1. **Ask the reviewer.** When someone else will review or accept the work (a client, a stakeholder, a panel), draft two or three short questions for the user to ask them before the look is locked: what great looks like, whether they will assess the output or the workflow, and what size or screen they will view it on. Record the answer and re-plan from it.
2. **Brand and references.** Which brand or product line, and which 3 to 5 of the brand's own photos (or user-named sites) set the look. Show the candidates as a reference board with a borrow note each.
3. **Palette and type** (Define phase) and any colour change, as a 2 to 4 option comparison sheet.
4. **The person and the hero look** (generated-image work). The model type, then the hero image's lighting, background and framing: 2 or 3 variants side by side with one of the brand's own photos.
5. **On-brand verdict.** Whether outputs pass as the brand's own photos. Show the unlabelled mixed grid and the critic's read. Never mark an output "on-brand" or "approved" yourself.
6. **Product fidelity calls you can't settle by measurement.** A new angle or lighting setup, an antique or patinated finish, a shadow or fit that looks off: show the brand's photo and the output cropped at 100%.
7. **Conflicts with a standing rule.** For example, the brand's real product is purple, or a reference uses a banned pattern. Show the choice. The rule holds unless the user names an exception.
8. **What to show and in what order.** Which outputs go in a gallery, video or listing, and which one leads. Recommend the best image first, at full size.

A checkpoint already settled, in this session or in the checkpoint record, is not asked again.

**Every report ends with a "Pending human decisions" list.** Name each open checkpoint, with its options (image paths), your recommendation and what it blocks. Write "None pending" when there are none.

## Tools and execution

Read [references/tools.md](references/tools.md) during setup or after a capability failure. Prefer the tools the current harness already exposes. Models inherit by default. Choose a stronger visual critic or a different implementer only when it is actually available and authorized. Do not hardcode model names or billing assumptions.

Record `NATIVE_PARALLEL`, `SEQUENTIAL_ISOLATED` or `INLINE_DEGRADED` with the actual models and concurrency. Parallelize independent reference exploration or non-overlapping implementation, not successive revisions of one screen. When no fresh visual context exists, keep doing useful work but label the critique unverified.

## Lint and gate

Run `node <skill>/scripts/design-lint.mjs <repo root>` (opt in with a `.design-lint.json` at the repo root, even an empty `{}`) before returning screenshots, before every critic call and before any commit or deploy. Fix every hit, or add an allow entry with a reason.

`scripts/design-gate.mjs` is a hook run before each Bash command. In a repo with a `.design-lint.json`, it blocks `git commit` and production deploy commands while the lint has blocking hits. The frontmatter above registers it when this skill is invoked in Claude Code, and the `designer` agent carries it too. To make it permanent for a project, add the same hook to the project's `.claude/settings.json`.

## References

| File | Use |
|---|---|
| `references/slop-patterns.md` | AI-made page patterns to build against. Read first, every phase |
| `references/banned-defaults.md` | Build-time default check, with greps |
| `references/ai-default-avoid.md` | Layout, component and copy patterns that read as AI-made, plain-term mappings and checks |
| `references/interview.md` | Interview rounds and depth |
| `references/discovery.md` | Reference research, territories and seeds |
| `references/brief.md` | Brief template |
| `references/palette.md` | Domain-derived palette options and contrast |
| `references/motifs.md` | Reusable motif patterns |
| `references/media.md`, `references/tools.md` | Images, video, asset manifest, tool preflight |
| `references/generated-art-off-default.md` | Palette-locked generated art and the art-palette check |
| `references/generated-product-imagery.md` | When the generated images are the product |
| `references/video-and-thumbnails.md` | Carrying the identity into a video or thumbnail |
| `references/text-and-chart-heavy-layout.md` | Reports, results pages, charts and FAQ |
| `references/site-system.md` | A whole site's motion, colour tokens and image set |
| `references/portfolio-sites.md` | Portfolios and client-picked designs |
| `references/print-and-pdf-reports.md` | Printed and PDF reports |
| `references/critic-prompt.md` | The fixed critic prompt |
| `references/reference-diff-prompt.md` | The reference-diff gate |
| `references/iteration-policy.md` | Critique rounds, caps and stop rules |
| `references/cold-reader.md` | Copy check for first-time readers |
| `references/checkpoint.md` | The design run record |
| `scripts/design-lint.mjs`, `scripts/design-gate.mjs` | Hard-rule lint and the commit or deploy gate |
| `scripts/pdf-lint.mjs` | PDF report checks |
| `scripts/art-palette.mjs` | Generated-image palette check and recolour |
| `references/visual-measurement.md`, `scripts/visual-check.py` | Measuring 3D model edits, animations and video with OpenCV |
