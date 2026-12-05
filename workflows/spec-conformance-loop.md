# Workflow: spec conformance loop

Start during implementation. One reader checks what a user can actually do and what the manual tells them to do against the words that govern the build. For example, a smoke test might accept one item while both the service and manual still use the old batch limit. Exercise the amended limit through the public interface and read the result back.

Updated 2026-12-05.

## Start and stop

The lead fills in the conformance agent brief. Name the target, interval (default 15 minutes, ordinarily 15–20), lock time with timezone or explicit lock signal, scratch directory, and maximum active owners (default two). Run a full inventory and first pass immediately. Schedule the next tick from the start of the previous tick. Use one coordinator and one active round per target. Coalesce missed ticks, record them, and resume from the last completed round. Use the earlier of the next tick and the lock as the next wake-up. A session timer needs a live session. If scheduling is unavailable, record who owns the next tick and when it is due.

Freeze takes effect when the cutoff time is reached (`now >= cutoff`) or the operator signals lock, whichever happens first. Check both before starting a round, dispatching work or accepting a fix. Cap each writer's deadline at the cutoff and make the lock signal end its assignment immediately. Register every writer and landing job with the lead before it starts.

- **Before any land**, the authorized lander must hold the shared landing lock and recheck both the clock and the operator's lock signal immediately before updating the target, after all queue waits, tests and rebases. At freeze, leave the patch pending. This rule also covers direct commits and docs or test changes. The stock landing script can wait and test under the lock. It has no final freeze check. Where the landing path cannot enforce this check, hand the patch to the lead and keep it off the landing queue.
- **At freeze**, close admission and cancel the timer. Stop queued landings and request a stop from active writers. Reconcile the assignment register with the actual queue, lock holder and active writer processes, including children already dispatched to land. Confirm each finished or stopped and record any completed update. An empty queue alone can still have an active lock holder.
- **Before pinning**, the lead holds the same landing lock, confirms admission is closed and checks again that no queued or in-flight writer can still update the target. Pin the exact code and docs revision or digests there. If a writer or landing cannot be accounted for, leave the freeze unverified. Report any update that crossed the cutoff for an operator ruling. Run the final full, read-only pass on the pinned snapshot and record any missing cases. A later change needs a new snapshot and a new pass.

## Establish authority and identity

1. Have the lead name the controlling spec, approved addenda in effective order, and who can resolve conflicts. Hash the exact bytes of each source (SHA-256). Record the effective revision and section. An approved addendum supersedes only the clauses it explicitly changes. Keep the old reading as history. An implementation, passing test, scoring note or manual cannot silently override an obligation. A decision settles an ambiguity only within the decision maker's authority.
2. Use the trace from `spec-to-tests`. Read the source end to end and inventory each obligation, exception, interaction and documentation promise. Give clauses stable IDs and cases separate stable IDs. Split compound clauses into observable cases. Record a private locator and the exact controlling words. Mark assumptions and derived checks separately. Trace in reverse from each material docs claim to its authority and evidence. Include orphan claims and clauses with zero tests.
3. Pin the tested build and docs by full revision. For a dirty checkout, include a content digest of the exact inputs, including untracked inputs. Record the revisions or digests of the fixture, driver and manual, the source hashes and the last verified revision per case. Use a frozen copy when another owner can change inputs mid-run. A changed target during a run leaves the new target unverified.
4. For each case write the initial state, action, expected observation and docs claim before opening the implementation or its tests. Use a named entry point and a read-back or side effect where the clause requires one. Have a reader check the expected result against the source. A test name, green suite, status code alone for a persistence claim, or the existence of a file cannot establish the behavior.

## Each round

