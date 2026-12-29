# Concept art, images and motion

Use generated media when it improves the chosen identity or explains the product. Check `tools.md` for what is available before promising an asset. A static interface needs neither generated images nor video.

## Concept frames

Before building, one or two concept frames of the representative screen settle direction faster than words. Make them from the brief's tokens, type and motif: a generated image for mood and imagery, or a quick static mock for layout. Check each against the hard rules (purple or neon cast, generic AI art, text baked into the image) before showing it. A concept frame is a direction, not a spec: the build uses real components and real copy.

## Image pass

Define the asset's purpose, placement, crop, aspect ratio, palette, transparency and mobile treatment before generating. Ground the prompt in the brief's domain artefacts and palette. Lock the palette and the style before generating: `generated-art-off-default.md`. For photoreal product imagery use `generated-product-imagery.md` instead. Inspect the generated image, then inspect it **in the layout**: a good standalone image can still fail the composition. Keep readable text and controls in the interface, not in artwork.

Combine imagery with shaders, CSS or 3D only when each adds something the product needs. Do not replace meaningful imagery with generic blobs because they are easy to code, and do not add art to a dense task screen to show off a tool.

## Optional video pass

Before any paid job, check the model's current inputs and outputs, duration and resolution, price, output rights and queue handling, and get the user's approval for the budget. Keys stay in environment variables, never in prompts, artifacts, front-end code or commits.

- **Layered loop:** generate a looping subject over a controlled solid background, then key it out or use a matting model. For translucent or refractive effects, render against the intended page colours first so their influence survives compositing. Check edges, shadows and the loop seam. The loop must not show a rectangle or a jump.
- **State transition:** start from an approved still, generate the move to the next state, extract the actual last frame, and use it to seed the next clip. Check continuity. Bind playback to the intended click or scroll with fixed endpoints, and keep navigation working without the video.

Run `scripts/visual-check.py video <file> [--loop]` (`visual-measurement.md`) and read its findings. Inspect first, middle, last and seam frames, then real playback in the browser: snapshots alone do not prove smooth motion. Check scroll scrubbing, buffering, seeking and touch input at the relevant viewports. Cap retries and reuse accepted media.

## Asset manifest

Keep `docs/design/assets.md` (or the project's equivalent) with one row per shipped asset:

| Path | Purpose | Size and format | Generator and model | Prompt or source | Date | Rights | Edits | Cost | Fallback |
|---|---|---|---|---|---|---|---|---|---|

Save final files locally or to the approved asset host. Generation URLs expire. Keep concept frames separate from shipped assets. Compress and size for the real viewport, give video a poster and a reduced-motion still, and check layout shift and contrast.
