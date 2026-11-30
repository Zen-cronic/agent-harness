#!/usr/bin/env bash
# Prove the project starts from a fresh clone with Docker Compose, then tear it down.
#
#   scripts/compose-check.sh [--repo PATH_OR_URL] [--ref REF] [--file compose.yaml]
#                            [--health URL] [--timeout SECONDS] [--keep]
#
# Steps: clone into a temp dir (only committed files, like a new contributor), copy
# .env.example to .env if present, `docker compose up -d --build --wait`, curl the health
# URL until it answers 2xx, print service states, then `docker compose down -v` and delete
# the clone. Defaults come from ~/.config/agent-harness/<project>.json (commands.compose_file,
# commands.health_url) when present. Exit 0 when healthy, 1 on failure, 2 on usage errors.

set -euo pipefail

repo=""; ref=""; file=""; health=""; timeout=300; keep=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) shift; repo="${1:?}" ;;
    --ref) shift; ref="${1:?}" ;;
    --file) shift; file="${1:?}" ;;
    --health) shift; health="${1:?}" ;;
    --timeout) shift; timeout="${1:?}" ;;
    --keep) keep=1 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "compose-check: unknown argument $1" >&2; exit 2 ;;
  esac
  shift
done

command -v docker >/dev/null || { echo "compose-check: docker is not installed" >&2; exit 2; }
docker compose version >/dev/null 2>&1 || { echo "compose-check: docker compose v2 is required" >&2; exit 2; }
docker info >/dev/null 2>&1 || { echo "compose-check: the Docker daemon is not running" >&2; exit 2; }

if [ -z "$repo" ]; then
  repo="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "compose-check: pass --repo or run inside a git repo" >&2; exit 2; }
fi
[ -z "$ref" ] && [ -d "$repo/.git" ] && ref="$(git -C "$repo" rev-parse HEAD)"

# Settings defaults
common="$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
name="$(basename "${common%/.git}")"
settings="${AGENT_HARNESS_CONFIG_DIR:-$HOME/.config/agent-harness}/$name.json"
if [ -f "$settings" ] && command -v python3 >/dev/null; then
  read_setting() { python3 -I -c 'import json,sys; c=json.load(open(sys.argv[1])).get("commands",{}); print(c.get(sys.argv[2]) or "")' "$settings" "$1" 2>/dev/null || true; }
  [ -z "$file" ] && file="$(read_setting compose_file)"
  [ -z "$health" ] && health="$(read_setting health_url)"
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/compose-check.XXXXXX")"
project="cc$(date +%s)"
cleanup() {
  local code=$?
  if [ -d "$work/src" ] && [ "$keep" = 0 ]; then
    (cd "$work/src" && docker compose -p "$project" ${file:+-f "$file"} down -v --remove-orphans >/dev/null 2>&1) || true
    rm -rf "$work"
  elif [ "$keep" = 1 ]; then
    echo "compose-check: --keep set; stack $project and clone $work left running"
  fi
  exit "$code"
}
trap cleanup EXIT INT TERM

echo "compose-check: cloning into a fresh temp dir"
git clone --quiet --no-local "$repo" "$work/src"
cd "$work/src"
[ -n "$ref" ] && git checkout --quiet "$ref"
echo "compose-check: at $(git rev-parse --short HEAD)"

if [ -z "$file" ]; then
  for f in compose.yaml compose.yml docker-compose.yaml docker-compose.yml; do [ -f "$f" ] && file="$f" && break; done
fi
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "compose-check: no compose file in the clone (is it committed?)"
  exit 1
fi

if [ -f .env.example ] && [ ! -f .env ]; then
  cp .env.example .env
  echo "compose-check: copied .env.example to .env (placeholders only)"
fi

echo "compose-check: docker compose -f $file config"
docker compose -p "$project" -f "$file" config --quiet

echo "compose-check: up --build --wait (timeout ${timeout}s)"
if ! docker compose -p "$project" -f "$file" up -d --build --wait --wait-timeout "$timeout"; then
  echo "compose-check: services did not become healthy. Last logs:"
  docker compose -p "$project" -f "$file" ps -a
  docker compose -p "$project" -f "$file" logs --tail 60 || true
  exit 1
fi
docker compose -p "$project" -f "$file" ps

if [ -n "$health" ]; then
  echo "compose-check: waiting for $health"
  deadline=$(( $(date +%s) + timeout ))
  until code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$health" || true)"; [ "${code:0:1}" = 2 ]; do
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "compose-check: $health did not return 2xx (last: ${code:-none})"
      docker compose -p "$project" -f "$file" logs --tail 60 || true
      exit 1
    fi
    sleep 2
  done
  echo "compose-check: $health returned $code"
else
  echo "compose-check: no health URL given (--health or commands.health_url); relied on healthchecks only"
fi

echo "compose-check: healthy from a fresh clone"
