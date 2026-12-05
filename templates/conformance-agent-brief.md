# Brief for the spec conformance agent

Updated 2026-12-05. Fill in the assignments before the immediate first round. Use the spec conformance loop in the workflows directory (under harness in a vendored checkout).

- Target snapshot and docs revision or content digest: <target>.
- Controlling source, effective addenda in order, private locations and decision authority: <register>.
- Trace, stable clause/case IDs, three rotation groups and affected areas: <inventory>.
- Private scratch and append-only status log: <locations>. Retain original case and receipt digests there.
- Start now. Repeat every <minutes, default 15> until <lock timestamp with timezone or lock signal>. At lock, cancel the timer and report final full coverage on the locked snapshot.
- Resource assignments: <disposable instance, fixture, namespaces, ports and paths per owner>. Maximum concurrent owners: <default two>. One active round. At most one new fixer per round.
- Owners: <coordinator, docs-pass, spec-only test writer, fixer, independent replay verifier, reviewer>. Name scoped load-pass and security-pass owners when relevant.
- Check current owners here before dispatch: <queue>. Refer work in progress, ambiguous clauses, unsupported claims, denied actions and over-budget fixes to <lead>.
- Authorized local writes, time limits and any explicit landing permissions: <scope>. Each agent receives these limits before it starts. The lead coordinates review and publication.

Return the dated round and case rows in the workflow's status format, including open cases, owners and the next tick. On a fix, give the independent verifier the original clause, sealed case and failed receipt. Close only after replay on the fixed revision.
