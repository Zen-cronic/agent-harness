# Printed and PDF reports

How to design, render and check a report that ships as a PDF: a briefing for an elected official's office, a results summary for a public body, a data report a client prints and files. The reader is a busy professional who has never seen the product, may print the file on an office laser printer, may read it with a screen reader, and may forward it to someone with even less context. The report carries the product's own colour and type, adapted for paper, and every page passes the cold-reader test.

Why: a report that leaves the product is often read by people who never use the product, and it should still look like the product and read clearly to a stranger.

This file adds what is specific to print. It does not repeat what other references already cover:

- Report layout, card and chart anatomy, the type ladder and measure: [text-and-chart-heavy-layout.md](text-and-chart-heavy-layout.md). Its rules carry over, converted to points below.
- The cold-reader method and the independent-test instruction: [cold-reader.md](cold-reader.md).
- Palette options, contrast maths and the comparison sheet: [palette.md](palette.md).
- AI-made page patterns to keep out (most apply to a report too: invented counters, nested cards, coloured left stripes, hype badges): [slop-patterns.md](slop-patterns.md).
- Chart colour and mark rules: the `dataviz` skill, including its palette validator.

## 1. Page geometry

| Item | Rule |
|---|---|
| Paper | Use the client's office paper. North American offices print US Letter (8.5 x 11 in, 612 x 792 pt). Most other countries print A4 (210 x 297 mm, 595 x 842 pt). Set it once with `@page { size: Letter }` (or `A4`) and render with the renderer's "prefer CSS page size" option on. |
| Both sizes | A4 is 6 mm narrower and 18 mm taller than Letter. When the file may be printed on both, keep the text block within 6.75 x 9.5 in: that fits both papers with at least 0.75 in margins, so "fit to page" on the other size barely shrinks it. Render once on the other size and look at every page image. |
| Margins | At least 0.75 in on every side (office printers cannot print the outer 0.2 to 0.25 in, and readers hold the edges). Add 0.15 to 0.25 in at the bottom when the footer sits in the margin. For a stapled or bound double-sided copy, use mirrored margins with a 1 in inside margin (`@page :left` and `@page :right`). |
| Text block width | Letter with 0.75 in margins gives a 7 in block. That is too wide for body text (see measure below), so run body paragraphs at about 34 em and give the rest of the width to tables, charts and side notes, or set two columns for dense sections. |
| Breaks | Headings never end a page (`break-after: avoid`). Charts, figures and short tables never split (`break-inside: avoid`). Start each major section on a new page only when the report is long enough to need a table of contents. |
| Overflow | Nothing may be wider than the printable width. Chromium shrinks every page to fit when one element overflows, which makes all text smaller than designed and, in one production report pipeline (2026), placed internal link targets on the wrong spot. Check the widest element against the printable width before printing and fail the render if it overflows. |

## 2. Print type scale

Points, not pixels. Screen sizes do not carry over: 14 px body text on screen is 10.5 pt on paper.

| Role | Size and leading | Notes |
|---|---|---|
| Body | 10.5 to 11.5 pt, leading 1.35 to 1.45 | Never below 10.5 pt. Older readers and photocopies need the larger end. |
| Tables | 9 to 10 pt, leading 1.25 | Never below 9 pt, including totals and notes rows. |
| Chart labels and values | 9 pt at printed size | An SVG chart scaled down to fit shrinks its labels with it: check the size on the page, not in the chart file. |
| Notes, captions, sources | 9 to 9.5 pt | |
| Running header and footer | 9 pt | Nothing on the page is smaller than 9 pt. |
| H3 | 11.5 to 12.5 pt bold | |
| H2 | 14 to 16 pt | One section label style, as the layout reference's caps label. |
| H1 (report title) | 20 to 26 pt | One per report. |
| Key figure | 18 to 24 pt | With a plain gloss beneath it, as in the layout reference's KPI header. |

