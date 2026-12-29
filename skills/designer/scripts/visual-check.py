#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["opencv-python-headless==5.1.0.95", "numpy==2.6.0"]
# ///
"""Measure renders and videos with OpenCV, and draw one diagnostic sheet per run.

Run it with uv, which reads the pinned versions above and keeps them out of every project:

  uv run --script visual-check.py compare --ref ref.png --render new.png [--before old.png] --out DIR
  uv run --script visual-check.py views --before DIR --after DIR [--ref DIR] [--holdout back,low] [--final] --out DIR
  uv run --script visual-check.py video film.mp4 [--loop] [--still approved.png --at 12.5] --out DIR

compare  outline overlap (IoU), the largest outline gap, a difference heatmap and a close-up of the worst area.
views    the same model from several angles, matched by file name, before against after. Names a view that got worse.
video    cut list, jumps between cuts, colour shifts, flicker, soft shots, the loop seam and a match to an approved still.

Each run writes report.json, and sheet.png when there are pictures to show. Exit status: 0 nothing found, 1 findings (0 with --report-only),
2 the input could not be measured. Method and limits: references/visual-measurement.md in the designer skill.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np

IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"}
PANEL = 420  # height of one picture on a sheet
INK = (32, 32, 32)
PAPER = (246, 246, 246)
REF_COLOUR = (190, 110, 20)  # BGR, blue: only in the reference
NEW_COLOUR = (30, 70, 215)  # BGR, red: only in the render
SETTLE = 4  # frames that must stay calm after a sudden change


class Unmeasurable(Exception):
    """The input cannot give a trustworthy number, so no number is reported."""


# Images

def read_image(path):
    image = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
    if image is None:
        raise Unmeasurable(f"cannot read the image {path}")
    if image.dtype == np.uint16:
        image = (image / 257).astype(np.uint8)
    elif image.dtype != np.uint8:
        raise Unmeasurable(f"{path} is not an 8-bit or 16-bit image")
    if image.ndim == 2:
        image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
    return image


def flatten(image):
    """BGR on a light ground, so a transparent render and an opaque one compare the same way."""
    if image.shape[2] == 3:
        return image
    alpha = image[..., 3:4].astype(np.float32) / 255
    return (image[..., :3] * alpha + 235 * (1 - alpha)).astype(np.uint8)


def silhouette(image, tolerance, name):
    """The subject as a 0/255 mask: from transparency when there is some, else from a plain background."""
    if image.shape[2] == 4 and image[..., 3].min() < 250:
        mask = np.where(image[..., 3] > 127, 255, 0).astype(np.uint8)
    else:
        lab = cv2.cvtColor(image[..., :3], cv2.COLOR_BGR2LAB).astype(np.float32)
        border = np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])
        ground = np.median(border, axis=0)
        plain = float((np.linalg.norm(border - ground, axis=1) <= tolerance).mean())
        if plain < 0.6:
            raise Unmeasurable(f"{name}: the background is not plain ({plain:.0%} of the edge is one colour). "
                               "Render on a transparent or flat background")
        mask = np.where(np.linalg.norm(lab - ground, axis=2) > tolerance, 255, 0).astype(np.uint8)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    share = float((mask > 0).mean())
    if share < 0.002 or share > 0.98:
        raise Unmeasurable(f"{name}: the subject fills {share:.1%} of the picture, so its outline is not reliable")
    return mask


def bounds(mask):
    x, y, w, h = cv2.boundingRect(cv2.findNonZero(mask))
    return x, y, w, h


def align_to(image, mask, target):
    """Scale and move a picture so its subject has the target's height and centre."""
    x, y, w, h = bounds(mask)
    tx, ty, tw, th = bounds(target)
    scale = th / h
    matrix = np.float32([[scale, 0, tx + tw / 2 - scale * (x + w / 2)], [0, scale, ty + th / 2 - scale * (y + h / 2)]])
    size = (target.shape[1], target.shape[0])
    edge = tuple(int(v) for v in np.median(image[0], axis=0))
    moved = cv2.warpAffine(image, matrix, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=edge)
    return moved, cv2.warpAffine(mask, matrix, size, flags=cv2.INTER_NEAREST), scale


