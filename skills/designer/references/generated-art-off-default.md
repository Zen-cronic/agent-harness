# Generated art and colour that don't look AI-default

Generated art (concept rounds, mascots, spot illustrations, thumbnails) keeps coming back in the same AI-default colours, even after the palette rules in `palette.md`. A text-to-image call with mood words returns the model's house look, and that look is what readers recognise as AI-made.

This file has four parts: what an off-default palette looks like when measured, why generations drift, the recipe that holds a palette, and the order that turns a study into an identity.

## 1. What an off-default palette looks like, measured

Sample a well-made reference (a product video or app capture the user names) frame by frame and cluster the pixels by hue. Work that does not read as AI-default tends to share these numbers and habits:

**Colour budget.** 90 to 99.5% of every frame is neutral. The coloured share of a frame runs from about 0.5% (a chat screen) to 2% (a graph or a split screen), and at most about 10% (a mascot close-up). AI-default work floods surfaces with accent, gradient and glow. Off-default work keeps colour to small objects.

| Role | Typical shape | Notes |
|---|---|---|
| Page | A cool near-white | Not cream or paper |
| Ink | A true near-black | Not Tailwind slate |
| Signature | One saturated hue with one light tint, taken from the product's own object | Most of the coloured pixels. Not a framework default blue (Tailwind `blue-500` leans indigo) |
| Category tints | Three to five light tints at about 85 to 89% lightness | Used only as small circle fills, each with a saturated glyph of the same hue inside: tint chip plus saturated icon |
| Small pops | One or two strong colours | Characters carry the strong colour, never the UI |
| Out | Any lavender or lilac tint | Inside the purple ban. Swap it for another tint (sky or sand) |

**Why it doesn't read as AI-default:** it is the "neutral base plus one loud signature plus an object world" recipe:
- one signature hue, derived from the product's own object;
- colour that carries meaning (one tint per category, kept across every surface);
- no gradients, glow, dark mode, cream or purple;
- personality from the characters rather than from effects.

**Art style that holds up.** Flat 2D vector sticker characters:
- each body is one hue with a darker same-hue shade on one side (two-tone cel shading), one white highlight shape, and no outline;
- limbs are near-black strokes with rounded ends, with tiny accessories;
- faces are closed-eye smiles with blush dots;
- every character uses the same construction, so the set reads as one family;
- motion is a blink, wave or wiggle, never a 3D turn.

This style is common in sticker and animation libraries, so "a family built on one construction rule" is the transferable part, not any particular characters.

## 2. Why generations drift

- **Mood words, not colour values.** Prompts like "modern, clean, vibrant, friendly" pull the model's average: teal-to-violet gradients, glossy 3D, purple and neon rim light.
- **No palette lock.** Most text-to-image endpoints take colour only as prompt words, which the model treats as a hint.
- **No style anchor.** With no reference image, every concept round starts from the model's house style, so rounds differ in content but share the AI look.
- **Rendering terms.** "3D", "render", "glossy", "soft lighting" and studio-animation names bring in gradients and coloured shadows on their own.
- **Accepted as delivered.** Nothing measures the output's colours before it reaches a concept sheet.

## 3. Recipe that holds a palette

1. **Write the palette as values first.** Six to eight hexes with roles and an area budget (for example page 85%, ink 5%, signature 6%, tints 4%), derived from the product per `palette.md`. Screen the set against the defaults list there.
2. **Use an endpoint that takes colours as parameters**, not only prompt words, and expect to correct the result anyway (step 5). On fal, look for:
   - illustration models that take a `colors` array (RGB) and a `background_color`, such as the Recraft text-to-image endpoints;
   - edit endpoints that take hex colour control and several reference images, such as the FLUX.2 edit endpoints.

   Check the schema before each run (`get_model_schema` or the model page), because parameters change.
3. **Anchor the style with a reference image.** Pass an approved still (the first good character, or a sample the user approved) to an edit or reference endpoint for every later asset, so the family shares one construction. Some edit models take a dozen or more references.
4. **Prompt the construction, not the mood:**
   - Write: "flat 2D vector sticker, two-tone cel shading in the same hue, one white highlight, no outline, round-capped black stroke limbs, plain #F8F8F8 background, no gradient, no shadow, no text".
   - Leave out "3D", "render", "glossy", "neon", "glow", "vibrant" and "cinematic lighting".
