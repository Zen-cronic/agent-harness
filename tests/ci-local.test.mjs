// scripts/ci-local.sh must run every command the CI workflow runs, so a push can be checked locally.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

// The commands of every "run:" step, one per line, from a simple workflow file
function runLines(yaml) {
  const out = [];
  const lines = yaml.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (m[2] && m[2] !== '|') { out.push(m[2].trim()); continue; }
    for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].search(/\S/) > m[1].length); j++) {
      if (lines[j].trim()) out.push(lines[j].trim());
    }
  }
  return out;
}

// The words of a command that must appear in ci-local.sh: the program and its fixed arguments
const key = cmd => cmd.replace(/\s+/g, " ").split(" ").filter(w => !w.startsWith("$")).slice(0, 3).join(" ");

test('ci-local.sh runs every command of the CI workflow', () => {
  const ci = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const local = readFileSync(path.join(ROOT, 'scripts', 'ci-local.sh'), 'utf8').replace(/\s+/g, ' ');
  const cmds = runLines(ci);
  assert.ok(cmds.length >= 8, `found only ${cmds.length} run lines`);
  for (const cmd of cmds) {
    const k = key(cmd).replace(/^shellcheck /, 'shellcheck_ci ');
    assert.ok(local.includes(k), `ci-local.sh does not run: ${cmd} (looked for "${k}")`);
  }
});