def outline_numbers(ref_mask, mask):
    a, b = ref_mask > 0, mask > 0
    union = int((a | b).sum())
    iou = float((a & b).sum() / union) if union else 0.0
    kernel = np.ones((3, 3), np.uint8)
    ref_edge = cv2.morphologyEx(ref_mask, cv2.MORPH_GRADIENT, kernel) > 0
    edge = cv2.morphologyEx(mask, cv2.MORPH_GRADIENT, kernel) > 0
    to_ref = cv2.distanceTransform(np.where(ref_edge, 0, 255).astype(np.uint8), cv2.DIST_L2, 5)
    to_new = cv2.distanceTransform(np.where(edge, 0, 255).astype(np.uint8), cv2.DIST_L2, 5)
    height = bounds(ref_mask)[3]
    from_new = np.where(edge, to_ref, 0)
    from_ref = np.where(ref_edge, to_new, 0)
    worst = from_new if from_new.max() >= from_ref.max() else from_ref
    wy, wx = np.unravel_index(int(worst.argmax()), worst.shape)
    return {
        "iou": round(iou, 4),
        "outline_gap_percent": round(float(worst.max()) / height * 100, 2),
        "worst_point": [int(wx), int(wy)],
    }


def compare_pair(ref, render, tolerance, align, name="render"):
    ref_mask = silhouette(ref, tolerance, "reference")
    mask = silhouette(render, tolerance, name)
    ref_bgr, bgr, scale = flatten(ref), flatten(render), 1.0
    if align:
        bgr, mask, scale = align_to(bgr, mask, ref_mask)
    elif ref.shape[:2] != render.shape[:2]:
        raise Unmeasurable(f"{name} is {render.shape[1]}x{render.shape[0]} and the reference is {ref.shape[1]}x{ref.shape[0]}. "
                           "Render at the reference's size and camera, or pass --align for a drawing made with another camera")
    numbers = outline_numbers(ref_mask, mask)
    lab = [cv2.GaussianBlur(cv2.cvtColor(i, cv2.COLOR_BGR2LAB), (5, 5), 0).astype(np.float32) for i in (ref_bgr, bgr)]
    difference = np.linalg.norm(lab[0] - lab[1], axis=2)
    subject = (ref_mask > 0) | (mask > 0)
    numbers["mean_difference"] = round(float(difference[subject].mean()), 2)
    # The mean hides a small pit, so keep the worst spot too, away from the outline where any small shift shows.
    window = max(5, round(bounds(ref_mask)[3] * 0.04)) | 1
    inside = cv2.erode(cv2.bitwise_and(ref_mask, mask), np.ones((window, window), np.uint8)) > 0
    numbers["worst_spot"] = round(float(cv2.blur(difference, (window, window))[inside].max()), 2) if inside.any() else None
    if align:
        numbers["scaled_by"] = round(float(scale), 3)
    return {"numbers": numbers, "ref": ref_bgr, "render": bgr, "ref_mask": ref_mask, "mask": mask, "difference": difference}


def got_worse(old, new, args):
    """What moved away from the reference between two rounds, in words."""
    found = []
    if new["iou"] < old["iou"] - args.worse:
        found.append(f"moved away from the reference, IoU {old['iou']:.3f} to {new['iou']:.3f}")
    if new["outline_gap_percent"] > old["outline_gap_percent"] + args.gap_rise:
        found.append(f"the largest outline gap grew, {old['outline_gap_percent']}% to {new['outline_gap_percent']}% of the height")
    # A dent that faces the camera leaves the outline alone and only shows in the shading.
    if new["mean_difference"] > old["mean_difference"] + args.look:
        found.append(f"the surface looks further from the reference, {old['mean_difference']} to {new['mean_difference']}")
    elif None not in (old["worst_spot"], new["worst_spot"]) and new["worst_spot"] > old["worst_spot"] + args.spot:
        found.append(f"one spot on the surface looks further from the reference, {old['worst_spot']} to {new['worst_spot']}")
    return found


def overlap_picture(ref_mask, mask):
    out = np.full((*mask.shape, 3), 255, np.uint8)
    a, b = ref_mask > 0, mask > 0
    out[a & b] = (205, 205, 205)
    out[a & ~b] = REF_COLOUR
    out[b & ~a] = NEW_COLOUR
    return out


