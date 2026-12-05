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

function fixture(t) {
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
  write('suite.mjs', '');
  function capture(run, observer, auditAssertions = false) {
    mkdirSync(path.join(root, run));
    const revision = digest(Buffer.concat([read('service.mjs'), read('manual.txt'), read('suite.mjs')]));
    const runtime = execute('4');
    write(run + '/runtime.txt', runtime);
    write(run + '/docs.txt', read('manual.txt'));
    const receipt = {
      caseSha256: digest(read('case.json')), revision, run, observer,
      runtimeSha256: digest(runtime), docsSha256: digest(read('manual.txt')),
    };
    if (auditAssertions) {
      const suite = spawnSync(process.execPath, ['suite.mjs'], { cwd: root, encoding: 'utf8' });
      assert.equal(suite.status, 0, suite.stderr);
      const evidence = JSON.stringify({
        caseSha256: receipt.caseSha256, revision, run, complete: true,
        comparisons: JSON.parse(suite.stdout),
      });
      write(run + '/assertions.json', evidence);
      receipt.assertionsSha256 = digest(evidence);
    }
    write(run + '/receipt.json', JSON.stringify(receipt));
    return revision;
  }
  function check(run, revision, args = []) {
    const r = spawnSync(process.execPath, [checker, '.', run, revision, ...args], { cwd: root, encoding: 'utf8' });
    // A missing checker or a crash must never count as a successfully detected gap.
    return [r.status, r.stdout.trim()];
  }

  const replay = (original, owner) => [original, digest(read(original + '/receipt.json')), owner];
  return { root, write, read, program, execute, clause, capture, check, replay };
}

test('an amended boundary is replayed against the program and the published instructions', t => {
  const { root, write, program, execute, clause, capture, check, replay } = fixture(t);

  write('service.mjs', program(3));
  write('manual.txt', 'Batch limit: 3\n');
  assert.equal(execute('1'), 'accepted\n', 'the ordinary smoke test is green');
  const before = capture('before', 'reader');
  assert.deepEqual(check('before', before), [1, 'runtime=gap docs=gap']);
  write('service.mjs', program(4));
  const partial = capture('partial', 'reader');
  assert.deepEqual(check('partial', partial, replay('before', 'builder')), [1, 'runtime=match docs=gap']);
  write('manual.txt', clause.docs);
  write('service.mjs', program(4) + '// earlier matching revision\n');
  const matching = capture('matching', 'reader');
  assert.deepEqual(check('matching', matching), [0, 'runtime=match docs=match']);
  write('service.mjs', program(4));
  const after = capture('after', 'builder');
  assert.equal(check('after', after, replay('before', 'builder'))[0], 2, 'fix owner cannot close the finding');
  capture('replay', 'verifier');
  assert.deepEqual(check('replay', after, replay('before', 'builder')), [0, 'runtime=match docs=match']);
  assert.equal(check('replay', before)[0], 2, 'revision comes from outside the receipt');
  assert.equal(check('replay', after, ['before', digest('other receipt'), 'builder'])[0], 2);
  assert.equal(check('after', after, replay('before', 'builder '))[0], 2, 'owner IDs cannot gain whitespace');
  assert.notEqual(matching, after);
  assert.equal(check('replay', after, replay('matching', 'builder'))[0], 2, 'original must reproduce a gap');
  write('case.json', JSON.stringify({ ...clause, action: 'node service.mjs 1' }));
  assert.equal(capture('easier', 'verifier'), after);
  assert.equal(check('easier', after, replay('before', 'builder'))[0], 2, 'closed against a different case');
  write('case.json', JSON.stringify(clause));
  write('replay/runtime.txt', 'altered\n');
  assert.equal(check('replay', after)[0], 2, 'tampered evidence');
  rmSync(path.join(root, 'after/docs.txt'));
  assert.equal(check('after', after)[0], 2, 'missing evidence');
  write('authority.txt', 'New revision\n');
  assert.equal(check('partial', partial)[0], 2, 'authority changed');
});

