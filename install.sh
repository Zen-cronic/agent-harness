#!/usr/bin/env bash
# Link the skills and agents in this repo into each coding-agent tool.
#
#   ./install.sh global [--dry-run]
#       Link every skill named in profiles/global.txt into ~/.agents/skills (Codex,
#       OpenCode) and ~/.claude/skills (Claude Code, OpenCode), and every rendered agent
#       into ~/.claude/agents and ~/.codex/agents. Removes duplicate skill copies from
#       ~/.codex/skills, which Codex also scans.
#   ./install.sh project <repo-path> [profile] [--dry-run]
#       Link the skills named in profiles/<profile>.txt (default: global) into
#       <repo-path>/.agents/skills and <repo-path>/.claude/skills, and the agents into
#       <repo-path>/.claude/agents and <repo-path>/.codex/agents. Hides every link from
#       git with .git/info/exclude. Skips a skill already installed globally from here.
#   ./install.sh unproject <repo-path> [--dry-run]
#       Remove this repo's links from <repo-path> (links only; nothing else is touched).
#   ./install.sh status
#       Show where each skill and agent is linked.
#
# Existing real files or folders are moved to ~/.agents/skills-backup/<time>/ before
# linking. Symlinks are replaced. Nothing is deleted outright. Hooks are not installed:
# see the README for how to register hooks/ship-gate.mjs.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
SKILLS="$REPO/skills"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP="$HOME/.agents/skills-backup/$STAMP"
DRY=0

say() { printf '%s\n' "$*"; }
run() { if [ "$DRY" = 1 ]; then say "  would: $*"; else "$@"; fi; }
tilde() { case "$1" in "$HOME"*) printf '~%s' "${1#"$HOME"}" ;; *) printf '%s' "$1" ;; esac; }

