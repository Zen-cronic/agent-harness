#!/usr/bin/env node
// Checks a finished PDF report against the print rules in ../references/print-and-pdf-reports.md and the
// glyph and font bans in ../hard-rules.md. It reads the PDF itself, not the template, so it catches what
// the renderer actually wrote: a fallback font, a lost link, a tool name in the metadata.
//
// Usage: node pdf-lint.mjs <report.pdf> [more.pdf ...] [--config <.design-lint.json or its folder>]
//        [--max-pages N] [--json]
// Exit code 0 when no blocking rule is hit, 1 when one is, 2 on a usage, config or missing-tool error.
//
// Needs poppler's command-line tools on PATH (pdfinfo, pdffonts, pdftotext; package poppler-utils on
// Debian and Ubuntu, poppler on Homebrew). No npm dependencies. Ask the user before installing them.
//
// Config: the "pdf" section of the repo's .design-lint.json. Without --config the script looks for that
// file in the PDF's folder and its parents, then in the current folder and its parents. Every key is
// optional, and the lint runs with the defaults when there is no file at all.
// {
//   "referenceNames": [...], "referenceNamesFile": "...",   the design profile's keys, checked in the PDF text too
//   "pdf": {
//     "allowedFonts": ["Source Serif 4", "Public Sans"],  family names; every embedded font must be one of them
//     "bannedTerms": ["pipeline", "scrape"],               words a reader must never see (internal jargon,
//                                                          product or tool names); whole words, any case
//     "bannedTermsFile": "../research/report-terms.txt",   one term per line, # for comments, kept outside
//                                                          the repo when the terms themselves are private
//     "toolNames": ["Our Renderer"],                       added to the built-in list of tool names
//     "neutralProducer": true,                             Creator and Producer must not name a tool
//                                                          (blocking when true, a warning otherwise)
//     "lang": "en-CA",                                     the language the document must declare
//     "pageSize": "letter",                                letter or a4; every page must be that size
//     "maxPages": 12,                                      default 30; --max-pages overrides both
//     "requireTagged": true,                               default true; false only with the client's reason
//     "allow": [{ "rule": "semicolon", "match": "Smith; Jones", "reason": "Quoted case name" }]
//   }
// }
// An allow entry needs "rule" (or "*") and a "reason"; "match" (optional) must appear in the flagged
// line, and "file" (optional) must equal the PDF's file name.

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { CONFIG_NAME, loadConfig, referencePatterns } from './design-lint.mjs';

export const DEFAULT_MAX_PAGES = 30;

// Words that name the software that made a file. Matched as whole words in the metadata.
const TOOL_NAMES = [
  'chrome', 'chromium', 'headlesschrome', 'skia', 'mozilla', 'webkit', 'firefox',
  'playwright', 'puppeteer', 'weasyprint', 'wkhtmltopdf', 'princexml', 'pagedjs', 'paged.js', 'vivliostyle',
  'pdf-lib', 'pdfkit', 'pdfmake', 'jspdf', 'react-pdf', 'reportlab', 'fpdf', 'tcpdf', 'dompdf', 'mpdf', 'itext', 'pdfsharp',
  'latex', 'pdftex', 'xetex', 'luatex', 'typst', 'pandoc', 'ghostscript', 'libreoffice', 'openoffice',
  'microsoft word', 'microsoft excel', 'microsoft powerpoint', 'google docs', 'canva',
  'openai', 'chatgpt', 'gpt', 'claude', 'anthropic', 'gemini', 'llm', 'ai-generated',
];
// Tool names that are also ordinary words or place names ("Prince Edward Island"), checked in Creator and
// Producer only, never in the title or author
const TOOL_NAMES_PRODUCER_ONLY = ['edge', 'gecko', 'safari', 'prince', 'cairo', 'quartz', 'acrobat', 'distiller', 'copilot'];