- Select **all changed, affected and open cases**, including the exact cases returned by fix owners. Compare the last snapshot to the current one across authorities, decisions, interfaces, dependencies, fixtures, tests and docs. If scope of impact is unknown, run a full pass.
- Also rotate through three stable groups of clause IDs, one group per tick. Re-exercise unchanged cases in the selected group. Changed work never consumes the rotation slot. Run full coverage at the first round, after an authority change and at lock. Report a partial round if a selected case cannot be exercised.
- For each selected case read the words, run the action against a disposable instance, and compare the observation and current docs independently. Run documented quick-start commands as written only inside an authorized fixture. Exercise boundaries, exceptions and interactions a green suite can miss. Record the artifact for each observation. Use `docs-pass` to run named tests behind factual claims and verify setup instructions.
- Use unique scratch, worktree, stack, database or namespace, port and synthetic identities per active owner as applicable. Set concurrency and time budgets before dispatch. Read shared state through snapshots. Discard only resources this round owns. On a denial, stop that path and record the exact refusal privately. The loop grants no install, shared write, landing, push, deployment or publication rights.

## Route findings and replay fixes

| Finding | Evidence and action |
|---|---|
| Runtime gap | The clear clause and observed behavior differ. Reproduce on a clean fixture. Dispatch a spec-only test writer for the failing case, then one implementation owner with the clause, counterexample, allowed paths and constraints. |
| Documentation gap | The behavior matches but documented instructions or claims disagree. Dispatch a docs owner (the docs-keeper agent when `docs-keeper-loop.md` runs) with the locator, observed behavior and governing text. If both sides differ, keep both findings open. |
| Test gap | Behavior and docs match but a required case has no meaningful assertion. Capture the original assertion audit below. Dispatch the test writer with the clause and its observable boundary. |
| Ambiguous | Competing readings would require different outcomes. Record both and refer to the authority. Keep the case open pending a ruling. |
| Unsupported | A claim or extra constraint has no governing source. Refer it to the docs owner or lead with the claim and sources searched. Re-establish authority before changing product behavior. |
| Unverified | A prerequisite, isolated fixture, current revision, evidence or independent verifier is missing. Record the reason and next owner. |
| Match | Both observations agree with a clear clause on the named snapshot. Record what was exercised and any remaining test gap. |

The lead checks the owner queue before dispatch. For every spec-only test writer, record the area's builder model and select a different model for the writer. If that pairing is unavailable, report the test assignment as pending. Send findings in active work to its coordinator. Keep one fixer per finding and at most one new fixer per round. Budget other owners within the total cap. Use the public `reviewer` for a fresh reading of a significant change. For clauses about performance or concurrent writes, dispatch `load-pass` on an isolated stack with bounded traffic and independent read-back. Use `security-pass` for scoped, ordinary defensive checks such as validation tests, access boundaries, local scans and redaction. Record missing resources as unverified.

A fix proposal reopens the **original** clause and case on the proposed revision. Give a verifier independent of the fix owner the sealed expectation, starting fixture, action and original failing receipt. Recreate the starting state and rerun the same action and docs comparison on the fixed snapshot. Preserve the original failure, the new observation and the reviewer ruling. A similar case, a code review or the fix owner's green test cannot close the finding. If authority changed, link a successor case and retain the original as superseded. Only the lead closes after independent evidence arrives.

## Runnable receipt for a case

Keep evidence outside the public checkout. Use a new private case directory and an immutable run directory per execution. Use the checker in the installed `spec-to-tests` skill's `scripts` directory. It reads local files, computes SHA-256, compares exact UTF-8 bytes (including trailing newlines), and prints only verdicts or a generic diagnostic.

| File in private evidence storage | Contents |
|---|---|
| Case directory, `authority.txt` | Exact controlling document bytes. The source register records the remaining base and addendum hashes and precedence. |
| Case directory, `case.json` | Required string fields shown below. Seal its exact bytes before collecting results. Include fixture/driver digests in the fixture and action descriptions when they reference files. |
| Run directory, `runtime.txt` | Actual selected output or independent read-back from executing the action. Project only the fields the clause names. |
| Run directory, `docs.txt` | Actual passage from the named locator, or the observed result of following the documented command. Keep the full document digest and extraction procedure in the round log. |
| Run directory, `receipt.json` | String fields `caseSha256`, `revision`, `run`, `observer`, `runtimeSha256`, `docsSha256`. Use the full Git or snapshot digest (40 or 64 lowercase hex), a unique run ID and a stable executor role ID. Hash the raw case and output files. |
| Run directory, `assertions.json` | For a test gap, audit both revisions. Put the SHA-256 of this file in each run's receipt as `assertionsSha256`. |

