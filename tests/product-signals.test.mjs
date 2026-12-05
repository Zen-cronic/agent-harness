import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT, sh } from './helpers.mjs';

const skill = path.join(ROOT, 'skills/product-signals');
const example = path.join(skill, 'schema/example-fix-list.json');
const checker = path.join(skill, 'scripts/check_fix_list.py');
const handoffChecker = path.join(skill, 'scripts/check_handoff.py');

function run(script, ...args) {
  return spawnSync('python3', ['-I', '-B', script, ...args], { encoding: 'utf8' });
}

function scratch(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'product-signals-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function exampleList() {
  return JSON.parse(readFileSync(example, 'utf8'));
}

function proposal(action) {
  const list = exampleList();
  list.generated_at = '2020-11-29T15:00:00Z';
  list.window = { start: '2020-11-22T15:00:00Z', end: list.generated_at, compare_to: 'previous 7 days' };
  const item = list.items[0];
  list.items = [item];
  delete list.summary_markdown;
  if (action === 'modify') {
    list.sources = list.sources.filter(source => source.name === 'sentry');
    item.source = 'sentry';
    item.evidence = [{
      kind: 'error_rate', summary: 'Coupon failures rose from 1/500 attempts on 2.13 to 12/500 on 2.14.',
      link: 'report:coupon-transactions', query: 'Consented production coupon transactions by release and status',
      window: '2020-11-15/2020-11-29',
      numbers: { previous_failures: 1, previous_attempts: 500, failures: 12, attempts: 500, failed_sessions: 12 },
    }];
    item.impact = { users_affected: null, sessions_affected: 12 };
    list.scoring.notes = 'Reach counts distinct failed sessions.';
    item.confidence.reason = 'The coupon parser failure reproduces on 2.14.';
    item.priority.inputs.reach = 12;
    item.priority.score = 32.4;
    item.acceptance_test.measure_after = 'At most 1 failed coupon transaction per 500 coupon attempts on the fixed release.';
  } else {
    item.id = action === 'retire' ? 'legacy-export' : 'scheduled-export';
    item.title = action === 'retire' ? 'Retire the legacy export' : 'Add scheduled exports';
    item.source = 'posthog';
    delete item.problem;
    delete item.spec;
    list.window = { start: '2020-10-29T00:00:00Z', end: '2020-11-26T00:00:00Z', compare_to: '2020-10-01 to 2020-10-29 UTC' };
    item.evidence = action === 'retire' ? ['2020-10-01/2020-10-29', '2020-10-29/2020-11-26'].map(window => ({
      window,
      kind: 'feature_flag', query: 'Consenting external users by eligibility, working export control and use',
      link: 'report:export-exposure', summary: '6 of 300 exposed users exported. 300 of 1000 eligible users saw the control.',
      numbers: { eligible_opted_in: 1000, exposed: 300, adopted: 6 },
    })) : [{
      kind: 'trend', summary: 'Six of 20 surveyed teams repeated a manual export weekly.',
      link: 'report:export-workarounds', query: 'Weekly manual exports by consenting surveyed team',
      window: '2020-10-29/2020-11-26', numbers: { workaround_teams: 6, surveyed_teams: 20 },
    }];
    item.evidence.push({
      kind: 'other', summary: 'Three of twelve consented support requests mentioned a monthly export job.',
      window: 'Oct 1-Nov 25 UTC', link: 'report:export-feedback', query: 'Aggregate monthly-job themes',
    });
    item.impact = { users_affected: action === 'retire' ? 6 : null };
    const reach = item.impact.users_affected ?? item.evidence[0].numbers.workaround_teams;
    if (action === 'add') list.scoring.notes = 'Reach counts surveyed teams repeating the workaround.';
    item.confidence = { score: 0.5, reason: 'A support sample corroborates a need but has limited reach.' };
    item.effort = { size: 'M', days: 3 };
    item.priority = { score: reach * 0.5 / 3, formula: list.scoring.formula, inputs: { reach, impact: 1, confidence: 0.5, effort_days: 3 } };
    item.acceptance_test = {
      given_when_then: 'Given a monthly export, when its job runs, then the consumer can read the file.',
      measure_after: action === 'retire' ? 'All 10 migrated pilot jobs produce a file the consumer can read.'
        : 'At least 4 of the 6 pilot teams given access use a scheduled export.',
    };
  }
  const scope = action === 'modify' ? 'Coupon checkout on the pilot release' : 'Monthly exports for the pilot cohort';
  const handoff = {
    version: 1, project: list.project, generated_at: list.generated_at, item_id: item.id,
    action, scope, stage: 'trial', guardrail: 'unmeasured', irreversible_data: null,
    decision: { item_id: item.id, action, scope, stage: 'trial', outcome: 'approved',
      recorded_at: '2020-12-01T12:00:00Z', record: 'decision/trial' },
    measurement_plan: action === 'modify' ? {
      guardrail_threshold: 'No duplicate charges', minimum_sample: 500, follow_up_window: 'First week after rollout',
      rollback_trigger: 'Any duplicate charge', rollback_owner: 'Checkout owner', recovery_action: 'Revert the parser change',
    } : {
      guardrail_threshold: 'Zero rejected files', minimum_sample: action === 'add' ? 6 : 10,
      follow_up_window: 'First 35 days after rollout',
      rollback_trigger: 'Any consumer rejects a file', rollback_owner: 'Export owner', recovery_action: 'Restore manual exports',
    },
  };
  if (action === 'retire') handoff.evidence = {
    baseline: { index: 0, source: 'export-events' }, comparison: { index: 1, source: 'export-events' },
    corroboration: { index: 2, source: 'support-themes' },
  };
  return { list, item, handoff };
}