// Faces the hard rules ban, as compact PostScript family names, and the open clones a renderer
// substitutes for them (a clone in the PDF means a banned face was asked for, or the intended face
// was missing where the PDF rendered).
const BANNED_FONTS = new Map([
  ['arial', 'Arial'], ['helvetica', 'Helvetica'], ['helveticaneue', 'Helvetica'], ['georgia', 'Georgia'],
  ['times', 'Times'], ['timesroman', 'Times'], ['timesnewroman', 'Times New Roman'], ['verdana', 'Verdana'],
  ['inter', 'Inter'], ['interdisplay', 'Inter'], ['geist', 'Geist'], ['roboto', 'Roboto'], ['poppins', 'Poppins'],
  ['dmsans', 'DM Sans'], ['spacegrotesk', 'Space Grotesk'], ['manrope', 'Manrope'],
  ['liberationsans', 'a clone of Arial'], ['liberationserif', 'a clone of Times'], ['arimo', 'a clone of Arial'],
  ['tinos', 'a clone of Times'], ['nimbussans', 'a clone of Helvetica'], ['nimbussanl', 'a clone of Helvetica'],
  ['nimbusroman', 'a clone of Times'], ['nimbusromno9l', 'a clone of Times'], ['texgyreheros', 'a clone of Helvetica'],
  ['texgyretermes', 'a clone of Times'], ['freesans', 'a clone of Helvetica'], ['freeserif', 'a clone of Times'],
]);
// Generic fallback faces: fine when chosen, but usually a sign that the intended font was not installed
const FALLBACK_FONTS = ['dejavusans', 'dejavuserif', 'bitstreamvera', 'verasans', 'droidsans', 'notosans', 'notoserif', 'symbol', 'zapfdingbats', 'courier', 'couriernew'];

const MIDDLE_DOT = /[·∙⋅]/;
const ARROW = /[←-⇿⟰-⟿⤀-⥿⬀-⬯➔-➿]/;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"]+|\bwww\.[^\s<>"]+|\b(?:[a-z0-9-]+\.)+(?:ca|com|org|net|gov|edu|io|app|dev|info|us|uk|eu|au|nz)\/[^\s<>"]*/gi;
const LOCAL_LINK = /^(file:|about:|javascript:|data:|chrome:)|^https?:\/\/(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^/]*\.local\b|[^/]*\.internal\b)/i;
const DATE_SLASHES = /(^|[^\d/])\d{1,2}\/\d{1,2}\/\d{2,4}(?![\d/])/;
const ZERO_PADDED = [
  /\b(step|part|section|chapter|phase|item|page|no\.?|number)\s+0[1-9]\b/i,
  /(^|[^\d/])0[1-9]\s*\/\s*0[1-9](?![\d/])/,
  /^\s*0[1-9](?:[.)]\s*|\s{1,3})[A-Z][a-z]/,
];

const compact = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = term => new RegExp(`${/^\w/.test(term) ? '\\b' : ''}${escapeRe(term)}${/\w$/.test(term) ? '\\b' : ''}`, 'i');

function run(tool, args) {
  const out = spawnSync(tool, args, { encoding: 'utf8', maxBuffer: 256 << 20 });
  if (out.error?.code === 'ENOENT') throw Object.assign(new Error(`${tool} is not installed. It comes with poppler (poppler-utils on Ubuntu, poppler on Homebrew); ask the user before installing it.`), { usage: true });
  if (out.status !== 0) throw Object.assign(new Error(`${tool} failed on the file: ${(out.stderr || '').trim().split('\n')[0]}`), { usage: true });
  return out.stdout;
}

function parseInfo(text) {
  const info = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^([A-Za-z ]+?):\s*(.*)$/);
    if (m && !(m[1] in info)) info[m[1]] = m[2].trim();
  }
  return info;
}

// pdffonts prints fixed columns: name, type, encoding, emb, sub, uni, object ID
function parseFonts(text) {
  const lines = text.split('\n');
  const rule = lines.findIndex(l => /^-{5,}/.test(l));
  if (rule < 0) return [];
  const widths = lines[rule].split(' ').map(s => s.length);
  return lines.slice(rule + 1).filter(l => l.trim()).map(l => {
    const cells = [];
    let at = 0;
    for (const w of widths) { cells.push(l.slice(at, at + w).trim()); at += w + 1; }
    const [name, type, encoding, emb, sub, uni] = cells;
    return { name, type, encoding, emb: emb === 'yes', sub: sub === 'yes', uni: uni === 'yes' };
  });
}

// The family part of a PostScript font name: no subset tag, no style, no foundry suffix
function familyOf(name) {
  const base = name.replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0];
  return compact(base).replace(/(psmt|mt|ps|variable|var)$/, '');
}

// pdfinfo -url prints "Page  Type  URL" rows
function parseLinks(text) {
  return text.split('\n').slice(1).map(l => l.match(/^\s*(\d+)\s+(\S+)\s+(.+)$/)).filter(Boolean)
    .map(m => ({ page: Number(m[1]), type: m[2], uri: m[3].trim() }));
}

