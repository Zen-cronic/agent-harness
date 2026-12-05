#!/usr/bin/env node
// Checks that the pointers in the repo's Markdown files are true. Read-only, no dependencies.
//
// For every tracked *.md file (vendored harness docs under .claude/ and harness/ are skipped
// unless --all is given) it lists:
//   (a) relative paths in backticks or Markdown links that do not exist
//   (b) path#heading links whose heading does not exist in the target file
//   (c) decision and scenario ids (D12, A7, F52, P11, C8, S13 ...) mentioned but defined nowhere
//       (an id is defined when it is the first cell of a table row in some Markdown file)
//   (d) commands that name a script, or an npm script, that does not exist
//   (e) commit ids in backticks that are not in the repository
// It prints "file:line: problem" and exits 1 when it finds any.
//
// The spec (SPEC.md, or --spec <path>) is not checked for ids, since it defines its own.
// False alarms go in .doc-links-allow (see below).
//
// Usage: node scripts/check-doc-links.mjs [--all] [--spec <path>] [file.md ...]
// In a vendored project the script is harness/scripts/check-doc-links.mjs.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, normalize } from 'node:path';

// False alarms. Built in: content types and other slash-words that are not paths. A project adds
// its own in .doc-links-allow at the repo root: one entry per line (exact backtick or link text,
// an id, or a "file:text" pair), "#" starts a comment.
const ALLOW = new Set([
  'application/json', 'text/csv', 'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'multipart/form-data', 'text/plain', 'application/octet-stream', 'text/html',
  '.git/index.lock', 'P0', 'P1', 'P2', 'P0s', 'P1s',
]);
const ALLOW_PREFIX = ['/', 'http:', 'https:', 'mailto:', 'node:', '~', '$', '.env'];

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
process.chdir(root);
if (existsSync('.doc-links-allow')) {
  for (const raw of readFileSync('.doc-links-allow', 'utf8').split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (line) ALLOW.add(line);
  }
}

const args = process.argv.slice(2);
const all = args.includes('--all');
const specAt = args.indexOf('--spec');
const spec = specAt >= 0 ? args[specAt + 1] : 'SPEC.md';
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const trackedSet = new Set(tracked);
const basenames = new Set(tracked.map((f) => basename(f)));
const allMd = tracked.filter((f) => f.endsWith('.md'));
// Vendored harness files point into the harness repository, so they are skipped unless --all.
const vendored = (f) => ['.claude/', '.agents/', '.codex/', 'harness/'].some((d) => f.startsWith(d)) || f === 'AGENTS.md' || f === 'CLAUDE.md';
const files = args.filter((a, i) => !a.startsWith('--') && !(specAt >= 0 && i === specAt + 1));
const toCheck = files.length ? files : allMd.filter((f) => all || !vendored(f));

let pkgScripts = null;
try { pkgScripts = new Set(Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {})); } catch { /* no package.json: npm commands are not checked */ }
const missingNpm = (name) => pkgScripts !== null && !pkgScripts.has(name);

// GitHub heading anchors per file
const anchorCache = new Map();
function anchors(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const set = new Set();
  const seen = new Map();
  let fence = false;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    let slug = m[1].toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    set.add(n ? `${slug}-${n}` : slug);
  }
  anchorCache.set(file, set);
  return set;
}

// Ids defined anywhere: first cell of a table row
const ID_RE = /(?<![\w-])([A-Z]{1,2})(\d{1,3})([a-z]?)\b/g;
const defined = new Set();
const prefixes = new Set();
for (const f of allMd) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = /^\|\s*\**([A-Z]{1,2}\d{1,3}[a-z]?)\**\s*\|/.exec(line);
    if (m) {
      defined.add(m[1]);
      prefixes.add(m[1].replace(/\d.*$/, ''));
    }
  }
}

function pathExists(p, from) {
  const clean = p.replace(/\/+$/, '');
  if (!clean) return true;
  for (const base of ['', dirname(from)]) {
    const full = normalize(join(base, clean));
    if (trackedSet.has(full)) return true;
    if (tracked.some((t) => t.startsWith(full + '/'))) return true;
    if (existsSync(full)) return true;
  }
  // A bare file name: accept it if a tracked file has that name
  if (!clean.includes('/') && basenames.has(clean)) return true;
  return false;
}

