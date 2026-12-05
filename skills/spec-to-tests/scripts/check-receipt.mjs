// Compare captured evidence. The collector and independent reader own its provenance.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (dir, name) => readFileSync(path.join(dir, name));
const revisionPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

class EvidenceError extends Error {}

function requireEvidence(condition, reason) {
  if (!condition) throw new EvidenceError(reason);
}

function identifier(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function loadCase(dir) {
  const bytes = read(dir, 'case.json');
  const spec = JSON.parse(bytes);
  const source = read(dir, 'authority.txt');
  for (const key of ['id', 'clause', 'fixture', 'action', 'docLocator']) {
    requireEvidence(typeof spec[key] === 'string' && spec[key].trim(), 'incomplete case');
  }
  requireEvidence(typeof spec.runtime === 'string' && typeof spec.docs === 'string', 'missing expectation');
  requireEvidence(hash(source) === spec.sourceSha256 && source.includes(Buffer.from(spec.clause)),
    'authority or clause mismatch');
  return { spec, caseSha256: hash(bytes) };
}

function loadRun(dir, { spec, caseSha256 }) {
  const bytes = read(dir, 'receipt.json');
  const receipt = JSON.parse(bytes);
  requireEvidence(receipt.caseSha256 === caseSha256, 'case mismatch');
  requireEvidence(typeof receipt.revision === 'string' && revisionPattern.test(receipt.revision), 'invalid revision');
  for (const key of ['observer', 'run']) {
    requireEvidence(identifier(receipt[key]), 'missing run identity');
  }
  function compare(field) {
    const observed = read(dir, field + '.txt');
    requireEvidence(hash(observed) === receipt[field + 'Sha256'], 'artifact digest mismatch');
    return observed.equals(Buffer.from(spec[field])) ? 'match' : 'gap';
  }
  return { receipt, digest: hash(bytes), runtime: compare('runtime'), docs: compare('docs') };
}

function main(args) {
  if (![3, 6].includes(args.length)) {
    console.error('Usage: node check-receipt.mjs CASE RUN REVISION [ORIGINAL ORIGINAL_RECEIPT_SHA256 FIX_OWNER]');
    return 2;
  }
  const [caseDir, runDir, revision, originalDir, originalDigest, fixOwner] = args;
  const sealed = loadCase(caseDir);
  const current = loadRun(runDir, sealed);
  requireEvidence(current.receipt.revision === revision, 'wrong target revision');
  if (args.length === 6) {
    const original = loadRun(originalDir, sealed);
    requireEvidence(original.digest === originalDigest, 'wrong original receipt');
    requireEvidence(original.runtime === 'gap' || original.docs === 'gap', 'original gap missing');
    requireEvidence(original.receipt.revision !== revision && original.receipt.run !== current.receipt.run,
      'new execution required');
    requireEvidence(identifier(fixOwner) && current.receipt.observer !== fixOwner, 'independent verifier required');
  }
  console.log(`runtime=${current.runtime} docs=${current.docs}`);
  return current.runtime === 'match' && current.docs === 'match' ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  // Paths, source text, observations and parser diagnostics can all be private.
  const reason = error instanceof EvidenceError ? error.message : 'unreadable or malformed evidence';
  console.error('unverified: ' + reason);
  process.exitCode = 2;
}