const normalUrl = u => u.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[)\].,:;!?'"]+$/, '').replace(/\/+$/, '');

// The text a reader sees, one entry per page, with quoted passages blanked out for the punctuation rules.
// A quotation is paired within its paragraph (a blank line ends a paragraph), as in the printed copy.
function pagesOf(text) {
  return text.split('\f').map(page => {
    const lines = page.split('\n');
    const blank = s => s.replace(/[^\n]/g, ' ');
    const unquoted = page.split(/(\n[ \t]*\n)/)
      .map(part => part.replace(/“[^”]*”/g, blank).replace(/"[^"\n]*(?:\n[^"\n]*)*"/g, blank)
        .replace(/«[^»]*»/g, blank).replace(/‹[^›]*›/g, blank)
        .replace(URL_IN_TEXT, blank))
      .join('').split('\n');
    return { lines, unquoted };
  });
}

// Figure structure elements that hold content directly but carry no /Alt. Readable only when the
// structure tree is not inside compressed object streams; returns null when it cannot tell.
function figuresWithoutAlt(raw) {
  const objects = [...raw.matchAll(/\d+\s+\d+\s+obj\b([\s\S]*?)endobj/g)].map(m => m[1]).filter(o => /\/S\s*\/Figure\b/.test(o));
  if (!objects.length) return /\/ObjStm\b/.test(raw) ? null : { total: 0, missing: 0 };
  let total = 0, missing = 0;
  for (const o of objects) {
    const k = o.match(/\/K\s*(\[[^\]]*\]|\d+|<<[\s\S]*?>>)/)?.[1] || '';
    const direct = /\d/.test(k.replace(/\d+\s+\d+\s+R/g, '')) || /\/MCID/.test(k);
    if (!direct) continue;
    total++;
    if (!/\/Alt\s*[(<]/.test(o)) missing++;
  }
  return { total, missing };
}

function langOf(raw) {
  const m = raw.match(/\/Lang\s*(?:\(([^)]*)\)|<([0-9a-fA-F]*)>)/);
  if (!m) return null;
  if (m[1] !== undefined) return m[1];
  return Buffer.from(m[2], 'hex').toString('utf8').replace(/^﻿/, '');
}

export async function findConfig(start) {
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    if (existsSync(path.join(d, CONFIG_NAME))) return d;
    if (path.dirname(d) === d) return null;
  }
}

async function resolveConfig(file, configArg) {
  let root = null;
  if (configArg) {
    const p = path.resolve(configArg);
    root = existsSync(p) && statSync(p).isDirectory() ? p : path.dirname(p);
    if (!existsSync(path.join(root, CONFIG_NAME))) throw Object.assign(new Error(`No ${CONFIG_NAME} at ${root}`), { usage: true });
  } else {
    root = (await findConfig(path.dirname(path.resolve(file)))) || (await findConfig(process.cwd()));
  }
  if (!root) return { root: null, config: {} };
  return { root, config: (await loadConfig(root)) || {} };
}

