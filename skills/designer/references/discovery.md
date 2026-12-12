# Discover: references and visual range

Use this before defining a new identity. For an accepted direction, fill only its evidence gaps.

## Inspect before recommending

1. Start with what the user supplied: websites, screenshots, likes and dislikes, brand constraints, audience and primary task. Then read the private notes named in `SKILL.md`, which may list the user's standing reference sources and sites.
2. Search a curated library of real product screens and flows with concrete descriptions. Use screen search for one surface, flow search for a sequence, and section search for marketing-page sections. Keep intents separate, keep the task description consistent, and inspect the returned images. Metadata alone cannot support an aesthetic claim.
3. Browse a curated gallery of expressive sites for visual range, find relevant entries, then follow their links to the specific websites. Inspect the viewport, section and any interaction you intend to cite. A still image proves composition, not animation quality.
4. Browse a landing-page gallery by category and style (SaaS, portfolio, dark or light, minimal, illustration) for hero structure, section rhythm, type pairing and how real brands colour a page. Open the specific site, not just its thumbnail. Galleries behind a bot challenge can refuse plain fetches. Use a real browser or another scraping route, and record `UNINSPECTED` if neither works.
5. Use a motion-example gallery for scroll reveals, hero motion, page and state transitions, and hover and micro-interaction timing. Watch the actual playback in a browser and note duration, easing, choreography and what the motion explains. Borrow timing and intent, never prompt text or assets. A gallery that sells AI website prompts is itself a likely source of AI defaults, so run anything prompt-shaped through `palette.md`. A paywall is a tool gap.
6. Curate about 3 to 5 useful references, not a large moodboard. Include product UX and expressive visual craft when both matter. Keep the user's named examples even when proposing alternatives.
7. Present each as **product or site name + direct URL + inspected screen or section + the specific transferable choice + how it adapts to this product**. Cite the library's canonical URL for a screen, the destination website for a gallery entry, and the specific example page plus the motion observed for a motion reference. Save the capture date, viewport and state, and a local image path for later calibration. Expiring image URLs are not durable evidence.

If a source cannot be inspected, mark it `UNINSPECTED` and say why. Use another accessible reference or the user's imagery. Do not infer the look from a title or snippet. A paid-access, auth or browser failure is a tool gap, not evidence that references do not exist. Do not copy third-party assets into the product.

Pick sources by the question: a screen library for product screens and flows, a landing-page gallery for marketing composition, an expressive-site gallery for visual range, a motion gallery for motion. Not every run needs all four.

## Interview and palette

When taste is unresolved, run the interview in `interview.md` before or alongside territories. It records what the user likes, dislikes and wants in motion. Choose colour and type with `palette.md`: domain-derived options with hex values and contrast checks, never a generic AI default.

## Widen, then sharpen

When taste is unresolved, offer a broad set of one-line territories (often 8 to 12). Vary composition, density, typography, material and imagery, interaction and emotional tone. A set of palette swaps on the same hero layout is not meaningful breadth. Include ambitious cross-domain inspirations such as an instrument, an installation, a game or a physical environment, and name how the user's task stays readable.

Ask for reactions to the most promising directions before expanding them into full briefs. Translate feedback like "tactile, not toy-like" into visible choices: spacing, surfaces, feedback, texture, type, hierarchy. Reuse taste already expressed instead of asking again. If the user delegates selection, choose and explain the trade-off. While a choice is pending, continue reference inspection and other independent work.

For extra variation, generate a separate seed per exploration from a real random source, for example:

```bash
node -e 'process.stdout.write(require("node:crypto").randomBytes(48).toString("hex") + "\n")'
```

Record the seed, generator, prompt, model, date and resulting direction in the exploration notes. Read subpatterns as inspiration for proportion, rhythm, shape, colour or composition. The seed never appears in customer-facing copy. If shell or random tooling is unavailable, ask for an external seed or label the variety unseeded. Never ask the model to invent a "random" string and call that external randomness. A seed documents inspiration. It does not make a generated result reproducible or unique.

Refine favourites into a concise first prototype prompt: primary task, intended feeling, visual identity, composition, concrete constraints and the surface that will be verified. Keep successful and failed prompts with screenshots and a short reason: a failed ambitious direction can be worth retrying on a later model. Record a lasting prompt lesson only when a demonstrated failure was actually fixed (skill `prompt-scars`).