Synthetic case, with the digest placeholder replaced before use:

```json
{
  "id": "R4-boundary",
  "clause": "Accept up to and including four items.",
  "sourceSha256": "<digest of authority.txt>",
  "fixture": "fresh batch of four items",
  "action": "submit the batch and read back the accepted count",
  "docLocator": "Manual, Batch size, first limit line",
  "runtime": "4\n",
  "docs": "Batch limit: 4\n"
}
```

For a test-only finding, run the relevant tests on the original revision and again independently on the proposed fix, alongside the runtime and docs checks. Include the tests in the snapshot digest. On each run inventory the applicable tests, check which fixture and action each uses, and record the comparisons they actually executed. Keep the test command, selection and runner output in the private log. Use the sealed case digest on a comparison only when its fixture, action and observed field match that case. A one-item smoke test and a four-item boundary test may both return “accepted” while exercising different cases.

Each assertion audit names the selected `caseSha256`, `revision` and `run` from its receipt. Set `complete` to `true` only after checking the inventory and finishing collection. Its `comparisons` array contains one row per observed equality check, with the exercised `caseSha256`, private test locator `test`, and the strings `expected` and `actual` from the assertion. An audited empty array records zero executed comparisons. An incomplete inventory, unavailable trace or missing run leaves coverage unverified.

A test-only replay needs an original assertion gap. On the fixed run, at least one assertion must compare the sealed expectation with the observed result for that same case. Every recorded comparison of that case and expectation must agree. If an old receipt lacks the audit, preserve it and collect a fresh baseline on the exact original revision before replay.

The lead supplies the target revision from the frozen snapshot. For a replay, also supply the original receipt's previously logged digest and the assigned fix owner. Set the shell variables below to the corresponding absolute paths, revision, digest and owner ID.

```sh
node "$CHECKER" "$CASE_DIR" "$RUN_DIR" "$REVISION"
node "$CHECKER" "$CASE_DIR" "$REPLAY_DIR" "$FIX_REVISION" "$ORIGINAL_DIR" "$ORIGINAL_RECEIPT_SHA256" "$FIX_OWNER"
```

Exit 0 means all reported verdicts match. Exit 1 identifies a runtime, docs or audited assertion gap. Exit 2 leaves the case unverified. Receipts without an assertion audit report runtime and docs only. The caller records the result even on nonzero exit. The checker validates byte identity and the linkage between receipts. The lead verifies who collected the evidence, where the assertion values came from, and that the capture came from the specified entry point and revision. For quantitative or structured evidence, seal a deterministic extraction or threshold calculation and keep its raw inputs. For judgment calls, keep the independent reader's reasoning with the clause. A digest cannot settle the reading.

## Append current status

Append one dated round to the existing private status log. Preserve earlier failures and their evidence. Include interval, lock, scope, revision and source register, changed IDs, rotation group, selected versus executed counts, and all deferred cases with reasons. Append one row per case with clause/case IDs, originating locator and digest, expected value, actual runtime and doc observations, artifact digests, status, owner, fix revision, original receipt digest and independent replay receipt. End with counts by status, open IDs, carried evidence and its original revision, next rotation and due time (or locked). A previous match stays historical until rerun. Claim full conformance only when every effective case has current evidence and all rulings are resolved.

Keep sources, paths, identifiers, full observations, personal data and service addresses in private evidence storage. Share only approved generic case IDs, verdicts, counts and sanitized explanations outside it.
