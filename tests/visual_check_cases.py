# /// script
# requires-python = ">=3.10"
# dependencies = ["opencv-python-headless==5.1.0.95", "numpy==2.6.0"]
# ///
"""Cases for skills/designer/scripts/visual-check.py. tests/visual-check.test.mjs runs this through uv."""

import contextlib
import importlib.util
import io
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

SCRIPT = Path(__file__).resolve().parent.parent / "skills/designer/scripts/visual-check.py"
spec = importlib.util.spec_from_file_location("visual_check", SCRIPT)
vc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vc)


def figure(dent=0, shift=0, colour=(60, 90, 160), transparent=False):
    image = np.full((400, 400, 3), 235, np.uint8)
    cv2.ellipse(image, (200 + shift, 200), (80, 130), 0, 0, 360, colour, -1)
    if dent:
        cv2.circle(image, (280 + shift, 200), dent, (235, 235, 235), -1)
    if transparent:
        alpha = np.where((image == 235).all(axis=2), 0, 255).astype(np.uint8)
        image = np.dstack([image, alpha])
    return image


def screen(dx=0, dy=0, seed=1, gain=1.0):
    rng = np.random.default_rng(seed)
    image = np.full((360, 640, 3), 225, np.uint8)
    for _ in range(45):
        x, y = int(rng.integers(20, 520)), int(rng.integers(20, 330))
        colour = tuple(int(c) for c in rng.integers(20, 190, 3))
        cv2.rectangle(image, (x + dx, y + dy), (x + dx + int(rng.integers(20, 90)), y + dy + 9), colour, -1)
    return np.clip(image * gain, 0, 255).astype(np.uint8)


