// Exercise the public CLI against bytes collected from a synthetic program and its manual.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './helpers.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const checker = path.join(ROOT, 'skills/spec-to-tests/scripts/check-receipt.mjs');

test('an amended boundary is replayed against the program and the published instructions', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'clause-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, data) => writeFileSync(path.join(root, name), data);
  const read = name => readFileSync(path.join(root, name));
  const program = limit => `console.log(Number(process.argv[2]) <= ${limit} ? 'accepted' : 'refused')\n`;
  const execute = input => {
    const r = spawnSync(process.execPath, ['service.mjs', input], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  write('authority.txt', 'Change 1. Accept up to and including four items.\n');
  const clause = {
    id: 'Q1-boundary', clause: 'Accept up to and including four items.',
    sourceSha256: digest(read('authority.txt')), fixture: 'fresh batch of four items',
    action: 'node service.mjs 4', docLocator: 'Manual, batch limit',
    runtime: 'accepted\n', docs: 'Batch limit: 4\n',
  };
  write('case.json', JSON.stringify(clause));
  function capture(run, observer) {
    mkdirSync(path.join(root, run));
    const revision = digest(Buffer.concat([read('service.mjs'), read('manual.txt')]));
    const runtime = execute('4');
    write(run + '/runtime.txt', runtime);
    write(run + '/docs.txt', read('manual.txt'));
    write(run + '/receipt.json', JSON.stringify({
      caseSha256: digest(read('case.json')), revision, run, observer,
      runtimeSha256: digest(runtime), docsSha256: digest(read('manual.txt')),
    }));
    return revision;
  }
  function check(run, revision, args = []) {
    const r = spawnSync(process.execPath, [checker, '.', run, revision, ...args], { cwd: root, encoding: 'utf8' });
    // A missing checker or a crash must never count as a successfully detected gap.
    return [r.status, r.stdout.trim()];
  }

  const replay = (original, owner) => [original, digest(read(original + '/receipt.json')), owner];

  write('service.mjs', program(3));
  write('manual.txt', 'Batch limit: 3\n');
  assert.equal(execute('1'), 'accepted\n', 'the ordinary smoke test is green');
  const before = capture('before', 'reader');
  assert.deepEqual(check('before', before), [1, 'runtime=gap docs=gap']);
  write('service.mjs', program(4));
  const partial = capture('partial', 'reader');
  assert.deepEqual(check('partial', partial, replay('before', 'builder')), [1, 'runtime=match docs=gap']);
  write('manual.txt', clause.docs);
  const after = capture('after', 'builder');
  assert.equal(check('after', after, replay('before', 'builder'))[0], 2, 'fix owner cannot close the finding');
  capture('replay', 'verifier');
  assert.deepEqual(check('replay', after, replay('before', 'builder')), [0, 'runtime=match docs=match']);
  assert.equal(check('replay', before)[0], 2, 'revision comes from outside the receipt');
  assert.equal(check('replay', after, ['before', digest('other receipt'), 'builder'])[0], 2);
  assert.equal(check('after', after, replay('before', 'builder '))[0], 2, 'owner IDs cannot gain whitespace');
  assert.equal(check('replay', after, replay('replay', 'builder'))[0], 2, 'original must reproduce a gap');
  write('case.json', JSON.stringify({ ...clause, action: 'node service.mjs 1' }));
  capture('easier', 'verifier');
  assert.equal(check('easier', after, replay('before', 'builder'))[0], 2, 'closed against a different case');
  write('case.json', JSON.stringify(clause));
  write('replay/runtime.txt', 'altered\n');
  assert.equal(check('replay', after)[0], 2, 'tampered evidence');
  rmSync(path.join(root, 'after/docs.txt'));
  assert.equal(check('after', after)[0], 2, 'missing evidence');
  write('authority.txt', 'New revision\n');
  assert.equal(check('partial', partial)[0], 2, 'authority changed');
});