# Print the skill names in a profile file: one per line, # comments, "*" means all.
names_in() {
  local file="$1"
  [ -f "$file" ] || { say "error: no profile file $(tilde "$file"). Create it with one skill name per line." >&2; exit 1; }
  local line d
  # shellcheck disable=SC2094  # the profile is only read here
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%%#*}"; line="$(printf '%s' "$line" | tr -d '[:space:]')"
    [ -z "$line" ] && continue
    if [ "$line" = "*" ]; then
      for d in "$SKILLS"/*/; do basename "$d"; done
    else
      [ -f "$SKILLS/$line/SKILL.md" ] || { say "error: profile names \"$line\", but skills/$line/SKILL.md does not exist." >&2; exit 1; }
      say "$line"
    fi
  done < "$file" | sort -u
}

# Rendered agents: "<source path>|<link name>|<tool>" per line.
agent_files() {
  local f
  for f in "$REPO"/.claude/agents/*.md; do [ -f "$f" ] && say "$f|$(basename "$f")|claude"; done
  for f in "$REPO"/.codex/agents/*.toml; do [ -f "$f" ] && say "$f|$(basename "$f")|codex"; done
  return 0
}

backup() {
  local path="$1" tag="$2"
  run mkdir -p "$BACKUP/$tag"
  run mv "$path" "$BACKUP/$tag/"
  say "  backed up $(tilde "$path") -> $(tilde "$BACKUP/$tag")/"
}

# Link <src> at <dir>/<name>.
link_one() {
  local src="$1" dir="$2" name="$3" tag="$4"
  local dest="$dir/$name"
  run mkdir -p "$dir"
  if [ -L "$dest" ]; then
    local old; old="$(readlink "$dest")"
    if [ "$old" = "$src" ]; then say "  ok      $(tilde "$dest")"; return; fi
    run rm "$dest"
    say "  relink  $(tilde "$dest") (was -> $(tilde "$old"))"
  elif [ -e "$dest" ]; then
    backup "$dest" "$tag"
  fi
  run ln -s "$src" "$dest"
  say "  linked  $(tilde "$dest")"
}

drop_codex_dup() {
  local dest="$HOME/.codex/skills/$1"
  if [ -L "$dest" ]; then
    run rm "$dest"; say "  removed duplicate link $(tilde "$dest")"
  elif [ -e "$dest" ]; then
    backup "$dest" codex-skills
  fi
}

is_global() { [ "$(readlink "$HOME/.agents/skills/$1" 2>/dev/null)" = "$SKILLS/$1" ]; }

cmd_global() {
  say "Installing global skills and agents from $(tilde "$REPO")$([ "$DRY" = 1 ] && printf ' (dry run)')"
  local n src name tool
  for n in $(names_in "$REPO/profiles/global.txt"); do
    say "skill $n"
    link_one "$SKILLS/$n" "$HOME/.agents/skills" "$n" agents-skills
    link_one "$SKILLS/$n" "$HOME/.claude/skills" "$n" claude-skills
    drop_codex_dup "$n"
  done
  while IFS='|' read -r src name tool; do
    [ -n "$src" ] || continue
    say "agent $name"
    link_one "$src" "$HOME/.$tool/agents" "$name" "$tool-agents"
  done < <(agent_files)
}

project_dirs() {
  # .agents/skills always; .claude/skills unless it already resolves to the same folder.
  local root="$1" a c
  say "$root/.agents/skills"
  if [ "$DRY" = 1 ] && [ ! -d "$root/.agents/skills" ]; then a=""; else
    a="$(cd "$root" && mkdir -p .agents/skills && cd .agents/skills && pwd -P)"
  fi
  if [ -e "$root/.claude/skills" ]; then
    c="$(cd "$root/.claude/skills" && pwd -P)"
    [ "$a" = "$c" ] || say "$root/.claude/skills"
  else
    say "$root/.claude/skills"
  fi
}

exclude_line() {
  local excl="$1" rel="$2"
  if ! grep -qxF "/$rel" "$excl" 2>/dev/null; then
    if [ "$DRY" = 1 ]; then say "  would: add /$rel to .git/info/exclude"; else printf '/%s\n' "$rel" >> "$excl"; fi
    say "  git-excluded /$rel"
  fi
}

cmd_project() {
  local root="${1:?usage: install.sh project <repo-path> [profile]}" profile="${2:-global}"
  root="$(cd "$root" && pwd -P)"
  git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || { say "error: $(tilde "$root") is not a git repository." >&2; exit 1; }
  local excl; excl="$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)/info/exclude"
  say "Installing profile \"$profile\" into $(tilde "$root")$([ "$DRY" = 1 ] && printf ' (dry run)')"
  local n d src name tool
  for n in $(names_in "$REPO/profiles/$profile.txt"); do
    if is_global "$n"; then say "skill $n: skipped, already installed globally"; continue; fi
    say "skill $n"
    while IFS= read -r d; do
      link_one "$SKILLS/$n" "$d" "$n" "project-$(basename "$root")"
      exclude_line "$excl" "${d#"$root"/}/$n"
    done < <(project_dirs "$root")
  done
  while IFS='|' read -r src name tool; do
    [ -n "$src" ] || continue
    say "agent $name"
    link_one "$src" "$root/.$tool/agents" "$name" "project-$(basename "$root")"
    exclude_line "$excl" ".$tool/agents/$name"
  done < <(agent_files)
}

cmd_unproject() {
  local root="${1:?usage: install.sh unproject <repo-path>}"
  root="$(cd "$root" && pwd -P)"
  local d l
  for d in "$root/.agents/skills" "$root/.claude/skills" "$root/.claude/agents" "$root/.codex/agents"; do
    [ -d "$d" ] || continue
    for l in "$d"/*; do
      [ -L "$l" ] || continue
      case "$(readlink "$l")" in "$REPO"/*) run rm "$l"; say "  removed $(tilde "$l")";; esac
    done
  done
  say "The lines in .git/info/exclude stay; they are harmless."
}

cmd_status() {
  local d n where t src name tool
  for d in "$SKILLS"/*/; do
    n="$(basename "$d")"; where=""
    for t in "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.codex/skills"; do
      [ "$(readlink "$t/$n" 2>/dev/null)" = "$SKILLS/$n" ] && where="$where $(tilde "$t")"
    done
    printf 'skill %-18s%s\n' "$n" "${where:- (not global)}"
  done
  while IFS='|' read -r src name tool; do
    [ -n "$src" ] || continue
    if [ "$(readlink "$HOME/.$tool/agents/$name" 2>/dev/null)" = "$src" ]; then where=" ~/.$tool/agents"; else where=" (not global)"; fi
    printf 'agent %-18s%s\n' "$name" "$where"
  done < <(agent_files)
}

args=()
for a in "$@"; do if [ "$a" = "--dry-run" ]; then DRY=1; else args+=("$a"); fi; done
set -- "${args[@]+"${args[@]}"}"

case "${1:-}" in
  global)    cmd_global ;;
  project)   shift; cmd_project "$@" ;;
  unproject) shift; cmd_unproject "$@" ;;
  status)    cmd_status ;;
  *) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
