// scripts/check-doc-links.mjs against a throwaway repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT, fixture } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'check-doc-links.mjs');
const run = (t, args = []) => spawnSync(process.execPath, [script, ...args], { cwd: t.repo, encoding: 'utf8' });

const good = {
  'package.json': JSON.stringify({ scripts: { test: 'node --test' } }),
  'scripts/seed.sh': 'echo seed\n',
  'docs/GUIDE.md': '# Guide\n\n## Setup steps\n\nRun it.\n',
  'DECISIONS.md': '# Decisions\n\n| Id | Decision |\n|---|---|\n| D1 | Times are UTC |\n',
  'SPEC.md': 'The spec names Q9 and D7 freely.\n',
};

test('a repo whose pointers are all true passes', () => {
  const t = fixture({ files: { ...good, 'NOTES.md': 'See [the guide](docs/GUIDE.md#setup-steps), `scripts/seed.sh`, D1, and `npm run test`.\n\n```sh\nbash scripts/seed.sh\n```\n' } });
  try {
    const r = run(t);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^0 problem\(s\)/m);
  } finally {
    t.cleanup();
  }
});

test('missing paths, headings, ids, scripts and commits are each reported', () => {
  const t = fixture({ files: { ...good, 'NOTES.md': [
    'See [the guide](docs/GUIDE.md#install) and [gone](docs/GONE.md).',
    'The seed is `scripts/missing.sh`, ruled in D2, run with `npm run seed`.',
    'Fixed in `abc1234`.',
  ].join('\n') + '\n' } });
  try {
    const r = run(t);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /NOTES\.md:1: link to missing heading: docs\/GUIDE\.md#install/);
    assert.match(r.stdout, /NOTES\.md:1: link to missing path: docs\/GONE\.md/);
    assert.match(r.stdout, /NOTES\.md:2: missing path: scripts\/missing\.sh/);
    assert.match(r.stdout, /NOTES\.md:2: id D2 is defined nowhere/);
    assert.match(r.stdout, /NOTES\.md:2: npm script "seed" does not exist/);
    assert.match(r.stdout, /NOTES\.md:3: commit abc1234 not found/);
    assert.doesNotMatch(r.stdout, /SPEC\.md/);
  } finally {
    t.cleanup();
  }
});

test('entries in .doc-links-allow are not reported, and vendored files are skipped unless --all', () => {
  const t = fixture({ files: { ...good, 'NOTES.md': 'Built into `dist/server.js`.\n', '.doc-links-allow': '# build output\ndist/server.js\n', 'harness/README.md': 'Runs `scripts/elsewhere.sh`.\n' } });
  try {
    assert.equal(run(t).status, 0, run(t).stdout);
    const all = run(t, ['--all']);
    assert.equal(all.status, 1);
    assert.match(all.stdout, /harness\/README\.md:1: missing path: scripts\/elsewhere\.sh/);
  } finally {
    t.cleanup();
  }
});
