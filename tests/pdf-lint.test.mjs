import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { lintPdf } from '../skills/designer/scripts/pdf-lint.mjs';

const LINT = path.resolve('skills/designer/scripts/pdf-lint.mjs');
const CLEAN = path.resolve('tests/fixtures/pdf-lint/clean.pdf');
const poppler = ['pdfinfo', 'pdffonts', 'pdftotext'].every(tool => !spawnSync(tool, ['-v']).error);
const skip = poppler ? false : 'poppler (pdfinfo, pdffonts, pdftotext) is not installed';

// A minimal untagged PDF: base-14 fonts that are never embedded (Helvetica for text, Symbol for an
// arrow), one page per entry, optional link annotations and document information.
function makePdf({ pages, info = {}, links = [] }) {
  const objects = [];
  const add = body => objects.push(body) && objects.length;
  const esc = s => s.replace(/[\\()]/g, c => `\\${c}`);
  const helvetica = add('<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding>>');
  const symbol = add('<</Type /Font /Subtype /Type1 /BaseFont /Symbol>>');
  const pagesId = objects.length + 1;
  add('PAGES');
  const kids = [];
  pages.forEach((lines, p) => {
    const ops = lines.map((line, i) => {
      const y = 740 - i * 18;
      // A line that is only an arrow draws the Symbol font's right arrow (code 0xAE)
      return line === '→' ? `BT /F2 12 Tf 72 ${y} Td <AE> Tj ET` : `BT /F1 12 Tf 72 ${y} Td (${esc(line)}) Tj ET`;
    }).join('\n');
    const content = Buffer.from(ops, 'latin1');
    const stream = add(`<</Length ${content.length}>>\nstream\n${content.toString('latin1')}\nendstream`);
    const annots = p === 0 && links.length
      ? ` /Annots [${links.map((uri, i) => `<</Type /Annot /Subtype /Link /Rect [72 ${700 - i * 18} 300 ${712 - i * 18}] /Border [0 0 0] /A <</S /URI /URI (${esc(uri)})>>>>`).join(' ')}]`
      : '';
    kids.push(add(`<</Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources <</Font <</F1 ${helvetica} 0 R /F2 ${symbol} 0 R>>>> /Contents ${stream} 0 R${annots}>>`));
  });
  objects[pagesId - 1] = `<</Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length}>>`;
  const catalog = add(`<</Type /Catalog /Pages ${pagesId} 0 R>>`);
  const infoId = add(`<<${Object.entries(info).map(([k, v]) => `/${k} (${esc(v)})`).join(' ')}>>`);
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out, 'latin1');
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<</Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoId} 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function scratch(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pdf-lint-'));
  for (const [name, body] of Object.entries(files)) await writeFile(path.join(dir, name), body);
  return dir;
}

const CONFIG = {
  referenceNames: ['Showcase Site'],
  pdf: {
    allowedFonts: ['Lato', 'Noto Serif'],
    bannedTerms: ['pipeline'],
    neutralProducer: true,
    lang: 'en-CA',
    pageSize: 'letter',
    maxPages: 2,
  },
};

test('pdf lint passes the clean fixture', { skip }, async () => {
  const dir = await scratch({ '.design-lint.json': JSON.stringify(CONFIG) });
  try {
    const report = await lintPdf(CLEAN, { configPath: dir });
    assert.deepEqual(report.blocking, [], 'the clean fixture has no blocking hit');
    assert.deepEqual(report.warnings, [], 'and nothing to check by eye');
    assert.equal(report.pages, 2);
    assert.equal(report.metadata.Lang, 'en-CA');
    assert.deepEqual(report.links, ['https://example.org/data/pothole-requests.csv']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('pdf lint flags each rule in a bad report', { skip }, async () => {
  const bad = makePdf({
    pages: [
      ['Street repairs, March · Area report', 'The pipeline found more requests; most came in March.', 'Step 01 Read the summary', '→', 'Rows: https://example.org/data.csv', 'Seen on Showcase Site first.', 'Dated 03/05/2026'],
      ['Page two'],
      ['Page three'],
    ],
    info: { Title: 'report.html', Creator: 'HeadlessChrome', Producer: 'Skia/PDF m159' },
  });
  const dir = await scratch({ '.design-lint.json': JSON.stringify(CONFIG), 'bad.pdf': bad });
  try {
    const report = await lintPdf(path.join(dir, 'bad.pdf'));
    assert.equal(report.configRoot, dir, 'the config is found beside the PDF');
    const blocking = [...new Set(report.blocking.map(h => h.rule))].sort();
    assert.deepEqual(blocking, [
      'arrow-glyph', 'author-missing', 'banned-term', 'font-not-allowed', 'font-not-embedded', 'lang-missing', 'middle-dot',
      'no-links', 'page-count', 'producer-tool', 'reference-name', 'semicolon', 'title-missing', 'untagged', 'zero-padded',
    ]);
    const fonts = report.blocking.filter(h => h.rule === 'font-not-allowed').map(h => h.text);
    assert.ok(fonts.some(t => /Helvetica/.test(t)), 'Helvetica is named as a banned face');
    assert.deepEqual([...new Set(report.warnings.map(h => h.rule))].sort(), ['ambiguous-date', 'display-title', 'font-no-unicode']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('pdf lint keeps quoted semicolons, flags local links and honours allow entries', { skip }, async () => {
  const pdf = makePdf({
    pages: [['The notice said "closed; use the side door" in March.', 'Data: https://example.org/rows.csv', 'Draft; for review']],
    info: { Title: 'Snow clearing requests', Author: 'Roads Office' },
    links: ['https://example.org/rows.csv', 'file:///home/user/report.html'],
  });
  const config = { pdf: { allow: [{ rule: 'semicolon', match: 'Draft; for review', reason: 'Header line the client set' }], requireTagged: false } };
  const dir = await scratch({ '.design-lint.json': JSON.stringify(config), 'r.pdf': pdf });
  try {
    const report = await lintPdf(path.join(dir, 'r.pdf'));
    const rules = report.blocking.map(h => h.rule);
    assert.ok(!rules.includes('semicolon'), 'a semicolon inside a quotation passes and an allowed one is skipped');
    assert.equal(report.allowedCount, 1);
    assert.ok(rules.includes('link-local'), 'a file:// link is flagged');
    assert.ok(!rules.includes('no-links') && !report.warnings.some(h => h.rule === 'url-not-linked'), 'the printed address has its link');
    assert.ok(!rules.includes('untagged'), 'requireTagged false turns the tag check off');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('pdf lint command exits 1 with a readable list, 0 when clean, 2 on usage errors', { skip }, async () => {
  const dir = await scratch({ '.design-lint.json': JSON.stringify(CONFIG), 'bad.pdf': makePdf({ pages: [['One · two']], info: { Title: 'A report', Author: 'Roads Office' } }) });
  try {
    const bad = spawnSync(process.execPath, [LINT, path.join(dir, 'bad.pdf')], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /Blocking \(\d+\):/);
    assert.match(bad.stdout, /p1 {2}\[middle-dot\]/);
    const clean = spawnSync(process.execPath, [LINT, CLEAN, '--config', dir], { encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.equal(spawnSync(process.execPath, [LINT], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [LINT, path.join(dir, 'missing.pdf')], { encoding: 'utf8' }).status, 2);
    const over = spawnSync(process.execPath, [LINT, CLEAN, '--config', dir, '--max-pages', '1', '--json'], { encoding: 'utf8' });
    assert.equal(over.status, 1);
    assert.equal(JSON.parse(over.stdout).blocking[0].rule, 'page-count');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
