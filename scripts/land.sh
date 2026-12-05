#!/usr/bin/env bash
# Land a builder's branch on main through one queue, or record main's own test results.
#
#   scripts/land.sh                    from a worktree on a build branch: test, then land
#   scripts/land.sh --check            from a worktree: rebase and test, land nothing
#   scripts/land.sh --baseline         from the main checkout on main: test main, record what is green
#   scripts/land.sh --force            as the first form, without the regression check
#   scripts/land.sh --hold <command...>
#                                      from the main checkout on main: run the command under the
#                                      landing lock (for app code committed straight to main)
#   scripts/land.sh --urgent [mode]    any form above, at the front of the queue: for a change
#                                      other builders are blocked on (a shared seam, a gate fix)
#
# In a vendored project the script is harness/scripts/land.sh. It is for builds where several
# builders work in their own worktrees and share one main branch (workflows/timed-spec-build.md,
# "Many builders").
#
# One lock, <git common dir>/agent-harness/gate/lock, is held from the first rebase to the
# push, so landings test and land one at a time. A baseline and --hold take the same lock,
# because a landing changes the main checkout's files under them. The lock records the
# holder's process id and label; a lock whose process is gone is removed by the next waiter.
# A lock with no process id is treated as held. The lock is released on every exit, signals
# included. A waiter waits LAND_LOCK_WAIT_SECONDS (default 2700) and says who holds the lock
# about once a minute. Waiters are served in order: each takes a numbered ticket in
# gate/queue/, and only the lowest live ticket may take a free lock. --urgent tickets sort
# before all others; the landing in progress is never interrupted. A landing can sit in the queue for many minutes: run it in the background and
# read its output.
#
# A landing: take the lock, rebase on main, run the setup command, run each test file on its
# own (a red file is retried once), refuse if a file that was green on main with the same
# content is now red, then fast-forward main, push it, run the after-land command, log a row,
# release the lock and start the review of the landed range (scripts/review.sh), the range
# taken under the lock. If main moved while the tests ran, the branch is rebased again and
# tested again only when the move touched app code (land.app_paths), at most three rounds.
# Such a landing's results come from the copy it tested: a red file there may already be fixed
# on main, so check it against main's current copy before acting on it.
# The script runs from a private copy, so a rebase that changes this file cannot change a run.
#
# Settings: the "land" block of ~/.config/agent-harness/<project>.json, else of the repo's
# .agent-harness.json. Each command runs with bash in the checkout under test.
#   list_tests  prints the test files, one per line   (default: find tests -name '*.test.*')
#   run_test    runs one file, given as $1             (default: node --test --test-force-exit "$1")
#   setup       runs before the tests, e.g. a stack    (default: commands.test_setup, else nothing)
#   after_land  runs in the main checkout after a push (default: nothing)
#   app_paths   extended regex of app code paths       (default: "." so any move on main retests)
#   jobs        test files run at once                 (default: 4; LAND_JOBS overrides)
#   main        the shared branch                      (default: main)
#   review      start review.sh after a landing        (default: true; it needs the codex CLI)
#   port_var    the .env variable new-worktree.sh sets (default: PORT)
# State lives in <git common dir>/agent-harness/gate/: green.txt (content hash and path of each
# file green on main), landings.tsv (the log) and runs/<branch>/ (each file's output).
# Exit codes: 0 landed, checked or recorded; 1 refused or failed; 2 usage or setup problem.

set -euo pipefail

say() { printf 'land: %s\n' "$*"; }
die() { printf 'land: %s\n' "$*" >&2; exit 1; }
usage_die() { printf 'land: %s\n' "$*" >&2; exit 2; }

# Internal: run one test file and print "pass <file>" or "fail <file>"
if [ "${1:-}" = "--run-one" ]; then
  f="$2"
  log="$LAND_RUN/$(printf '%s' "$f" | tr '/' '_').log"
  if bash -c "$LAND_RUN_TEST" land-test "$f" >"$log" 2>&1; then
    printf 'pass %s\n' "$f"
  else
    printf 'fail %s\n' "$f"
  fi
  exit 0
fi

# Run from a private copy, so a rebase that changes this file cannot change a run in progress
if [ -z "${LAND_COPY:-}" ]; then
  copy="$(mktemp "${TMPDIR:-/tmp}/land.XXXXXX")"
  cp "$0" "$copy"
  LAND_COPY="$copy" LAND_SELF="$(cd "$(dirname "$0")" && pwd -P)/$(basename "$0")" exec bash "$copy" "$@"
fi