function termsFrom(root, pdf) {
  const terms = [...(pdf.bannedTerms || [])];
  if (pdf.bannedTermsFile) {
    const file = path.resolve(root || process.cwd(), pdf.bannedTermsFile.replace(/^~(?=\/)/, process.env.HOME || ''));
    terms.push(...readFileSync(file, 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')));
  }
  return terms.filter(Boolean);
}

// Lint one PDF. Returns { file, configRoot, pages, blocking, warnings, allowedCount }.
export async function lintPdf(file, { configPath, maxPages } = {}) {
  if (!existsSync(file)) throw Object.assign(new Error(`No such file: ${file}`), { usage: true });
  const { root, config } = await resolveConfig(file, configPath);
  const pdf = config.pdf || {};
  for (const entry of pdf.allow || []) {
    if (!entry.rule || !String(entry.reason || '').trim()) throw Object.assign(new Error(`Every pdf.allow entry in ${CONFIG_NAME} needs "rule" and a "reason": ${JSON.stringify(entry)}`), { usage: true });
  }
  const hits = [];
  const hit = (rule, text, { warn = false, page = null, line = '', found = '' } = {}) => hits.push({ rule, text, warn, page, line, found });

  const info = parseInfo(run('pdfinfo', [file]));
  const fonts = parseFonts(run('pdffonts', [file]));
  const links = parseLinks(run('pdfinfo', ['-url', file]));
  const text = run('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-']);
  const raw = readFileSync(file).toString('latin1');

  // Metadata
  const toolPattern = names => new RegExp(`(^|[^a-z0-9])(${names.map(t => escapeRe(t.toLowerCase())).join('|')})(?![a-z])`, 'i');
  const toolRe = toolPattern([...TOOL_NAMES, ...(pdf.toolNames || [])]);
  const producerToolRe = toolPattern([...TOOL_NAMES, ...TOOL_NAMES_PRODUCER_ONLY, ...(pdf.toolNames || [])]);
  const title = info.Title || '';
  if (!title || /^(untitled|about:blank|document|print|microsoft word - .*)$/i.test(title) || /\.(html?|pdf|docx?|tex|md)$/i.test(title) || /^(file|https?):/i.test(title)) {
    hit('title-missing', 'Title metadata is missing or is a file name. Set it to the report title as printed on its first page', { line: `Title: ${title}` });
  }
  if (!info.Author) hit('author-missing', 'Author metadata is missing. Set it to the office or organisation that publishes the report', { line: 'Author:' });
  for (const key of ['Title', 'Author', 'Subject', 'Keywords']) {
    const m = (info[key] || '').match(toolRe);
    if (m) hit('metadata-tool', `${key} names the software that made the file`, { line: `${key}: ${info[key]}`, found: m[2] });
  }
  for (const key of ['Creator', 'Producer']) {
    const m = (info[key] || '').match(producerToolRe);
    if (m) hit('producer-tool', `${key} names the software that made the file${pdf.neutralProducer ? '' : ' (blocking when pdf.neutralProducer is true)'}`, { warn: !pdf.neutralProducer, line: `${key}: ${info[key]}`, found: m[2] });
  }
  // XMP metadata, when the file has a stream, can name the tool even after the Info dictionary is fixed
  if (/^yes/i.test(info['Metadata Stream'] || '')) {
    const xmp = run('pdfinfo', ['-meta', file]);
    for (const [, key, value] of xmp.matchAll(/<(xmp:CreatorTool|pdf:Producer)>([^<]*)</g)) {
      const m = value.match(producerToolRe);
      if (m) hit('producer-tool', `XMP ${key} names the software that made the file${pdf.neutralProducer ? '' : ' (blocking when pdf.neutralProducer is true)'}`, { warn: !pdf.neutralProducer, line: `${key}: ${value}`, found: m[2] });
    }
  }
  if (/^no/i.test(info.Tagged || 'no') && pdf.requireTagged !== false) hit('untagged', 'The PDF is not tagged, so screen readers get no headings, reading order, tables or alt text', { line: `Tagged: ${info.Tagged || 'unknown'}` });
  const lang = langOf(raw);
  if (lang === null) {
    if (/\/ObjStm\b/.test(raw)) hit('lang-unreadable', 'Could not read the document language (compressed objects). Check it in a PDF viewer\'s document properties', { warn: true });
    else hit('lang-missing', 'No document language. Set lang on the html element (for example en-CA)', { line: 'Lang:' });
  } else if (pdf.lang && compact(lang) !== compact(pdf.lang)) {
    hit('lang-mismatch', `Document language is ${lang}, expected ${pdf.lang}`, { line: `Lang: ${lang}`, found: lang });
  }
  if (!/\/DisplayDocTitle\s+true/.test(raw) && !/\/ObjStm\b/.test(raw)) hit('display-title', 'The viewer shows the file name instead of the title (ViewerPreferences DisplayDocTitle is not set)', { warn: true });
  const figures = figuresWithoutAlt(raw);
  if (figures && figures.missing) {
    const none = figures.missing === figures.total;
    hit('figure-alt', `${figures.missing} of ${figures.total} tagged figures have no alt text. Give every chart and image a text alternative that states its finding`, { warn: !none });
  }
  if (/^yes/i.test(info.Encrypted || '') && /copy:no|print:no/i.test(info.Encrypted)) hit('encrypted', 'The PDF blocks copying or printing, which also blocks some screen readers', { warn: true, line: `Encrypted: ${info.Encrypted}` });

  // Pages
  const pageCount = Number(info.Pages || 0);
  const limit = Number(maxPages ?? pdf.maxPages ?? DEFAULT_MAX_PAGES);
  if (pageCount > limit) hit('page-count', `${pageCount} pages, over the limit of ${limit}`, { found: String(pageCount) });
  if (pdf.pageSize) {
    const want = String(pdf.pageSize).toLowerCase();
    const sizes = [...new Set(run('pdfinfo', ['-f', '1', '-l', String(pageCount || 1), file]).split('\n').filter(l => /^Page\s+\d+\s+size:/.test(l)).map(l => l.match(/\(([^)]+)\)/)?.[1]?.toLowerCase() || l.split(':')[1].trim()))];
    const fallback = (info['Page size'] || '').match(/\(([^)]+)\)/)?.[1]?.toLowerCase() || info['Page size'] || '';
    for (const size of sizes.length ? sizes : [fallback]) if (size !== want) hit('page-size', `Page size is ${size}, expected ${want}`, { found: size });
  }

  // Fonts
  const allowed = (pdf.allowedFonts || []).map(compact);
  if (!fonts.length && pageCount) hit('no-fonts', 'No fonts found: the text may be drawn as images or outlines, which screen readers and search cannot read', { warn: true });
  if (fonts.length && !allowed.length) hit('fonts-unlisted', `No pdf.allowedFonts in ${CONFIG_NAME}: fonts were checked against the banned list only`, { warn: true, found: fonts.map(f => f.name).join(', ') });
  for (const f of fonts) {
    const family = familyOf(f.name);
    const line = `${f.name} (${f.type})`;
    if (!f.emb) hit('font-not-embedded', 'Font is not embedded, so another computer draws the text in a different face', { line, found: f.name });
    const banned = [...BANNED_FONTS.keys()].find(k => family === k);
    if (allowed.length && !allowed.some(a => family.startsWith(a))) {
      const why = banned ? `: ${BANNED_FONTS.get(banned)}` : FALLBACK_FONTS.some(k => family.startsWith(k)) ? ': a fallback face, so the intended font was missing where the PDF rendered' : '';
      hit('font-not-allowed', `Font is not on pdf.allowedFonts${why}`, { line, found: f.name });
    } else if (!allowed.length && banned) {
      hit('font-banned', `Banned face: ${BANNED_FONTS.get(banned)}`, { line, found: f.name });
    } else if (!allowed.length && FALLBACK_FONTS.some(k => family.startsWith(k))) {
      hit('font-fallback', 'A generic fallback face. Was the intended font installed where the PDF rendered?', { warn: true, line, found: f.name });
    }
    if (!f.uni && f.type !== 'Type 3') hit('font-no-unicode', 'Font has no Unicode map, so copied, searched or read-aloud text comes out wrong', { warn: true, line, found: f.name });
    if (f.type === 'Type 3') hit('font-type3', 'Type 3 font (drawn glyphs). Text may print blurred and read badly aloud', { warn: true, line, found: f.name });
  }

  // Text
  const terms = termsFrom(root, pdf).map(t => ({ t, re: wordRe(t) }));
  const refs = root ? await referencePatterns(root, config) : [];
  const printedUrls = [];
  pagesOf(text).forEach(({ lines, unquoted }, i) => {
    const page = i + 1;
    lines.forEach((line, n) => {
      if (!line.trim()) return;
      const bare = unquoted[n] ?? line;
      const at = { page, line: line.trim() };
      if (MIDDLE_DOT.test(line)) hit('middle-dot', 'Middle dot separator. Use a comma, a line break or space', { ...at, found: line.match(MIDDLE_DOT)[0] });
      if (ARROW.test(line)) hit('arrow-glyph', 'Arrow glyph. Say it in words ("up 12 per cent", "see page 4")', { ...at, found: line.match(ARROW)[0] });
      if (/[›»]/.test(bare)) hit('arrow-glyph', 'Chevron used as an arrow (a guillemet that closes no quotation)', { ...at, found: bare.match(/[›»]/)[0] });
      if (/;/.test(bare)) hit('semicolon', 'Semicolon outside a quotation. Split the sentence or use a comma', { ...at, found: ';' });
      for (const re of ZERO_PADDED) if (re.test(line)) { hit('zero-padded', 'Zero-padded numbering (01, Step 02). Use 1, 2, 3', { ...at, found: line.match(re)[0].trim() }); break; }
      if (DATE_SLASHES.test(line)) hit('ambiguous-date', 'Date written with slashes reads differently by country. Write the month as a word (March 5, 2026) or 2026-03-05', { ...at, warn: true, found: line.match(DATE_SLASHES)[0].replace(/^[^\d]/, '') });
      for (const { t, re } of terms) if (re.test(line)) hit('banned-term', `Banned term from pdf.bannedTerms: "${t}"`, { ...at, found: t });
      for (const re of refs) if (re.test(line)) hit('reference-name', 'Reference site named in the report', { ...at, found: line.match(re)[0] });
      for (const m of line.matchAll(URL_IN_TEXT)) printedUrls.push({ page, url: m[0], line: line.trim() });
    });
  });

  // Links
  const linkUris = links.map(l => l.uri);
  for (const l of links) if (LOCAL_LINK.test(l.uri)) hit('link-local', 'Link points at a local file, a private address or a browser page, which a reader cannot open', { page: l.page, line: l.uri, found: l.uri });
  if (printedUrls.length && !links.length) {
    hit('no-links', `The report prints ${printedUrls.length} web address${printedUrls.length === 1 ? '' : 'es'} but has no clickable links. Use real anchors (a href) so the renderer writes link annotations`, { page: printedUrls[0].page, line: printedUrls[0].line, found: printedUrls[0].url });
  } else {
    for (const p of printedUrls) {
      const u = normalUrl(p.url);
      if (u.length > 4 && !linkUris.some(l => normalUrl(l).includes(u) || u.includes(normalUrl(l)))) {
        hit('url-not-linked', 'Printed web address with no matching link (it may only be wrapped across lines; check it in a viewer)', { warn: true, page: p.page, line: p.line, found: p.url });
      }
    }
  }

  const name = path.basename(file);
  const isAllowed = h => (pdf.allow || []).some(a => (a.rule === h.rule || a.rule === '*') && (!a.file || a.file === name) && (!a.match || `${h.line} ${h.found}`.includes(a.match)));
  const shown = hits.filter(h => !isAllowed(h));
  return {
    file, configRoot: root, pages: pageCount,
    metadata: { Title: info.Title || '', Author: info.Author || '', Creator: info.Creator || '', Producer: info.Producer || '', Tagged: info.Tagged || '', Lang: lang || '' },
    fonts: fonts.map(f => f.name), links: linkUris,
    blocking: shown.filter(h => !h.warn), warnings: shown.filter(h => h.warn), allowedCount: hits.length - shown.length,
  };
}

