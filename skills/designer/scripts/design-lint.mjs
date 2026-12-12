#!/usr/bin/env node
// Hard-rule lint with two profiles, one engine:
//   design  checks a front-end repo against the machine-checkable rules in ../hard-rules.md (this skill).
//   video   checks a product-video folder against the rules of the video skill that runs it (PROFILES.video.skill).
//
// Usage: node design-lint.mjs <repo root> [--json] [--profile design|video]
// A video skill's own wrapper (its scripts/video-lint.mjs) runs the video profile with the same arguments.
// Exit code 0 when no blocking rule is hit, 1 when one is, 2 on a usage or config error.
//
// A repo opts in with a config file at its root (an empty {} is enough): .design-lint.json for the
// design profile, .video-lint.json for the video profile. Both take:
// {
//   "exclude": ["vendor", "api"],                 extra folders or files to skip (added to the defaults)
//   "referenceNamesFile": "../research/reference-names.txt",   one name per line, kept OUTSIDE the product repo
//                                                 (a "referenceNames" array also works, for repos that aren't products)
//   "allow": [{ "rule": "font-default", "file": "style.css", "match": "Arial", "reason": "Editor toolbar only" }]
// }
// The video profile also takes "scripts": ["plan/shots.md"], extra markdown files or folders to read as
// run-of-show or narration (added to the default file-name match, see SCRIPT_NAME below).
// Every allow entry needs a reason. "file" matches a repo-relative path exactly or as a folder prefix, or "*".
// "match" (optional) must appear in the flagged line.
// A "pdf" section in .design-lint.json (allowed fonts, banned terms, language, page limit) is read only by
// pdf-lint.mjs, which checks finished PDF reports. Its header documents the keys.

