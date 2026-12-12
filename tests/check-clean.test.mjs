// scripts/check-clean.sh: the built-in contest wording check, its allow rules, and the private list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixture } from './helpers.mjs';

const script = path.join(ROOT, 'scripts', 'check-clean.sh');
// Built at run time, so this file never trips the check it tests.
const word = (...parts) => parts.join('');
const contest = word('hack', 'athon');
const platform = word('dev', 'post');
const scorer = word('jud', 'ge');

function scan(files, { terms = '', args = [] } = {}) {
  const f = fixture({ files });
  const termsFile = path.join(f.base, 'terms.txt');
  writeFileSync(termsFile, terms);
  const r = spawnSync('bash', [script, ...args], {
    cwd: f.repo, encoding: 'utf8', env: { ...process.env, AGENT_HARNESS_TERMS: termsFile },
  });
  f.cleanup();
  return r;
}

test('contest wording in a tracked file is a hit, reported by label, never by the text', () => {
  const r = scan({ 'skills/x/SKILL.md': `Win the ${contest} on ${platform}.\n` });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /skills\/x\/SKILL\.md:1 {2}\[contest wording\]/);
  assert.doesNotMatch(r.stdout, new RegExp(contest, 'i'));
});

test('the scorer word is a hit, but the acceptance agent and "judgment" are not', () => {
  assert.equal(scan({ 'a.md': `Ask the ${scorer}s.\n` }).status, 1);
  const r = scan({ 'b.md': `Run the acceptance-${scorer} agent. Then the acceptance ${scorer}. Use your judgment.\n` });
  assert.equal(r.status, 0, r.stdout);
});

test('an allow line in the term list clears contest wording', () => {
  const backer = word('spon', 'sor');
  assert.equal(scan({ 'c.md': `A ${backer} field on the form.\n` }).status, 1);
  assert.equal(scan({ 'c.md': `A ${backer} field on the form.\n` }, { terms: `!${backer} field\n` }).status, 0);
});

test('contest wording is checked with --generic-only and in history', () => {
  assert.equal(scan({ 'd.md': `${contest}\n` }, { args: ['--generic-only'] }).status, 1);
  const r = scan({ 'e.md': 'clean\n' }, { args: ['--history'] });
  assert.equal(r.status, 0, r.stdout);
});

test('a private term is a hit and the default text is clean', () => {
  assert.equal(scan({ 'f.md': 'Codename Bluebird ships.\n' }, { terms: 'bluebird\n' }).status, 1);
  assert.equal(scan({ 'g.md': 'Nothing private here.\n' }).status, 0);
});