# Lock state and cleanup: the lock is released on every exit, signals included
have_lock=0
lock=""
release_lock() {
  [ "$have_lock" = 1 ] || return 0
  have_lock=0
  local holder
  holder="$(cat "$lock/pid" 2>/dev/null || true)"
  if [ -z "$holder" ] || [ "$holder" = "$$" ]; then rm -rf "$lock"; fi
}
kill_tree() {
  local c
  for c in $(pgrep -P "$1" 2>/dev/null || true); do kill_tree "$c"; done
  kill -TERM "$1" 2>/dev/null || true
}
on_signal() {
  trap - INT TERM HUP
  local j
  for j in $(jobs -p); do kill_tree "$j"; done
  say "stopped by a signal"
  exit "$1"
}
ticket=""
trap 'release_lock; rm -f "$LAND_COPY" ${ticket:+"$ticket"}' EXIT
trap 'on_signal 130' INT
trap 'on_signal 143' TERM
trap 'on_signal 129' HUP

mode=land; force=0; urgent=0
[ "${1:-}" = --urgent ] && { urgent=1; shift; }
case "${1:-}" in
  "") ;;
  --check) mode=check ;;
  --baseline) mode=baseline ;;
  --force) force=1 ;;
  --hold) mode=hold; shift; [ $# -gt 0 ] || usage_die "--hold needs a command to run" ;;
  -h|--help) sed -n '2,52p' "$LAND_SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) usage_die "unknown argument $1" ;;
esac

start_dir="$PWD"
top="$(git rev-parse --show-toplevel 2>/dev/null)" || usage_die "run inside a git repository"
cd "$top"
common="$(git rev-parse --path-format=absolute --git-common-dir)"
primary="$(dirname "$common")"
branch="$(git branch --show-current)"
gate="$common/agent-harness/gate"
lock="$gate/lock"

# Settings: the private file first, then the repo's committed one
name="$(basename "$primary")"
private="${AGENT_HARNESS_CONFIG_DIR:-$HOME/.config/agent-harness}/$name.json"
setting() {
  node -e '
    const fs = require("fs");
    const [key, ...files] = process.argv.slice(1);
    for (const f of files) {
      let c; try { c = JSON.parse(fs.readFileSync(f, "utf8")); } catch { continue; }
      const [block, k] = key.split(".");
      const v = c[block] && c[block][k];
      if (v !== undefined && v !== null) { process.stdout.write(String(v)); process.exit(0); }
    }' "$1" "$private" "$primary/.agent-harness.json" "$top/.agent-harness.json" 2>/dev/null || true
}
main="$(setting land.main)"; main="${main:-main}"
list_tests="$(setting land.list_tests)"; list_tests="${list_tests:-find tests -type f -name '*.test.*' 2>/dev/null}"
run_test="$(setting land.run_test)"; run_test="${run_test:-node --test --test-force-exit \"\$1\"}"
setup="$(setting land.setup)"; [ -n "$setup" ] || setup="$(setting commands.test_setup)"
after_land="$(setting land.after_land)"
app_paths="$(setting land.app_paths)"; app_paths="${app_paths:-.}"
jobs="${LAND_JOBS:-$(setting land.jobs)}"; jobs="${jobs:-4}"
review="$(setting land.review)"; review="${review:-true}"
wait_limit="${LAND_LOCK_WAIT_SECONDS:-2700}"

lock_holder() {
  local b
  b="$(cat "$lock/label" 2>/dev/null || true)"
  printf '%s' "${b:-an unknown holder (no label recorded)}"
}

