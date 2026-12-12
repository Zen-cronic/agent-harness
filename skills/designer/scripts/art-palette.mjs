#!/usr/bin/env node
// Check a generated image against the palette, and optionally snap it to the palette.
// Recipe and evidence: references/generated-art-off-default.md in the designer skill.
//
// Usage:
//   node ~/.agents/skills/designer/scripts/art-palette.mjs <image> [--palette "#F8F8F8,#101010,#58A8F8"]
//        [--max-colour-share 15] [--max-off-palette 10] [--recolour <out.png>] [--snap <out.png>] [--json]
//
// --recolour (preferred) moves coloured pixels onto the token nearest in hue, keeping anti-aliasing, and
// flattens the background onto the first palette colour (the page). --snap maps every pixel to its nearest
// palette colour, which suits flat art only: it blotches gradients and soft edges.
//
// Blocks (exit 1) on:
//   - a purple cast: purple-hue pixels (about 250 to 320 degrees) over 0.5% of the image;
//   - off-palette colour: with --palette, coloured pixels far from every palette colour over
//     --max-off-palette percent of the coloured pixels (default 10).
// Warns when coloured pixels exceed --max-colour-share percent of the image (default 15;
// restrained reference art measures about 0.5 to 10%). Needs ffmpeg and ffprobe on PATH; no npm dependencies.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const CHROMA_MIN = 30; // max - min channel spread that counts as coloured
const OFF_PALETTE_DIST = 40; // RGB distance from every palette colour and every two-colour blend

export function parseHex(list) {
  return String(list)
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(h => {
      const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
      if (!m) throw new Error(`not a 6-digit hex colour: ${h}`);
      const n = parseInt(m[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    });
}

export function hue(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return 0;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const nearest = (px, pal) => pal.reduce((best, c) => (dist2(px, c) < dist2(px, best) ? c : best), pal[0]);

// Squared distance from a pixel to the nearest palette colour or to any blend of two palette colours.
// Anti-aliased edges are blends of their neighbours, so they count as on-palette.
function paletteDist2(px, pal) {
  let best = Infinity;
  for (let i = 0; i < pal.length; i++) {
    best = Math.min(best, dist2(px, pal[i]));
    for (let j = i + 1; j < pal.length; j++) {
      const a = pal[i], b = pal[j];
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
      if (!len) continue;
      const t = Math.max(0, Math.min(1, ((px[0] - a[0]) * ab[0] + (px[1] - a[1]) * ab[1] + (px[2] - a[2]) * ab[2]) / len));
      best = Math.min(best, dist2(px, [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]]));
    }
  }
  return best;
}

const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
const quant = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
const unquant = k => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4];
const hx = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();

// Is the pixel some grey mixed with one coloured token? That covers shading, tints and anti-aliased
// edges against any grey, not only against the palette's own neutrals.
function isTokenBlend(px, tokens) {
  const sp = Math.max(...px) - Math.min(...px);
  for (const c of tokens) {
    const a = sp / (Math.max(...c) - Math.min(...c));
    if (a > 1.08) continue;
    if (a >= 0.97) { if (dist2(px, c) <= 40 ** 2) return true; continue; }
    const g = [0, 1, 2].map(k => (px[k] - a * c[k]) / (1 - a));
    if (Math.max(...g) - Math.min(...g) <= 24 && Math.min(...g) >= -12 && Math.max(...g) <= 267) return true;
  }
  return false;
}

// Analyse raw rgb24 bytes. Pure, so tests can call it without ffmpeg.
// A pixel is coloured when its channel spread is at least 30, or at least 12 on a light pixel, so
// pastel tints (lilac, cream-pink) count instead of passing as neutral. A coloured pixel is off the
// palette when it is far from every palette colour and every two-colour blend, or when its hue is
// more than 20 degrees from every coloured palette token (a lilac is not a pink-and-white blend).
// The dominant colour (the generated background) must sit within 10 of a palette colour.
export function analyse(buf, palette = null) {
  const n = buf.length / 3;
  let coloured = 0, purple = 0, off = 0;
  const families = new Map();
  const bins = new Map();
  const tokens = palette ? palette.filter(c => Math.max(...c) - Math.min(...c) >= CHROMA_MIN) : [];
  const tokenHues = tokens.map(c => hue(...c));
  for (let i = 0; i < buf.length; i += 3) {
    const r = buf[i], g = buf[i + 1], b = buf[i + 2];
    const k = quant(r, g, b);
    bins.set(k, (bins.get(k) || 0) + 1);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), spread = mx - mn;
    const isColoured = (spread >= CHROMA_MIN && mx >= 60) || (spread >= 12 && mx >= 200);
    if (!isColoured) continue;
    coloured++;
    const h = hue(r, g, b);
    if (h >= 250 && h <= 320) purple++;
    const fam = Math.floor(h / 30) * 30;
    families.set(fam, (families.get(fam) || 0) + 1);
    if (palette) {
      const far = paletteDist2([r, g, b], palette) > OFF_PALETTE_DIST ** 2 && !isTokenBlend([r, g, b], tokens);
      const wrongHue = tokenHues.length > 0 && tokenHues.every(t => hueGap(h, t) > 20);
      if (far || wrongHue) off++;
    }
  }
  let domKey = 0, domCount = -1;
  for (const [k, c] of bins) if (c > domCount) { domKey = k; domCount = c; }
  const dominant = unquant(domKey);
  const pct = (a, b) => (b ? Math.round((a * 1000) / b) / 10 : 0);
  let background = null;
  if (palette) {
    const near = nearest(dominant, palette);
    background = { colour: hx(dominant), share: pct(domCount, n), nearest: hx(near), distance: Math.round(Math.sqrt(dist2(dominant, near))) };
  }
  return {
    pixels: n,
    colourShare: pct(coloured, n),
    purpleShare: pct(purple, n),
    offPaletteShare: palette ? pct(off, coloured) : null,
    background,
    hueFamilies: [...families.entries()].sort((a, b) => b[1] - a[1]).map(([deg, c]) => ({ deg, share: pct(c, coloured) })),
  };
}

