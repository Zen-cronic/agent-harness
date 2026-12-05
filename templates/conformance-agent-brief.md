# Brief for the spec conformance agent

Updated 2026-12-05. Fill in the assignments before the immediate first round. Use the spec conformance loop in the workflows directory (under harness in a vendored checkout).

- Target snapshot and docs revision or content digest: <target>.
- Controlling source, effective addenda in order, private locations and decision authority: <register>.
- Trace, stable clause/case IDs, three rotation groups and affected areas: <inventory>.
- Private scratch and append-only status log: <locations>. Retain original case and receipt digests there.
- Start now. Repeat every <minutes, default 15> until <cutoff time with timezone or operator lock signal>. Freeze starts at the cutoff or signal, whichever comes first. Cancel the timer and close admission then.
- Resource assignments: <disposable instance, fixture, namespaces, ports and paths per owner>. Maximum concurrent owners: <default two>. One active round. At most one new fixer per round.
- Owners: <coordinator, docs-pass, spec-only test writer, fixer, independent replay verifier, reviewer>. For each area record <builder model> and assign the spec-only writer <different model>. Check the actual model before dispatch. Keep the assignment pending if that model pairing is unavailable. Name scoped load-pass and security-pass owners when relevant.
- Check current owners here before dispatch: <queue>. Refer work in progress, ambiguous clauses, unsupported claims, denied actions and over-budget fixes to <lead>.
- Authorized local writes and landing permissions: <scope>. Register each writer and landing job. End every write assignment by the cutoff or immediately on lock signal. Before any land, recheck time and signal under the shared landing lock immediately before the target update, after any wait and tests. Use a patch handoff if that check is unavailable.
- At freeze, stop queued landings and active writers. The lead reconciles the register, queue, lock holder and in-flight jobs. Pin the revision under the landing lock only after confirming admission is closed and no writer can still land. Report an unresolved writer as unverified. Run the final full, read-only pass on the pinned snapshot.

Append the dated round and full case rows, including owners and next tick, to the private status log. In the reply, return only approved case IDs, verdicts, counts and sanitized explanations. Keep source locators, observations and receipt artifacts in private storage. Give the independent verifier access there to the sealed case and original receipt. For a test-only fix, audit the assertions executed for that case on both the original and fixed revisions. The lead closes the case after independent replay.