const PATH_EXT = /\.(md|mjs|js|ts|sh|json|ya?ml|sql|toml|txt|csv)$/;
function looksLikePath(s) {
  if (ALLOW.has(s) || ALLOW_PREFIX.some((p) => s.startsWith(p))) return false;
  if (/[\s<>*{}|`'"=,;()[\]]/.test(s) || s.includes('://') || s.includes('...')) return false;
  if (/^[A-Z]+ \//.test(s)) return false;
  if (s.includes('/')) return /^[\w.@-]+(\/[\w.@-]*)+$/.test(s) && !/^\d/.test(s);
  return PATH_EXT.test(s) && /^[\w.-]+$/.test(s);
}

const problems = [];
const report = (file, line, msg) => problems.push(`${file}:${line}: ${msg}`);

const hexMentions = [];
for (const file of toCheck) {
  if (!existsSync(file)) continue;
  const lines = readFileSync(file, 'utf8').split('\n');
  let fence = false;
  lines.forEach((line, i) => {
    const ln = i + 1;
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }

    if (fence) {
      // (d) commands in code blocks
      for (const m of line.matchAll(/npm run ([\w:-]+)/g)) if (missingNpm(m[1])) report(file, ln, `npm script "${m[1]}" does not exist`);
      for (const m of line.matchAll(/(?:^|\s)((?:\.\/)?[\w.-]+(?:\/[\w.-]+)+\.(?:sh|mjs|js|ts|toml|yaml|yml))\b/g)) {
        if (!ALLOW.has(m[1]) && !pathExists(m[1], file)) report(file, ln, `command names a missing file: ${m[1]}`);
      }
      return;
    }

    // (a)(b) Markdown links
    for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:)/.test(target) || ALLOW.has(target)) continue;
      const [p, hash] = target.split('#');
      const tfile = p ? normalize(join(dirname(file), p)) : file;
      if (p && !pathExists(p, file)) { report(file, ln, `link to missing path: ${target}`); continue; }
      if (hash && tfile.endsWith('.md') && existsSync(tfile) && statSync(tfile).isFile() && !anchors(tfile).has(hash.toLowerCase())) {
        report(file, ln, `link to missing heading: ${target}`);
      }
    }

    // (a)(d)(e) Backticks
    const noLinks = line.replace(/\[[^\]]*\]\([^)]*\)/g, '');
    for (const m of noLinks.matchAll(/`([^`]+)`/g)) {
      const s = m[1].trim();
      if (ALLOW.has(`${file}:${s}`)) continue;
      const npm = /^npm run ([\w:-]+)/.exec(s);
      if (npm && missingNpm(npm[1])) report(file, ln, `npm script "${npm[1]}" does not exist`);
      if (/\s/.test(s)) {
        // A command: check the script it names
        const cmd = /^(?:[A-Z_]+=\S+\s+)*(?:node|bash|sh|uvx \S+ --config-file)?\s*((?:\.\/)?[\w.-]+(?:\/[\w.-]+)+\.(?:sh|mjs|js|toml))\b/.exec(s);
        if (cmd && !ALLOW.has(cmd[1]) && !pathExists(cmd[1], file)) report(file, ln, `command names a missing file: ${cmd[1]}`);
        continue;
      }
      if (/^[0-9a-f]{7,40}$/.test(s) && /[a-f]/.test(s) && /\d/.test(s)) { if (!ALLOW.has(s)) hexMentions.push([file, ln, s]); continue; }
      if (looksLikePath(s) && !pathExists(s, file)) report(file, ln, `missing path: ${s}`);
    }

    // (c) Ids, outside backticks and URLs
    if (file === spec) return;
    const text = line.replace(/`[^`]*`/g, '').replace(/https?:\/\/\S+/g, '');
    for (const m of text.matchAll(ID_RE)) {
      const id = m[0];
      if (!prefixes.has(m[1]) || defined.has(id) || ALLOW.has(id) || ALLOW.has(`${file}:${id}`)) continue;
      report(file, ln, `id ${id} is defined nowhere`);
    }
  });
}

// (e) commit ids
if (hexMentions.length) {
  const out = execFileSync('git', ['cat-file', '--batch-check'], {
    input: hexMentions.map((h) => `${h[2]}^{commit}`).join('\n') + '\n',
    encoding: 'utf8',
  }).trim().split('\n');
  out.forEach((o, i) => {
    if (/missing|ambiguous/.test(o)) report(hexMentions[i][0], hexMentions[i][1], `commit ${hexMentions[i][2]} not found`);
  });
}

for (const p of problems) console.log(p);
console.log(`${problems.length} problem(s) in ${toCheck.length} file(s)`);
process.exit(problems.length ? 1 : 0);
