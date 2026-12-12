---
name: load-pass
description: Load-test an HTTP service with a k6 script and check correctness under concurrency (races, transactions, unique constraints, idempotency keys and connection pools), not only latency. Use at the checks step of feature-to-merge for endpoints that write data or take traffic, before a launch, when the user asks about performance, throughput or "can it handle N users", or after a bug that only shows under load.
---

# Load pass

Two questions: does it stay fast enough, and does it stay correct when many requests arrive at once. The second matters more and is usually skipped.

## Rules that always hold

- **Never load-test production or a shared environment** without the human's explicit approval and a time window. Default target: a local or disposable environment (the `compose-check` stack works well).
- **Correctness is checked by reading the data after the run,** not only by status codes. A 200 on every request with a lost update is a failure.
- **Thresholds are written before the run** (in the script), so a pass or fail is not decided after seeing the numbers.
- **Never use real user data or real payment credentials** in a load script. Use generated data and test keys from the environment.
- Report the environment (machine, database, data size) next to every number. A number without its conditions is not evidence.

## 1. Plan

Updated 2026-12-05. For a build with several modules or a scored hand-in, write `docs/TEST-PLAN.md` from `assets/TEST-PLAN.template.md` before the first milestone. Name each builder and its independent executor. Prefer another harness, falling back to a separate agent with its actual harness recorded. Include the spec's p95 limit and a stricter target on the build machine, correctness-under-load cases run R rounds where one bad round fails, security cases and hand-in criteria.

For each endpoint under test write: the expected peak (requests per second or virtual users), the latency target (p95 and p99), the error budget, and the correctness invariants that must hold after the run. Invariants come from `references/concurrency.md`. Typical ones: total stock never negative. One order per idempotency key. A counter equals the number of successful increments. No duplicate rows for a unique business key.

### Comparing implementations of one spec

Updated 2026-12-05. Before timing anything, run a small fixture through setup, the workload and the read-back check. For every field the driver reads, identify the requirement that guarantees it. A convenience field may be absent. When supplied, check it against its documented meaning. Use an independent source for required totals, such as the documented list of accepted records, including every page. If the required evidence is unavailable, report that check as unverified.

For example, a fixture starts empty, accepts two writes of three units each and exposes each stored write. The spec permits an optional summary total.

| Fixture result | Expected verdict |
|---|---|
| Both writes are stored, with units 3 and 3. The summary is absent. | Required total passes at 6. The optional summary was absent. |
| Stored units sum to 5. The optional summary reports 6. | Required total fails. The summary cannot substitute for the stored records. |
| The driver aborts on a missing optional field before issuing measured requests. | Driver setup failed. Keep the original output and mark latency and throughput unmeasured. |

An implementation that omits a required field fails that contract check. Record which requirement it violated. When fixing a driver assumption, keep the old driver revision and results. Pin the revised driver, fixtures, settings and candidate revisions. Re-run **every candidate** from equivalent clean starting state and compare only measurements collected with that same revision.

## 2. Script

Copy `assets/k6-template.js` (also at `scripts/k6-template.js` in this repo) and fill in the base URL, auth, request body and thresholds. It ships with four scenarios: a smoke run, a ramping load, a "same key at once" burst that fires concurrent identical requests to test idempotency and unique constraints, and an oversell run where more users than there is capacity claim at once. `setup()` creates the users and the limited resource through the API before the run, and `teardown()` reads the data back and counts each broken invariant in `invariant_failures`, whose threshold is `count==0`, so the read-back check of step 3 is part of the pass or fail. When the project must be written from scratch (a rule that all project code is written for it), treat the template as a reference: read it, then write the project's own file. Do not copy it.

```bash
k6 run -e BASE_URL=http://localhost:8080 -e API_TOKEN="$API_TOKEN" load/orders.k6.js
k6 run --scenario burst ...    # one scenario only, when the script supports it
```

