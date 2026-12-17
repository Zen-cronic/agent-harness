import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const skill = path.join(ROOT, 'skills/team-brief');
const checker = path.join(skill, 'scripts/check_brief.py');
const exampleName = 'team-brief-2030-03-09-1030.md';
const example = readFileSync(path.join(skill, 'examples', exampleName), 'utf8');

function check(t, name, text) {
  const dir = mkdtempSync(path.join(tmpdir(), 'team-brief-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return spawnSync('python3', ['-I', '-B', checker, file], { encoding: 'utf8' });
}

test('the example brief passes', t => {
  const r = check(t, exampleName, example);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('the skill names every required section heading, in the checker order', () => {
  const doc = readFileSync(path.join(skill, 'SKILL.md'), 'utf8');
  const script = readFileSync(checker, 'utf8');
  const sections = script.match(/SECTIONS = \[([\s\S]*?)\]/)[1].match(/"([^"]+)"/g).map(s => s.slice(1, -1));
  const template = doc.match(/```markdown\n([\s\S]*?)```/)[1];
  const inTemplate = [...template.matchAll(/^## (.+)$/gm)].map(m => m[1]);
  assert.deepEqual(inTemplate, sections);
});

test('a timestamp-only file name fails', t => {
  const r = check(t, '2030-03-09T103000-0500.md', example);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /file name/);
});

test('a name without a time fails', t => {
  const r = check(t, 'team-brief-2030-03-09.md', example);
  assert.equal(r.status, 1);
});

test('a collision suffix passes', t => {
  const r = check(t, 'team-brief-2030-03-09-1030-2.md', example);
  assert.equal(r.status, 0, r.stdout);
});

test('a name time that does not match generated_at in Eastern fails', t => {
  const r = check(t, 'team-brief-2030-03-09-1530.md', example);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /does not match generated_at/);
});

test('generated_at in UTC is compared in Eastern time', t => {
  const text = example.replace('generated_at: 2030-03-09T10:30:00-05:00', 'generated_at: 2030-03-09T15:30:00Z');
  const r = check(t, exampleName, text);
  assert.equal(r.status, 0, r.stdout);
});

test('a missing section heading fails', t => {
  const text = example.replace(/## Open questions\n\n[^\n]+\n\n/, '');
  const r = check(t, exampleName, text);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing section headings: ## Open questions/);
});

test('sections out of order fail', t => {
  const a = '## Next steps and owners';
  const b = '## Changes since the last brief';
  const text = example.replace(a, 'SWAP').replace(b, a).replace('SWAP', b);
  const r = check(t, exampleName, text);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /out of order/);
});

test('an empty section fails, None this period passes', t => {
  const empty = example.replace(/(## Open questions\n\n)[^\n]+\n/, '$1');
  const r1 = check(t, exampleName, empty);
  assert.equal(r1.status, 1);
  assert.match(r1.stdout, /Open questions is empty/);
  const none = example.replace(/(## Open questions\n\n)[^\n]+\n/, '$1None this period.\n');
  const r2 = check(t, exampleName, none);
  assert.equal(r2.status, 0, r2.stdout);
});

test('an extra or decorated heading fails', t => {
  const r = check(t, exampleName, example.replace('## People and work', '## \u2500\u2500 People and work \u2500\u2500'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /box-drawing/);
});

test('a missing front block line fails', t => {
  const r = check(t, exampleName, example.replace(/- \*\*Previous brief:\*\*[^\n]*\n/, ''));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /front block/);
});

test('missing metadata fails', t => {
  const r = check(t, exampleName, example.replace(/previous_brief:[^\n]*\n/, ''));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing: previous_brief/);
});

test('metadata that a strict YAML parser refuses fails', t => {
  const extra = value => example.replace(/(coverage: [^\n]*\n)/, `$1source_note: ${value}\n`);
  const refused = [
    '/notes/plan.md (section "March 6: scope cut")',
    '`check_brief.py` output',
    '@teammate asked',
    'plan.md (see #team-chat)',
    'ends with a colon:',
  ];
  for (const value of refused) {
    const r = check(t, exampleName, extra(value));
    assert.equal(r.status, 1, value);
    assert.match(r.stdout, /source_note .*quote/, value);
  }
  const accepted = [
    `'/notes/plan.md (section "March 6: scope cut")'`,
    `"/notes/plan.md (section \\"March 6: scope cut\\")"`,
    `'it''s quoted: fine'`,
    '/notes/plan.md (section March 6)',
    '2030-03-09T11:00:00-05:00  # widened: more channels, #team-chat threads',
  ];
  for (const value of accepted) {
    const r = check(t, exampleName, extra(value));
    assert.equal(r.status, 0, value + '\n' + r.stdout);
  }
});

test('a channels list that is not a list of quoted strings fails', t => {
  const r = check(t, exampleName, example.replace(/channels: [^\n]*/, 'channels: [#team-chat, "#other"'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /channels/);
});

test('a metadata line that is not key: value fails', t => {
  const r = check(t, exampleName, example.replace(/(coverage: [^\n]*\n)/, '$1  continued text\n'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /metadata line/);
});
