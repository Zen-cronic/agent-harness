# Design run record

One coordinator writes shared state. Workers edit only their assigned product files and return proof. They do not change the run record or another worker's files.

Keep the record at `docs/design/run-<YYYY-MM-DD>.md` in the product repo (add a suffix for a second run that day), or wherever the project keeps design notes. Briefs, assets and screenshots live next to it. Do not commit large generated media unless the project's asset policy says so.

```markdown
# Design run <id>
Requested outcome and phase:
Status: IN_PROGRESS | BRIEF_READY | CRITIQUE_COMPLETE | DESIGN_VERIFIED |
        NEEDS_REVISION | VERIFICATION_BLOCKED | ACCEPTED_WITH_CAVEATS
Date; deadline (or none):
Workspace, branch, scope; current revision and dirty-diff identity:
Coordinator; worker ownership:
Approvals and accepted direction (source, including earlier sessions):
Harness; execution mode (NATIVE_PARALLEL, SEQUENTIAL_ISOLATED, INLINE_DEGRADED); models:
Tools: available / verified / unavailable, and fallbacks:
Caps: time, cost, critic calls used and remaining; target score (coordinator only):

## Interview
Depth; rounds done; stop, skip or deeper requests:
Answers by topic, each marked user / delegated / assumed:

## Discover
Exact references and local captures; what each contributes; inaccessible sources:
User-named references: URL, borrow note, what not to copy (kept out of the product repo):
Territories explored; seeds; prompt versions; the user's reactions; selection:
Failed experiments kept, with the reason:

## Identity
Domain evidence (artefacts, brand colours, environment), with sources:
Palette options shown (hex, contrast, why not an AI default); the user's pick:
Type pairing and why; motif and why:
Vocabulary table:

## User rounds
| Round | Variations or request (capture paths) | The user's words, verbatim | Pick or change; commit; before and after |
| ... | ... | ... | ... |

## Concept art and assets
Asset manifest path; generator and model; fallback:
Fixed critic prompt version:

## Evidence ledger
| Captures (ids or hashes), build, viewport and state | Critic isolation and model | Score and gaps | Revision and check receipts |
| ... | ... | ... | ... |

## Cold-reader copy check
Surfaces and states; capture identity; review mode (self-review or independent):
| Surface/state | Exact phrase, then revision | First-time-reader paraphrase | Result |
| ... | ... | ... | ... |

## Deliver
Final captures (must match the build handed off):
Functional, responsive, keyboard, media, build and test checks with results:
Subtraction and polish changes; is the last critique still valid:
Remaining gaps and the next action; accepted caveats and who accepted them:
```

Record every user pick and change request as it happens, in their words. A later worker reads the pick from here instead of reopening it. Never pass this record to the critic. To resume, inspect the real workspace and artifacts, check the current revision against the last captures, and continue at the first incomplete phase. A file that says a worker is running does not prove a live worker: check its handle before waiting. A stale screenshot or earlier score cannot certify changed code. Keep failed attempts and costs visible, and honour the existing caps across resumed sessions.
