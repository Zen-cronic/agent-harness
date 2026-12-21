// scripts/review.sh: help, and a clear exit 2 when the codex CLI is missing. Never starts a real review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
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

test('review.sh exits 2 before reviewing when REVIEW_SPEC names a missing file', () => {
  const t = fixture();
  try {
    const bin = path.join(t.base, 'fake-bin');
    mkdirSync(bin);
    // A fake codex that fails, so a run that gets past the spec check exits 1, not 2.
    writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 1\n');
    chmodSync(path.join(bin, 'codex'), 0o755);
    const missing = path.join(t.base, 'scratchpad', 'spec.md');
    const r = spawnSync('bash', [script, 'HEAD'], {
      cwd: t.repo,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: t.base, REVIEW_SPEC: missing },
    });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /REVIEW_SPEC names .*does not exist/);
  } finally {
    t.cleanup();
  }
});