function check(dir, { list, handoff }, status, message, serialize = JSON.stringify) {
  const listFile = path.join(dir, 'FIX_LIST.json');
  const handoffFile = path.join(dir, 'handoff.json');
  writeFileSync(listFile, serialize(list));
  writeFileSync(handoffFile, serialize(handoff));
  const result = run(handoffChecker, listFile, handoffFile);
  assert.equal(result.status, status, result.stdout + result.stderr);
  assert.match(result.stdout, message);
}

test('ranking preserves team or task reach and reports an unknown common unit', () => {
  const doc = readFileSync(path.join(skill, 'SKILL.md'), 'utf8');
  const rank = doc.split('## Rank\n')[1].split('## Write\n')[0];
  assert.match(rank, /teams/i);
  assert.match(rank, /tasks/i);
  assert.match(rank, /scoring\.notes/);
  assert.match(rank, /unknown/i);
});

test('approval waits for the ranked snapshot and its completed evidence windows', t => {
  const dir = scratch(t);
  for (const action of ['modify', 'add', 'retire']) {
    const p = proposal(action);
    p.handoff.decision.recorded_at = '2020-11-01T12:00:00Z';
    check(dir, p, 2, /^stop:.*evidence/i);
    p.handoff.decision.recorded_at = '2020-11-29T15:59:59.999999+01:00';
    check(dir, p, 2, /^stop:.*evidence/i);
    p.handoff.decision.recorded_at = p.list.generated_at;
    check(dir, p, 0, /^ready:/);
    p.list.window.end = '2020-11-30T00:00:00Z';
    check(dir, p, 2, /^stop:.*evidence/i);
    p.handoff.decision.recorded_at = p.list.window.end;
    p.item.evidence[action === 'retire' ? 1 : 0].window = '2020-10-29/2020-12-01';
    check(dir, p, 2, /^(stop|investigate):/);
  }
});

test('legacy window labels cannot hide evidence collected after approval', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  for (const window of ['2020-12-02 to 2020-12-09 UTC', 'Dec 2-Dec 9 2020 UTC', 'Dec 2-Dec 9 UTC']) {
    p.item.evidence[0].window = window;
    check(dir, p, 2, /^(investigate|stop):.*(window|evidence)/i);
  }
  for (const window of ['7d', 'Oct 1-Nov 25 UTC']) {
    p.item.evidence[0].window = window;
    check(dir, p, 0, /^ready:/);
  }
});

