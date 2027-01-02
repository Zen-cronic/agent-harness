import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyse, verdict, snap, recolour, parseHex, hue } from '../skills/designer/scripts/art-palette.mjs';

const SCRIPT = path.resolve('skills/designer/scripts/art-palette.mjs');

// A flat image: `base` everywhere, with `accent` filling `share` of the pixels
function image(base, accent, share, n = 1000) {
  const buf = Buffer.alloc(n * 3);
  const k = Math.round(n * share);
  for (let i = 0; i < n; i++) {
    const c = i < k ? accent : base;
    buf[i * 3] = c[0]; buf[i * 3 + 1] = c[1]; buf[i * 3 + 2] = c[2];
  }
  return buf;
}

const WHITE = [248, 248, 248];
const KIN_BLUE = [88, 168, 248];
const VIOLET = [124, 58, 237];

test('hue math and hex parsing', () => {
  assert.equal(Math.round(hue(...KIN_BLUE)), 210);
  assert.ok(hue(...VIOLET) > 250 && hue(...VIOLET) < 320);
  assert.deepEqual(parseHex('#58A8F8, #101010'), [KIN_BLUE, [16, 16, 16]]);
  assert.throws(() => parseHex('#abc'));
});

test('a Kin-like frame passes: neutral page, a small share of one signature colour', () => {
  const r = analyse(image(WHITE, KIN_BLUE, 0.05), parseHex('#F8F8F8,#101010,#58A8F8'));
  assert.equal(r.colourShare, 5);
  assert.equal(r.offPaletteShare, 0);
  assert.deepEqual(verdict(r).blocking, []);
  assert.deepEqual(verdict(r).warnings, []);
});

test('a purple cast blocks, a colour flood warns, an off-palette colour blocks', () => {
  assert.match(verdict(analyse(image(WHITE, VIOLET, 0.02))).blocking[0], /purple cast/);
  assert.match(verdict(analyse(image(WHITE, KIN_BLUE, 0.6))).warnings[0], /colour covers 60%/);
  const teal = [20, 200, 160];
  const r = analyse(image(WHITE, teal, 0.05), parseHex('#F8F8F8,#101010,#58A8F8'));
  assert.equal(r.offPaletteShare, 100);
  assert.match(verdict(r).blocking[0], /off-palette/);
});

test('snap maps every pixel onto the palette', () => {
  const pal = parseHex('#F8F8F8,#58A8F8');
  const out = snap(image([240, 240, 245], [80, 160, 240], 0.5), pal);
  const r = analyse(out, pal);
  assert.equal(r.offPaletteShare, 0);
  assert.deepEqual([...out.subarray(0, 3)], KIN_BLUE);
});

test('CLI decodes a real PNG with ffmpeg, blocks purple and writes a snapped file', async t => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('ffmpeg not installed');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'art-palette-'));
  const purple = path.join(dir, 'purple.png');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x7C3AED:s=64x64,format=rgb24', '-frames:v', '1', purple]);
  const bad = spawnSync('node', [SCRIPT, purple], { encoding: 'utf8' });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /purple cast/);

  const blue = path.join(dir, 'blue.png'), snapped = path.join(dir, 'snapped.png');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x50A0F0:s=64x64,format=rgb24', '-frames:v', '1', blue]);
  const ok = spawnSync('node', [SCRIPT, blue, '--palette', '#F8F8F8,#58A8F8', '--max-colour-share', '100', '--snap', snapped, '--json'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const again = spawnSync('node', [SCRIPT, snapped, '--palette', '#F8F8F8,#58A8F8', '--max-colour-share', '100', '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(again.stdout).offPaletteShare, 0);
});

test('pastel drift and a tinted background block; recolour fixes both', () => {
  const pal = parseHex('#F7F7F5,#141414,#FF3D77');
  // A lilac pastel passed as neutral before 2026-11-30: it is not a pink-and-white blend
  const lilac = analyse(image([247, 247, 245], [232, 216, 244], 0.08), pal);
  assert.match(verdict(lilac).blocking.join(' '), /off-palette/);
  // A cream page instead of the grey page token
  const cream = analyse(image([249, 243, 230], [255, 61, 119], 0.03), pal);
  assert.match(verdict(cream).blocking.join(' '), /tinted background/);
  // Recolour: background onto the page token, the pink-ish art onto the exact pink
  const fixed = recolour(image([249, 243, 230], [240, 70, 130], 0.03), pal);
  const r = analyse(fixed, pal);
  assert.deepEqual(verdict(r).blocking, []);
  assert.deepEqual([...fixed.subarray(0, 3)], [255, 61, 119]);
  assert.deepEqual([...fixed.subarray(fixed.length - 3)], [247, 247, 245]);
});
