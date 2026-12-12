# Portfolio sites and client-picked designs

Patterns for a personal portfolio (a model, photographer, actor or artist) and for any site a client fills in and picks a design for: a static site, often rebuilt from the client's own draft, with an editable slot on every image and text field, password-protected editing, and a variants bar the client uses to pick colours, fonts, layout and motion.

`banned-defaults.md` and `ai-default-avoid.md` still apply in full. Never write a reference site's name into the client's repo, and keep the client's name, contact details and passwords out of shared docs.

## Building from a client's draft

| Rule | Why | Do this |
|---|---|---|
| Real routes, not hash routes | A hash route can't be shared or bookmarked as a page and reads as a prototype | One HTML file per URL (`/work/<project>/`, `/digitals/`, `/contact/`), each with its own title. A removed page redirects home instead of breaking |
| Audit the draft like your own work | A client's AI-generated draft often carries the default look (warm paper, a browser serif, an oxblood accent, Arial body text, a plum hero) | Run both checklists on the draft before rebuilding it. Raise each hit as a question with a recommended answer, then retire what the user drops. "The client made it" is not an exception, but a later explicit request from the client is (see the feedback round) |
| Strip the draft's filler lines | Placeholder lines survive a rebuild when nobody greps for them | Grep the draft's copy before the first screenshot (the filler row in `ai-default-avoid.md`) |

## Editable slots

| Rule | Why | Do this |
|---|---|---|
| Every photo slot starts filled with a sample photo and has Upload your own, Restore sample and Remove | An empty grey grid reads as broken, and the client assesses the design on full pages | Show order: the client's upload, then a published photo, then the sample. Remove saves a "removed" marker, because deleting the upload alone brings the sample back. Say where uploads are stored (shared online behind the site password, or only in this browser) before the client starts uploading |
| Text the client owns is editable the same way, with a restore | Clients ask to change titles and credits soon after photos. Build both from the start | Project titles, credits, captions and measurements are editable fields. In edit mode each has a visible affordance, such as a dashed outline. "Restore original" appears once a field differs from its default. Empty fields are hidden from visitors |
| A clean preview with no editing controls | The client needs to see the site as a visitor will | A Preview toggle and a `?preview` URL hide every floating control. In edit mode a click on a photo opens the picker, not the full-size view |

## Showing the photos

| Rule | Why | Do this |
|---|---|---|
| Show each photo whole, with a size cap | Cropping or zooming changes the work. On a model's site the face is the product, and wide crops cut people off at the chin | Full column width, a maximum height (about 680 px on desktop) and `object-fit: contain`, so uploads show as shot. If a fixed slot must crop a sample, anchor the crop on the face (`object-position` near the top) |
| Click any photo to see it full size | It is the standard behaviour visitors expect | A native `<dialog>` opened with `showModal()`: Previous, Next and Close buttons, arrow keys, Esc or a backdrop click to close, page scroll locked, focus returned on close, the caption under the photo and a plain counter ("4 of 13", never "01 / 13"). A photo inside a link or project card follows the link instead |
| Never tint photos with the theme colour | A theme-coloured overlay makes the lead photo muddy and cold | One neutral dark gradient, only behind the text, the same in every theme. Better, set the title beside or below the photo |

Sample photos also get the purple screen in the `banned-defaults.md` Assets row.

## Layout

| Rule | Why | Do this |
|---|---|---|
| The first screen's photos sit centred in the space under the header | Dead space under a hero reads as unfinished, especially on short screens | Centre the cover vertically between the header and the bottom of the viewport, with equal space above and below, then tighten the gap to the next section. Check at a short laptop viewport (about 1280 x 680) as well as 1440 x 900 |
| Grids end level | A last row with holes looks broken | Pick a column count the item count fills, or centre the short last row (5 items as 3 then 2). Put the placement rules inside a `min-width` media query, because `nth-child` placement rules otherwise override the phone reset and push cards into extra columns |
| A cover never repeats the photos just below it | Repeats look like the site ran out of material | Give the cover its own photos or its own slots |
| The person's name is the largest type on the home page | Section headings set bigger than the name lose the point of the site | Make the name the headline in every layout and font |

## Letting a client pick a design

A text question about colours, fonts and motion does not work. People need to see the variants. Build the whole flow from the first variant round:

- **A switcher on the real site, with real content.** Colour, fonts, layout and motion are separate controls, and layouts count as variants. All layouts use the same photo and text slots, so an upload shows in every variant.
- **Editors only, in production.** A preview stays in the editor's browser and the bar says so. "Set as site design" saves the pick for everyone, and "Back to site design" drops the preview. Viewers never see the bar. The save API accepts only known option names.
- **A link for every combination.** Query parameters (`?colour=&font=&layout=&motion=`), a "Copy link to this design" button, and an address bar that follows the switcher. The link wins over the editor's preview, which wins over the saved design. An unknown or retired value falls back to a working design. Check that the link survives the password prompt: Basic auth re-sends the full URL, while a login form must carry the query string through its redirect.
- **Swatches show the page colour and the accent.** Make each swatch half page colour and half accent, so a light theme reads as light.
- **Plain option names.** Never name reference sites in a menu. Use names such as Editorial, Even grid, Full-width photos, Uncropped columns and Three-photo cover.
- **Retire, don't delete.** Map a retired option to a live one in one place, have the save API refuse it, and keep its code. Once the client has picked, remove the unpicked variants and the switcher (`SKILL.md`, "Apply a change to every surface").
- **Test each option at its worst combination, and audit every option.** A switcher lets any colour meet any font: a brick red that passes with a condensed sans becomes the warm paper, serif and rust look with a serif option. The audit covers every option, not only the default (`iteration-policy.md`, step 6).

## The client's feedback round

Expect notes like "softer palette", "the masthead font is too thin", "my favourite is this layout mixed with that one", "I need to edit the credits", "show five projects".

- **Offer a soft, skin-flattering neutral set in the first round** (nude, beige, blush), with the photos carrying the colour. Clients of portfolio sites often turn down bold signature themes. A warm nude or beige the client asks for is a recorded exception to the warm-paper default in `palette.md`. Keep rust, terracotta and oxblood accents out of it, and check every text pair for AA.
- **A hairline display face can read too thin for a personal brand.** When the client likes a face but not its weight, offer bolder cuts or fat-face relatives of the same style before switching family.
- **Clients mix favourites.** Build layouts from shared slots so they can be combined.
- **Plan slots for both orientations.** With one landscape and one portrait per project, each slot has its own shape. Cut sample photos to fit each slot, and show uploads as shot.

## Optical alignment of a pill button

A filled pill button between two left-aligned text rows can look misaligned even when it is aligned. What designers do:

- A shape with a visible fill or outline aligns by its outer edge, not by its label. Don't move the text rows to line up with the label, because that breaks the line every other element sits on.
- A rounded end looks set in from the line, so push it slightly past. A semicircle's edge sits on average about r x (1 - pi/4), roughly a fifth of the radius, inside its outermost point. That is about 4 px for a 40 px tall pill.
- A text-only button, with no fill or outline, is the one case where the label lines up with the text.
- Measure before changing anything: the edges may already be within 1 px, and the rounded end causes the illusion. Show three options side by side (as it is, nudged, label-aligned) and apply the pick to every pill that starts a left-aligned row.