test('both retirement demand windows must finish before the disable approval takes effect', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  p.handoff.stage = 'retire-code';
  p.handoff.guardrail = 'clear';
  p.handoff.observation = {
    disable_decision: { ...p.handoff.decision, stage: 'disable', record: 'decision/disable',
      recorded_at: '2020-09-29T12:00:00Z' },
    disabled_at: '2020-09-30T12:00:00Z', ends_at: '2020-11-30T12:00:00Z', verified_at: '2020-11-30T13:00:00Z',
  };
  Object.assign(p.handoff.decision, { stage: 'retire-code', record: 'decision/retire' });
  check(dir, p, 2, /^(investigate|stop):.*(disable|exposure|evidence)/i);
  p.handoff.observation.disabled_at = '2020-11-26T01:00:01+01:00';
  p.handoff.observation.disable_decision.recorded_at = '2020-11-26T00:59:59.999999+01:00';
  check(dir, p, 2, /^(investigate|stop):/);
  p.handoff.observation.disable_decision.recorded_at = '2020-11-26T01:00:00+01:00';
  check(dir, p, 2, /^investigate:.*disable approval/);
  p.handoff.observation.disabled_at = '2020-11-29T15:00:01Z';
  p.handoff.observation.disable_decision.recorded_at = p.list.generated_at;
  check(dir, p, 0, /^ready:/);
  p.item.evidence[2].window = '2020-10-01/2020-11-30';
  check(dir, p, 2, /^investigate:.*disable approval/);
});

test('a legacy UTC label uses the same year for equivalent list endpoints', t => {
  const dir = scratch(t);
  for (const end of ['2020-12-31T19:30:00-05:00', '2021-01-01T00:30:00Z']) {
    const p = proposal('modify');
    p.list.generated_at = p.handoff.generated_at = p.handoff.decision.recorded_at = '2021-01-01T00:30:00Z';
    p.list.window.end = end;
    p.item.evidence[0].window = 'Jan 1-Jan 2 UTC';
    check(dir, p, 2, /^(investigate|stop):/);
  }
});

test('later approval cannot repair a ranked snapshot frozen before the cited evidence closed', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  p.item.evidence[0].window = '2020-11-15/2020-12-01';
  check(dir, p, 2, /^(investigate|stop):.*snapshot/i);
  p.handoff.generated_at = p.list.generated_at = '2020-12-01T00:00:00Z';
  check(dir, p, 0, /^ready:/);
});

test('only the two retirement usage reports need explicit intervals', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  delete p.item.evidence[2].window;
  check(dir, p, 0, /^ready:/);
  delete p.item.evidence[0].window;
  check(dir, p, 2, /^investigate:/);
});

test('the decision reference follows the JSON Schema non-whitespace pattern', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  for (const record of ['\uFEFF', ' \uFEFF\t', 'decision/valid', '\u0085']) {
    p.handoff.decision.record = record;
    const valid = /\S/u.test(record);
    check(dir, p, valid ? 0 : 1, valid ? /^ready:/ : /^invalid:/);
  }
});

test('retirement compares supported fractional seconds and holds unsupported precision', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  p.item.evidence[0].window = '2020-10-01/2020-10-29T00:00:00.0000009Z';
  p.item.evidence[1].window = '2020-10-29T00:00:00.0000001Z/2020-11-26';
  check(dir, p, 2, /^investigate:.*(precision|fraction|microsecond)/i);
  p.item.evidence[0].window = '2020-10-01/2020-10-29T00:00:00.100001Z';
  p.item.evidence[1].window = '2020-10-29T01:00:00.1+01:00/2020-11-26';
  check(dir, p, 2, /^investigate:/);
  p.item.evidence[1].window = '2020-10-29T01:00:00.100001+01:00/2020-11-26';
  check(dir, p, 0, /^ready:/);
});

test('handoff integer fields accept mathematically integral decimal and exponent tokens', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  for (const [token, status] of [['5e2', 0], ['500.0', 0], ['500.00000000000000001', 1], ['true', 1]]) {
    check(dir, p, status, status === 0 ? /^ready:/ : /^invalid:/,
      doc => JSON.stringify(doc).replace('"minimum_sample":500', '"minimum_sample":' + token));
  }
});

test('retirement accepts integral counts and indices without rounding fractions or booleans', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  for (const [token, status] of [['6.0', 0], ['60e-1', 0], ['6.000000000000000001', 2], ['true', 2]]) {
    check(dir, p, status, status === 0 ? /^ready:/ : /^investigate:/, doc => JSON.stringify(doc)
      .replaceAll('"adopted":6', '"adopted":' + token).replace('"index":1', '"index":1.0'));
  }
});

test('retirement preserves case in the verified source identifiers', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  p.handoff.evidence.baseline.source = p.handoff.evidence.comparison.source = 'collection:Ab1';
  p.handoff.evidence.corroboration.source = 'collection:ab1';
  check(dir, p, 0, /^ready:/);
  p.handoff.evidence.corroboration.source = 'collection:Ab1';
  check(dir, p, 2, /^investigate:/);
});