- **Line length 60 to 75 characters.** At 10.5 pt, `max-width: 34em` gives about 65 to 70 characters in most text faces. Count three full lines in a page image to check: the layout reference's 60 to 80 is a screen range, and print sits at the lower end.
- **Figures.** `font-variant-numeric: tabular-nums lining-nums` on the body. Check that the font has tabular figures (some do not, and the setting then does nothing): a column of numbers must line up in the page image.
- **Hyphenation** off for headings, on with `hyphens: auto` and the right `lang` only when justified text is required. Ragged right is the default.
- **Widows and orphans:** `orphans: 3; widows: 3` on paragraphs.

## 3. Tables

- **Header rows repeat** on every page the table crosses: put them in `<thead>` (`display: table-header-group`). Chromium and WeasyPrint repeat a `thead` by default. Check the page images anyway.
- **Rows never split** across pages: `tr { break-inside: avoid }`. A row taller than a third of a page is a sign it should be a paragraph or a list.
- **Numbers right-aligned**, with the same decimal places down a column, the locale's thousands separator (1,240 in English, 1 240 in Canadian French) and the unit in the heading, not in every cell.
- **Every column heading is defined.** A heading names what is counted and the unit ("Requests", "Median days to close", "Fixed within 7 days (per cent)"). A derived measure (a rate, an index, a change) gets one plain sentence in a note under the table saying how it is worked out. A heading a stranger could misread fails the cold-reader pass.
- **A caption above each table** states what it shows, the place and the period ("Requests by area, January 1 to March 31, 2026").
- `<th scope="col">` and `scope="row"` so the tagged PDF carries header cells (Chromium writes them as TH with a Scope, checked with `pdfinfo -struct`).
- Rules over stripes: hairlines of 0.5 pt or more between rows. Zebra fills lighter than about 8 per cent vanish on office printers.
- A totals row is labelled ("All areas") and sits under a heavier rule.
- A table wider than the text block is a sign to split it, turn it, or move columns to an appendix. Never let it overflow (section 1).

## 4. Charts

- **One chart, one finding.** The chart card anatomy in the layout reference (title, finding sentence, chart, labels, how-to-read note) applies unchanged.
- **Direct labels.** Values on or beside the marks, series named at the end of their line, no legend lookup when 6 or fewer series. Drop the y-axis when every bar carries its value.
- **Readable in grayscale.** Many offices print black and white. Render the page with `pdftoppm -gray` and check every series is still told apart: by lightness steps far enough apart to see, by direct labels, by line dash or marker shape, or by order. Never by hue alone.
- **Colour-blind safe.** No red and green pair as the only difference. Validate the chart colours with the `dataviz` skill's validator on white paper, and keep the status words ("Late", "On time") beside any status colour.
- **Vector, not raster.** SVG or the renderer's own drawing. A raster chart needs at least 300 dpi at its printed size, or it prints blurred.
- **The report's own fonts inside the chart.** An SVG chart that names a font the renderer cannot find falls back to a default face, which pdf-lint then reports.
- **Alt text that states the finding** and the key values: `role="img"` and `aria-label` on the SVG, `alt` on an image. Chromium writes it as the figure's `/Alt` in a tagged PDF (checked on Chrome 159). For a chart with many values, add the numbers as a table in an appendix and say so in the alt text.
- Chart marks and meaningful lines reach 3:1 contrast against the paper.

## 5. Links

- **Visible.** Body links are underlined and in a colour that passes 4.5:1 as text on white. A link never relies on colour alone, because the page may be printed in grey.
- **Clickable.** Use real anchors (`<a href>`). Script click handlers and buttons produce no link in the PDF. `pdfinfo -url report.pdf` lists every web link the file carries.
- **Readable on paper.** The link text names the destination ("the open data file"), and the sources section prints a short readable address ("example.org/data/requests.csv") so a reader holding paper can type it. Long tracking URLs never print.
- **No local or private targets.** A link to `file:`, `localhost`, a private address or a preview deployment that needs a login is broken for every reader. pdf-lint blocks the first three. Check preview URLs by hand.
- **Internal links** (a contents page, "see page 4") need their anchors present and no page shrinking (section 1). Click each one in a viewer: `pdfinfo -url` does not list internal links.

## 6. Running headers and footers

