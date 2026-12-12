#!/usr/bin/env node
// Rebuilds clean.pdf, the passing fixture for tests/pdf-lint.test.mjs, from clean.html.
// Needs Google Chrome or Chromium on PATH (CHROME names another binary) and the Lato and
// Noto Serif fonts installed. The committed clean.pdf is what the test reads, so the test
// itself needs neither.
//
// Usage: node tests/fixtures/pdf-lint/build.mjs
//
// Chromium writes the title from <title> and the language from <html lang>, but no Author,
// and its Creator and Producer name the browser. This script appends an incremental update
// with a new document information dictionary, the smallest change that sets them.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const chrome = process.env.CHROME || 'google-chrome';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'pdf-lint-fixture-'));
const raw = path.join(tmp, 'raw.pdf');
try {
  execFileSync(chrome, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--user-data-dir=${tmp}/profile`,
    `--print-to-pdf=${raw}`, `file://${path.join(here, 'clean.html')}`], { stdio: 'ignore' });
  writeFileSync(path.join(here, 'clean.pdf'), setInfo(readFileSync(raw), {
    Title: 'Pothole repair requests, first quarter',
    Author: 'Roads Office',
    Creator: 'Roads Office',
    Producer: 'Roads Office',
  }));
  console.log(`wrote ${path.join(here, 'clean.pdf')}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// Append an incremental update whose trailer points /Info at a new dictionary.
// Works on files with a classic xref table (Chromium writes one).
function setInfo(bytes, info) {
  const text = bytes.toString('latin1');
  const startxref = Number(text.match(/startxref\s+(\d+)\s+%%EOF\s*$/)[1]);
  const trailer = text.slice(text.lastIndexOf('trailer'));
  const size = Number(trailer.match(/\/Size\s+(\d+)/)[1]);
  const root = trailer.match(/\/Root\s+(\d+\s+\d+\s+R)/)[1];
  const esc = s => s.replace(/[\\()]/g, c => `\\${c}`);
  const dict = Object.entries(info).map(([k, v]) => `/${k} (${esc(v)})`).join('\n');
  const body = `\n${size} 0 obj\n<<${dict}>>\nendobj\n`;
  const objOffset = bytes.length + 1;
  const xrefOffset = bytes.length + body.length;
  const xref = `xref\n${size} 1\n${String(objOffset).padStart(10, '0')} 00000 n \ntrailer\n<</Size ${size + 1}\n/Root ${root}\n/Info ${size} 0 R\n/Prev ${startxref}>>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.concat([bytes, Buffer.from(body + xref, 'latin1')]);
}