test('decision timestamps reject invalid offset components and finer than microsecond precision', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  for (const time of ['12:00:00+00:60', '12:00:00-24:00', '12:00:00.1234567Z']) {
    p.handoff.decision.recorded_at = '2020-12-01T' + time;
    check(dir, p, 1, /^invalid:.*(offset|fraction|microsecond)/i);
  }
  p.handoff.decision.recorded_at = '2020-12-01T12:00:00.123456+23:59';
  check(dir, p, 0, /^ready:/);
});

test('canonical list checker and schema are the exact a6ff50a pair, including in shallow checkouts', () => {
  for (const [file, digest] of [
    [checker, '7d6d1dfdd1ce00f83486126d507d5f371052deba2ef2ed157cad18103bb551e9'],
    [path.join(skill, 'schema/fix-list.schema.json'), '0a01c2cdf12c691494fc35ec11dc9a0bad2da8aef6b0974223d4293e8941fccb'],
  ]) {
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), digest);
  }
  const result = run(checker, example);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

for (const action of ['add', 'modify', 'retire']) {
  test(`${action} passes the legacy list checker and the v1 handoff reader`, t => {
    check(scratch(t), proposal(action), 0, /^ready:/);
  });
  test(`${action} requires a separate exact-data decision before an irreversible step`, t => {
    const dir = scratch(t);
    const p = proposal(action);
    p.handoff.irreversible_data = { scope: 'Original monthly export rows through October', decision: null };
    check(dir, p, 2, /^stop:.*data/i);
    const decision = {
      scope: 'Different rows', outcome: 'approved', record: 'decision/data', recorded_at: '2020-12-01T15:00:00Z',
      retention: 'Required retention ended', recovery_limits: 'Irrecoverable after purge', timing: 'After reconciliation',
    };
    p.handoff.irreversible_data.decision = decision;
    check(dir, p, 2, /^stop:.*data/i);
    decision.scope = p.handoff.irreversible_data.scope;
    decision.record = p.handoff.decision.record;
    check(dir, p, 2, /^stop:.*data/i);
    decision.record = 'decision/data';
    check(dir, p, 0, /^ready:/);
  });
}

test('unknown version, action or list identity cannot advance the item', t => {
  const dir = scratch(t);
  for (const overrides of [{ version: 2 }, { action: 'delete-now' }, { project: 'another-app' },
    { item_id: 'missing' }, { generated_at: '2025-11-01T00:00:00Z' }]) {
    const p = proposal('modify');
    Object.assign(p.handoff, overrides);
    check(dir, p, 1, /^invalid:/);
  }
});

test('retirement investigates incomplete exposure or corroboration in either window', t => {
  const dir = scratch(t);
  for (const index of [0, 1]) {
    for (const numbers of [
      { eligible_opted_in: 1000, exposed: 0, adopted: 0 },
      { eligible_opted_in: null, exposed: 300, adopted: 6 },
      { exposed: 300, adopted: 6 }, { eligible_opted_in: 10, exposed: 300, adopted: 6 },
    ]) {
      const p = proposal('retire');
      p.item.evidence[index].numbers = numbers;
      check(dir, p, 2, /^investigate:/);
    }
  }
  const p = proposal('retire');
  p.handoff.evidence.corroboration.index = 0;
  check(dir, p, 2, /^investigate:/);
  p.handoff.evidence.corroboration.index = 2;
  p.item.evidence = [{ kind: 'other', summary: 'No exposure recorded.' }];
  check(dir, p, 2, /^investigate:/);
});

test('missing, deferred or declined approval stops even a supported proposal', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  for (const outcome of ['deferred', 'declined']) {
    p.handoff.decision.outcome = outcome;
    check(dir, p, 2, /^stop:/);
  }
  p.handoff.decision = null;
  check(dir, p, 2, /^stop:/);
});

test('a human request for investigation returns the item for investigation', t => {
  const p = proposal('add');
  p.handoff.decision.outcome = 'investigate';
  check(scratch(t), p, 2, /^investigate:/);
});

