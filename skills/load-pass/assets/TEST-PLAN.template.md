# Test plan: load, stress and security

What is tested beyond the functional suite in `tests/`, with exact pass criteria, and who runs each part and when. A scenario that fails is a finding and follows `workflows/review-after-change.md`: it is reproduced, fixed by the module's owner, and pinned by a regression test.

## What will be checked

Quote what the spec or the scoring notes name, word for word: the latency limit and the load it applies at, the data size, the races that must not happen, the totals that must balance, and what an attack run looks for. Each line below traces to one of these.

## Who runs what, and when

Each part is run by a different model or tool from the one that wrote the code under test. Black-box parts are run twice, by two model families that do not see each other's scripts.

| Run | When | Runner (model, tool) | What |
|---|---|---|---|
| Gate | Every landing | `land.sh` or the ship gate | Every test file, including small concurrency tests |
| Code review | Every significant landing | `review.sh` or the `reviewer` agent | The landed range |
| Load and stress | After each module that writes data lands | skill `load-pass`, on its own stack and port | Every scenario below whose routes exist |
| Attack run | After the core modules land, and after all of them | skill `security-pass` | Every security scenario for the routes that exist |
| Independent black-box run | Midway and at the freeze | A second model family, given only the spec and the base URL | Its own contract and concurrency scripts |
| Acceptance | At the freeze | agent `acceptance-judge` | The spec against the running service |
| Final | At the freeze | All of the above in full, then `compose-check` | The hand-in criteria below |

Scripts live in `load/`. Results go to `reports/`, one file per run with the time, the commit, the numbers and a pass or fail per scenario. Load runs use their own copy of the service on their own port, so they never disturb the stack others test against.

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

## Hand-in criteria

- Every P row passes on the seeded data, or is listed in the README's known limitations with its numbers.
- Every C row passes R rounds in a row.
- Every S row passes, with no confirmed critical or high finding open, and every medium fixed or listed.
- Both black-box runs and both reviewers have run on the final commit's code.
