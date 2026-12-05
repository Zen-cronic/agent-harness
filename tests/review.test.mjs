// scripts/review.sh: help, and a clear exit 2 when the codex CLI is missing. Never starts a real review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'review.sh');

test('review.sh --help prints the usage and exits 0', () => {
  const r = spawnSync('bash', [script, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /review\.sh <base> \[<head>\]/);
  assert.match(r.stdout, /REVIEW_MODEL/);
});

test('review.sh exits 2 with a clear message when the codex CLI is missing', () => {
  const t = fixture();
  try {
    const empty = path.join(t.base, 'empty-bin');
    mkdirSync(empty);
    const bash = spawnSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim();
    const r = spawnSync(bash, [script, 'HEAD'], { cwd: t.repo, encoding: 'utf8', env: { PATH: empty, HOME: t.base } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /codex CLI is not installed/);
  } finally {
    t.cleanup();
  }
});