test('disable approval cannot retire code before verification and a fresh decision', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  p.handoff.guardrail = 'clear';
  p.handoff.stage = 'disable';
  check(dir, p, 2, /^stop:/);
  p.handoff.decision.stage = 'disable';
  p.handoff.decision.record = 'decision/disable';
  check(dir, p, 0, /^ready:/);
  p.handoff.stage = 'retire-code';
  check(dir, p, 2, /^stop:/);
  p.handoff.observation = {
    disable_decision: { ...p.handoff.decision }, disabled_at: '2020-12-01T13:00:00Z',
    ends_at: '2020-12-02T13:00:00Z', verified_at: '2020-12-02T14:00:00Z',
  };
  check(dir, p, 2, /^stop:/);
  p.handoff.decision.stage = 'retire-code';
  p.handoff.decision.record = 'decision/retire';
  // Later by wall clock but earlier in UTC than verification.
  p.handoff.decision.recorded_at = '2020-12-02T15:00:00+02:00';
  check(dir, p, 2, /^stop:/);
  p.handoff.decision.recorded_at = '2020-12-02T15:00:00Z';
  p.handoff.observation.verified_at = '2020-12-02T12:00:00Z';
  check(dir, p, 2, /^stop:/);
  p.handoff.observation.verified_at = '2020-12-02T14:00:00Z';
  check(dir, p, 0, /^ready:/);
  p.handoff.observation.ends_at = '9999-12-01T01:00:00Z';
  p.handoff.observation.verified_at = '9999-12-01T02:00:00Z';
  p.handoff.decision.recorded_at = '9999-12-01T03:00:00Z';
  check(dir, p, 2, /^stop:/);
  p.handoff.observation.ends_at = '2020-12-02T13:00:00Z';
  p.handoff.observation.verified_at = '2020-12-02T14:00:00Z';
  p.handoff.decision.recorded_at = '2020-12-02T15:00:00Z';
  p.handoff.decision.record = 'decision/disable';
  check(dir, p, 2, /^stop:/);
});

test('a tripped guardrail directs recovery even if retirement evidence or approval is missing', t => {
  const p = proposal('retire');
  p.handoff.stage = 'retire-code';
  p.handoff.guardrail = 'tripped';
  p.handoff.decision = null;
  delete p.handoff.evidence;
  check(scratch(t), p, 2, /^recover:/);
});

test('retirement holds a copied usage window even with distinct indices and a link fragment', t => {
  const p = proposal('retire');
  const baseline = p.item.evidence[0];
  p.item.evidence[1] = { ...baseline, window: baseline.window + ' ' };
  p.item.evidence[2] = { ...baseline, link: baseline.link + '#summary' };
  p.handoff.evidence.corroboration.source = p.handoff.evidence.baseline.source;
  check(scratch(t), p, 2, /^investigate:/);
});

test('retirement compares parsed intervals, including UTC offsets and overlapping windows', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  for (const window of ['2020-10-01/2020-10-29 ', '2020-10-28/2020-11-25',
    '2020-10-01T01:00:00+01:00/2020-10-29T01:00:00+01:00', '2020-10-30/2020-10-29', 'previous month']) {
    p.item.evidence[1].window = window;
    check(dir, p, 2, /^investigate:/);
  }
  p.item.evidence[1].window = '2020-10-29T01:00:00+01:00/2020-11-26T01:00:00+01:00';
  check(dir, p, 0, /^ready:/);
});

test('a second link to the same underlying dataset cannot corroborate two valid windows', t => {
  const p = proposal('retire');
  p.item.evidence[2].link = p.item.evidence[1].link + '#summary';
  p.handoff.evidence.corroboration.source = p.handoff.evidence.comparison.source;
  check(scratch(t), p, 2, /^investigate:/);
});

test('independent exposure and feedback reports can share a dashboard URL', t => {
  const p = proposal('retire');
  for (const entry of p.item.evidence) entry.link = 'https://example.org/export-dashboard';
  check(scratch(t), p, 0, /^ready:/);
});

test('changing the action cannot reuse a trial approval held for missing exposure', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  delete p.handoff.evidence;
  check(dir, p, 2, /^investigate:/);
  p.handoff.action = 'modify';
  check(dir, p, 2, /^stop:/);
});

test('changing the proposed scope requires fresh approval', t => {
  const p = proposal('add');
  p.handoff.scope = 'Scheduled exports for every team';
  check(scratch(t), p, 2, /^stop:/);
});