- Header: the report's short title, and the place or period when several reports could be confused. Footer: "Page 3 of 12" (never zero-padded, never "3/12" alone) and the publication date in the locale's long form ("Published March 5, 2026"). In a report the publication date and the data period are content a reader needs: the hard rules' ban on "dates lines" is about product pages and films, not this.
- The cover or first page may drop the header (`@page :first`).
- **Chromium 131 and later** draw CSS page margin boxes: `@page { @bottom-right { content: "Page " counter(page) " of " counter(pages); } }` (checked with Chrome 159). WeasyPrint supports them too, plus `string-set` for a header that follows the current section.
- **Older Chromium or a renderer without margin boxes:** Playwright's and Puppeteer's `displayHeaderFooter` with `headerTemplate` and `footerTemplate` (span classes `pageNumber`, `totalPages`, `title`, `date`). Those templates render on their own: give them inline styles, an explicit font size (the default is tiny) and a font that is installed or inlined, or they fall back to a default face.
- Header and footer text is 9 pt, in the report's text face and secondary ink, and stays clear of the margins' unprintable strip.

## 7. Accessibility

A public body may have to publish an accessible version, and some readers use screen readers or magnifiers. These checks make the PDF usable; they do not certify it against PDF/UA or a law. Say so if anyone asks.