class VisualCheck(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)

    def image(self, name, picture):
        path = self.dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        self.assertTrue(cv2.imwrite(str(path), picture))
        return str(path)

    def film(self, frames, name="film.avi"):
        path = str(self.dir / name)
        writer = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"MJPG"), 30, (frames[0].shape[1], frames[0].shape[0]))
        self.assertTrue(writer.isOpened())
        for f in frames:
            writer.write(f)
        writer.release()
        return path

    def run_check(self, *args):
        out = self.dir / "out"
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as err:
            code = vc.main([*map(str, args), "--out", str(out)])
        report = out / "report.json"
        return code, json.loads(report.read_text()) if report.exists() else err.getvalue()

    def kinds(self, report):
        return [f["kind"] for f in report["findings"]]

    # Outline

    def test_the_same_picture_matches(self):
        a = self.image("a.png", figure())
        code, report = self.run_check("compare", "--ref", a, "--render", a)
        self.assertEqual((code, report["after"]["iou"], report["after"]["outline_gap_percent"]), (0, 1.0, 0.0))

    def test_a_dent_is_found_where_it_is(self):
        a, b = self.image("a.png", figure()), self.image("b.png", figure(dent=40))
        code, report = self.run_check("compare", "--ref", a, "--render", b)
        self.assertEqual(code, 1)
        x, y = report["after"]["worst_point"]
        self.assertTrue(230 <= x <= 285 and 155 <= y <= 245, (x, y))
        self.assertTrue(Path(report["sheet"]).exists())

    def test_a_worse_edit_is_named_and_a_better_one_is_not(self):
        a = self.image("a.png", figure())
        small, big = self.image("s.png", figure(dent=6)), self.image("b.png", figure(dent=40))
        _, worse = self.run_check("compare", "--ref", a, "--before", small, "--render", big)
        self.assertTrue(any("moved away" in f for f in worse["findings"]))
        code, better = self.run_check("compare", "--ref", a, "--before", big, "--render", small)
        self.assertGreater(better["iou_change"], 0)
        self.assertEqual((code, better["findings"]), (0, []))

    def test_a_transparent_render_measures_like_a_flat_one(self):
        a, b = self.image("a.png", figure()), self.image("b.png", figure(transparent=True))
        _, report = self.run_check("compare", "--ref", a, "--render", b)
        self.assertGreater(report["after"]["iou"], 0.98)

    def test_a_busy_background_or_another_size_gives_no_number(self):
        a = self.image("a.png", figure())
        busy = self.image("n.png", np.random.default_rng(0).integers(0, 255, (400, 400, 3), np.uint8))
        self.assertEqual(self.run_check("compare", "--ref", a, "--render", busy)[0], 2)
        half = self.image("h.png", cv2.resize(figure(), (200, 200)))
        code, message = self.run_check("compare", "--ref", a, "--render", half)
        self.assertEqual(code, 2)
        self.assertIn("--align", message)
        self.assertGreater(self.run_check("compare", "--ref", a, "--render", half, "--align")[1]["after"]["iou"], 0.97)

    # Views

    def test_a_broken_back_is_caught_when_the_front_is_fine(self):
        for name in ("front", "back"):
            self.image(f"ref/{name}.png", figure())
            self.image(f"before/{name}.png", figure(dent=20))
        self.image("after/front.png", figure())
        self.image("after/back.png", figure(dent=50))
        folders = ["views", "--ref", self.dir / "ref", "--before", self.dir / "before", "--after", self.dir / "after"]
        code, report = self.run_check(*folders)
        self.assertEqual(code, 1)
        self.assertTrue(report["findings"])
        self.assertTrue(all(f.startswith("back:") for f in report["findings"]), report["findings"])
        code, held = self.run_check(*folders, "--holdout", "back")
        self.assertEqual((code, held["held_back"], list(held["views"])), (0, ["back"], ["front"]))
        code, final = self.run_check(*folders, "--holdout", "back", "--final")
        self.assertEqual((code, sorted(final["views"])), (1, ["back", "front"]))
        self.assertEqual(self.run_check(*folders, "--holdout", "bakc")[0], 2)

    def test_a_dent_facing_the_camera_shows_in_the_shading(self):
        flat, dented = figure(), figure()
        cv2.circle(dented, (200, 200), 60, (90, 130, 205), -1)
        for name, picture in (("ref", flat), ("before", flat), ("after", dented)):
            self.image(f"{name}/back.png", picture)
        code, report = self.run_check("views", "--ref", self.dir / "ref", "--before", self.dir / "before", "--after", self.dir / "after")
        self.assertEqual((code, report["views"]["back"]["iou_after"], len(report["findings"])), (1, 1.0, 1))
        self.assertIn("surface", report["findings"][0])

    # Video

    def test_a_still_film_and_a_real_cut_are_clean(self):
        code, report = self.run_check("video", self.film([screen()] * 40 + [screen(seed=2)] * 40))
        self.assertEqual((code, report["findings"], report["cuts"]), (0, [], [1.33]))
        self.assertEqual(len(report["shots"]), 2)

    def test_a_screen_that_shifts_between_cuts_is_a_jump(self):
        code, report = self.run_check("video", self.film([screen()] * 40 + [screen(dx=8, dy=4)] * 40))
        self.assertEqual((code, self.kinds(report), report["cuts"]), (1, ["jump"], []))
        self.assertIn("8 px across and 4 px down", report["findings"][0]["text"])

    def test_a_steady_pan_is_not_a_jump(self):
        code, report = self.run_check("video", self.film([screen(dx=i) for i in range(60)]))
        self.assertEqual((code, report["findings"]), (0, []))

    def test_an_eased_slide_is_not_a_jump(self):
        path = [0] * 30 + [3, 7, 12, 18, 25, 31, 36, 40, 43, 45] + [46] * 30
        code, report = self.run_check("video", self.film([screen(dx=x) for x in path]))
        self.assertEqual((code, report["findings"]), (0, []))

    def test_a_panel_that_updates_is_not_a_fault_or_a_cut(self):
        after = screen()
        after[60:200, 60:260] = (40, 40, 40)
        code, report = self.run_check("video", self.film([screen()] * 40 + [after] * 40))
        self.assertEqual((code, report["findings"], report["cuts"]), (0, [], []))

    def test_a_colour_shift_on_the_same_screen(self):
        _, report = self.run_check("video", self.film([screen()] * 40 + [screen(gain=0.88)] * 40))
        self.assertEqual(self.kinds(report), ["colour"])

    def test_flicker_is_one_finding_and_a_fade_is_none(self):
        flicker = [screen(gain=1.0 if i % 2 else 0.95) for i in range(60)]
        _, report = self.run_check("video", self.film([screen()] * 20 + flicker + [screen()] * 20))
        self.assertEqual(self.kinds(report), ["flicker"])
        _, fade = self.run_check("video", self.film([screen(gain=1 - i / 120) for i in range(60)]))
        self.assertEqual(fade["findings"], [])

    def test_a_blurred_recording_is_soft(self):
        _, report = self.run_check("video", self.film([cv2.GaussianBlur(screen(), (0, 0), 5)] * 40))
        self.assertEqual(self.kinds(report), ["soft"])

    def test_the_loop_seam(self):
        turn = [screen(dx=round(12 * np.sin(2 * np.pi * i / 60))) for i in range(60)]
        self.assertEqual(self.run_check("video", self.film(turn), "--loop")[1]["findings"], [])
        _, report = self.run_check("video", self.film(turn[:16]), "--loop")
        self.assertEqual(self.kinds(report), ["loop"])

    def test_an_approved_still(self):
        film = self.film([screen()] * 30 + [screen(seed=2)] * 30)
        still = self.image("ok.png", screen(seed=2))
        self.assertEqual(self.run_check("video", film, "--still", still, "--at", 1.5)[0], 0)
        _, report = self.run_check("video", film, "--still", still, "--at", 0.5)
        self.assertEqual(self.kinds(report), ["still"])
        self.assertEqual(self.run_check("video", film, "--still", still, "--at", 9)[0], 2)

    def test_an_unreadable_video_leaves_no_old_result(self):
        self.run_check("video", self.film([screen()] * 40 + [screen(dx=8)] * 40))
        bad = self.dir / "bad.mp4"
        bad.write_text("not a video")
        self.assertEqual(self.run_check("video", bad)[0], 2)
        self.assertFalse((self.dir / "out/sheet.png").exists())

    # Input that must never pass as clean

    def views(self, *extra):
        return self.run_check("views", "--before", self.dir / "before", "--after", self.dir / "after", *extra)

    def test_a_cut_off_video_is_not_measured(self):
        path = Path(self.film([screen()] * 60))
        path.write_bytes(path.read_bytes()[: path.stat().st_size // 2])
        self.assertEqual(self.run_check("video", path)[0], 2)

    def test_heavy_blur_on_a_plain_screen_is_soft(self):
        page = np.full((1080, 1920, 3), 240, np.uint8)
        for y in (300, 420, 540):
            cv2.putText(page, "Pick a time that works", (500, y), cv2.FONT_HERSHEY_SIMPLEX, 2, (40, 40, 40), 4, cv2.LINE_AA)
        self.assertEqual(self.run_check("video", self.film([page] * 20))[1]["findings"], [])
        for sigma in (6, 15):
            _, report = self.run_check("video", self.film([cv2.GaussianBlur(page, (0, 0), sigma)] * 20))
            self.assertEqual(self.kinds(report), ["soft"], sigma)

    def test_a_long_empty_shot_is_called_unmeasured(self):
        _, report = self.run_check("video", self.film([np.full((360, 640, 3), 200, np.uint8)] * 60))
        self.assertEqual(self.kinds(report), ["unmeasured"])

    def test_a_tint_with_the_same_brightness_is_a_colour_shift(self):
        tint = np.clip(screen().astype(np.int16) + np.array([-52, 0, 20]), 0, 255).astype(np.uint8)
        _, report = self.run_check("video", self.film([screen()] * 40 + [tint] * 40))
        self.assertEqual(self.kinds(report), ["colour"])

    def test_a_lost_spike_and_a_small_pit_are_named(self):
        spike = figure()
        cv2.fillPoly(spike, [np.array([[196, 75], [204, 75], [200, 15]])], (60, 90, 160))
        pit = figure()
        cv2.circle(pit, (200, 200), 9, (190, 210, 240), -1)
        for good, bad, word in ((spike, figure(), "outline gap"), (figure(), pit, "surface")):
            for folder, picture in (("ref", good), ("before", good), ("after", bad)):
                self.image(f"{folder}/front.png", picture)
            code, report = self.views("--ref", self.dir / "ref")
            self.assertEqual(code, 1, word)
            self.assertTrue(any(word in f for f in report["findings"]), report["findings"])

    def test_a_view_nobody_can_check_is_a_finding(self):
        for folder in ("before", "after"):
            self.image(f"{folder}/front.png", figure())
            self.image(f"{folder}/back.png", figure())
        self.assertEqual(self.views()[0], 0)
        self.image("ref/front.png", figure())
        self.image("ref/side.png", figure())
        code, report = self.views("--ref", self.dir / "ref")
        self.assertEqual((code, sorted(f.split(":")[0] for f in report["findings"])), (1, ["back", "side"]))
        self.image("after/back.png", figure(dent=30))
        self.assertEqual(self.views()[0], 1)

    def test_two_files_with_one_view_name_are_refused(self):
        for name in ("before/front.png", "after/front.png", "after/front.jpg"):
            self.image(name, figure())
        self.assertEqual(self.views()[0], 2)

    def test_a_small_subject_that_teleports_at_the_loop(self):
        frames = []
        for i in range(60):
            f = np.full((720, 1280, 3), 245, np.uint8)
            cv2.circle(f, (200 + 8 * i, 350), 20, (200, 60, 40), -1)
            frames.append(f)
        _, report = self.run_check("video", self.film(frames), "--loop")
        self.assertIn("loop", self.kinds(report))

    def test_another_surface_in_the_same_outline(self):
        a, b = self.image("a.png", figure()), self.image("b.png", figure(colour=(200, 60, 30)))
        self.assertEqual(self.run_check("compare", "--ref", a, "--render", b)[0], 1)

    def test_slower_flicker(self):
        for pattern in ((1, 1, 0.9, 0.9), (1, 1, 0.9)):
            frames = [screen(gain=pattern[i % len(pattern)]) for i in range(72)]
            _, report = self.run_check("video", self.film(frames))
            self.assertEqual(self.kinds(report), ["flicker"], pattern)

    def test_an_input_inside_the_output_folder_is_kept(self):
        a, b = self.image("a.png", figure()), self.image("out/sheet.png", figure())
        self.assertEqual(self.run_check("compare", "--ref", a, "--render", b)[0], 2)
        self.assertTrue(Path(b).exists())

    def test_the_still_needs_a_real_time(self):
        film, still = self.film([screen()] * 30), self.image("ok.png", screen())
        for extra in (["--still", still], ["--at", 0.5], ["--still", still, "--at", "nan"], ["--still", still, "--at", "inf"]):
            self.assertEqual(self.run_check("video", film, *extra)[0], 2, extra)

    @unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg is not installed")
    def test_uneven_frame_times(self):
        # 2 s at 30 frames a second, then 4 s at 5, then another screen: the change is at 6 s
        for i, picture in enumerate([screen()] * 80 + [screen(seed=2)] * 60):
            self.image(f"f/{i:03}.png", picture)
        times = "if(lt(N,60),N/30,if(lt(N,80),2+(N-60)/5,6+(N-80)/30))/TB"
        film = str(self.dir / "uneven.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(self.dir / "f/%03d.png"), "-vf", f"setpts='{times}'",
                        "-fps_mode", "vfr", "-pix_fmt", "yuv420p", film], check=True)
        still = self.image("two.png", screen(seed=2))
        _, report = self.run_check("video", film, "--still", still, "--at", 5)
        self.assertEqual(self.kinds(report), ["still"])
        self.assertAlmostEqual(report["cuts"][0], 6, delta=0.05)


if __name__ == "__main__":
    unittest.main()
