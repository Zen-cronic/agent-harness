#!/usr/bin/env node
// Hard-rule lint for a front-end repo: checks source against the machine-checkable rules in
// ../hard-rules.md (the designer skill).
//
// Usage: node design-lint.mjs <repo root> [--json]
// Exit code 0 when no blocking rule is hit, 1 when one is, 2 on a usage or config error.
//
// A repo opts in with a .design-lint.json at its root (an empty {} is enough). It takes:
// {
//   "exclude": ["vendor", "api"],                 extra folders or files to skip (added to the defaults)
//   "referenceNamesFile": "~/.config/agent-harness/<project>-reference-names.txt",
//                                                 names of sites used as inspiration, one per line, kept OUTSIDE
//                                                 the repo (a "referenceNames" array also works); any hit blocks
//   "allow": [{ "rule": "font-default", "file": "style.css", "match": "Arial", "reason": "Editor toolbar only" }]
// }
// Every allow entry needs a reason. "file" matches a repo-relative path exactly or as a folder prefix, or "*".
// "match" (optional) must appear in the flagged line.

import { readFile, readdir, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const CONFIG_NAME = '.design-lint.json';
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
const STOCK_NAMES = /dana whitfield|sarah chen|alex rivera|alex johnson|priya patel|jordan lee|elena rodriguez|john doe|jane doe|\bacme\b/i;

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
  { id: 'filler-line', text: 'Demo, sample, fictional or limits line', test: l => /\b(fictional|illustrative|made-up|invented for (this|the) demo|no login|no key needed|not legal advice|honest limits)\b/i.test(l) },
  { id: 'stock-name', text: 'Stock AI sample name', test: l => STOCK_NAMES.test(l) },
  // Warnings: worth a look, but they have legitimate uses (spinners, inline links)
  { id: 'tilt', text: 'Rotation or skew (fine for spinners and chevrons, not for badges or labels)', warn: true, test: l => /\brotate\(\s*-?[1-9]|\bskew[XY]?\(|(^|[\s"'])-?rotate-[1-9]/.test(l) },
  { id: 'underline', text: 'Underline (fine inside a sentence, not for a standalone action)', warn: true, test: l => /text-decoration(-line)?\s*:\s*underline/.test(l) },
];

const isCommentLine = l => /^\s*(\/\/|\/\*|\*|<!--|#!)/.test(l);

export const PROFILES = {
  design: { config: CONFIG_NAME, skill: 'designer' },
};
const profileOf = name => {
  const profile = PROFILES[name];
  if (!profile) throw new Error(`Unknown profile "${name}". Use one of: ${Object.keys(PROFILES).join(', ')}`);
  return profile;
};

async function loadConfig(root, configName = CONFIG_NAME) {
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

async function referencePatterns(root, config) {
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
    lines.forEach((line, i) => {
      for (const re of refs) if (re.test(line)) hits.push({ rule: 'reference-name', text: 'Inspiration site named in the product repo', file, n: i + 1, line });
      if (!ui || isCommentLine(line)) return;
      for (const rule of RULES) {
        const result = rule.test(line);
        if (result) hits.push({ rule: rule.id, text: rule.text, warn: !!rule.warn, file, n: i + 1, line, found: typeof result === 'string' ? result : '' });
      }
    });
  }
  return finish(root, 'design', config, hits);
}

// Lint one repo or folder. Returns null when it has not opted in (no config file for the profile).
export async function lintRepo(root, { profile = 'design' } = {}) {
  root = path.resolve(root);
  const config = await loadConfig(root, profileOf(profile).config);
  if (!config) return null;
  return lintDesign(root, config);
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

// The command line
export async function cli(args, defaultProfile = 'design') {
  const flag = args.indexOf('--profile');
  const profile = flag >= 0 ? args[flag + 1] : defaultProfile;
  const root = args.find((a, i) => !a.startsWith('--') && !(flag >= 0 && i === flag + 1)) || process.cwd();
  const tool = 'design-lint';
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
