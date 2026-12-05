#!/usr/bin/env bash
# Run the steps of .github/workflows/ci.yml locally, in order, and stop at the first failure.
#
#   scripts/ci-local.sh
#
# Run it before every push. tests/ci-local.test.mjs fails when a run line of the workflow is
# missing here, so the two stay in step. ShellCheck runs at the version the CI runner has
# (CI_SHELLCHECK_VERSION, default 0.9.0, the Ubuntu 24.04 package): through Docker when the
# local shellcheck is another version, since newer versions report fewer findings than the
# runner's. Without Docker it falls back to the local shellcheck and says so.

set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
want="${CI_SHELLCHECK_VERSION:-0.9.0}"

step() { printf '\nci-local: %s\n' "$1"; }

shellcheck_ci() {
  local have
  have="$(shellcheck --version 2>/dev/null | sed -n 's/^version: //p' || true)"
  if [ "$have" = "$want" ]; then
    shellcheck "$@"
  elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker run --rm -v "$PWD:/mnt" -w /mnt "koalaman/shellcheck:v$want" "$@"
  else
    echo "ci-local: warning: shellcheck $want is not available (local: ${have:-none}, no Docker); CI may still find more" >&2
    shellcheck "$@"
  fi
}

step "Skill frontmatter"
node scripts/check-skills.mjs
step "Generated agents are in sync"
node scripts/sync-agents.mjs --check
step "Unit tests"
node --test tests/*.test.mjs < /dev/null
step "Evals, free tier"
node evals/run.mjs --check
node evals/run.mjs --dry-run
step "Clean check"
scripts/check-clean.sh --generic-only
step "ShellCheck at the CI version ($want)"
shellcheck_ci install.sh scripts/*.sh skills/disk-cleanup/scripts/survey.sh
step "Python scripts compile"
# shellcheck disable=SC2046
python3 -m py_compile $(git ls-files '*.py')
step "Example fix list validates"
python3 -I skills/product-signals/scripts/check_fix_list.py skills/product-signals/schema/example-fix-list.json
step "Install dry run"
./install.sh global --dry-run >/dev/null
printf '\nci-local: every CI step passed\n'
