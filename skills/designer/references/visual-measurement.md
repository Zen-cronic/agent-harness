# Measuring 3D renders, animations and video

`scripts/visual-check.py` gives an agent a ruler. It compares outlines and pixels with OpenCV on this machine, then draws one sheet to look at, so an edit stands on a measured difference and not on a feeling about a render. Added 2026-12-29. The 3D loop follows a guide by 路遥 (https://x.com/JamesDa55049936/status/2137798269770076571), adapted and tested here.

## Run it

It needs `uv`. The script pins its own OpenCV and numpy, so nothing is installed into a project or the system Python. The first run downloads about 30 MB.

```
VC=~/.agents/skills/designer/scripts/visual-check.py
uv run --script $VC compare --ref ref/front.png --before r1/front.png --render r2/front.png --out checks/r2-front
uv run --script $VC views --ref ref --before r1 --after r2 --holdout back,low45 --out checks/r2
uv run --script $VC video clip.mp4 --loop --out checks/clip
uv run --script $VC video film.mp4 --still approved.png --at 12.5 --out checks/film
```

Each run writes `report.json` and, when there is something to show, one `sheet.png`. Exit 0 means nothing found, 1 means findings (`--report-only` turns that into 0), 2 means the input could not be measured, which is never a pass. In a sandbox that blocks the `uv` cache, hand the command to the coordinating session.

## The 3D loop

1. **Fix the setup first.** Same camera position, focal length, resolution and lights in every round, on a transparent or flat background. Render front, 45 degrees, side and back into one folder per round with the same file names (`r1/front.png`, `r2/front.png`).
2. **Set the reference.** Best is a render or a photo set at the same angles. For a drawing made with another camera add `--align`, which matches height and centre, so the numbers then describe shape only, not size or position.
3. **Hold back 2 or 3 views** (another angle, another light) with `--holdout`. They are named in the report but not measured, so the model isn't tuned to them.
4. **Edit the model, render, run `views`.** Read the one sheet. Use `compare` on a view that needs a close-up of its worst area.
5. **Fix the model itself.** Never move the camera, change the light, crop, or cover the area to raise a number.
6. **Keep the round only when** the target view improved and no other view is named in the findings. Otherwise go back to the last good round.
7. **Stop after 5 rounds**, or after 2 with no gain, and show the user the last sheet. Look at 1 or 2 sheets a round, never the full set of renders.
8. **Finish with `--final`,** which measures the held-back views too. A finding there means the model was fitted to the working views: say so, fix it, and choose new held-back views.

Keep each round's renders, sheets and a line on what changed in the project's design notes.

| Number | Reads as |
|---|---|
| `iou` | How much of the two outlines overlaps. 1 is identical. |
| `outline_gap_percent` | The largest distance between the outlines, as a share of the subject's height. Catches a missing spike that barely moves `iou`. |
| `mean_difference` | How different the surface looks on average. It sees a dent facing the camera: on a test head with its back pushed in, the back view kept an `iou` of 1.000 while this rose from 0 to 11. |
| `worst_spot` | The strongest difference in one small area inside the outline. It sees a small pit the average hides. |

With `--ref`, a view that has no reference image, or a reference view that was not rendered, is a finding. Without `--ref`, every view that changed is a finding, because nothing says whether the change is better. A drawing or another material as the reference needs a higher `--max-look` in `compare`.

A high score is not a good model. It says the render matches the reference from those angles. Taste stays with the user and the critic.

## Animations and video

| Finding | Means |
|---|---|
| `jump` | The same screen moves by a few pixels in a single frame, with calm on both sides |
| `colour` | Nearly the whole frame changes colour or brightness at once while the picture stays the same |
| `flicker` | Brightness reverses at least 6 times within half a second |
| `soft` | A shot is blurred or stretched from a smaller recording |
| `unmeasured` | A shot longer than a second has too little detail to say if it is sharp |
| `loop` | The last frame does not lead into the first (`--loop`) |
| `still` | The frame at `--at` differs from the approved screenshot |

A finding is a place to look, not a verdict. On 11 finished films it flagged 0 to 3 places each, and the ones opened were real single-frame changes that the maker had mostly intended (a scroll step, the end of a dissolve). Fix it, or note why it is meant.

## What it can't see

- One small element that moves while the rest of the screen stays still. It looks for the whole picture moving.
- A jump under about 3 pixels at 1080p, or a change that reverts within 4 frames. A flash scan is the tool for one- to three-frame faults.
- Mild softness. Footage stretched to three times its size scored 0.37 to 0.47 against 0.15 to 0.23 for the original, so the 0.5 limit catches only clear cases. Compare `blur` between shots of the same screen.
- Every cut. `cuts` is approximate and skips dissolves and fast montage. On 10 films with cuts `ffmpeg` could find, the two lists mostly agreed, but on one 60 fps film they shared none.
- Whether motion feels right. Watch real playback, as `media.md` says.