# break_stale <pid>: remove the lock if it still records <pid>; one waiter at a time
break_stale() {
  local brk="$gate/lock.break"
  if ! mkdir "$brk" 2>/dev/null; then
    if [ -n "$(find "$brk" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then rmdir "$brk" 2>/dev/null || true; fi
    return 1
  fi
  if [ "$(cat "$lock/pid" 2>/dev/null || true)" = "$1" ]; then
    say "removing a stale landing lock held by $(lock_holder): process $1 is not running"
    rm -rf "$lock"
  fi
  rmdir "$brk" 2>/dev/null || true
  return 0
}

# acquire_lock <label>: wait for the lock, then record our process id and label
# take_ticket <label>: a numbered place in the queue; urgent tickets sort first
take_ticket() {
  local mutex="$gate/queue.mutex" n tries=0
  mkdir -p "$gate/queue"
  until mkdir "$mutex" 2>/dev/null; do
    tries=$((tries + 1))
    if [ "$tries" -gt 100 ]; then rmdir "$mutex" 2>/dev/null || true; tries=0; fi
    sleep 0.1
  done
  n="$(cat "$gate/queue.next" 2>/dev/null || echo 0)"
  n=$((n + 1))
  printf '%s\n' "$n" > "$gate/queue.next"
  rmdir "$mutex"
  ticket="$gate/queue/$([ "$urgent" = 1 ] && echo 0 || echo 1)-$(printf '%010d' "$n").$$"
  printf '%s\n' "$1" > "$ticket"
}

# my_turn: true when this process holds the lowest ticket of a live process
my_turn() {
  local t p
  for t in "$gate/queue"/*; do
    [ -e "$t" ] || continue
    p="${t##*.}"
    if kill -0 "$p" 2>/dev/null; then
      [ "$t" = "$ticket" ]
      return
    fi
    rm -f "$t"
  done
  return 1
}

acquire_lock() {
  local deadline=$((SECONDS + wait_limit)) next=$SECONDS pid
  take_ticket "$1"
  [ "$urgent" = 1 ] && say "waiting at the front of the queue (--urgent)"
  until my_turn && mkdir "$lock" 2>/dev/null; do
    pid="$(cat "$lock/pid" 2>/dev/null || true)"
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null && break_stale "$pid"; then continue; fi
    [ "$SECONDS" -lt "$deadline" ] || die "waited ${wait_limit}s for the landing lock, held by $(lock_holder); if nothing is landing, remove $lock"
    if [ "$SECONDS" -ge "$next" ]; then
      say "waiting for the landing lock, held by $(lock_holder)"
      next=$((SECONDS + 60))
    fi
    sleep 1 & wait $!
  done
  have_lock=1
  rm -f "$ticket"; ticket=""
  printf '%s\n' "$1" > "$lock/label"
  printf '%s\n' "$$" > "$lock/pid.tmp"
  mv "$lock/pid.tmp" "$lock/pid"
  say "took the landing lock"
}

if [ "$mode" = hold ]; then
  if [ "$top" != "$primary" ] || [ "$branch" != "$main" ]; then usage_die "--hold runs only in the main checkout on $main"; fi
  acquire_lock "$main (--hold $*)"
  cd "$start_dir"
  exec 3<&0
  status=0
  "$@" <&3 & wait $! || status=$?
  release_lock
  say "released the landing lock; the command exited with $status"
  exit "$status"
fi

if [ "$mode" = baseline ]; then
  if [ "$top" != "$primary" ] || [ "$branch" != "$main" ]; then usage_die "--baseline runs only in the main checkout on $main"; fi
else
  if [ -z "$branch" ] || [ "$branch" = "$main" ]; then usage_die "run from a worktree on a build branch, not from $main"; fi
  [ "$top" != "$primary" ] || usage_die "run from a worktree, not from the main checkout"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "commit your changes first: tracked files are modified"
fi

run="$gate/runs/$(printf '%s' "$branch" | tr '/' '_')"
mkdir -p "$run"

test_all() {
  if [ -n "$setup" ]; then
    say "running the setup command"
    bash -c "$setup" >"$run/setup.log" 2>&1 &
    if ! wait $!; then
      tail -30 "$run/setup.log" >&2
      die "the setup command failed; full output in $run/setup.log"
    fi
  fi
  bash -c "$list_tests" 2>/dev/null | sed '/^$/d' | sort -u > "$run/all.txt" || true
  : > "$run/first.txt"
  say "running $(wc -l < "$run/all.txt" | tr -d ' ') test files, $jobs at a time"
  if [ -s "$run/all.txt" ]; then
    LAND_RUN="$run" LAND_RUN_TEST="$run_test" xargs -P "$jobs" -n 1 bash "$LAND_COPY" --run-one < "$run/all.txt" >> "$run/first.txt" &
    wait $!
  fi
  # A red file gets one more run on its own, so a flake under parallel load is not a regression
  { grep '^pass ' "$run/first.txt" || true; } > "$run/results.new"
  { grep '^fail ' "$run/first.txt" || true; } | cut -d' ' -f2- > "$run/retry.txt"
  local f
  while read -r f; do
    LAND_RUN="$run" LAND_RUN_TEST="$run_test" bash "$LAND_COPY" --run-one "$f" >> "$run/results.new" &
    wait $!
  done < "$run/retry.txt"
  sort -k2 "$run/results.new" > "$run/results.txt"
  green="$(grep -c '^pass ' "$run/results.txt" || true)"
  total="$(wc -l < "$run/results.txt" | tr -d ' ')"
  say "$green of $total test files are green"
  if grep -q '^fail ' "$run/results.txt"; then
    say "red files (output of each in $run/):"
    grep '^fail ' "$run/results.txt" | cut -d' ' -f2- | sed 's/^/  /'
  fi
  return 0
}

# Any file recorded green on main, with the same content now, that is red in this run
regressions() {
  [ -f "$gate/green.txt" ] || return 0
  local blob path
  while read -r blob path; do
    if [ -z "$path" ] || [ ! -f "$path" ]; then continue; fi
    [ "$(git hash-object "$path")" = "$blob" ] || continue
    if grep -qxF "fail $path" "$run/results.txt"; then printf '%s\n' "$path"; fi
  done < "$gate/green.txt"
  return 0
}

# Content hash and path of each green file, taken right after the tests ran
hash_green() {
  local p
  { grep '^pass ' "$run/results.txt" || true; } | cut -d' ' -f2- | while read -r p; do
    printf '%s %s\n' "$(git hash-object "$p")" "$p"
  done > "$run/green.new"
  return 0
}

record() {
  cp "$run/green.new" "$gate/green.tmp"
  mv "$gate/green.tmp" "$gate/green.txt"
  printf '%s\t%s\t%s\t%s\t%s/%s\n' "$(date '+%Y-%m-%d %H:%M')" "$1" "$branch" "$(git rev-parse --short HEAD)" "$green" "$total" >> "$gate/landings.tsv"
}

start_review() {
  [ "$review" = true ] || return 0
  local script
  script="$(dirname "$LAND_SELF")/review.sh"
  if [ -x "$script" ] && command -v codex >/dev/null 2>&1; then
    (cd "$primary" && nohup "$script" "$1" "$2" >/dev/null 2>&1 &)
    say "review started for $1..$2"
  else
    say "warning: no review was started for $1..$2 (review.sh or the codex CLI is missing); start the reviewer agent on that range"
  fi
}

if [ "$mode" = baseline ]; then
  acquire_lock "$main (baseline)"
  test_all
  hash_green
  record baseline
  say "recorded $main at $(git rev-parse --short HEAD)"
  exit 0
fi

[ "$(git -C "$primary" branch --show-current)" = "$main" ] || die "the main checkout is not on $main"

[ "$mode" = check ] || acquire_lock "$branch"

attempt=0
tested_on=""
while :; do
  onto="$(git rev-parse "$main")"
  if ! git rebase "$onto" >"$run/rebase.log" 2>&1; then
    git rebase --abort >/dev/null 2>&1 || true
    tail -15 "$run/rebase.log" >&2
    die "the rebase on $main hit conflicts; run 'git rebase $main', resolve them, then run land.sh again"
  fi
  if [ -z "$tested_on" ]; then
    attempt=$((attempt + 1))
    [ "$attempt" -le 3 ] || die "app code on $main changed three times while testing; try again"
    test_all
    hash_green
    tested_on="$onto"
    bad="$(regressions)"
    if [ -n "$bad" ]; then
      say "these files are green on $main and red here:"
      printf '%s\n' "$bad" | sed 's/^/  /'
      [ "$force" = 1 ] || die "not landed; fix the regression, or report the test if you think it misreads the spec"
      say "--force given, landing anyway"
    fi
    [ "$mode" = check ] && { say "check only, nothing landed"; exit 0; }
  fi

  if ! git merge-base --is-ancestor "$main" HEAD; then
    changed="$(git diff --name-only "$tested_on" "$main" | grep -E "$app_paths" || true)"
    if [ -n "$changed" ]; then
      say "app code on $main changed while testing ($(printf '%s' "$changed" | tr '\n' ' ')); rebasing and testing again"
      tested_on=""
    else
      say "$main moved while testing, but no app code changed; rebasing and landing without testing again"
    fi
    continue
  fi

  # The reviewed range is taken here, under the lock, so no other landing can slip into it
  before="$(git -C "$primary" rev-parse --short "$main")"
  git -C "$primary" merge --ff-only "$branch" >"$run/merge.log" 2>&1 || { cat "$run/merge.log" >&2; die "could not fast-forward $main"; }
  after="$(git rev-parse --short HEAD)"
  if git -C "$primary" remote get-url origin >/dev/null 2>&1; then
    git -C "$primary" push origin "$main" >"$run/push.log" 2>&1 || say "warning: the push failed; see $run/push.log"
  fi
  record landed
  if [ -n "$after_land" ]; then
    (cd "$primary" && bash -c "$after_land") >"$run/after-land.log" 2>&1 &
    wait $! || say "warning: the after-land command failed; see $run/after-land.log"
  fi
  release_lock
  say "landed $branch on $main at $after"
  start_review "$before" "$after"
  exit 0
done