def heat_picture(difference):
    scaled = np.clip(difference / 60 * 255, 0, 255).astype(np.uint8)
    return cv2.applyColorMap(scaled, cv2.COLORMAP_INFERNO)


def crop_around(image, point, size):
    h, w = image.shape[:2]
    size = min(size, h, w)
    x = int(np.clip(point[0] - size / 2, 0, w - size))
    y = int(np.clip(point[1] - size / 2, 0, h - size))
    return image[y:y + size, x:x + size]


# Sheets

def label(image, text, height=PANEL):
    scale = height / image.shape[0]
    method = cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC
    picture = cv2.resize(image, (max(1, round(image.shape[1] * scale)), height), interpolation=method)
    font_scale = 0.5
    (text_width, _), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, font_scale, 1)
    width = max(picture.shape[1], text_width + 12)
    out = np.full((height + 30, width, 3), PAPER, np.uint8)
    out[30:, :picture.shape[1]] = picture
    cv2.putText(out, text, (6, 20), cv2.FONT_HERSHEY_SIMPLEX, font_scale, INK, 1, cv2.LINE_AA)
    return out


def sheet(rows, path):
    lines = []
    for row in rows:
        height = max(p.shape[0] for p in row)
        cells = []
        for p in row:
            cells.append(cv2.copyMakeBorder(p, 0, height - p.shape[0], 0, 10, cv2.BORDER_CONSTANT, value=PAPER))
        lines.append(np.hstack(cells))
    width = max(line.shape[1] for line in lines)
    lines = [cv2.copyMakeBorder(line, 0, 10, 0, width - line.shape[1], cv2.BORDER_CONSTANT, value=PAPER) for line in lines]
    out = np.vstack(lines)
    longest = max(out.shape[:2])
    if longest > 2400:
        factor = 2400 / longest
        out = cv2.resize(out, (round(out.shape[1] * factor), round(out.shape[0] * factor)), interpolation=cv2.INTER_AREA)
    if not cv2.imwrite(str(path), out):
        raise Unmeasurable(f"cannot write {path}")


# Commands

def run_compare(args):
    ref = read_image(args.ref)
    after = compare_pair(ref, read_image(args.render), args.tolerance, args.align)
    numbers = after["numbers"]
    report = {"command": "compare", "after": numbers, "findings": []}
    size = max(64, round(bounds(after["ref_mask"])[3] * 0.3))
    point = numbers["worst_point"]
    first = [label(after["ref"], "reference"), label(after["render"], "render"),
             label(overlap_picture(after["ref_mask"], after["mask"]), "outline: blue = missing, red = extra"),
             label(heat_picture(after["difference"]), "difference: bright = further off")]
    close = [label(crop_around(after["ref"], point, size), "worst area: reference")]
    if args.before:
        before = compare_pair(ref, read_image(args.before), args.tolerance, args.align, "before")
        report["before"] = before["numbers"]
        report["iou_change"] = round(numbers["iou"] - before["numbers"]["iou"], 4)
        close.append(label(crop_around(before["render"], point, size), f"before: IoU {before['numbers']['iou']:.3f}"))
        report["findings"] += got_worse(before["numbers"], numbers, args)
    close.append(label(crop_around(after["render"], point, size), f"render: IoU {numbers['iou']:.3f}"))
    if numbers["iou"] < args.min_iou:
        report["findings"].append(f"outline overlap {numbers['iou']:.3f} is under {args.min_iou}")
    if numbers["outline_gap_percent"] > args.max_gap:
        report["findings"].append(f"the largest outline gap is {numbers['outline_gap_percent']}% of the subject's height, "
                                  f"over {args.max_gap}%, near x {point[0]}, y {point[1]}")
    if numbers["mean_difference"] > args.max_look:
        report["findings"].append(f"the surface differs from the reference by {numbers['mean_difference']}, over {args.max_look}. "
                                  "Raise --max-look when the reference is a drawing or another material")
    sheet([first, close], args.out / "sheet.png")
    return report


def images_in(folder):
    folder = Path(folder)
    if not folder.is_dir():
        raise Unmeasurable(f"{folder} is not a folder")
    found = {}
    for p in sorted(folder.iterdir()):
        if p.suffix.lower() in IMAGE_TYPES:
            if p.stem in found:
                raise Unmeasurable(f"{folder} has two images named {p.stem}: {found[p.stem].name} and {p.name}")
            found[p.stem] = p
    if not found:
        raise Unmeasurable(f"{folder} has no images")
    return found


