import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { lintRepo } from '../skills/designer/scripts/design-lint.mjs';

const GATE = path.resolve('skills/designer/scripts/design-gate.mjs');

async function repo(files, config = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'design-lint-'));
  if (config !== null) await writeFile(path.join(dir, '.design-lint.json'), JSON.stringify(config));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return dir;
}

const rules = report => report.blocking.map(h => h.rule).sort();

test('design lint flags each hard-rule pattern and passes clean code', async () => {
  const dir = await repo({
    'bad.css': [
      'body { font-family: Inter, sans-serif; }',
      '.btn { font: 700 12px/1 Arial, sans-serif; }',
      '.accent { color: #7c3aed; }',
      '.card:hover { transform: scale(1.05); }',
      '.glass { backdrop-filter: blur(8px); }',
      '.title { background-clip: text; }',
      'ol { list-style: decimal-leading-zero; }',
    ].join('\n'),
    'bad.html': '<a href="/x">View project →</a>\n<p>Toronto · Canada</p>\n<p>Sample portfolio featuring illustrative photographs.</p>\n<span>"01"</span>',
    'good.css': [
      'body { font-family: "Hanken Grotesk", sans-serif; }',
      'h1 { font: 600 2rem/1.1 "Familjen Grotesk", sans-serif; }',
      '.page { background: #ebd6c9; color: #2b211e; }',
      '/* a comment with → is not on screen */',
      '.off { backdrop-filter: none; }',
    ].join('\n'),
  });
  try {
    const report = await lintRepo(dir);
    assert.deepEqual([...new Set(rules(report))], ['arrow-glyph', 'filler-line', 'font-default', 'glass-blur', 'gradient-text', 'hover-zoom', 'middle-dot', 'purple', 'zero-padded']);
    assert.equal(report.blocking.filter(h => h.rule === 'font-default').length, 2, 'both the long-hand and the shorthand Arial/Inter are caught');
    assert.ok(report.blocking.every(h => h.file !== 'good.css'), 'clean code passes');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('design lint flags the mechanical slop patterns', async () => {
  const dir = await repo({
    'slop.html': [
      '<link rel="stylesheet" href="./dist/slopstrap.css" />',
      '<div class="slop-card slop-border-l-purple">x</div>',
      '<div data-slop-marquee></div>',
      '<h2>Build the <em style="font-family: \'Instrument Serif\'">future</em> of work</h2>',
      '<button>✨ Generate</button>',
      '<p>It\'s not just a tool, it\'s a platform.</p>',
      '<p>Quote from Elena Rostova</p>',
    ].join('\n'),
    'slop.css': '.card { border-left: 4px solid #0891b2; }\n.dot { animation: ping 1s infinite; }\n@keyframes ping { to { opacity: 0; } }',
    'ok.css': '.row { border-left: 1px solid #222; }\n.slope-chart { height: 2rem; }',
  });
  try {
    const report = await lintRepo(dir);
    assert.deepEqual([...new Set(rules(report))], ['italic-serif', 'slop-kit', 'sparkle-emoji', 'stock-name']);
    assert.equal(report.blocking.filter(h => h.rule === 'slop-kit').length, 3, 'the stylesheet, the classes and the data attribute');
    const warned = new Set(report.warnings.map(h => h.rule));
    for (const id of ['left-stripe', 'ping-dot', 'not-just']) assert.ok(warned.has(id), `${id} warns`);
    assert.ok([...report.blocking, ...report.warnings].every(h => h.file !== 'ok.css'), 'a hairline border and a word containing "slope" pass');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('design lint honours allow entries with reasons and rejects ones without', async () => {
  const dir = await repo({ 'a.css': '.vx { font: 13px/1 Arial, sans-serif; }' }, { allow: [{ rule: 'font-default', file: 'a.css', match: '.vx', reason: 'Editor-only toolbar' }] });
  const bad = await repo({ 'a.css': '' }, { allow: [{ rule: 'font-default', file: 'a.css' }] });
  try {
    const report = await lintRepo(dir);
    assert.equal(report.blocking.length, 0);
    assert.equal(report.allowedCount, 1);
    await assert.rejects(lintRepo(bad), /needs "rule", "file" and a "reason"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(bad, { recursive: true, force: true });
  }
});

test('design lint reads reference names from a file outside the repo', async () => {
  const outside = await mkdtemp(path.join(os.tmpdir(), 'design-refs-'));
  await writeFile(path.join(outside, 'names.txt'), '# refs\nSome Reference Studio\n');
  const dir = await repo({ 'README.md': 'Inspired by some reference studio.', 'ok.md': 'Nothing here.' }, { referenceNamesFile: path.join(outside, 'names.txt') });
  try {
    const report = await lintRepo(dir);
    assert.deepEqual(report.blocking.map(h => `${h.rule} ${h.file}`), ['reference-name README.md']);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test('a repo without .design-lint.json is not linted', async () => {
  const dir = await repo({ 'a.css': 'body { font-family: Arial; }' }, null);
  try {
    assert.equal(await lintRepo(dir), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('design gate blocks deploys and commits only in opted-in repos with hits', async () => {
  const dirty = await repo({ 'a.css': '.x { color: #8b5cf6; }' });
  const clean = await repo({ 'a.css': '.x { color: #2b211e; }' });
  const optedOut = await repo({ 'a.css': '.x { color: #8b5cf6; }' }, null);
  const gate = (command, cwd) => spawnSync(process.execPath, [GATE], { input: JSON.stringify({ tool_input: { command }, cwd }), encoding: 'utf8' });
  try {
    const blocked = gate('vercel --prod --yes --scope team', dirty);
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /Design lint blocked this deploy/);
    assert.match(blocked.stderr, /purple/);
    assert.equal(gate(`cd ${dirty} && git commit -m "x"`, os.tmpdir()).status, 2, 'a cd in the command picks the repo');
    assert.equal(gate(`git -C ${dirty} commit -m "x"`, os.tmpdir()).status, 2, 'git -C picks the repo');
    assert.equal(gate('vercel --prod --yes', clean).status, 0, 'a clean repo deploys');
    assert.equal(gate('vercel --prod --yes', optedOut).status, 0, 'a repo without the config is never blocked');
    assert.equal(gate('ls -la && git status', dirty).status, 0, 'other commands are never blocked');
    assert.equal(gate('vercel ls --scope team', dirty).status, 0, 'vercel commands that do not deploy are never blocked');
  } finally {
    for (const d of [dirty, clean, optedOut]) await rm(d, { recursive: true, force: true });
  }
});

test('design lint allows one sample-company disclosure per file, warns on .html links', async () => {
  const dir = await repo({
    'once.html': '<p>Pellow Hardware is a sample company made up for this demo.</p>\n<a href="/start">Start</a>\n<a href="https://example.com/guide.html">Guide</a>',
    'twice.html': '<p>Pellow Hardware is a sample company made up for this demo.</p>\n<p>Lorne is invented for the demo too.</p>\n<a href="/start.html">Start</a>',
  });
  try {
    const report = await lintRepo(dir);
    const blocking = report.blocking.map(h => `${h.rule} ${h.file}`);
    assert.deepEqual(blocking, ['disclosure-repeat twice.html'], 'the first disclosure passes, the second is flagged, and neither is a filler line');
    const warned = report.warnings.filter(h => h.rule === 'html-link').map(h => h.file);
    assert.deepEqual(warned, ['twice.html'], 'a local .html link warns, an external one does not');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
