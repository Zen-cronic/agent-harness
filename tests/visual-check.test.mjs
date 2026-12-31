import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SCRIPT = 'skills/designer/scripts/visual-check.py';
const CASES = 'tests/visual_check_cases.py';
// Without uv the cases are skipped on a laptop, but fail in CI, where a skip would go unseen
const hasUv = spawnSync('uv', ['--version']).status === 0;

test('the cases run on the versions the script pins', () => {
  const pins = file => readFileSync(file, 'utf8').match(/^# dependencies = .+$/m)?.[0];
  assert.match(pins(SCRIPT), /opencv-python-headless==\d/);
  assert.equal(pins(CASES), pins(SCRIPT));
});

test('visual-check finds planted faults and leaves clean input alone', { skip: hasUv || process.env.CI ? false : 'uv is not installed' }, () => {
  const run = spawnSync('uv', ['run', '--script', CASES], { encoding: 'utf8', timeout: 180_000 });
  assert.equal(run.status, 0, run.stderr || String(run.error));
});