def run_views(args):
    before, after = images_in(args.before), images_in(args.after)
    ref = images_in(args.ref) if args.ref else {}
    holdout = {n.strip() for n in args.holdout.split(",") if n.strip()}
    report = {"command": "views", "views": {}, "findings": []}
    unknown = sorted(holdout - set(after))
    if unknown:
        raise Unmeasurable(f"holdout view not found: {', '.join(unknown)}")
    for name in sorted(set(before) ^ set(after)):
        report["findings"].append(f"{name}: rendered only {'before' if name in before else 'after'}")
    held = sorted(holdout & set(after)) if not args.final else []
    if set(before) & set(after) and not set(before) & set(after) - set(held):
        raise Unmeasurable("every view is held back, so nothing was measured")
    if ref:
        for name in sorted((set(before) & set(after)) - set(ref) - set(held)):
            report["findings"].append(f"{name}: no reference image with this name, so nothing says if it is right")
        for name in sorted(set(ref) - set(before) - set(after)):
            report["findings"].append(f"{name}: in the reference folder but not rendered")
    # A held-back view is named but not measured, so nobody tunes the model to it.
    report["held_back"] = held
    rows = []
    for name in sorted(set(before) & set(after) - set(held)):
        old, new = read_image(before[name]), read_image(after[name])
        if old.shape[:2] != new.shape[:2]:
            raise Unmeasurable(f"{name}: the before and after renders have different sizes. Render every round at one size")
        change = compare_pair(old, new, args.tolerance, False, f"{name} after")
        moved = change["numbers"]
        entry = {"changed": moved}
        if not ref and (moved["iou"] < 1 - args.worse or moved["outline_gap_percent"] > args.gap_rise
                        or moved["mean_difference"] > args.look or (moved["worst_spot"] or 0) > args.spot):
            report["findings"].append(f"{name}: changed, and there is no reference to say if that is better. Look at the sheet")
        row = [label(change["ref"], f"{name}: before", 300), label(change["render"], f"{name}: after", 300),
               label(heat_picture(change["difference"]), "what changed", 300)]
        if name in ref:
            target = read_image(ref[name])
            earlier = compare_pair(target, old, args.tolerance, args.align, f"{name} before")["numbers"]
            was = earlier["iou"]
            result = compare_pair(target, new, args.tolerance, args.align, f"{name} after")
            now = result["numbers"]["iou"]
            entry.update({"iou_before": was, "iou_after": now, "to_reference_before": earlier, "to_reference_after": result["numbers"]})
            row.append(label(overlap_picture(result["ref_mask"], result["mask"]), f"to reference: {was:.3f} to {now:.3f}", 300))
            report["findings"] += [f"{name}: {text}" for text in got_worse(earlier, result["numbers"], args)]
        report["views"][name] = entry
        rows.append(row)
    if not rows:
        raise Unmeasurable("no view is in both folders")
    sheet(rows, args.out / "sheet.png")
    return report


# Video

