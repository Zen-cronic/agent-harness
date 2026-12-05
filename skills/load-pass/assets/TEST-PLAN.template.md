# Test plan: load, stress and security

What is tested beyond the functional suite in `tests/`, with exact pass criteria, and who runs each part and when. A scenario that fails is a finding and follows `workflows/review-after-change.md`: it is reproduced, fixed by the module's owner, and pinned by a regression test.

## What will be checked

Quote what the spec or the scoring notes name, word for word: the latency limit and the load it applies at, the data size, the races that must not happen, the totals that must balance, and what an attack run looks for. Each line below traces to one of these.

## Who runs what, and when

Updated 2026-12-05. The lead fills one row per independently deliverable subfeature before dispatch. Each row has its own background builder through fixes and freeze. Reserve separate rows or time slots for the integration stack and any shared writer, port or data store.

| Subfeature and requirement IDs | Builder and owned files | Dependencies and shared writer | Milestone and stable case IDs | Executor and slot | Stack, ports, data namespace and cleanup owner |
|---|---|---|---|---|---|
| | | | | | |

Each builder invokes a different harness when available, otherwise a separate agent. Record which actually executed and the reason for a fallback. Schedule two independent black-box runs with different model families whose executors do not see each other's scripts. Credit each executor only for the cases it completes. Keep any required second vendor, model family or independently authored suite pending until its own evidence arrives.

| Run | When | Runner (model, tool) | What |
|---|---|---|---|
| Gate | Every landing | `land.sh` or the ship gate | Every test file, including small concurrency tests |
| Code review | Every significant landing | `review.sh` or the `reviewer` agent | The landed range |
| Milestone execution | Each runnable milestone, then again at integrated freeze | Builder invokes its executor on an isolated fixture | Functional read-back, defensive permission or invariant check, bounded concurrency and throughput |
| Independent black-box run | Midway and at the freeze | A second model family, given only the spec and the base URL | Its own contract and concurrency scripts. Any case it declines is listed here with the named assertion in another run that covers it, and that run's result |
| Integrated acceptance | After the individual gates, on the freeze revision | Independent executor, then `acceptance-judge` when used | One caller journey across the subfeatures with final state read-back |
| Final | At the freeze | All of the above in full, then `compose-check` | The hand-in criteria below |

Scripts live in `load/`. Results go to `reports/`, one file per run with the time, the commit, the numbers and a pass or fail per scenario. Load runs use their own copy of the service on their own port, so they never disturb the stack others test against.

Use the same case ID for a case at milestone, freeze and retry. Append results so the first observation survives a fix. For throughput, set client and work limits and thresholds before execution. Include completions, errors, elapsed time, rate, latency and expected versus observed final state. Mark a missing measurement or blocked run explicitly.

| Case ID and phase | Build and suite revisions | Actual executor and harness | Command, fixture and limits | Expected | Observed | Verdict and output |
|---|---|---|---|---|---|---|
| | | | | | | |

## Performance (P)

Tool: k6 against a stack seeded to the data size the spec names. Each row states the load and the pass line. The limit is the spec's; the target on the build machine is stricter (for example half the limit), to leave room for a slower machine.

| Id | Scenario | Load | Pass |
|---|---|---|---|
| P1 | A busy public read | N clients, 60 s after a 10 s ramp | p95 under the limit, no 5xx |
| P2 | A paged list on the largest collection | same | same |
| P3 | The main write (fresh keys, enough capacity) | same | p95 under the limit, only success codes |
| P4 | Mixed traffic in the proportions you expect | N clients, 120 s | every route's p95 under the limit, no 5xx |
| P5 | Stress: P4 at four times N | 60 s | no 5xx, no crash or restart, p95 back under the limit within 30 s of dropping to N |
| P6 | A burst of logins while P1 runs | many at once | P1's p95 stays under the limit |

## Correctness under load (C)

Each scenario fires real requests at the same instant, then checks the end state through the API or the database. Each runs R rounds in a row (10 is a good default); one bad round fails it.

| Id | Scenario | Pass |
|---|---|---|
| C1 | Over-allocation: K units, many more claimants at once | Exactly K succeed, the rest get the spec's refusal, no 5xx |
| C2 | Double action: the same state change sent 20 times at once | One succeeds, the rest get the spec's refusal; one side effect |
| C3 | Same idempotency key sent 20 times at once | One record; every response is the same |
| C4 | Two opposite actions racing (complete against cancel, act against expiry) | One wins, and the end state matches it exactly |
| C5 | Totals: a mixed run of writes and reversals | Every summary equals the sum of the records it summarises |
| C6 | Last-of-a-kind: two requests at once that each remove one of the last two (owners, admins, members) | At least one always remains |
| C7 | An administrative action (cancel, close, delete) during sustained traffic on the same record | It finishes within its time limit |
| C8 | Restart the database, then the service, during C5 | The service stays up or comes back within 60 s; nothing acknowledged is lost; totals still balance |
| C9 | A client that stops reading a large response | Other requests are unaffected; the service does not restart |