test('approved proposals wait for an agreed measurement plan', t => {
  const dir = scratch(t);
  for (const action of ['add', 'modify', 'retire']) {
    const p = proposal(action);
    delete p.item.acceptance_test.measure_after;
    check(dir, p, 2, /^stop:.*measur/i);
    p.item.acceptance_test.measure_after = 'All pilot tasks succeed.';
    const plan = p.handoff.measurement_plan;
    delete p.handoff.measurement_plan;
    check(dir, p, 2, /^stop:.*measur/i);
    if (action !== 'add') continue;
    for (const key of Object.keys(plan)) {
      p.handoff.measurement_plan = { ...plan };
      delete p.handoff.measurement_plan[key];
      check(dir, p, 2, /^stop:.*measur/i);
    }
  }
});

test('the handoff CLI rejects a gapped rank itself', t => {
  const p = proposal('add');
  p.item.rank = 2;
  check(scratch(t), p, 1, /^invalid:.*ranks/);
});

test('the handoff CLI enforces canonical score arithmetic and ordering', t => {
  const dir = scratch(t);
  const p = proposal('modify');
  p.item.priority.score = 0;
  check(dir, p, 1, /^invalid:.*does not match/);
  p.item.priority.score = 32.4;
  p.list.items.push(exampleList().items[1]);
  check(dir, p, 1, /^invalid:.*rank order/);
});

test('retiring code requires the actual prior disable approval', t => {
  const dir = scratch(t);
  const p = proposal('retire');
  const trial = { ...p.handoff.decision };
  p.handoff.stage = 'retire-code';
  p.handoff.guardrail = 'clear';
  Object.assign(p.handoff.decision, {
    stage: 'retire-code', record: 'decision/retire', recorded_at: '2020-12-03T12:00:00Z',
  });
  p.handoff.observation = {
    disable_decision: trial, disabled_at: '2020-12-01T13:00:00Z',
    ends_at: '2020-12-02T13:00:00Z', verified_at: '2020-12-02T14:00:00Z',
  };
  check(dir, p, 2, /^stop:.*disable/i);
  const disable = { ...trial, stage: 'disable', record: 'decision/disable' };
  for (const change of [{ outcome: 'deferred' }, { item_id: 'other' }, { action: 'modify' },
    { scope: 'Other consumers' }, { recorded_at: '2020-12-01T08:30:00-05:00' }]) {
    p.handoff.observation.disable_decision = { ...disable, ...change };
    check(dir, p, 2, /^stop:.*disable/i);
  }
  p.handoff.observation.disable_decision = disable;
  check(dir, p, 0, /^ready:/);
});

test('the skill evidence link resolves in the checkout and the global vendor layout', t => {
  const dir = realpathSync(scratch(t));
  sh(dir, 'init', '-q');
  const home = path.join(dir, 'home');
  mkdirSync(home);
  const plan = spawnSync('bash', [path.join(ROOT, 'install.sh'), 'vendor', dir, 'global', '--codex', '--dry-run'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
  assert.equal(plan.status, 0, plan.stdout + plan.stderr);
  // Materialize just the directories relevant to this link, using the actual copy plan.
  const installed = ['.claude', '.agents'].map(tool => path.join(dir, tool, 'skills/product-signals'));
  assert.match(plan.stdout, /would copy .*\/harness\/workflows\/analytics-to-decision\.md/);
  const locations = [skill];
  for (const location of installed) {
    assert.ok(plan.stdout.split('\n').includes('  would copy ' + location), location);
    mkdirSync(path.dirname(location), { recursive: true });
    cpSync(skill, location, { recursive: true });
    locations.push(location);
  }
  for (const location of locations) {
    const file = path.join(location, 'SKILL.md');
    const doc = readFileSync(file, 'utf8');
    const link = doc.match(/\[proposal evidence rules\]\(([^)]+)\)/);
    assert.ok(link, 'the skill links directly to its evidence rules');
    const [target, anchor] = link[1].split('#');
    const page = readFileSync(target ? path.resolve(location, target) : file, 'utf8');
    const rules = anchor ? page.split(/^#{1,6} /m).find(section =>
      section.split('\n')[0].toLowerCase().replaceAll(' ', '-') === anchor) : page;
    assert.ok(rules, 'the linked evidence section exists');
    assert.match(rules, /consent/i);
    assert.match(rules, /expos/i);
    assert.match(rules, /corroborat/i);
  }
});
