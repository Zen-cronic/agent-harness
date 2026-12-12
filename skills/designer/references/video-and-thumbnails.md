# Video and thumbnail design rules

How a product video and its thumbnails should look once the footage exists: captions, labels, zooms, end cards and thumbnails. The screenplay and capture belong to whoever directs the video. These rules cover only what is on the frame.

## Captions

- **One caption layer.** Burning in a big caption style and a small one at once doubles the text, and an `.srt` beside the MP4 with the same name loads on top of the burned layer in desktop players. Keep one small burned layer, and keep the upload `.srt` in its own folder.
- **All captions in one neutral colour,** with a muted speaker tag for a second or synthetic voice ("Assistant:", "TV:"). A meaning hue on captions breaks the palette: it collides with the hues the product already uses for meaning.
- **Captions stay inside their own shot.** Clamp each caption to its segment so it never carries into the next shot or a graphic. Stop burned captions when the end card appears.
- **Nothing else in the caption band.** Notes, result lines and labels go in the top-left safe area, and they must not repeat the caption.
- **Script and captions.** Keep a text layer that tells the story without sound. Write captions from the script, never from a platform's auto-captions. Speak at about 2.3 to 2.5 words a second. Keep every number the same in voice and on screen. Each card stays up for its reading time (characters / 15 + 0.5 s, at least 3 s). A speaker tag, not a colour, marks a second voice.

## Labels

- **No provenance chips.** "Real", "Staged scene", "Live", a date, "Earlier", "wait shortened", "trimmed" and "Motion graphic" all distract a viewer and add nothing they need.
- **A label stays only when a viewer would misread the shot without it.** A simulator shot keeps one label ("Simulator, same code, synthetic data"). Disclose a simulation once, where it plays, and let the write-up carry the rest.
- **No limits, test tags, read-only notes or dates lines on a frame.** "Text only", "test answer", "read-only", "one answer doesn't prove you improved", a "built during" tag and a dates line on the opening or end card belong in the README's limits section or the testing notes, not on frames or pages, and not in a lean video description either. Build dates belong in the README. If footage could be mistaken for real use, fix the narration or film the real thing instead of captioning it. The full list and its grep are in `ai-default-avoid.md`.
- **Every on-screen line must read with no context.** A line like "No change yet. That's the honest answer" means nothing to someone who hasn't used the app. Test each line on someone who hasn't seen the product. The same goes for a shot so short that it plays without context: lengthen it or cut it.

## Zooms and holds

- **No unnecessary zooms.** Show screens and phone stills whole and at rest in their frame, with no clipped edges or status bars. No punch-ins, push-ins, drifts, crops or Ken Burns.
- **Zoom only when small text would be unreadable at 1080p.** Then one eased move per shot, held at least 3 s. A punch-in of about 1.7x held about 4 s makes a small status word readable. Zoom a crop that has the resolution for it: a 1.2x zoom of upscaled 720p footage is soft. Anchor the origin so content never slides under a fixed label.
- **Implementation:** give each segment a `zoom: {scale, ox, oy}` or `push: {to, ox, oy}` entry in the timeline, drawn as a CSS `transform: scale()` with a pixel `transform-origin` in the composition (for example in Remotion). Turn off any recorder's auto-zoom and add zooms by hand, and list each zoom in the shot plan with its reason.

## End card

- Product mark, the name, one short line and one link, the try-it URL. A licence credit the assets require stays as one small line. Repo and store links go in the video description. A card with three links and a paragraph is crammed. No technology list: the write-up and the voice-over name the stack.
- Change one thing per render and diff the rest: when only the end card changes, check the other frames are bit-identical.

## Thumbnails

### Legible first

A thumbnail that carries a long hook sentence, a proof card quoting source text with a path in monospace, a flow pill and a faint background photo reads as "too context heavy". What works instead: on the left, the logo and a five-word question in huge display type ("Is your AI data answer true?") with one accent-coloured phrase. On the right, one card with a single wrong-to-flagged visual (an answer "Yes" struck through in red and a big red "Not true" label). No photo, no monospace, no quotes, no flow pill. Apply these rules to every thumbnail:

1. **Copy:** a headline of about 6 to 8 words at most. A question or claim a stranger gets in 2 seconds. No product jargon, file paths or quoted source text.
2. **Visual:** one before-and-after or wrong-and-flagged visual that carries the idea on its own: a struck-through answer, a red flag, a single number. One visual element, not a dashboard or a screenshot.
3. **Hierarchy:** the logo small, the headline biggest, the visual second. At most 3 text elements in total. It must read at 320 px wide (a gallery card or video grid size), so check a downscaled render, not only the full-size file.
4. **Leave out:** monospace or code, multi-line quotes, flow pills, faint photo backgrounds and small print.
5. **One source, two sizes:** render one HTML card at 1280x720 (video platforms) and 1800x1200 (3:2 galleries), and keep the card's source beside the rendered files. The `ai-default-avoid.md` rules apply here too: no tilted badges or stamps, no arrows, plain standard terms.

### More thumbnail rules

- **Motion graphics over footage.** Real frames from a phone are soft at thumbnail size, and graphics carry one idea in big type.
- **Several concepts, then a pick per placement.** Show about six graphic-led concepts (a big number, a flow, a before and after, a decision, a cue, a waveform) on one contact sheet, and let the user pick one per placement (video, gallery card, cover).
- **Check at 320 px wide** as well as full size. Labels and small chips are the first things lost.
- **Kickers stay neutral.** A kicker or tagline is in the neutral ink, not a signal colour, so the product's meaning hues keep their meanings.
- **Truth-check every number and phrase** against the facts file or the code.
- **When the tagline changes,** re-render the thumbnails in the same pass with the new tagline as their headline (its first sentence when it runs past about 8 words), keeping the same visual idea.

## The review loop for video

The user reviews a render the same way as a page: a frame grab plus a one-line note. Fix that note, re-render, then check the changed frames and the frames around each change, ideally with a fresh visual agent. Keep every earlier render and its inputs so any change can be rolled back.