5. **Measure the result, then put it onto the palette.** Run the checker on every generated image before it goes on a sheet, with the page colour first in the list:

   ```bash
   node ~/.agents/skills/designer/scripts/art-palette.mjs <image> --palette "#page,#ink,#signature,..." --recolour <image>-tokens.png
   ```

   What it blocks:
   - a purple cast, over 0.5% of the image;
   - off-palette colour, over 10% of the coloured pixels. A pixel counts as off-palette when it is far from every token and is not some grey mixed with one token, or when its hue is more than 20 degrees from every coloured token. Shading, tints and anti-aliased edges pass. A lilac standing in for a pink does not.
   - a tinted background: the dominant colour more than 12 from every palette colour (a cream or a purple-grey page).

   It warns when colour covers more than 15% of the image. Light pastels count as colour, so a lilac or a cream does not pass as neutral.

   How to fix:
   - `--recolour` (preferred) moves each coloured pixel onto the token nearest in hue. A fill becomes the exact token. Tints and edges keep their blend. It also flattens the background onto the first palette colour.
   - `--snap` maps every pixel to its nearest palette colour, which suits flat art only.
   - Recolouring fixes colour, not drawing. A missing part or a broken construction rule is re-prompted or redrawn.

   Write PNG output. Some ffmpeg builds have no WebP encoder.

   Calibration: a reference's own frames should pass against its own full palette (under about 1% off-palette). Drop a token it uses and the frames using it should fail. That is how you know the checker is tight enough.

   **What palette studies tend to show:**
   - An endpoint's `colors` setting is a hint, not a lock. First images often come back in the wrong blue (leaning indigo), the wrong yellow, greens far too dark, or a pastel lilac in place of a pink.
   - Edits anchored on a corrected first image hold the palette far better than fresh generations. So the order that works is: generate the first image, recolour it onto the tokens, then generate the rest of the family as edits of it.
   - Generators tint the page: a cream or a purple-grey comes back where a grey was asked for. The background check catches this.
   - Generators drop parts of the drawing (an accessory, a limb), and a corrective edit can make it worse. Plan to redraw the family as vectors.
   - The eye catches drift that a checker passes. Keep looking at each image as well as running the checker.

6. **Prefer vector for characters and icons.** Trace or redraw an approved raster into SVG, or use a licensed animation or SVG set whose palette can be edited. A generated raster is a sketch. The shipped asset uses the tokens.
7. **Show the user a 2 to 4 option sheet** (palette swatches plus one character in each) before generating a family, as `palette.md` requires for any colour change.

## 4. From a study to an identity: the order that works

1. **Read the product's stack and theme files first.** Name the token outputs after what the repo really uses (a SwiftUI theme file, a CSS custom-properties file, a Kotlin theme), not what a brief assumed.
2. **Options sheet.** Show the current look plus 3 options, each derived from named objects in the product's world. Each option has hexes with roles, an area budget, computed WCAG contrast, 3 to 4 SVG logo ideas, a small art family, and the product's key screen redrawn in it. Generated art is a sketch at this stage, and each image is corrected with `art-palette.mjs --recolour`.
3. **Compare on the real screen, and measure.** Run the real app (a read-only copy on a spare port), drive it to its key moment, and restyle that same screen for each option, side by side, at one scale, with the same content. Run `art-palette.mjs` on each screen and print the colour share under it. An estimate can mislead: a colour that looks like an eighth of the screen can measure under 1%, which can reverse which option is the "quiet" one.
4. **Final pass, hand-built and token-driven:**
   - **Characters:** one SVG family on one construction rule:
     - a one-hue body with a darker same-hue side;
     - one white highlight, and no outline on the body;
     - a closed-eye smile, and ink limbs with round caps;
     - the same proportions and stroke width for every member.
   - **Distinct members:** give each member its own body colour or value (black, white, grey, or each in its own token), and check them side by side at 48 px. A family redrawn in one shared grey reads as one character five times.
   - **Faces:** draw every face state the product uses (happy, resting, sleeping, thinking), not just one.
   - **Shape over colour:** fix a misreading by changing the shape, not by adding a colour. An upright ticket that reads as a bank card goes landscape. Pale-green pages that read as a coloured drop shadow become a white page edge.
   - **Logo:** the mark is built on a grid. The wordmark is set in the product's font and turned into shapes. App icons come in 2 to 3 variants, compared at 64 and 40 px. Also make a one-colour version.
   - **Tokens:**
     - `tokens.json` is the single source, with roles, hexes, the area budget and computed contrast.
     - The platform files are generated from it, and the README names the repo file each one replaces.
     - Set every slot of a framework's colour scheme (for example Material 3's), so its default purple can't show through.
   - **What the signature colour means:** write it in the product's copy ("Crossed out: what you wrote. In green: the fix."). Then never use it for anything else.
   - **Checks:** `art-palette.mjs` on every PNG on the page background, the design lint, and one preview sheet showing each asset at full size and at icon sizes.

A study never edits a product repo directly, and a frozen or released product keeps its shipped look. The finished assets wait for the next build or a later version.

Cost: every generation spends credits. Check prices first, cap the rounds, and reuse accepted references instead of starting fresh.