def blur_level(gray):
    """0 is sharp and 1 is blurred: how little detail a further blur takes away (Crete and others, 2007).

    Measured on the tiles with the strongest edges, so a mostly empty screen still gives a number."""
    image = gray.astype(np.float32)
    tiles = (max(1, gray.shape[1] // 48), max(1, gray.shape[0] // 48))
    lost = total = 0
    for size, axis in (((1, 9), 0), ((9, 1), 1)):
        again = cv2.blur(image, size)
        sharp, soft = np.abs(np.diff(image, axis=axis)), np.abs(np.diff(again, axis=axis))
        kept = np.maximum(0, sharp - soft)
        total = total + cv2.resize(sharp, tiles, interpolation=cv2.INTER_AREA)
        lost = lost + cv2.resize(kept, tiles, interpolation=cv2.INTER_AREA)
    chosen = total >= max(0.6, float(total.max()) * 0.3)
    if not chosen.any():
        return None  # no detail anywhere to measure
    return 1 - float(lost[chosen].sum() / total[chosen].sum())


def structure(gray):
    f = gray.astype(np.float32)
    return cv2.magnitude(cv2.Sobel(f, cv2.CV_32F, 1, 0), cv2.Sobel(f, cv2.CV_32F, 0, 1))


def worst_spot(difference):
    """The strongest change in any small square of the frame."""
    return float(cv2.blur(difference, (9, 9)).max())


def classify_change(a, b):
    """What a sudden change is: the same screen moved, the same screen recoloured, or another screen."""
    ga, gb = (cv2.cvtColor(i, cv2.COLOR_BGR2GRAY) for i in (a, b))
    sa, sb = structure(ga), structure(gb)
    if sa.mean() < 1 or sb.mean() < 1:
        return {"kind": "cut"}
    same = float(np.corrcoef(sa.ravel(), sb.ravel())[0, 1])
    h, w = ga.shape
    window = cv2.createHanningWindow((w, h), cv2.CV_32F)
    (dx, dy), _ = cv2.phaseCorrelate(sa, sb, window)
    distance = float(np.hypot(dx, dy))
    if 0.7 <= distance <= w * 0.06:
        moved = cv2.warpAffine(sb, np.float32([[1, 0, -dx], [0, 1, -dy]]), (w, h))
        m = int(np.ceil(distance)) + 1
        after = float(np.corrcoef(sa[m:-m, m:-m].ravel(), moved[m:-m, m:-m].ravel())[0, 1])
        if after > 0.85 and after > same + 0.1:
            return {"kind": "jump", "dx": dx / w, "dy": dy / h}
    if same > 0.9:
        la, lb = (cv2.cvtColor(i, cv2.COLOR_BGR2LAB).astype(np.float32) for i in (a, b))
        distance = np.linalg.norm(la - lb, axis=2)
        # A menu or a preview that updates changes part of the frame. A grading fault changes nearly all of it.
        if distance.mean() > 3 and (distance > 1.5).mean() > 0.8:
            return {"kind": "colour", "amount": float(distance.mean())}
    return {"kind": "cut" if same < 0.5 else "part"}


def flicker_runs(luma, times):
    """Stretches where the brightness reverses at least 6 times within half a second."""
    steps = np.diff(np.asarray(luma, dtype=np.float32))
    turns, last = [], 0
    for i, step in enumerate(steps):
        if abs(step) > 0.8:
            if last and np.sign(step) != last:
                turns.append(i)
            last = np.sign(step)
    runs = []
    for k in range(len(turns) - 5):
        start, end = turns[k], turns[k + 5]
        if times[end] - times[start] <= 0.5:
            if runs and start <= runs[-1][1]:
                runs[-1][1] = end
            else:
                runs.append([start, end])
    found = []
    for start, end in runs:
        size = np.abs(steps[start:end + 1])
        found.append((start, end + 1, float(size[size > 0.8].mean())))
    return found


def run_video(args):
    capture = cv2.VideoCapture(str(args.video))
    fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
    if not capture.isOpened() or not np.isfinite(fps) or fps <= 0:
        raise Unmeasurable(f"cannot read the video {args.video}")
    size = (int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)))
    declared = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    luma, change, spots, blur, sudden, waiting, times = [], [], [], {}, [], [], []
    first = previous = still_frame = None
    every = max(1, round(fps / 2))
    index = 0
    while True:
        ok, frame = capture.read()
        if not ok:
            break
        # Screen recordings often have uneven frame times, so use each frame's own time where the file gives one.
        stamp = capture.get(cv2.CAP_PROP_POS_MSEC) / 1000
        times.append(stamp if index == 0 or stamp > times[-1] else times[-1] + 1 / fps)
        small = cv2.resize(frame, (480, max(2, round(480 * frame.shape[0] / frame.shape[1]))), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        luma.append(float(gray.mean()))
        if previous is None:
            first = small
        else:
            step = cv2.absdiff(small, previous)
            change.append(float(step.mean()))
            if args.loop:
                spots.append(worst_spot(step))
            around = change[-9:-1]
            # One step with quiet on both sides. An eased move or a camera move is busy after it starts.
            waiting = [w for w in waiting if change[-1] <= 0.35 * w[3]]
            sudden += [w[:3] for w in waiting if index - w[0] == SETTLE]
            waiting = [w for w in waiting if index - w[0] < SETTLE]
            if change[-1] > 0.8 and change[-1] > 4 * (float(np.median(around)) if around else 0) + 0.4:
                waiting.append((index, previous, small, change[-1]))
        if index % every == 0:
            blur[index] = blur_level(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
        if args.still and times[-1] <= args.at + 0.001:
            still_frame = frame
        previous = small
        index += 1
    capture.release()
    sudden += [w[:3] for w in waiting]
    if index < 2:
        raise Unmeasurable(f"{args.video} has fewer than two readable frames")

    if declared > 0 and index < declared * 0.95:
        raise Unmeasurable(f"{args.video} says it has {declared} frames and only {index} could be read. The file is cut off or damaged")
    times = [t - times[0] for t in times] + [2 * times[-1] - times[-2] - times[0]]

    def at(i):
        return round(times[i], 2)

    report = {"command": "video", "size": list(size), "fps": round(fps, 3), "seconds": at(index), "cuts": [], "findings": []}
    cuts = []
    pictures = []

    def found(kind, i, text, *shown):
        report["findings"].append({"kind": kind, "at": at(i), "text": text})
        if len(pictures) < 8 and shown:
            pictures.append([label(p, t, 260) for p, t in shown])

    flicker = flicker_runs(luma, times)
    for start, end, amount in flicker:
        found("flicker", start, f"brightness goes up and down quickly from {at(start)} s to {at(end)} s, by about {amount:.1f} levels")
    for i, a, b in sudden:
        if any(start <= i <= end + 1 for start, end, _ in flicker):
            continue
        verdict = classify_change(a, b)
        if verdict["kind"] == "cut":
            cuts.append(i)
        elif verdict["kind"] == "jump":
            dx, dy = round(verdict["dx"] * size[0]), round(verdict["dy"] * size[1])
            found("jump", i, f"the same screen jumps by {dx} px across and {dy} px down", (a, f"{at(i - 1)} s"), (b, f"{at(i)} s, moved {dx}, {dy} px"))
        elif verdict["kind"] == "colour":
            found("colour", i, f"the same screen changes colour or brightness at once (distance {verdict['amount']:.1f})", (a, f"{at(i - 1)} s"), (b, f"{at(i)} s, colour shift"))

    report["cuts"] = [at(i) for i in cuts]
    edges = [0, *cuts, index]
    report["shots"] = []
    for start, end in zip(edges, edges[1:]):
        levels = [v for i, v in blur.items() if start <= i < end and v is not None]
        level = round(float(np.median(levels)), 3) if levels else None
        report["shots"].append({"from": at(start), "to": at(end), "blur": level})
        if level is None and times[end] - times[start] > 1:
            found("unmeasured", start, f"the shot from {at(start)} s to {at(end)} s has too little detail to say if it is sharp")
        if level is not None and level > args.max_blur:
            found("soft", start, f"the shot from {at(start)} s to {at(end)} s looks soft (blur {level:.2f}, limit {args.max_blur})")

    if args.loop:
        seam = cv2.absdiff(first, previous)
        seam, spot = float(seam.mean()), worst_spot(seam)
        usual, usual_spot = float(np.percentile(change, 90)), float(np.percentile(spots, 90))
        report["loop"] = {"seam": round(seam, 2), "usual_step": round(usual, 2), "seam_spot": round(spot, 2), "usual_spot": round(usual_spot, 2)}
        if seam > max(0.4, 2 * usual) or spot > max(8, 2 * usual_spot):
            found("loop", index - 1, f"the last frame does not lead into the first (step {seam:.1f}, usual step {usual:.1f})", (previous, "last frame"), (first, "first frame"))

    if args.still:
        if still_frame is None or args.at > times[index]:
            raise Unmeasurable(f"--at {args.at} is outside the video ({at(index)} s)")
        approved = flatten(read_image(args.still))
        if abs(approved.shape[1] / approved.shape[0] - still_frame.shape[1] / still_frame.shape[0]) > 0.02:
            raise Unmeasurable("the approved still and the video have different shapes")
        approved = cv2.resize(approved, (still_frame.shape[1], still_frame.shape[0]), interpolation=cv2.INTER_AREA)
        lab = [cv2.GaussianBlur(cv2.cvtColor(i, cv2.COLOR_BGR2LAB), (7, 7), 0).astype(np.float32) for i in (approved, still_frame)]
        difference = np.linalg.norm(lab[0] - lab[1], axis=2)
        share = float((difference > 12).mean() * 100)
        report["still"] = {"at": args.at, "different_percent": round(share, 2)}
        if share > args.max_still:
            report["findings"].append({"kind": "still", "at": args.at, "text": f"{share:.1f}% of the frame differs from the approved still"})
            pictures.insert(0, [label(approved, "approved", 260), label(still_frame, f"{args.at} s", 260), label(heat_picture(difference), "difference", 260)])

    if pictures:
        sheet(pictures[:8], args.out / "sheet.png")
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--out", type=Path, required=True, help="folder for report.json and sheet.png")
    common.add_argument("--report-only", action="store_true", help="exit 0 even with findings")
    outline = argparse.ArgumentParser(add_help=False)
    outline.add_argument("--tolerance", type=float, default=12, help="colour distance that separates subject from background")
    outline.add_argument("--align", action="store_true", help="match the reference's size and centre first")
    outline.add_argument("--worse", type=float, default=0.005, help="IoU drop that counts as worse")
    outline.add_argument("--gap-rise", type=float, default=2, help="rise in the outline gap, in percent of height, that counts as worse")
    outline.add_argument("--look", type=float, default=1.5, help="rise in mean colour distance that counts as worse")
    outline.add_argument("--spot", type=float, default=8, help="rise in the worst spot's colour distance that counts as worse")

    compare = commands.add_parser("compare", parents=[common, outline])
    compare.add_argument("--ref", required=True)
    compare.add_argument("--render", required=True)
    compare.add_argument("--before")
    compare.add_argument("--min-iou", type=float, default=0.9)
    compare.add_argument("--max-gap", type=float, default=4, help="percent of the subject's height")
    compare.add_argument("--max-look", type=float, default=20, help="mean colour distance allowed between render and reference")
    compare.set_defaults(run=run_compare)

    views = commands.add_parser("views", parents=[common, outline])
    views.add_argument("--before", required=True)
    views.add_argument("--after", required=True)
    views.add_argument("--ref")
    views.add_argument("--holdout", default="", help="view names kept out of the sheet until --final")
    views.add_argument("--final", action="store_true", help="measure the held-back views too")
    views.set_defaults(run=run_views)

    video = commands.add_parser("video", parents=[common])
    video.add_argument("video")
    video.add_argument("--loop", action="store_true", help="the clip is meant to loop")
    video.add_argument("--still", help="approved screenshot to match")
    video.add_argument("--at", type=float, help="second of the frame that should match --still")
    video.add_argument("--max-blur", type=float, default=0.5)
    video.add_argument("--max-still", type=float, default=2, help="percent of the frame allowed to differ")
    video.set_defaults(run=run_video)

    args = parser.parse_args(argv)
    try:
        if args.command == "video" and (args.still is None) != (args.at is None):
            raise Unmeasurable("--still and --at go together")
        if args.command == "video" and args.at is not None and not (np.isfinite(args.at) and args.at >= 0):
            raise Unmeasurable("--at must be a time in seconds")
        outputs = {(args.out / name).resolve() for name in ("sheet.png", "report.json")}
        for value in (getattr(args, n, None) for n in ("ref", "render", "before", "after", "video", "still")):
            if value and Path(value).resolve() in outputs | {args.out.resolve()}:
                raise Unmeasurable(f"{value} is where this run writes its results. Choose another --out")
        args.out.mkdir(parents=True, exist_ok=True)
        # A sheet from an earlier run would be read as this run's result
        for name in ("sheet.png", "report.json"):
            (args.out / name).unlink(missing_ok=True)
        report = args.run(args)
    except (Unmeasurable, OSError, ValueError, OverflowError, cv2.error) as error:
        print(f"visual-check: {error}", file=sys.stderr)
        return 2
    picture = args.out / "sheet.png"
    report["sheet"] = str(picture.resolve()) if picture.exists() else None
    text = json.dumps(report, indent=2)
    (args.out / "report.json").write_text(text + "\n")
    print(text)
    return 1 if report["findings"] and not args.report_only else 0


if __name__ == "__main__":
    sys.exit(main())
