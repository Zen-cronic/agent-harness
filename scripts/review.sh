#!/usr/bin/env bash
# Review a range of commits with a second model family through the Codex CLI.
#
#   scripts/review.sh <base> [<head>]   review base..head (head defaults to HEAD)
#   scripts/review.sh --full            review the whole tree at HEAD
#
# In a vendored project the script is harness/scripts/review.sh. Run it from inside the
# repo to review. The reviewer runs in a read-only sandbox with no view of the conversation
# that produced the change. It follows the reviewer agent's instructions
# (.claude/agents/reviewer.md), reads the spec and the decisions file, and adds the
# project's risk list when one exists ($REVIEW_FOCUS, harness/review-focus.md or
# review-focus.md). The report goes to <git common dir>/agent-harness/reviews/<range>.md,
# one row is added to log.tsv in the same folder, and the report path is printed last.
#
# Environment: REVIEW_MODEL (default gpt-6.3-astra), REVIEW_EFFORT (default high; xhigh for critical changes, medium for docs/tests;
# adapt it each round from the previous findings, see skills/review-lgtm "Adapting effort"),
# REVIEW_FOCUS (path to the risk list), REVIEW_SPEC (path to the spec, default SPEC.md; when set, the
# file must exist, else exit 2. Keep it in a durable folder, never a session scratchpad).
# Exit codes: 0 report written, 1 review failed, 2 setup problem (no codex CLI, not a repo, no spec).
# See workflows/review-after-change.md for when to run it and what to do with a finding.

set -euo pipefail

usage() { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; }
case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  "") usage >&2; exit 1 ;;
esac
command -v codex >/dev/null 2>&1 || {
  echo "review: the codex CLI is not installed or not on PATH. Install it, or use the reviewer agent instead (workflows/review-after-change.md, Limits)." >&2
  exit 2
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
top="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "review: run inside the git repository to review" >&2; exit 2; }
common="$(git rev-parse --path-format=absolute --git-common-dir)"
model="${REVIEW_MODEL:-gpt-6.3-astra}"
effort="${REVIEW_EFFORT:-high}"
out="$common/agent-harness/reviews"

# The first file that exists, from a list of candidates
first() { local f; for f in "$@"; do [ -n "$f" ] && [ -f "$f" ] && { printf '%s' "$f"; return 0; }; done; return 1; }

# Reviewer instructions: the project's rendered agent, else the harness clone this script is in,
# else the agent installed globally by install.sh global.
reviewer="$(first "$top/.claude/agents/reviewer.md" "$top/agents/reviewer.md" \
  "$here/../.claude/agents/reviewer.md" "$here/../agents/reviewer.md" "$HOME/.claude/agents/reviewer.md")" || {
  echo "review: no reviewer instructions found (.claude/agents/reviewer.md). Vendor or link the harness agents first." >&2
  exit 2
}
focus_file="$(first "${REVIEW_FOCUS:-}" "$top/harness/review-focus.md" "$top/review-focus.md")" || focus_file=""
spec="${REVIEW_SPEC:-SPEC.md}"
# A spec named on purpose must exist. A missing one (a cleared temp folder, a typo) would let the
# review run without the spec and look like a normal round.
if [ -n "${REVIEW_SPEC:-}" ] && [ ! -f "$REVIEW_SPEC" ]; then
  echo "review: REVIEW_SPEC names $REVIEW_SPEC, which does not exist. Restore the spec to a durable path (not a session temp folder) and run again." >&2
  exit 2
fi

if [ "$1" = "--full" ]; then
  head="$(git rev-parse --short HEAD)"
  label="full-$head"
  scope="Review the whole project at commit $head: application code, the schema and migrations, the Dockerfile and compose file, and any gate scripts. Leave out vendored harness files (harness/, .claude/, .agents/, .codex/), tests and docs unless they matter to a finding."
else
  base="$(git rev-parse --short "$1^{commit}")" || { echo "review: $1 is not a commit" >&2; exit 2; }
  head="$(git rev-parse --short "${2:-HEAD}^{commit}")" || { echo "review: ${2:-HEAD} is not a commit" >&2; exit 2; }
  label="$base-$head"
  scope="Review the change from $base to $head. Run 'git log --oneline $base..$head' and 'git diff $base..$head' (leave out tests and docs unless they matter to a finding), then read the surrounding code of every changed function and its callers."
fi
mkdir -p "$out"

focus=""
[ -n "$focus_file" ] && focus="The project's own risk list. Look for these first:

$(cat "$focus_file")"

brief="You are an independent code reviewer. You did not write this code and have not seen the conversation that produced it. Read-only: never edit, commit or push.

Follow the review instructions below (what to look for, how to work, the output format). Read the spec first ($spec when present) and the decisions file (DECISIONS.md when present): a call recorded there is intended, but say so when one contradicts the spec.

$scope

Report each finding with its severity, file and line, what is wrong, a concrete sequence of requests or inputs that shows it, and the smallest constraint a fix must meet (not a design). Put anything you could not show under questions. Do not report style.

$focus

Review instructions (from ${reviewer#"$top"/}):

$(awk 'NR == 1 && $0 == "---" { fm = 1; next } fm && $0 == "---" { fm = 0; next } !fm' "$reviewer")"

report="$out/$label.md"
status=ok
codex exec -m "$model" -c "model_reasoning_effort=\"$effort\"" -s read-only -C "$top" -o "$report" "$brief" </dev/null >"$out/$label.log" 2>&1 || status=failed
[ -s "$report" ] || status=failed
printf '%s\t%s\tcodex %s\t%s\t%s\t%s\n' "$(date -u '+%Y-%m-%dT%H:%MZ')" "$label" "$model" "$effort" "$status" "$report" >> "$out/log.tsv"
[ "$status" = ok ] || echo "review: codex failed; its output is in $out/$label.log" >&2
echo "$report ($status)"
[ "$status" = ok ]