test('a test-only finding needs executed assertions for the sealed boundary on both revisions', t => {
  const { write, read, program, clause, capture, check, replay } = fixture(t);
  write('service.mjs', program(4));
  write('manual.txt', clause.docs);
  // The ordinary case has the same answer. Only the four-item case covers this boundary.
  const suite = inputs => `
    import assert from 'node:assert/strict';
    import { execFileSync } from 'node:child_process';
    const comparisons = [];
    for (const input of ${JSON.stringify(inputs)}) {
      const actual = execFileSync(process.execPath, ['service.mjs', input], { encoding: 'utf8' });
      const expected = 'accepted\\n';
      assert.equal(actual, expected);
      const caseSha256 = input === '4' ? '${digest(read('case.json'))}' : '${digest('one-item case')}';
      comparisons.push({ caseSha256, test: 'batch of ' + input, actual, expected });
    }
    console.log(JSON.stringify(comparisons));
  `;
  write('suite.mjs', suite(['1']));
  const original = capture('original', 'reader', true);
  capture('no-audit', 'reader');
  const originalArgs = replay('original', 'writer');
  assert.deepEqual(check('original', original), [1, 'runtime=match docs=match assertions=gap']);

  write('suite.mjs', suite(['1']) + '// still checks only one item\n');
  const wrong = capture('wrong', 'verifier', true);
  assert.deepEqual(check('wrong', wrong, originalArgs), [1, 'runtime=match docs=match assertions=gap']);
  write('suite.mjs', suite(['1', '4']));
  const fixed = capture('fixed', 'verifier', true);
  assert.deepEqual(check('fixed', fixed, originalArgs), [0, 'runtime=match docs=match assertions=match']);
  capture('missing', 'verifier');
  assert.equal(check('missing', fixed, originalArgs)[0], 2, 'replay cannot drop the coverage check');
  assert.equal(check('fixed', fixed, replay('no-audit', 'writer'))[0], 2, 'unaudited original');
  write('suite.mjs', suite(['4']));
  const covered = capture('previously-covered', 'reader', true);
  assert.notEqual(covered, fixed);
  assert.deepEqual(check('previously-covered', covered), [0, 'runtime=match docs=match assertions=match']);
  assert.equal(check('fixed', fixed, replay('previously-covered', 'writer'))[0], 2, 'no original assertion gap');
  write('suite.mjs', suite(['1', '4']));
  capture('self', 'writer', true);
  assert.equal(check('self', fixed, originalArgs)[0], 2);

  const evidence = JSON.parse(read('fixed/assertions.json'));
  const receipt = JSON.parse(read('fixed/receipt.json'));
  function replaceEvidence(fields) {
    const bytes = JSON.stringify({ ...evidence, ...fields });
    write('fixed/assertions.json', bytes);
    write('fixed/receipt.json', JSON.stringify({ ...receipt, assertionsSha256: digest(bytes) }));
  }
  for (const fields of [{ complete: false }, { run: 'original' }, { revision: original },
    { caseSha256: digest('another boundary') }]) {
    replaceEvidence(fields);
    assert.equal(check('fixed', fixed, originalArgs)[0], 2);
  }
  const boundary = evidence.comparisons[1];
  for (const comparison of [{ ...boundary, actual: 'refused\n' }, { ...boundary, expected: 'refused\n' }]) {
    replaceEvidence({ comparisons: [comparison] });
    assert.deepEqual(check('fixed', fixed, originalArgs), [1, 'runtime=match docs=match assertions=gap']);
  }
  replaceEvidence({ comparisons: [boundary, { ...boundary, actual: 'refused\n' }] });
  assert.deepEqual(check('fixed', fixed, originalArgs), [1, 'runtime=match docs=match assertions=gap']);
  write('fixed/assertions.json', JSON.stringify(evidence));
  assert.equal(check('fixed', fixed, originalArgs)[0], 2, 'tampered assertion evidence');
});