export function verdict(report, { maxColourShare = 15, maxOffPalette = 10 } = {}) {
  const blocking = [], warnings = [];
  if (report.purpleShare > 0.5) blocking.push(`purple cast: ${report.purpleShare}% of the image is hue 250 to 320 degrees`);
  if (report.offPaletteShare !== null && report.offPaletteShare > maxOffPalette)
    blocking.push(`off-palette: ${report.offPaletteShare}% of coloured pixels are far from every palette colour or off its hues (max ${maxOffPalette}%); fix it with --recolour`);
  // The bin centre is up to about 7 off the true colour, so 12 is the tightest reliable line
  if (report.background && report.background.share >= 20 && report.background.distance > 12)
    blocking.push(`tinted background: the dominant colour ${report.background.colour} (${report.background.share}% of the image) is ${report.background.distance} away from the nearest palette colour ${report.background.nearest}; flatten it to the page token`);
  if (report.colourShare > maxColourShare)
    warnings.push(`colour covers ${report.colourShare}% of the image (aim at or under ${maxColourShare}%; restrained art measures about 0.5 to 10%)`);
  return { blocking, warnings };
}

// Recolour onto the tokens and keep anti-aliasing (a hue-snap).
// Each coloured pixel is read as a blend of a grey and the coloured token nearest in hue, and is rewritten
// as the same blend with that token exactly; a fill at 60% of the token's strength or more becomes the token. Pixels near the dominant (background) colour are shifted
// onto `page`. Neutral pixels are otherwise untouched, so edges and line work survive.
export function recolour(buf, palette, page = palette[0]) {
  const chroma = c => Math.max(...c) - Math.min(...c);
  const tokens = palette.filter(c => chroma(c) >= CHROMA_MIN);
  const bins = new Map();
  for (let i = 0; i < buf.length; i += 3) { const k = quant(buf[i], buf[i + 1], buf[i + 2]); bins.set(k, (bins.get(k) || 0) + 1); }
  let domKey = 0, domCount = -1;
  for (const [k, c] of bins) if (c > domCount) { domKey = k; domCount = c; }
  // The exact mean of the dominant bin, not its centre, so the background lands on the page token
  const sum = [0, 0, 0];
  for (let i = 0; i < buf.length; i += 3) if (quant(buf[i], buf[i + 1], buf[i + 2]) === domKey) { sum[0] += buf[i]; sum[1] += buf[i + 1]; sum[2] += buf[i + 2]; }
  const dom = sum.map(v => v / domCount);
  const shift = [page[0] - dom[0], page[1] - dom[1], page[2] - dom[2]];
  const out = Buffer.alloc(buf.length);
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < buf.length; i += 3) {
    const p = [buf[i], buf[i + 1], buf[i + 2]];
    let q = p;
    const sp = chroma(p), mx = Math.max(...p);
    const coloured = (sp >= CHROMA_MIN && mx >= 60) || (sp >= 12 && mx >= 200);
    const d = Math.sqrt(dist2(p, dom));
    // The background itself becomes the page token exactly, even when it is a tint (cream, a grey with
    // a cast). A pale tint further than 10 away (a cheek, an inner ear) is art and is recoloured below.
    if (d <= 10) q = page;
    else if (coloured && tokens.length) {
      const h = hue(...p);
      const c = tokens.reduce((best, t) => (hueGap(hue(...t), h) < hueGap(hue(...best), h) ? t : best), tokens[0]);
      const a = Math.min(1, sp / chroma(c));
      // A fill at 60% or more of the token's strength is the token itself (generators under- or over-shoot
      // the fill); weaker pixels are tints and anti-aliased edges and keep their blend with a grey.
      if (a >= 0.6) q = c;
      else {
        const grey = [0, 1, 2].reduce((acc, k) => acc + (p[k] - a * c[k]) / (1 - a), 0) / 3;
        q = c.map(v => (1 - a) * grey + a * v);
      }
    } else if (!coloured && d <= 40) q = p.map((v, k) => v + shift[k]); // the background's soft edge moves with it
    out[i] = clamp(q[0]); out[i + 1] = clamp(q[1]); out[i + 2] = clamp(q[2]);
  }
  return out;
}

