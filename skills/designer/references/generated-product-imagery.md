# Generated product and brand imagery

Read this when the generated images are the deliverable: AI product photography, a model wearing a brand's items, campaign or catalogue shots, or any brief from an image-model maker. Here the images are the product, and the interface around them comes second.

Lines marked **[practice]** come from how retail product photography is bought and reviewed. Lines marked **[inferred]** are a reasonable default, not an industry rule.

## 1. What the buyer cares about

- Product photo shoots are expensive, and a brand with hundreds of colour variants won't shoot every one on every model at every angle. That is the job. [practice]
- The product must look exactly like what the shopper receives. If it doesn't, the item comes back, and returns are what brands fear most. [practice]
- The real test is whether the brand's own team can repeat the result with the tool: repeatable, fast, and saving time and money. A one-off image is not the goal. [practice]
- Seeing an item on a person sells the whole outfit. The image should make the shopper want every piece in it. [practice]
- Creative teams can feel such a tool replaces them. Frame it as time saved and returns avoided, never as replacing photographers. [practice]

## 2. Product fidelity

Check each product, in every output, against the brand's own product photo. Crop both at 100% and put them side by side.

- **Colour:** match the exact shade. A stone that comes out too bright fails. Measure it as ΔE00 against a swatch from the brand's photo, and use code for an exact colour shift rather than asking the model to recolour: model recolours rarely land within ΔE00 2.
- **Texture and opacity:** a stone's clarity, inclusions and small flecks must survive.
- **Shape:** keep the real outline, including slightly curved edges on a "triangle". Where two parts touch, their colours must not bleed into each other.
- **Finish and shadows:** antique gold with dark shadow between bezels is a hard case. Plated, brushed, worn and patinated finishes need their own check.
- **Angles and lighting:** a product at a slight angle or under different light is still hard for image models. Generate first at the angle the brand's photo shows. Treat any new angle or lighting setup as unverified until the user signs it off (`SKILL.md`, "Human decision checkpoints"). [inferred]
- **Small print on the product:** generated micro-text on a label comes out as gibberish. Keep the real label, or replace it with an exact edit, and read it back.
- **Inspect the hero output at 100% by eye before anyone sees it.** A passing check on a visibly flawed image destroys trust in every other check.

## 3. Fit, scale and realism on the person

- **Scale:** a shirt must not come out longer than it is, and an earring must be the right size for an ear.
- **Fit and physics:** a heavy earring pulls the earlobe down. If it doesn't, it looks pasted on. The piercing shows where it would. Fabric drapes and folds where the body bends.
- **The person:** skin must look like real skin. An AI-looking face or skin is unacceptable in retail. Check hands, fingers, teeth, hairline, the edges of jewellery against skin, and plastic-smooth skin. [inferred]
- **Model type is part of the brand.** An outdoor brand wants someone relatable and active, someone the shopper can picture themselves as. A luxury brand may want a darker or a very bright editorial look. [practice]
- **Stretch goal:** in-situ photography, the product in a real setting, not only on a plain studio background.

## 4. Brand fit

- Every brand has its own lighting, mood and type of model. Study the brand's own product pages first and ask what look they are trying to capture. Brand fit splits into look and feel, lighting and composition. [practice]
- **The bar: an output must not stand out as AI among the brand's own photos.** Test it by mixing the outputs, unlabelled, into a grid of the brand's real product photos, then show the grid to a fresh critic with one question: which images are generated? A fresh critic or a metric only advises. The user decides whether an output is on-brand. "Approved" means what a designer means by approved.
- Build the shot spec from 3 to 5 of the brand's own photos before writing a prompt: light direction and softness, background, crop and framing, pose, model type, colour grade. Prompt the shot as a photographer would describe it, not with mood words. [inferred]
- Pick one brand and stay with it. A marketplace that resells other brands is a different job.

## 5. Production resolution and a repeatable workflow

- **Production ready means the brand could put the image on its site today.** A 720p output is not production ready for a luxury brand. Check the brand's real product-page image size and deliver at or above it. Record the final pixel size with each output.
- **Ship at the deliverable's native size, or say plainly that it is a preview.** Relabelling a smaller render as final costs all credibility on the "would a professional ship it" question.
- **Ease of use:** how easily can someone else adopt the workflow and run with it? Any format works if the workflow can be shared: an HTML page, a mobile app, or the images plus an explanation of how you got there.
- Write the workflow so another person can run it: the inputs (product page or photos), the prompt template with named slots, the model and settings, the checks above, and the outputs at size. Run it once more on a second product to show it repeats.
- Compare like for like. The same prompt, camera and size for the before and the after, or the comparison measures the prompt and not the method.
- Keep the image model as the hero of every image step. Code handles the exact last mile, such as an exact colour or a mask.

## 6. Order of work

- When the images are the product, reviewers score the images themselves (how real and on-brand the person and products look) far more than the experience around them. Weight each goal by what it literally names.
- Spend the first hour on output quality, until one image could sit among the brand's own photos. Add tooling (gates, exports, flows) after that. When presenting, show the best images first, at full size, and the workflow second.
- Ask the person who will review the output what a great one looks like, early and again halfway. A job title does not tell you their taste.

## 7. Where this meets the hard rules

The hard rules win. Bring any clash to the user as a choice (`SKILL.md`, "Human decision checkpoints").
- **Palette-locked generation** (hard rules, Images) covers illustration, mascots, spot art, concept rounds and thumbnails. Product photography takes the brand's own lighting and the product's true colours instead. The interface around the photos still follows every hard rule.
- **The purple ban** also screens generated images and sample photos. If the brand's real product is purple or violet (a gem colourway, for example), fidelity would need that colour. Don't ship it silently and don't shift the hue: stop and bring the user the choice (another colourway, or a named exception recorded in the checkpoint).
