// k6 load test template. Copy it next to the service (for example load/orders.k6.js) and fill in the TODOs.
//
// Run:   k6 run -e BASE_URL=http://localhost:8080 -e API_TOKEN="$API_TOKEN" load/orders.k6.js
// One scenario:  k6 run -e SCENARIO=burst ...
//
// Scenarios
//   smoke  1 virtual user for 30s: does the endpoint work at all
//   load   ramps to the expected peak and holds it: latency and error rate
//   burst  many virtual users send the SAME idempotency key at once: one effect only
//
// Thresholds are set before the run. After the run, check the data with your invariant queries
// (see the load-pass skill): a 200 on every request does not prove nothing was lost or doubled.

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const TOKEN = __ENV.API_TOKEN || '';
const PEAK_VUS = Number(__ENV.PEAK_VUS || 50);
const BURST_KEY = __ENV.BURST_KEY || `burst-${Date.now()}`;

const created = new Counter('created');
const duplicates = new Counter('duplicate_responses');

const all = {
  smoke: { executor: 'constant-vus', vus: 1, duration: '30s', exec: 'normal', tags: { scenario: 'smoke' } },
  load: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '1m', target: PEAK_VUS },
      { duration: '3m', target: PEAK_VUS },
      { duration: '30s', target: 0 },
    ],
    exec: 'normal',
    startTime: '30s',
    tags: { scenario: 'load' },
  },
  burst: {
    executor: 'per-vu-iterations',
    vus: 25,
    iterations: 1,
    exec: 'sameKey',
    startTime: __ENV.SCENARIO ? '0s' : '5m30s',
    tags: { scenario: 'burst' },
  },
};

export const options = {
  scenarios: __ENV.SCENARIO ? { [__ENV.SCENARIO]: { ...all[__ENV.SCENARIO], startTime: '0s' } } : all,
  thresholds: {
    // TODO: set from the plan, before running
    'http_req_failed{scenario:load}': ['rate<0.01'],
    'http_req_duration{scenario:load}': ['p(95)<300', 'p(99)<800'],
    'checks{scenario:smoke}': ['rate==1'],
    // Exactly one create for the shared key; the rest must be replays or 409
    created: ['count<=' + (__ENV.SCENARIO === 'burst' ? 1 : 1000000)],
  },
};

function headers(idempotencyKey) {
  const h = { 'Content-Type': 'application/json' };
  if (TOKEN) h.Authorization = `Bearer ${TOKEN}`;
  if (idempotencyKey) h['Idempotency-Key'] = idempotencyKey;
  return { headers: h };
}

function body() {
  // TODO: a realistic, generated request body. Never real user data.
  return JSON.stringify({ sku: 'TEST-SKU-1', quantity: 1 });
}

export function normal() {
  const res = http.post(`${BASE_URL}/api/orders`, body(), headers(`load-${__VU}-${__ITER}`)); // TODO: endpoint
  check(res, {
    'status is 201': r => r.status === 201,
    'has an id': r => !!(r.json() && r.json().id),
  });
  if (res.status === 201) created.add(1);
  sleep(1);
}

export function sameKey() {
  const res = http.post(`${BASE_URL}/api/orders`, body(), headers(BURST_KEY)); // TODO: endpoint
  check(res, { 'created, replayed or conflict': r => [200, 201, 409].includes(r.status) });
  if (res.status === 201) created.add(1);
  else duplicates.add(1);
}