Install: `brew install k6` (docs: https://grafana.com/docs/k6/latest/set-up/install-k6/). Or run the official image with no install, the script on stdin: `docker run --rm -i --network host grafana/k6 run -e BASE_URL=http://localhost:8080 - < load/orders.k6.js`. `--network host` reaches a port published on the host on Linux and in recent Docker Desktop and OrbStack; where it does not, use `BASE_URL=http://host.docker.internal:8080`. Run: https://grafana.com/docs/k6/latest/get-started/running-k6/.

### Rising-load ladder

Updated 2026-12-12. The spec's concurrency number is a floor, not the target. A reviewer can run a ladder the spec never mentioned: many rising levels, each worth the same, on two traffic patterns. An app tested only at the spec's number (say 50 clients) fails the levels above it, and few apps hold more than that on a rush where every client buys the same item. Find your first failing level before anyone else does.

```bash
k6 run -e SCENARIO=ladder -e PATTERN=mix  load/orders.k6.js   # realistic reads and writes on a seeded org
k6 run -e SCENARIO=ladder -e PATTERN=rush load/orders.k6.js   # every client buys the same item
```

- Levels default to 50, 100, 150, 200, 300, 400, 600 and 800 clients, 10 s held per level (`LADDER`, `STEP_HOLD_S`). Each level has its own thresholds, so the summary lists every level with a pass or a fail; the first fail is the ceiling.
- The pass rule is written before the run: p95 under 500 ms and under 1% errors at a level (`LADDER_P95_MS`, `LADDER_ERR`). Use the spec's limit when it is stricter.
- Seed a realistic data set first (for an events app, about 150 events and 500 paid orders). An empty database hides slow queries and missing indexes.
- Run both patterns once the main routes land, again after every requirement change, and at the final gate. The plan fixes the first failing level before any polish.
- Run k6 on a different machine or container from the app when you can, and report the machine: a ladder that saturates the load generator measures the generator.

### The hot-row write path

When many clients write one row (one ticket type, one account, one counter), the time spent holding that row's lock caps throughput for everyone. Keep the locked section to one statement: a conditional update such as `UPDATE ticket_types SET sold = sold + $n WHERE id = $id AND capacity - sold >= $n RETURNING sold`, with validation, price lookups and the order insert before or after it, not between `SELECT … FOR UPDATE` and the commit. Measure the rush pattern at 100 and 150 clients before and after the change, back to back.

## 3. Check correctness after the run

Query the database (or the API's read endpoints) and assert each invariant. Write the check as a small script or test so it can be re-run: counts, sums, duplicates by business key, orphan rows, stuck states. Record the queries in the report.

## 4. Read the server side

During the run, watch: database connection pool usage and wait time, slow query log, lock waits and deadlocks, memory and event-loop lag (Node) or worker saturation (Python), and error logs. A p95 jump with a full pool means the pool size or a long transaction, not the code path.

## After a change request

A change to the spec gets the same treatment as the spec, scoped to what it changes (`change-request`). While the change is being built, add its section to `docs/TEST-PLAN.md` (template: "Change request") and write its scenario scripts and the seed extension, so they are ready when it lands. The two assigned independent change executors run these cases when it lands and again at the freeze:

1. The base scenarios once, on the changed code, to show the change did not move them.
2. The change's own scenarios: routes it touches against the same route before the change, and the races it introduces, R rounds each.

## Measuring, not inferring

- **Say what was measured and what was inferred.** A time under a lock worked out from throughput is an inference; label it so, and never repeat it as a measurement.
- **Break a slow request into its waits** before naming a cause: getting a connection, each lock, each statement, the commit (including its disk flush). Measure each with the database's own timing or tracing.
- **Record CPU and disk of the system under test during the run.** "The machine was busy" is a cause only with those numbers next to it.
- **Compare old and new code back to back on the same machine,** in the same hour, with the same seed. A number from another run or another hour is not a baseline.
- **Record the state of the stack before each run:** leftover work (unpaid holds that lapse later, queued jobs, rows from earlier runs) and machine load. Leftovers from earlier runs slow later ones; compare only runs on freshly created stacks.
- **Distrust a rerun that disagrees.** When reruns of the same code differ, find the difference in the stack's state before accepting a cause like "the machine was busy".
- **A hot lock held across a disk flush.** When the cost under a hot lock is the commit's flush to disk, commit with the flush deferred (the database's asynchronous commit for that transaction) and force the flush before answering the client. The lock is released early and no answered request is lost, but a change is visible to other readers briefly before it is durable: record that as a decision.
- **Run the hot-key shape as well as the spread shape.** A spec that names a concurrency level does not say whether the clients hit one row (one item, one account) or many. Run both, and report both.

## 5. Report

A table per endpoint: target vs observed (RPS, p95, p99, error rate), thresholds pass or fail, invariants pass or fail with the query, and the environment. Then the top issues with `path:line` and a proposed fix. Fixes for races get a regression test (a concurrent test in the project's framework) through `spec-to-tests`.
