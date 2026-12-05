#!/usr/bin/env bash
# Create a builder's worktree with its own branch, stack name and port.
#
#   scripts/new-worktree.sh <name> <port>
#
# In a vendored project the script is harness/scripts/new-worktree.sh. Makes
# <parent of the main checkout>/<repo>-worktrees/<name> on branch build/<name> from main, and
# writes a .env there with COMPOSE_PROJECT_NAME=<repo>-<name> and the port, so several stacks
# run side by side. The port goes in the variable named by land.port_var in the settings
# (default PORT); the compose file must publish that variable. Refuses when .env is not
# git-ignored, when the worktree exists, or when another worktree's .env already uses the port.
# Land the branch with scripts/land.sh from inside the worktree.

set -euo pipefail

usage() { echo "usage: new-worktree.sh <name> <port>" >&2; exit 2; }
[ $# -eq 2 ] || usage
name="$1"; port="$2"
case "$name" in ''|*[!A-Za-z0-9._-]*) echo "new-worktree: the name may use letters, digits, dot, dash and underscore" >&2; exit 2 ;; esac
case "$port" in ''|*[!0-9]*) echo "new-worktree: the port must be a number" >&2; exit 2 ;; esac

common="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || { echo "new-worktree: run inside a git repository" >&2; exit 2; }
primary="$(dirname "$common")"
repo="$(basename "$primary")"
dir="$(dirname "$primary")/$repo-worktrees/$name"

private="${AGENT_HARNESS_CONFIG_DIR:-$HOME/.config/agent-harness}/$repo.json"
var="$(node -e '
  const fs = require("fs");
  for (const f of process.argv.slice(1)) {
    try { const v = JSON.parse(fs.readFileSync(f, "utf8")).land?.port_var; if (v) { process.stdout.write(v); break; } } catch {}
  }' "$private" "$primary/.agent-harness.json" 2>/dev/null || true)"
var="${var:-PORT}"
main="$(node -e '
  const fs = require("fs");
  for (const f of process.argv.slice(1)) {
    try { const v = JSON.parse(fs.readFileSync(f, "utf8")).land?.main; if (v) { process.stdout.write(v); break; } } catch {}
  }' "$private" "$primary/.agent-harness.json" 2>/dev/null || true)"
main="${main:-main}"

[ ! -e "$dir" ] || { echo "new-worktree: $dir already exists" >&2; exit 1; }
git -C "$primary" check-ignore -q .env || { echo "new-worktree: .env is not git-ignored; add it to .gitignore first" >&2; exit 1; }

# A port another worktree already uses
while read -r wt; do
  [ -f "$wt/.env" ] || continue
  if grep -qxF "$var=$port" "$wt/.env"; then
    echo "new-worktree: port $port is already used by $wt" >&2
    exit 1
  fi
done < <(git -C "$primary" worktree list --porcelain | sed -n 's/^worktree //p')

git -C "$primary" worktree add -q -b "build/$name" "$dir" "$main"
printf 'COMPOSE_PROJECT_NAME=%s-%s\n%s=%s\n' "$repo" "$name" "$var" "$port" > "$dir/.env"
echo "$dir (branch build/$name, $var=$port)"
