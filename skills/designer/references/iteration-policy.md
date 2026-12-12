# Coordinator policy: bounded visual iteration

For the coordinator and implementer only. Never pass this file, the rest of the designer skill, the run record or a conversation fork to a critic. The one exception is `hard-rules.md`, which the design-critic agent already carries, so the critic flags rule breaks and never proposes a banned fix.

## Prepare

- Freeze the critic prompt from `critic-prompt.md` for the run and record its version. Keep the same instructions and comparable capture conditions across calls.
- Default target: 9 out of 10, adjustable by the user. Keep the target out of critic instructions and file names. It is subjective feedback, not a measured quality.
- Default cap: an initial assessment plus at most two revision rounds (three critic calls). Reserve one call for the final polished result. Never extend the cap to chase a number.
- Use a vision-capable model for the critic. Context isolation matters even with the same model.

## One assessment

1. Render the real interface with realistic content. Capture desktop and mobile when responsive scope applies, the primary task and the relevant states, at the same viewports and data each round. Add detail crops if text is unreadable at full page.
2. Save the images where the critic can read them. Record route, state, viewport, time, image hash and build. Open them yourself to confirm they are current. Name every image by absolute path in the critic's prompt: a critic with only file reading cannot list a folder.
3. Start a **new** critic session with only the fixed prompt and the enumerated images with neutral labels. No code, brief, rationale, earlier feedback, target, round number or urgency. Do not resume the last critic.
4. Optional calibration: an anonymous board of four relevant professional screenshots plus the product, ranked first, then the product-specific assessment. References calibrate craft. They are never a target to copy.
5. Validate the response against the prompt's fields and image ids. Missing visual access or leaked context invalidates the score. Retry only within the cap. Never invent a missing score.
6. Before each assessment, run `node ~/.agents/skills/designer/scripts/design-lint.mjs <repo root>` and the eye checks in `banned-defaults.md`, `ai-default-avoid.md` and `slop-patterns.md` on the current build. The critic gets only the short hard rules from its agent definition, never these long files. Separately, run the reference-diff gate (`reference-diff-prompt.md`) in its own fresh context on the representative surface and on the final captures. It has its own cap and is not traded against this one. When the build has a variant switcher, capture and check every option a visitor or client can pick (each colour, font, layout and motion, plus the riskiest pairings), not only the default: a banned pattern often hides in a non-default option.
7. Combine the visible gaps with product intent and functional checks. Pick the largest 1 to 3 changes, implement them in scope, run affected checks, and capture again. Run every suggested fix through the hard rules first: critics sometimes suggest a counter like "01 / 04", an arrow glyph or a dot-separated label. Keep the idea and drop the banned form, and say in the report which suggestions you declined and why.

## Stop and record

- Target reached on the current final captures, the reference-diff gate `PASS`, lint and eye checks clean or covered by recorded exceptions, and all functional checks passed: eligible for `DESIGN_VERIFIED`.
- Critique-only scope: deliver the assessment as `CRITIQUE_COMPLETE`.
- Target missed at the cap, repeated non-improving feedback, a missing tool, or a functional issue: `NEEDS_REVISION` or `VERIFICATION_BLOCKED`, with the best current artifact, the exact gaps and the next action.
- The user accepts a lower bar or an unverified handoff: `ACCEPTED_WITH_CAVEATS`, with the gaps and who accepted them. Do not relabel it as independently verified. A useful partial result is not a passed design.
- A revision after a scored capture invalidates that score. Never report the best historical score as the final one.

Without isolated contexts, run sessions one after another. With no isolated visual context at all, mark `INLINE_DEGRADED`: a self-review can guide work but does not count as independent. A taste score never triggers a rollback of the user's work or the deletion of a design.