export function snap(buf, palette) {
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i += 3) {
    const c = nearest([buf[i], buf[i + 1], buf[i + 2]], palette);
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2];
  }
  return out;
}

function size(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe could not read ${file}: ${r.stderr}`);
  const [w, h] = r.stdout.trim().split(',').map(Number);
  return { w, h };
}

function decode(file, w, h) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg could not decode ${file}: ${r.stderr}`);
  return r.stdout;
}

function encode(buf, w, h, out) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', out], { input: buf });
  if (r.status !== 0) throw new Error(`ffmpeg could not write ${out}: ${r.stderr}`);
}

function main(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a.startsWith('--')) args[a.slice(2)] = argv[++i];
    else args._.push(a);
  }
  const file = args._[0];
  if (!file) {
    console.error('usage: art-palette.mjs <image> [--palette "#page,#hex,..."] [--max-colour-share 15] [--max-off-palette 10] [--recolour out.png] [--snap out.png] [--json]');
    return 2;
  }
  const palette = args.palette ? parseHex(args.palette) : null;
  const { w, h } = size(file);
  const scale = Math.min(1, 512 / Math.max(w, h));
  const sw = Math.max(2, Math.round((w * scale) / 2) * 2), sh = Math.max(2, Math.round((h * scale) / 2) * 2);
  const report = analyse(decode(file, sw, sh), palette);
  const v = verdict(report, { maxColourShare: Number(args['max-colour-share'] ?? 15), maxOffPalette: Number(args['max-off-palette'] ?? 10) });
  if (args.snap) {
    if (!palette) { console.error('--snap needs --palette'); return 2; }
    encode(snap(decode(file, w, h), palette), w, h, args.snap);
  }
  if (args.recolour) {
    if (!palette) { console.error('--recolour needs --palette (the first colour is the page)'); return 2; }
    encode(recolour(decode(file, w, h), palette), w, h, args.recolour);
  }
  if (args.json) console.log(JSON.stringify({ file, ...report, ...v, snapped: args.snap || null }, null, 2));
  else {
    console.log(`${file}: colour ${report.colourShare}% of image, purple ${report.purpleShare}%` + (palette ? `, off-palette ${report.offPaletteShare}% of colour, background ${report.background.colour} (${report.background.distance} from ${report.background.nearest})` : ''));
    console.log('  hue families: ' + report.hueFamilies.slice(0, 6).map(f => `${f.deg}deg ${f.share}%`).join(', '));
    for (const b of v.blocking) console.log(`  BLOCK ${b}`);
    for (const x of v.warnings) console.log(`  warn  ${x}`);
    if (args.snap) console.log(`  snapped to palette: ${args.snap}`);
    if (args.recolour) console.log(`  recoloured onto the tokens: ${args.recolour}`);
    console.log(v.blocking.length ? '  FAIL' : '  PASS');
  }
  return v.blocking.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