import { readFile, readdir, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const CONFIG_NAME = '.design-lint.json';
export const VIDEO_CONFIG_NAME = '.video-lint.json';
const DEFAULT_EXCLUDE = ['node_modules', '.git', '.vercel', '.next', 'dist', 'build', 'out', 'coverage', 'vendor', '.codex', '.claude', '.agents'];
// Files a visitor sees, where glyph, colour, type and motion rules apply
const UI_EXT = new Set(['.html', '.htm', '.css', '.scss', '.sass', '.less', '.js', '.jsx', '.mjs', '.ts', '.tsx', '.vue', '.svelte', '.svg', '.astro']);
// Files that only carry the reference-name rule (docs, data)
const TEXT_EXT = new Set([...UI_EXT, '.md', '.mdx', '.json', '.txt', '.yml', '.yaml']);
const MAX_BYTES = 1.5 * 1024 * 1024;

const BANNED_FAMILIES = new Set([
  'inter', 'geist', 'roboto', 'poppins', 'dm sans', 'space grotesk', 'manrope', 'system-ui', '-apple-system', 'blinkmacsystemfont',
  'georgia', 'times new roman', 'times', 'arial', 'helvetica', 'helvetica neue', 'verdana', 'sans-serif', 'serif',
]);
const STOCK_NAMES = /dana whitfield|sarah chen|alex rivera|alex johnson|priya patel|jordan lee|elena rodriguez|marcus vance|elena rostova|liam thorne|john doe|jane doe|\bacme\b|\bnorthgate\b|\bnorthwind\b|\bcontoso\b|\bglobex\b|\binitech\b|\bpriya\b|\bdana\b/i;

// The one allowed demo disclosure: "Dunmore Tool Supply and its staff are made up for this demo".
// Sample companies and people that could pass for real get one such line per page or header and one early
// in the film (hard-rules.md, Glyphs and copy). The first in a file passes the filler rule, a second is flagged.
const DISCLOSURE = /\b(made[- ]up|invented|fictional|fictitious|a sample)\b[^.!?]{0,80}\bfor (this|the) (demo|film|video)\b/i;
// A same-site link to a .html file: public URLs are clean (/start, not /start.html)
const HTML_LINK = /\b(href|to)\s*=\s*\{?\s*["'`](?!(?:[a-z]+:)?\/\/)[^"'`#?\s]*\.html?(?:[#?][^"'`]*)?["'`]/i;
// A URL in film copy that ends in .html: a domain or a leading slash, then a path ending in .html
const HTML_URL = /(?:\b(?:[a-z0-9-]+\.)+[a-z]{2,}|(?:^|[\s"'`(]))\/(?:[\w-]+\/)*[\w-]+\.html?\b/i;
// A spoken or captioned time without am/pm, or spelled as "one second past two"
const CLOCK_TIME = /\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b(?!\s*(?:a\.?m\b|p\.?m\b|am\b|pm\b))|\b(?:seconds?|minutes?) past (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight)\b/i;

// Purple: hue 250 to 320 degrees with real saturation, ignoring near-black and near-white
function isPurple(r, g, b) {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2, d = max - min;
  if (d === 0) return false;
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = (h * 60 + 360) % 360;
  return h >= 250 && h <= 320 && s >= 0.18 && l >= 0.1 && l <= 0.93;
}
function purpleColours(line) {
  const found = [];
  for (const m of line.matchAll(/#([0-9a-f]{3,8})\b/gi)) {
    let hex = m[1];
    if (![3, 4, 6, 8].includes(hex.length)) continue;
    if (hex.length <= 4) hex = [...hex.slice(0, 3)].map(c => c + c).join('');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
    if (isPurple(r, g, b)) found.push(m[0]);
  }
  for (const m of line.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)) {
    if (isPurple(+m[1], +m[2], +m[3])) found.push(m[0] + ')');
  }
  for (const m of line.matchAll(/hsla?\(\s*(\d+(?:\.\d+)?)(?:deg)?[\s,]+(\d+(?:\.\d+)?)%[\s,]+(\d+(?:\.\d+)?)%/gi)) {
    const [h, s, l] = [+m[1] % 360, +m[2] / 100, +m[3] / 100];
    if (h >= 250 && h <= 320 && s >= 0.18 && l >= 0.1 && l <= 0.93) found.push(m[0] + ')');
  }
  return found;
}

// The first family of every font-family or font declaration on the line
function firstFamilies(line) {
  const out = [];
  for (const m of line.matchAll(/font-family\s*:\s*([^;}{"`]+|"[^"]*"[^;}{`]*)/gi)) out.push(m[1]);
  for (const m of line.matchAll(/(?:^|[\s{;"'`])font\s*:\s*([^;}{`]+)/gi)) {
    // The family list follows the size (a number with a unit, or a size keyword) and an optional /line-height
    const shorthand = m[1].match(/(?:^|\s)(?:\d[\d.]*(?:px|rem|em|%|pt|vw|vh|ch|ex)|(?:xx?-)?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*[\w.%-]+)?\s+(.+)$/);
    if (shorthand) out.push(shorthand[1]);
  }
  return out
    .map(list => list.split(',')[0].trim().replace(/^['"]|['"]$/g, '').replace(/!important/, '').trim().toLowerCase())
    .filter(f => f && !f.startsWith('var(') && f !== 'inherit' && f !== 'initial' && f !== 'unset');
}

// Each rule: id, what it means in plain words, whether it blocks, and a test on one line of a UI file
const RULES = [
  { id: 'arrow-glyph', text: 'Arrow glyph on a link, button or cue', test: l => /[→↗↘⤴›»]|&rarr;|&#8594;|&#x2192;|&rsaquo;|&raquo;|&#8599;|&#x2197;|\\2192|\\u2192|\\2197|\\u2197|\\203A|\\00BB/i.test(l) },
  { id: 'middle-dot', text: 'Middle dot separator', test: l => /·|&middot;|&#183;|&#xB7;|\\00B7|\\u00B7/i.test(l) },
  { id: 'zero-padded', text: 'Zero-padded numbering (01, 02)', test: l => /decimal-leading-zero|padStart\(\s*2\s*,\s*['"]0['"]\s*\)|['">]0[1-9]\s*(?:\/\s*0?\d+)?['"<]/.test(l) },
  { id: 'font-default', text: 'Default or browser font as the working face', test: l => firstFamilies(l).filter(f => BANNED_FAMILIES.has(f)).join(', ') || /fonts\.googleapis\.com\/css2?\?[^"'\s]*family=(Inter|Geist|Roboto|Poppins|DM\+Sans|Space\+Grotesk|Manrope)\b/.test(l) },
  { id: 'purple', text: 'Purple, violet, indigo or lavender colour', test: l => purpleColours(l).join(', ') },
  { id: 'tailwind-default', text: 'Tailwind slate, indigo, violet or purple class', test: l => /\b(bg|text|border|from|to|via|ring|fill|stroke)-(slate|indigo|violet|purple)-\d{2,3}\b/.test(l) },
  { id: 'hover-zoom', text: 'Zoom on hover or entrance', test: l => /hover:scale-|scale\(\s*1\.(0[1-9]|[1-9]\d*)\s*\)|scale3d\(\s*1\.\d/.test(l) },
  { id: 'glass-blur', text: 'Glassmorphism or backdrop blur', test: l => /(-webkit-)?backdrop-filter\s*:(?!\s*none\b)|\bbackdrop-blur/.test(l) },
  { id: 'gradient-text', text: 'Gradient text', test: l => /background-clip\s*:\s*text|\bbg-clip-text\b/.test(l) },
  { id: 'filler-line', text: 'Demo, sample, fictional or limits line', test: l => !DISCLOSURE.test(l) && /\b(fictional|illustrative|made-up|invented for (this|the) demo|no login|no key needed|not legal advice|honest limits)\b/i.test(l) },
  { id: 'stock-name', text: 'Stock AI sample name', test: l => STOCK_NAMES.test(l) },
  // Slop patterns (references/slop-patterns.md) that a line can show
  { id: 'slop-kit', text: 'Slop template kit: its stylesheet or script, a slop- class or a data-slop- attribute', test: l => /\bslop[a-z]*\.(?:min\.)?(?:css|js|mjs)\b|\bdata-slop-|(^|[\s"'`.])slop-[a-z]/i.test(l) },
  { id: 'italic-serif', text: 'Italic display serif (Instrument Serif) as an emphasis word', test: l => /instrument[ +]?serif|InstrumentSerif/i.test(l) },
  { id: 'sparkle-emoji', text: 'Sparkle emoji in a heading, label or button', test: l => /\u2728/u.test(l) },
  // Warnings: worth a look, but they have legitimate uses (spinners, inline links)
  { id: 'tilt', text: 'Rotation or skew (fine for spinners and chevrons, not for badges or labels)', warn: true, test: l => /\brotate\(\s*-?[1-9]|\bskew[XY]?\(|(^|[\s"'])-?rotate-[1-9]/.test(l) },
  { id: 'underline', text: 'Underline (fine inside a sentence, not for a standalone action)', warn: true, test: l => /text-decoration(-line)?\s*:\s*underline/.test(l) },
  { id: 'left-stripe', text: 'Thick coloured left border (slop pattern 2; fine as a status edge with one meaning per hue)', warn: true, test: l => /border-left(-width)?\s*:\s*([3-9]|\d{2,})px|\bborder-l-([4-9]|\d{2,})\b/.test(l) },
  { id: 'ping-dot', text: 'Pinging status dot (slop pattern 1; fine only for a real live status)', warn: true, test: l => /\banimate-ping\b|@keyframes\s+ping\b/.test(l) },
  { id: 'not-just', text: '"It\'s not just X, it\'s Y" copy (slop pattern 14)', warn: true, test: l => /\b(it'?s|it\u2019s|this is|that'?s)\s+not just\b/i.test(l) },
  { id: 'html-link', text: 'Link to a .html path. Public URLs are clean (/start, not /start.html): add a CDN rewrite', warn: true, test: l => HTML_LINK.test(l) },
];

const DISCLOSURE_REPEAT = { rule: 'disclosure-repeat', text: 'Second "made up for the demo" line in one file. Keep one per page or header, and one early in the film', warn: false };

const isCommentLine = l => /^\s*(\/\/|\/\*|\*|<!--|#!)/.test(l);

// Video profile
//
// A video folder holds three kinds of file, and each rule names the kinds it reads:
//   code     composition and card sources (Remotion tsx/ts/js, CSS, the HTML thumbnail card, props JSON).
//            Colour and font rules read the whole line. Copy rules read only the words a viewer can see:
//            string literals and JSX text.
//   caption  SRT and VTT subtitle files. Every text line is on screen (cue numbers and timings are skipped).
//   script   run-of-show and narration markdown. Only the copy is read: blockquote lines, and table cells
//            under a column named VO, voiceover, narration, caption, chip, title, card, lower third or
//            on-screen text. Planning notes, headings and other columns are not on screen.
const CODE_EXT = new Set(['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.css', '.html', '.htm', '.svg', '.json']);
const CAPTION_EXT = new Set(['.srt', '.vtt']);
const SCRIPT_NAME = /run-?of-?show|narration|voice-?over|vo-script|screenplay|captions?|subtitles?|shot-?list|end-?card|title-?card|thumbnail/i;
const VIDEO_EXCLUDE = [...DEFAULT_EXCLUDE, 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'tsconfig.json'];
// A copy column's header starts with one of these words ("VO line", "Line, word for word", "Caption text").
// "On screen" and "Visual" columns describe the picture, so they are planning notes, not copy.
const COPY_COLUMN = /^(vo|voice-?over|narration|line|caption|captions|caption text|on[- ]screen (text|words|copy)|text on screen|chips?|card|card text|title|title card|end card|lower third|subtitles?|say it|headline|explainer headline)\b/i;

const VIDEO_STOCK_NAMES = new RegExp(`${STOCK_NAMES.source}|\\b(maya|leah|marcus|kemi adeyemi)\\b`, 'i');
// Month names are matched capitalised only, so "may 5" in a sentence is not a date
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?';
const DATES_LINE = new RegExp(`\\b[Bb]uilt (during|within)\\b|\\b[Uu]pdated (on |at )?(${MONTH} )?\\d|\\b${MONTH} \\d{1,2}(st|nd|rd|th)?\\b|\\b\\d{1,2} ${MONTH} \\d{4}\\b|(^|[^\\w/.-])20\\d\\d-\\d\\d-\\d\\d(?![\\w/.-])`);
const FILLER = /\b(fictional|illustrative|made-up|invented for (this|the) demo|sandbox|demo (data|mode|account|company|user|shopper|only|version|environment)|sample (data|company|user|shopper|portfolio)|simulated data|test (answer|data|account|mode)|text only|read-only|no login|no key needed|not legal advice|honest limits|doesn.t prove)\b|\((demo|sample|test|sandbox)\)/i;
const JARGON = /held[- ]out|\bF1\b|\bprecision\b|\brecall\b|\bbaseline\b|\blexicon\b|\badjudicat\w*|\bn\s?=\s?\d+/i;
const VOICE_DISCLOSURE = /\b(my|our|the (?:maker|creator|founder|narrator|presenter|user)'s) (own )?(cloned )?voice\b|\bvoice[- ]clon\w*|\bcloned (voice|with|by|using)\b|\bsynthetic (voice|narration)\b|\bAI[- ](generated )?(voice|narration)\b|\b(text-to-speech|tts) (voice|narration)\b|\bnarrat\w* (is|was|by|uses|using)\b[^.]{0,40}\b(elevenlabs|tts|text-to-speech|synthetic|clone)/i;
// A layer whose scale is computed (a push-in, punch-in, drift or Ken Burns), not a fixed literal size.
// Type annotations (scale: number) and literal sizes (scale: "1.3") pass.
const ZOOM_MOVE = /\bscale\s*:\s*(?!\s*(['"`]?-?\d*\.?\d+['"`]?\s*([,;})]|$)|(number|string)\b))|\bscale\(\s*(\$\{|['"`]\s*\+)|\bscale3d\(\s*\$\{/;
// The device named from the film's side ("this laptop") instead of the viewer's ("on your computer")
const THIS_DEVICE = /\bthis (laptop|computer|mac|macbook|desktop|pc|phone|iphone|android|pixel|tablet|ipad|device)\b/i;
// A Google phone named without its brand ("This Pixel"). Capitalised only, so "pixel" as a unit passes
const BARE_PIXEL = /(?<!\bGoogle\s)\bPixel\b(?!\s?(Buds|Watch)\b)/;
// The end card carries one link. A link is a domain with a common TLD, with or without a path
const END_CARD_FILE = /end-?card|outro/i;
const LINK = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:app|com|dev|io|ai|me|org|net|co|page|so|gg|xyz|link|site|ca|tv)\b(?:\/[^\s"'`<>)]*)?/gi;
const NOT_LINK = /(googleapis|gstatic|remotion)\.|^[\w-]+\.(tsx?|jsx?|json|css|html?|mp4|png|jpe?g|svg|webm|mov|wav|mp3)$/i;
const CAPTURE_NOTE = /\(\s*(screenshots?|screen ?shots?|screen recording|screen ?cap(ture)?|recording)\s*\)/i;
const SEMICOLON = /[A-Za-z0-9)"”'’]\s?;\s?[A-Za-z(“"]/;
// A string that is CSS, a URL, a path or a file name, not words on screen
const notCopy = s => /^(\s*[a-z-]+\s*:\s*[^;]+;)+\s*([a-z-]+\s*:\s*[^;]+)?$/.test(s) || /^(https?:|\.{0,2}\/|[\w@.-]+\/)\S*$/.test(s.trim()) || /^[\w.-]+\.[a-z0-9]{2,4}$/i.test(s.trim());
// HTML entities end in a semicolon that is not punctuation
const dropEntities = s => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, ' ');

// The words a viewer can see in one line of composition source: string literals and JSX text
function copyInCode(line) {
  const out = [];
  for (const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) out.push(m[1] ?? m[2] ?? m[3]);
  for (const m of line.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)) out.push(m[1]);
  return out.filter(s => s && /[A-Za-z]/.test(s) && !notCopy(s)).map(dropEntities);
}

const VIDEO_RULES = [
  { id: 'arrow-glyph', text: 'Arrow glyph in a caption, card or chip', kinds: ['code', 'caption', 'script'], test: l => /[→↗↘⤴›»]|&rarr;|&#8594;|&#x2192;|&rsaquo;|&raquo;|&#8599;|&#x2197;|\\2192|\\u2192|\\2197|\\u2197|\\203A|\\00BB/i.test(l) },
  { id: 'middle-dot', text: 'Middle dot separator', kinds: ['code', 'caption', 'script'], test: l => /·|&middot;|&#183;|&#xB7;|\\00B7|\\u00B7/i.test(l) },
  { id: 'semicolon', text: 'Semicolon in a caption, card or narration line', kinds: ['code', 'caption', 'script'], copy: true, test: l => SEMICOLON.test(dropEntities(l)) },
  { id: 'zero-padded', text: 'Zero-padded numbering (01, 02)', kinds: ['code', 'caption', 'script'], test: (l, kind, fragments) =>
    (kind === 'code' && /decimal-leading-zero|padStart\(\s*2\s*,\s*['"]0['"]\s*\)|['">]0[1-9]\s*(?:\/\s*0?\d+)?['"<]/.test(l)) ||
    fragments.some(f => /(^|[^0-9A-Za-z:./,_-])0[1-9]\b(?![:.,]\d|[-_][\w-]*\.\w)/.test(f)) },
  { id: 'font-default', text: 'Default or browser font in the film', kinds: ['code'], test: l => {
    const families = [...firstFamilies(l), ...[...l.matchAll(/fontFamily\s*:\s*['"`]([^'"`,]+)/g)].map(m => m[1].trim().toLowerCase())];
    const imported = [...l.matchAll(/@remotion\/google-fonts\/(Inter|Geist|Roboto|Poppins|DMSans|SpaceGrotesk|Manrope)\b/g)].map(m => m[1]);
    return [...families.filter(f => BANNED_FAMILIES.has(f)), ...imported].join(', ') || /fonts\.googleapis\.com\/css2?\?[^"'\s]*family=(Inter|Geist|Roboto|Poppins|DM\+Sans|Space\+Grotesk|Manrope)\b/.test(l);
  } },
  { id: 'italic-serif', text: 'Italic display serif the product does not use', kinds: ['code'], test: l => /instrument[ +]?serif|InstrumentSerif/i.test(l) || (/italic/i.test(l) && /\bserif\b/i.test(l.replace(/sans-serif/gi, ''))) },
  { id: 'purple', text: 'Purple, violet, indigo or lavender colour', kinds: ['code'], test: l => purpleColours(l).join(', ') },
  { id: 'filler-line', text: 'Demo, sample, sandbox, test or limits line', kinds: ['code', 'caption', 'script'], copy: true, test: l => FILLER.test(l) && !DISCLOSURE.test(l) },
  { id: 'html-url', text: 'URL ending in .html on screen or in the narration. Show the bare domain or a clean path', kinds: ['code', 'caption', 'script'], copy: true, test: l => HTML_URL.test(l) },
  { id: 'clock-time', text: 'Time without am/pm, or spelled "one second past two". Say "2:00 pm" and state the zone once per scene', kinds: ['caption', 'script'], copy: true, warn: true, test: l => CLOCK_TIME.test(l) },
  { id: 'dates-line', text: 'Dates or "Built during" line on a frame', kinds: ['code', 'caption', 'script'], copy: true, test: l => DATES_LINE.test(l) },
  { id: 'eval-jargon', text: 'Evaluation jargon or bare stat (held-out, F1, baseline, n=)', kinds: ['code', 'caption', 'script'], copy: true, test: (l, kind) => (kind !== 'code' || /\s/.test(l.trim())) && JARGON.test(l) },
  { id: 'voice-disclosure', text: 'Narration-voice disclosure (cloned voice, TTS)', kinds: ['code', 'caption', 'script'], copy: true, test: l => VOICE_DISCLOSURE.test(l) },
  { id: 'stock-name', text: 'Stock AI sample name', kinds: ['code', 'caption', 'script'], copy: true, test: l => VIDEO_STOCK_NAMES.test(l) },
  { id: 'zoom-move', text: 'Animated zoom on a layer (push-in, punch-in, drift, Ken Burns). Allow only a zoom that makes small text readable at 1080p, with its reason', kinds: ['code'], test: l => ZOOM_MOVE.test(l) },
  { id: 'this-device', text: 'Device named from the film\'s side ("this laptop"). Say "on your computer", "on your iPhone"', kinds: ['code', 'caption', 'script'], copy: true, test: l => THIS_DEVICE.test(l) },
  { id: 'device-name', text: 'Device named without its brand ("Pixel"). Say "Google Pixel"', kinds: ['code', 'caption', 'script'], copy: true, test: l => BARE_PIXEL.test(l) },
  { id: 'capture-note', text: 'Capture note on a label ("(screenshot)"). Name the platform alone', kinds: ['code', 'caption', 'script'], copy: true, test: l => CAPTURE_NOTE.test(l) },
  // Warnings: worth a look, but they have legitimate uses
  { id: 'italic', text: 'Italic type (fine only when the product uses it)', kinds: ['code'], warn: true, test: l => /fontStyle\s*:\s*['"`]italic|font-style\s*:\s*italic|<(em|i)>/i.test(l) },
  { id: 'tilt', text: 'Rotation or skew (fine for spinners, not for badges or stamps)', kinds: ['code'], warn: true, test: l => /\brotate\(\s*-?[1-9]|\bskew[XY]?\(|(^|[\s"'])-?rotate-[1-9]/.test(l) },
];

// More than one link on the end card. In an end-card source file (EndCard.tsx, end-card.html, outro.tsx)
// every string literal and JSX text counts, links included. In a run-of-show, the cells under an
// "end card" column, or the copy cells of a row whose beat is the end card, count, one row at a time.
function endCardLinks(file, kind, lines, scriptLines) {
  const isCard = kind === 'code' && END_CARD_FILE.test(path.basename(file));
  const out = [];
  let seen = new Map();
  const flush = () => {
    if (seen.size > 1) out.push(...[...seen.entries()].slice(1).map(([link, { n, line }]) => ({ rule: 'end-card-links', text: 'More than one link on the end card. Keep the try-it URL and move the rest to the description', warn: false, file, n, line, found: link })));
    seen = new Map();
  };
  lines.forEach((line, i) => {
    let texts = [];
    if (isCard && !isCommentLine(line) && !/^\s*import\b/.test(line)) {
      for (const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) texts.push(m[1] ?? m[2] ?? m[3]);
      for (const m of line.matchAll(/>([^<>{}]+)</g)) texts.push(m[1]);
    } else if (kind === 'script' && scriptLines.endCard?.has(i)) texts = [scriptLines.endCard.get(i)];
    for (const t of texts) for (const m of t.matchAll(LINK)) {
      const link = m[0].replace(/^https?:\/\//i, '').replace(/[/.,]+$/, '').toLowerCase();
      if (!NOT_LINK.test(link) && !seen.has(link)) seen.set(link, { n: i + 1, line });
    }
    // A run-of-show row is one card; an end-card source file is one card
    if (kind === 'script') flush();
  });
  flush();
  return out;
}

// The copy a viewer sees in each line of a markdown run-of-show or narration file
function scriptCopy(lines, { endCard = false } = {}) {
  const out = new Map();
  const cards = new Map();
  let columns = null;
  let cardColumns = null;
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; columns = null; return; }
    if (fence) return;
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) { out.set(i, quote[1]); return; }
    if (!/^\s*\|/.test(line)) { columns = null; return; }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) return;
    if (!columns) {
      columns = cells.map(c => COPY_COLUMN.test(c.replace(/[*_`]/g, '').trim()));
      cardColumns = cells.map(c => /^end[- ]?card\b/i.test(c.replace(/[*_`]/g, '').trim()));
      return;
    }
    const copy = cells.filter((c, j) => columns[j]).join(' | ');
    if (copy.trim()) out.set(i, copy);
    // End-card copy: cells under an "end card" column, or the copy cells of a row whose beat is the end card
    const rowIsCard = cells.some((c, j) => !columns[j] && /^(the )?end[- ]?card\b/i.test(c.replace(/[*_`]/g, '').trim()));
    const card = cells.filter((c, j) => cardColumns[j] || (rowIsCard && columns[j])).join(' | ');
    if (card.trim()) cards.set(i, card);
  });
  if (endCard) out.endCard = cards;
  return out;
}

export const PROFILES = {
  design: { config: CONFIG_NAME, skill: 'designer' },
  video: { config: VIDEO_CONFIG_NAME, skill: 'demo-director' },
};
const profileOf = name => {
  const profile = PROFILES[name];
  if (!profile) throw new Error(`Unknown profile "${name}". Use one of: ${Object.keys(PROFILES).join(', ')}`);
  return profile;
};

export async function loadConfig(root, configName = CONFIG_NAME) {
  let raw;
  try {
    raw = await readFile(path.join(root, configName), 'utf8');
  } catch {
    return null;
  }
  const config = raw.trim() ? JSON.parse(raw) : {};
  for (const entry of config.allow || []) {
    if (!entry.rule || !entry.file || !String(entry.reason || '').trim()) {
      throw new Error(`Every allow entry in ${configName} needs "rule", "file" and a "reason": ${JSON.stringify(entry)}`);
    }
  }
  return config;
}

async function listFiles(root, exclude, extensions = TEXT_EXT, configName = CONFIG_NAME) {
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (exclude.some(x => rel === x || rel.startsWith(x + '/') || entry.name === x)) continue;
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase()) && entry.name !== configName) files.push(rel);
    }
  }
  await walk(root);
  return files.sort();
}

const allowed = (allow, hit) => allow.some(a =>
  (a.rule === hit.rule || a.rule === '*') &&
  (a.file === '*' || a.file === hit.file || hit.file.startsWith(a.file.replace(/\/?$/, '/'))) &&
  (!a.match || hit.line.includes(a.match)));

export async function referencePatterns(root, config) {
  // Reference-site names live outside the product repo (naming them inside it would break the rule they enforce)
  let names = [...(config.referenceNames || [])];
  if (config.referenceNamesFile) {
    const file = path.resolve(root, config.referenceNamesFile.replace(/^~(?=\/)/, process.env.HOME || ''));
    names.push(...(await readFile(file, 'utf8')).split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')));
  }
  return names.filter(Boolean).map(n => new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
}

function finish(root, profile, config, hits) {
  const allow = config.allow || [];
  const shown = hits.filter(h => !allowed(allow, h));
  return { root, blocking: shown.filter(h => !h.warn), warnings: shown.filter(h => h.warn), allowedCount: hits.length - shown.length, ...(profile === 'design' ? {} : { profile }) };
}

async function lintDesign(root, config) {
  const exclude = [...DEFAULT_EXCLUDE, ...(config.exclude || [])];
  const refs = await referencePatterns(root, config);
  const hits = [];
  for (const file of await listFiles(root, exclude)) {
    const full = path.join(root, file);
    if ((await stat(full)).size > MAX_BYTES) continue;
    const ui = UI_EXT.has(path.extname(file).toLowerCase());
    const lines = (await readFile(full, 'utf8')).split('\n');
    let disclosures = 0;
    lines.forEach((line, i) => {
      for (const re of refs) if (re.test(line)) hits.push({ rule: 'reference-name', text: 'Reference site named in the product repo', file, n: i + 1, line });
      if (!ui || isCommentLine(line)) return;
      if (DISCLOSURE.test(line) && ++disclosures > 1) hits.push({ ...DISCLOSURE_REPEAT, file, n: i + 1, line, found: '' });
      for (const rule of RULES) {
        const result = rule.test(line);
        if (result) hits.push({ rule: rule.id, text: rule.text, warn: !!rule.warn, file, n: i + 1, line, found: typeof result === 'string' ? result : '' });
      }
    });
  }
  return finish(root, 'design', config, hits);
}

async function lintVideo(root, config) {
  const exclude = [...VIDEO_EXCLUDE, ...(config.exclude || [])];
  const scripts = config.scripts || [];
  const refs = await referencePatterns(root, config);
  const extensions = new Set([...CODE_EXT, ...CAPTION_EXT, '.md', '.mdx']);
  const hits = [];
  for (const file of await listFiles(root, exclude, extensions, VIDEO_CONFIG_NAME)) {
    const full = path.join(root, file);
    if ((await stat(full)).size > MAX_BYTES) continue;
    const ext = path.extname(file).toLowerCase();
    const isScript = ext === '.md' || ext === '.mdx';
    if (isScript && !SCRIPT_NAME.test(path.basename(file)) && !scripts.some(s => file === s || file.startsWith(s.replace(/\/?$/, '/')))) continue;
    const kind = CAPTION_EXT.has(ext) ? 'caption' : isScript ? 'script' : 'code';
    const lines = (await readFile(full, 'utf8')).split('\n');
    const scriptLines = kind === 'script' ? scriptCopy(lines, { endCard: true }) : null;
    hits.push(...endCardLinks(file, kind, lines, scriptLines));
    let disclosures = 0;
    lines.forEach((line, i) => {
      for (const re of refs) if (re.test(line)) hits.push({ rule: 'reference-name', text: 'Reference site named in the video', file, n: i + 1, line });
      // Copy: the words on screen or in the narration for this line, or null when the line carries none
      let copy;
      if (kind === 'caption') copy = /^\s*(\d+\s*$|WEBVTT|NOTE\b|STYLE\b|REGION\b)|-->/.test(line) ? null : line;
      else if (kind === 'script') copy = scriptLines.has(i) ? scriptLines.get(i) : null;
      else if (isCommentLine(line)) return;
      const fragments = kind === 'code' ? copyInCode(line) : copy ? [copy] : [];
      if (fragments.some(f => DISCLOSURE.test(f)) && ++disclosures > 1) hits.push({ ...DISCLOSURE_REPEAT, file, n: i + 1, line, found: '' });
      for (const rule of VIDEO_RULES) {
        if (!rule.kinds.includes(kind)) continue;
        let result;
        if (rule.copy) result = fragments.find(f => rule.test(f, kind)) !== undefined;
        else if (kind === 'code') result = rule.test(line, kind, fragments);
        else result = copy != null && rule.test(copy, kind, fragments);
        if (result) hits.push({ rule: rule.id, text: rule.text, warn: !!rule.warn, file, n: i + 1, line, found: typeof result === 'string' ? result : '' });
      }
    });
  }
  return finish(root, 'video', config, hits);
}

// Lint one repo or folder. Returns null when it has not opted in (no config file for the profile).
export async function lintRepo(root, { profile = 'design' } = {}) {
  root = path.resolve(root);
  const config = await loadConfig(root, profileOf(profile).config);
  if (!config) return null;
  return profile === 'video' ? lintVideo(root, config) : lintDesign(root, config);
}

export function formatReport(report, { limit = 60 } = {}) {
  const profile = profileOf(report.profile || 'design');
  const fmt = h => `  ${h.file}:${h.n}  [${h.rule}] ${h.text}${h.found ? ` (${h.found})` : ''}\n      ${h.line.trim().slice(0, 160)}`;
  const parts = [];
  if (report.blocking.length) parts.push(`Blocking (${report.blocking.length}):\n${report.blocking.slice(0, limit).map(fmt).join('\n')}${report.blocking.length > limit ? `\n  …and ${report.blocking.length - limit} more` : ''}`);
  if (report.warnings.length) parts.push(`Check by eye (${report.warnings.length}):\n${report.warnings.slice(0, 20).map(fmt).join('\n')}`);
  parts.push(`${report.blocking.length} blocking, ${report.warnings.length} to check by eye, ${report.allowedCount} allowed by ${profile.config}. Rules: hard-rules.md in the ${profile.skill} skill.`);
  return parts.join('\n\n');
}

// The command line, shared by this file and a video skill's video-lint.mjs
export async function cli(args, defaultProfile = 'design') {
  const flag = args.indexOf('--profile');
  const profile = flag >= 0 ? args[flag + 1] : defaultProfile;
  const root = args.find((a, i) => !a.startsWith('--') && !(flag >= 0 && i === flag + 1)) || process.cwd();
  const tool = profile === 'video' ? 'video-lint' : 'design-lint';
  try {
    const report = await lintRepo(root, { profile });
    if (!report) {
      console.error(`No ${profileOf(profile).config} in ${path.resolve(root)}. Add one (an empty {} is enough) to opt this repo in.`);
      return 2;
    }
    console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report));
    return report.blocking.length ? 1 : 0;
  } catch (err) {
    console.error(`${tool}: ${err.message}`);
    return 2;
  }
}

// Run as a command (also through the ~/.agents or ~/.claude symlinks), not when imported by design-gate.mjs
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) process.exit(await cli(process.argv.slice(2)));