export function formatReport(report, { limit = 60 } = {}) {
  const fmt = h => `  ${h.page ? `p${h.page}  ` : ''}[${h.rule}] ${h.text}${h.found ? ` (${h.found})` : ''}${h.line ? `\n      ${h.line.slice(0, 160)}` : ''}`;
  const parts = [`${report.file}: ${report.pages} page${report.pages === 1 ? '' : 's'}, config ${report.configRoot ? path.join(report.configRoot, CONFIG_NAME) : 'none (defaults)'}`];
  if (report.blocking.length) parts.push(`Blocking (${report.blocking.length}):\n${report.blocking.slice(0, limit).map(fmt).join('\n')}${report.blocking.length > limit ? `\n  ...and ${report.blocking.length - limit} more` : ''}`);
  if (report.warnings.length) parts.push(`Check by eye (${report.warnings.length}):\n${report.warnings.slice(0, 30).map(fmt).join('\n')}`);
  parts.push(`${report.blocking.length} blocking, ${report.warnings.length} to check by eye, ${report.allowedCount} allowed by pdf.allow. Rules: references/print-and-pdf-reports.md and hard-rules.md in the designer skill.`);
  return parts.join('\n\n');
}

export async function cli(args) {
  const value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const configPath = value('--config');
  const maxPagesArg = value('--max-pages');
  const files = args.filter((a, i) => !a.startsWith('--') && !['--config', '--max-pages'].includes(args[i - 1]));
  if (!files.length) {
    console.error('Usage: node pdf-lint.mjs <report.pdf> [more.pdf ...] [--config <.design-lint.json or its folder>] [--max-pages N] [--json]');
    return 2;
  }
  if (maxPagesArg !== undefined && !/^\d+$/.test(maxPagesArg)) { console.error('pdf-lint: --max-pages takes a whole number'); return 2; }
  try {
    const reports = [];
    for (const file of files) reports.push(await lintPdf(file, { configPath, maxPages: maxPagesArg === undefined ? undefined : Number(maxPagesArg) }));
    console.log(args.includes('--json') ? JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2) : reports.map(r => formatReport(r)).join('\n\n'));
    return reports.some(r => r.blocking.length) ? 1 : 0;
  } catch (err) {
    console.error(`pdf-lint: ${err.message}`);
    return 2;
  }
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) process.exit(await cli(process.argv.slice(2)));