## Security (S)

| Id | Check | Pass |
|---|---|---|
| S1 | Authorization matrix: every route as no one, a bad token, a logged-out token, each role, and another tenant's roles | Each cell matches the spec; cross-tenant access gets the spec's answer (usually 404) |
| S2 | Object references: every id swapped for an id of the same kind from another tenant | Refused, and nothing changes in the other tenant |
| S3 | Mass assignment: owner, role, status and id fields added to every write | Refused or ignored, and nothing changes |
| S4 | Malformed input on every field: wrong types, huge strings, deep nesting, out-of-range numbers, NUL bytes, invalid UTF-8 | Always a 4xx with the standard error body; never a 5xx or a stack trace |
| S5 | Authentication: limits against case and Unicode variants of an identity, lockout of a victim, tokens after logout, tampered tokens, timing for known and unknown identities | Limits hold, no lockout, bad tokens refused, no measurable timing gap |
| S6 | Outbound requests, where users give URLs: loopback, private, link-local and metadata addresses in every notation, names that resolve to them, redirects to them | None is ever requested |
| S7 | Uploads and exports: wrong magic bytes, oversize by one byte, path characters in names, formula cells in spreadsheets | Refused or made safe as the spec says |
| S8 | Secrets: plant marker values as passwords, tokens and keys, then search logs, every response and the stored text | No marker anywhere it should not be |
| S9 | Static: secret scan over the history, static analysis, dependency audit, image scans pinned by digest, the container's user, the published ports | No secret; no fixable high or critical; non-root; only the documented ports |
| S10 | Cost of bad input: every validator and parser given a large worst-case string | Each answers within a set time |

## Change request: <title> (one section per change)

A change to the spec gets its own scenarios before its code is written, scoped to what it changes, and the same runners as the base spec: the load and security runners on their own stacks, both reviewers on every landing, and the acceptance judge when used on the spec with the change. They run as the change lands and again at the freeze. First, the base scenarios run once on the changed code, to show the change did not move them.

Seed: the base seed plus the data the change adds, at a realistic size (for a permissions change: groups nested to the deepest allowed level, users with each new role, some in several groups and some in none, records assigned to groups and to none).

### Performance

| Id | Scenario | Load | Pass |
|---|---|---|---|
| P<n> | Each route the change touches or may slow, as a caller the change affects | same as the base rows | p95 under the limit, and no more than a set margin (for example 25%) slower than the same route before the change |
| P<n> | The change's own new routes, reads and writes | same | p95 under the limit |

### Correctness under load

Each runs R rounds; one bad round fails it.

| Id | Scenario | Pass |
|---|---|---|
| C<n> | Two writers change the same membership or setting at once (both remove a user's last two memberships, both add the same user) | The rule the change states holds after every round |
| C<n> | A right is revoked while it is being used (a write, a refund, a delivery in flight as the caller loses access) | Every action that succeeded began before the revocation answered; none after |
| C<n> | A filtered list or total is read while the filter's inputs change (records moved between groups, users moved between roles) | Each response reflects one moment: its totals equal its items |
| C<n> | Structure the change introduces stays valid under concurrent edits (no cycle, no level past the limit, no child of a deleted parent) | Valid after every round |

### Security

| Id | Check | Pass |
|---|---|---|
| S<n> | Authorization matrix for the new roles: every affected route as each new role, at each level, sideways (a sibling group), upward (a parent group), as a caller in no group, and as another tenant | Each cell matches the change; nothing sideways or upward; hidden things get the spec's not-found answer |
| S<n> | Object references to the new resources across tenants and outside the caller's scope, in every path and body that takes one | Refused; nothing changes |
| S<n> | Mass assignment on the new routes and new fields | Refused; nothing changes |
| S<n> | Every way the change could be used to gain access: granting oneself a role, adding oneself to a group out of scope, moving a record into reach, a demotion or removal that leaves old rights behind | None succeeds; rights change from the moment the membership changes |
| S<n> | Cost of bad input on the new routes (deepest allowed structure, huge names, ids that are not ids) | A 4xx within the set time; never a 5xx |
| S<n> | Isolation of anything the change makes per-user (subscriptions, keys, exports scoped to a role) | Each user sees and receives only their own |

## Hand-in criteria

- Each subfeature has independent functional, defensive and bounded concurrency results for every runnable milestone and the integrated freeze. The cross-feature journey passes on the same freeze revision.
- Every P row passes on the seeded data, or is listed in the README's known limitations with its numbers.
- Every C row passes R rounds in a row.
- Every S row passes, with no confirmed critical or high finding open, and every medium fixed or listed.
- Every change-request section passes on the same terms as the base rows, and the base rows still pass on the changed code.
- Both black-box runs and both reviewers have run on the final commit's code.