- **Tagged PDF.** Chromium tags when asked: pass `tagged: true` to `page.pdf` (and `outline: true` for bookmarks in reports over about 6 pages) whatever your library's default, then confirm `pdfinfo` prints `Tagged: yes`. WeasyPrint writes a tagged PDF with its PDF/UA option.
- **Language.** `<html lang="en-CA">` (the client's locale). Chromium writes it as the document `/Lang`. Mark passages in another language with their own `lang` (a French name of a programme in an English report).
- **Title metadata, shown in the title bar.** `<title>` becomes the PDF Title, and Chromium sets the viewer preference that shows it instead of the file name. See section 10 for Author.
- **Reading order is DOM order.** Write the HTML in the order a reader should hear it. No absolutely positioned body text, no flex or grid `order` that moves content away from its source position, no side note placed before the paragraph it explains.
- **Real structure.** One H1, headings in order without skipped levels, lists as `ul` or `ol`, tables with `th` and `scope`, decorative images with `alt=""` or `aria-hidden="true"`.
- **Alt text** on every chart and meaningful image (section 4).
- **Contrast as printed.** Body text 4.5:1 or more against the paper (aim for 10:1 or more for body ink), large text and chart marks 3:1. On white, `#767676` is the lightest grey that passes 4.5:1. Never rely on colour alone for meaning.
- **Text stays text.** No text drawn as an image or as outlines: screen readers and search cannot read it. pdf-lint warns when a page has no fonts or a font has no Unicode map.
- Check the structure with `pdfinfo -struct-text report.pdf`. A full PDF/UA validator (veraPDF, PAC) is a new tool: ask the user before installing one.

## 8. Fonts

- **Open-licensed only**, so the files can be embedded, installed on a render server and shipped in the repo: the SIL Open Font License or Apache 2.0. Keep the licence file beside the font files.
- **The product's own fonts first** when they are open-licensed and have tabular figures. Otherwise pick a display and text pair by the method in [palette.md](palette.md). Never the banned faces (section 11).
- **Embedded.** Chromium and WeasyPrint embed subsets of every font they use. `pdffonts report.pdf` must show `yes` in the `emb` column for every row.
- **Installed wherever the PDF renders**, which is the trap. A font that exists on the designer's laptop may be missing on the server, in CI, in a container or in a serverless or sandboxed browser, which ships almost no fonts. The renderer does not fail: it substitutes a fallback face (Liberation, DejaVu, Nimbus, Noto) and the PDF looks almost right. A test on Ubuntu 24.04 with Chrome 159 asked for a serif that `fc-list` showed as installed, but only as a Type 1 (`.pfb`) font, which Chromium ignores, and the PDF used Liberation Serif Bold, a Times clone. Always read `pdffonts` on a PDF made by the real renderer in the real environment.
- **Load fonts from files the render can always reach,** never by installed name alone:
  1. Vendor them: `npm install @fontsource/<family>` (or `@fontsource-variable/<family>`), then copy the needed weights from `node_modules/@fontsource/<family>/files/` (for example `<family>-latin-400-normal.woff2` and `<family>-latin-700-normal.woff2`) and the package's `LICENSE` into the repo, under a folder such as `report/fonts/`. Copying keeps the report independent of a dependency upgrade.
  2. Point `@font-face` at those files by a relative path, or inline them as base64 `data:` URLs when the HTML must be a single self-contained file (a render that blocks every outside request still loads `data:` and `file:` URLs). Set `font-display: block`.
  3. Load the `latin-ext` subset too when names carry other accents. Indigenous, Eastern European and Vietnamese names often do, and a missing glyph is drawn from a fallback font that pdffonts then lists.
  4. Wait for the fonts before printing: `await page.evaluate(() => document.fonts.ready)`.
  5. Ship the files with the renderer: in a serverless function they must be in the deployed bundle (for Next.js, `outputFileTracingIncludes`), not only in the repo.
- **A renderer that reads system fonts** (WeasyPrint for unresolved names, LibreOffice, LaTeX) needs the files installed where it runs: copy the TTF or OTF files into the image's or user's font folder at build time, run `fc-cache`, and check `fc-match "<family>"` returns that family. Take TTF or OTF files from the font's upstream release rather than converting WOFF2.
- Put the allowed families in the repo's `.design-lint.json` (`pdf.allowedFonts`) so pdf-lint fails on any fallback.

## 9. Formal public-service register

The reader is a public servant, an elected official's staff or a member of the public. Write as a careful civil servant would.

- **Plain words.** Name the actor, the action and the result. One finding leads each paragraph. No marketing tone, no "seamless", no "insights", no "It's not just X, it's Y".
- **Local spelling and conventions** for the client's locale. In Canadian English: colour, centre, neighbourhood, licence (noun), "per cent" in running text and "%" in tables. Follow the client government's own writing style guide where it publishes one.
- **Every term defined at first use**, and every abbreviation spelled out first: "freedom of information (FOI) requests". A category, score, rate or index gets one sentence saying what it counts. Repeat the definition in a glossary when the report is long.
- **No internal jargon.** Never name the tools, models, data pipeline, internal steps, codenames or the product's own feature names a reader would not know. If the client wants a methods note, describe what was done in plain words ("we counted the requests in the city's open data file for each area"). Put those words in `pdf.bannedTerms` so the lint enforces them.
- **Dates and numbers that cannot be misread.** "March 5, 2026" or "2026-03-05", never "03/05/2026". State the period and place every figure covers. Give counts with their denominator where it matters ("312 of 1,240 requests").
- **People by role**, not by name alone: "the area's elected representative", "staff at the roads office".
- **Neutral and sourced.** No adjectives that take a side. Every figure traces to a named source or a shipped file, and limits are stated plainly where a reader needs them (a truthful limit is content, not filler).
- **Draft marking** is a plain header line ("Draft for review, not for circulation"), never a rotated stamp.

## 10. Metadata

| Field | Set it to | Notes |
|---|---|---|
| Title | The report's title as printed on page 1 | Chromium copies `<title>`. Never a file name or "Untitled". |
| Author | The publishing office or organisation | Not a person unless the client asks, never a tool. Chromium does not set it. |
| Subject | One plain line on what the report covers | Optional. |
| Keywords | A few topic words | Optional. |
| Language | The client's locale, such as `en-CA` | Chromium copies `<html lang>`. |
| Creator, Producer | The organisation's name, or empty | Chromium writes its user agent and "Skia/PDF". When the client asks for neutral files, replace both. |

- Chromium sets only Title and Language. Set the rest in a post-step after printing, for example with `pdf-lib` in the product repo: `PDFDocument.load(bytes, { updateMetadata: false })`, then `setTitle(title, { showInWindowTitleBar: true })`, `setAuthor`, `setSubject`, `setKeywords`, `setCreator`, `setProducer` and `setLanguage`, then `save()`. Without `updateMetadata: false`, pdf-lib writes its own name as Producer.
- After any post-step, run `pdfinfo` and `pdfinfo -url` again: `Tagged` must still say yes and the page and link counts must be unchanged.
- When the file has an XMP stream (`pdfinfo` says `Metadata Stream: yes`), check `pdfinfo -meta` too. XMP can still name the tool after the Info fields are fixed. pdf-lint checks both.
- Set `pdf.neutralProducer: true` in `.design-lint.json` when the client asks for neutral files. pdf-lint then blocks a tool name in Creator or Producer, and it always blocks one in Title, Author, Subject or Keywords.

## 11. Print tokens from the product's screen theme

The report should look like it comes from the same product as the app, without copying screen choices that fail on paper. Derive every print token from the app's own theme files, and show the result as a 2 to 4 option comparison sheet on a real report page before implementing it, as for any colour change.

| Screen token | Print token |
|---|---|
| Page ground (any colour, dark mode included) | White paper. No full-page background: it bands on laser printers, wastes toner and disappears when a reader prints with backgrounds off. |
| Surface and card tints | Hairline rules, or a tint of at least 8 to 12 per cent. Tints below about 5 per cent vanish on office printers. No card inside a card. |
| Text ink | The app's text colour when it reaches 10:1 on white, else darkened until it does. Secondary text at 4.5:1 or more. |
| Accent | The app's accent, darkened until it passes 4.5:1 on white where it colours text or links and 3:1 for chart marks. One accent per report. |
| Status colours | Same meanings, darkened for paper, always with a word beside them. |
| Chart series | The app's chart colours, revalidated on white and in grayscale (section 4). |
| Fonts | The app's fonts, vendored for the renderer (section 8). |

- **Paper and screen contrast differ.** Light colours print lighter than they look on a bright screen, and saturated screen colours (bright cyan, lime, pink) fall outside what office printers reproduce and come out dull. Prefer a print accent in the middle lightness range rather than a bright one.
- **Ink density.** Large solid fills (a full-width cover band, a dark table header) look heavy, streak and curl thin paper. Keep a solid band to about 15 per cent of the cover page and use the accent for rules, the title mark and one key figure.
- **Accent budget.** The accent covers about 10 per cent of a page or less. Measure it on the rendered page image with `node skills/designer/scripts/art-palette.mjs page-1.png --palette "<paper>,<ink>,<accent>"` and quote the measured share, not an estimate.
- **Layout carries over too.** Reuse the app's section order, headings and component shapes (the stat row, the chart card, the comparison list) so a reader who knows the app recognises the report. Drop interactive parts (tabs, expanders, sliders): print the state the reader needs, and say what the default assumption was.

## 12. Hard rules that bite in print

Every rule in [../hard-rules.md](../hard-rules.md) applies to a printed report. These are the ones reports break most:

| Rule | How it shows up in a report | Instead |
|---|---|---|
| No middle dot | "Area report · March 2026" in a running header | A comma, a line break or two lines of the header |
| No semicolons in printed text | Long civil-service sentences joined with ";" | Two sentences. A semicolon inside quoted text from a source stays, and pdf-lint skips it |
| No arrows | "Up 12% ↑", "See page 4 →", "›" in breadcrumbs | "Up 12 per cent", "See page 4" |
| No zero-padded numbering | "Section 01", "Step 02", "01 / 04" | 1, 2, 3 |
| Banned faces | Arial, Helvetica, Georgia, Times or Verdana from a client template, or Liberation, Nimbus or Arimo appearing as silent fallbacks | The report's vendored fonts (section 8) |
| No purple, no gradients, no glow | A purple chart series or a gradient cover | The derived print palette (section 11) |
| No tilted stamps | A rotated "DRAFT" or "CONFIDENTIAL" | A plain header line |
| No filler lines | "Generated automatically", "AI-generated report", demo or sample lines | Nothing. A methods note in plain words if the client wants one |
| No made-up numbers | A placeholder figure left in a template | Every figure from the data, traceable to its source |
| Stock names | Sample officials or residents with AI-default names in a template | Real names from the data, or roles |
| Never name a reference site in the repo | A comment crediting the site whose report layout was studied | Name it only in private notes |

## 13. Render and check, every page

Before showing a report to anyone, in this order:

1. Render with the product's real renderer in the environment that will make the real reports (section 8).
2. `node ~/.agents/skills/designer/scripts/pdf-lint.mjs report.pdf`, with the repo's `.design-lint.json` `pdf` section set. Fix every blocking hit, or add an allow entry with the client's reason.
3. `node ~/.agents/skills/designer/scripts/design-lint.mjs <repo root>` on the template and print styles.
4. Page images: `pdftoppm -r 100 -png report.pdf pages/page` for colour and `pdftoppm -r 100 -gray -png report.pdf pages/gray` for grayscale. Look at every page yourself: overflow, split rows, orphaned headings, header repeats, footers, chart labels, grayscale legibility.
5. When the paper may differ, render once on the other size (Letter or A4) and look again.
6. **Fresh design critic.** Give a `design-critic` in a new context the unchanged [critic prompt](critic-prompt.md) and the page images only, labelled neutrally ("Page 2 of 6, US Letter, 100 dpi"). It checks the hard rules on paper as on screen.
7. **Cold-reader pass on every page.** Give a fresh context the page images (or each page's `pdftotext` output) and the independent-test instruction from [cold-reader.md](cold-reader.md), nothing else. It answers, per page: who published this and for whom, what place and period it covers, what each figure counts and where it comes from, what each term means, and what the reader can do next. A page is done when it returns CLEAR. Record the phrase-to-revision ledger as cold-reader.md describes. A self-review is not an independent pass.
8. Where possible, print one page on a real office printer, or view it at actual size, before the first report goes to a client.

A report worker (an implementation agent that owns only the report templates and print styles) runs steps 1 to 5 and returns the page images for the coordinator to send to steps 6 and 7.

## The pdf section of .design-lint.json

pdf-lint reads the `pdf` section of the repo's `.design-lint.json`, beside the design profile's keys. Every key is optional. The script's header lists the same keys.

```json
{
  "referenceNamesFile": "../research/reference-names.txt",
  "pdf": {
    "allowedFonts": ["Source Serif 4", "Public Sans"],
    "bannedTerms": ["pipeline", "scrape", "LLM"],
    "bannedTermsFile": "../research/report-banned-terms.txt",
    "toolNames": ["Our Renderer"],
    "neutralProducer": true,
    "lang": "en-CA",
    "pageSize": "letter",
    "maxPages": 12,
    "requireTagged": true,
    "allow": [{ "rule": "semicolon", "match": "Smith; Jones", "reason": "Quoted case name in the source" }]
  }
}
```

| Key | Meaning |
|---|---|
| `allowedFonts` | Family names. Every embedded font must belong to one, so a fallback face fails. Without it, only the banned faces fail and fallbacks are warnings. |
| `bannedTerms`, `bannedTermsFile` | Words a reader must never see, matched as whole words in any case. Keep the file outside the repo when the terms are private (internal codenames). |
| `referenceNames`, `referenceNamesFile` | The design profile's reference-site names, also checked in the PDF text. |
| `toolNames` | Added to the built-in list of tool names checked in the metadata. |
| `neutralProducer` | When true, a tool name in Creator, Producer or the XMP tool fields blocks. Otherwise it is a warning. |
| `lang` | The language the PDF must declare. |
| `pageSize` | `letter` or `a4`. Every page must be that size. |
| `maxPages` | Page limit, default 30. `--max-pages` overrides it. |
| `requireTagged` | Default true. Set false only with the client's reason. |
| `allow` | Exceptions: `rule` (or `*`), a `reason`, and optionally `match` (text in the flagged line) and `file` (the PDF's file name). |

What it checks: fonts embedded and on the allowed list (banned faces and their clones named), Unicode maps, Title and Author set and free of tool names, Creator and Producer, tagging, the document language, figure alt text, page count and size, middle dots, arrows, semicolons outside quotations and web addresses, zero-padded numbering, slash dates, banned terms, reference names, clickable links when the text prints web addresses, and links to local or private targets. It needs poppler's `pdfinfo`, `pdffonts` and `pdftotext`. It reads the PDF, so it cannot assess layout, contrast or wording: steps 4, 6 and 7 do.
