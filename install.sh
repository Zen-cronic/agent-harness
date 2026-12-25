#!/usr/bin/env bash
# Link the skills and agents in this repo into each coding-agent tool.
#
#   ./install.sh global [--dry-run]
#       Link every skill named in profiles/global.txt into ~/.agents/skills (Codex,
#       OpenCode) and ~/.claude/skills (Claude Code, OpenCode), and the rendered agents it
#       names ("agent:<name>", every agent when it names none) into ~/.claude/agents,
#       ~/.codex/agents and ~/.config/opencode/agents. Removes duplicate skill copies from
#       ~/.codex/skills, which Codex also scans.
#   ./install.sh project <repo-path> [profile] [--dry-run]
#       Link the skills named in profiles/<profile>.txt (default: global) into
#       <repo-path>/.agents/skills and <repo-path>/.claude/skills, the profile's agents into
#       <repo-path>/.claude/agents, <repo-path>/.codex/agents and <repo-path>/.opencode/agents, and the workflows and
#       scripts it names ("workflow:<name>", "script:<file>") into <repo-path>/harness/.
#       Hides every link from git with .git/info/exclude. Skips a skill or agent already
#       installed globally from here.
#   ./install.sh vendor <repo-path> [profile] [--codex] [--force] [--dry-run] [--commit <sha>]
#       Copy (not link) the harness into <repo-path> so it is committed with the code and a
#       clone shows it: the skills in profiles/<profile>.txt (default: timed) into
#       .claude/skills, the profile's agents into .claude/agents, AGENTS.md and CLAUDE.md, the
#       hooks, compose-check.sh, recovery-timing.mjs, check-clean.sh, review.sh, land.sh, new-worktree.sh, check-doc-links.mjs and the profile's workflows into harness/, a
#       .claude/settings.json that registers the hooks by $CLAUDE_PROJECT_DIR paths, a
#       repo-local .agent-harness.json, and harness/HARNESS_VERSION (the commit, from git, else
#       --commit <sha>, AGENT_HARNESS_COMMIT, or the VERSION file of a git archive). --codex also copies
#       the skills into .agents/skills and the agents into .codex/agents. Writes nothing
#       when any target already exists, unless --force. Never writes outside <repo-path>
#       and never copies app files (Dockerfiles, compose files, app code).
#   ./install.sh unproject <repo-path> [--dry-run]
#       Remove this repo's links from <repo-path> (links only; nothing else is touched).
#   ./install.sh status
#       Show where each skill and agent is linked.
#   ./install.sh list [profile]
#       Print the skills and agents a profile links (default: global), one "skill <name>" or
#       "agent <file>" per line. Another installer uses it to check for duplicate names.
#
# global and project: existing real files or folders are moved to
# ~/.agents/skills-backup/<time>/ before linking. Symlinks are replaced. Nothing is
# deleted outright. Hooks are not installed: see the README for how to register the
# hooks in hooks/. vendor registers them in the repo's .claude/settings.json.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
SKILLS="$REPO/skills"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP="$HOME/.agents/skills-backup/$STAMP"
DRY=0
FORCE=0
CODEX=0

say() { printf '%s\n' "$*"; }
run() { if [ "$DRY" = 1 ]; then say "  would: $*"; else "$@"; fi; }
tilde() { case "$1" in "$HOME"*) printf '~%s' "${1#"$HOME"}" ;; *) printf '%s' "$1" ;; esac; }
# did <done> <would>: the word for an action, so a dry run never reports a change it did not make.
did() { if [ "$DRY" = 1 ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }

# Print the skill names in a profile file: one per line, # comments, "*" means all.
names_in() {
  local file="$1"
  [ -f "$file" ] || { say "error: no profile file $(tilde "$file"). Create it with one skill name per line." >&2; exit 1; }
  local line d
  # shellcheck disable=SC2094  # the profile is only read here
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%%#*}"; line="$(printf '%s' "$line" | tr -d '[:space:]')"
    [ -z "$line" ] && continue
    case "$line" in workflow:*|agent:*|script:*) continue ;; esac
    if [ "$line" = "*" ]; then
      for d in "$SKILLS"/*/; do basename "$d"; done
    else
      [ -f "$SKILLS/$line/SKILL.md" ] || { say "error: profile names \"$line\", but skills/$line/SKILL.md does not exist." >&2; exit 1; }
      say "$line"
    fi
  done < "$file" | sort -u
}

# Rendered agents: "<source path>|<link name>|<tool>" per line. With a profile file, only the
# agents it names ("agent:<name>"), or every agent when it names none.
agent_files() {
  local plist="${1:-}" f n names=""
  if [ -n "$plist" ]; then names="$(tagged_in "$plist" agent "$REPO/agents" .md)"; fi
  for f in "$REPO"/.claude/agents/*.md; do
    [ -f "$f" ] || continue
    n="$(basename "$f" .md)"
    [ -z "$plist" ] || grep -qxF "$n" <<< "$names" || continue
    say "$f|$(basename "$f")|claude"
  done
  for f in "$REPO"/.codex/agents/*.toml; do
    [ -f "$f" ] || continue
    n="$(basename "$f" .toml)"
    [ -z "$plist" ] || grep -qxF "$n" <<< "$names" || continue
    say "$f|$(basename "$f")|codex"
  done
  for f in "$REPO"/.opencode/agents/*.md; do
    [ -f "$f" ] || continue
    n="$(basename "$f" .md)"
    [ -z "$plist" ] || grep -qxF "$n" <<< "$names" || continue
    say "$f|$(basename "$f")|opencode"
  done
  return 0
}

# Where a tool reads global agents: ~/.claude/agents, ~/.codex/agents, ~/.config/opencode/agents.
agent_dir() { if [ "$1" = opencode ]; then say "$HOME/.config/opencode/agents"; else say "$HOME/.$1/agents"; fi; }

# Print only the "<tag>:<name>" entries a profile names (none when it names none).
named_in() {
  local file="$1" tag="$2" dir="$3" ext="${4:-}" line
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%%#*}"; line="$(printf '%s' "$line" | tr -d '[:space:]')"
    case "$line" in
      "$tag":*)
        line="${line#"$tag":}"
        [ -f "$dir/$line$ext" ] || { say "error: profile names $tag \"$line\", but ${dir#"$REPO"/}/$line$ext does not exist." >&2; exit 1; }
        say "$line" ;;
    esac
  done < "$file"
  return 0
}

backup() {
  local path="$1" tag="$2"
  run mkdir -p "$BACKUP/$tag"
  run mv "$path" "$BACKUP/$tag/"
  say "  $(did "backed up" "would back up") $(tilde "$path") -> $(tilde "$BACKUP/$tag")/"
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
    say "  $(did "relink " "would relink") $(tilde "$dest") (was -> $(tilde "$old"))"
  elif [ -e "$dest" ]; then
    backup "$dest" "$tag"
  fi
  run ln -s "$src" "$dest"
  say "  $(did "linked " "would link") $(tilde "$dest")"
}

drop_codex_dup() {
  local dest="$HOME/.codex/skills/$1"
  if [ -L "$dest" ]; then
    run rm "$dest"; say "  $(did "removed" "would remove") duplicate link $(tilde "$dest")"
  elif [ -e "$dest" ]; then
    backup "$dest" codex-skills
  fi
}

is_global() { [ "$(readlink "$HOME/.agents/skills/$1" 2>/dev/null)" = "$SKILLS/$1" ]; }
is_global_agent() { [ "$(readlink "$(agent_dir "$2")/$(basename "$1")" 2>/dev/null)" = "$1" ]; }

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
    link_one "$src" "$(agent_dir "$tool")" "$name" "$tool-agents"
  done < <(agent_files "$REPO/profiles/global.txt")
  if [ "$DRY" = 1 ]; then
    say "Dry run: nothing was changed. Run ./install.sh global to make these links."
  else
    say "Done. Skills and agents are linked. The hooks are not: register them by hand (README, \"Hooks\"),"
    say "or copy the harness into one repo with its hooks registered: ./install.sh vendor <repo-path>."
  fi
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
    say "  $(did "git-excluded" "would git-exclude") /$rel"
  fi
}

cmd_project() {
  local root="${1:?usage: install.sh project <repo-path> [profile]}" profile="${2:-global}"
  root="$(cd "$root" && pwd -P)"
  git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || { say "error: $(tilde "$root") is not a git repository." >&2; exit 1; }
  local excl; excl="$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)/info/exclude"
  local plist="$REPO/profiles/$profile.txt"
  [ -f "$plist" ] || { say "error: no profile file $(tilde "$plist"). Create it with one skill name per line." >&2; exit 1; }
  say "Installing profile \"$profile\" into $(tilde "$root")$([ "$DRY" = 1 ] && printf ' (dry run)')"
  local n d src name tool
  for n in $(names_in "$plist"); do
    if is_global "$n"; then say "skill $n: skipped, already installed globally"; continue; fi
    say "skill $n"
    while IFS= read -r d; do
      link_one "$SKILLS/$n" "$d" "$n" "project-$(basename "$root")"
      exclude_line "$excl" "${d#"$root"/}/$n"
    done < <(project_dirs "$root")
  done
  while IFS='|' read -r src name tool; do
    [ -n "$src" ] || continue
    if is_global_agent "$src" "$tool"; then say "agent $name: skipped, already installed globally"; continue; fi
    say "agent $name"
    link_one "$src" "$root/.$tool/agents" "$name" "project-$(basename "$root")"
    exclude_line "$excl" ".$tool/agents/$name"
  done < <(agent_files "$plist")
  for n in $(named_in "$plist" workflow "$REPO/workflows" .md); do
    say "workflow $n"
    link_one "$REPO/workflows/$n.md" "$root/harness/workflows" "$n.md" "project-$(basename "$root")"
    exclude_line "$excl" "harness/workflows/$n.md"
  done
  for n in $(named_in "$plist" script "$REPO/scripts"); do
    say "script $n"
    link_one "$REPO/scripts/$n" "$root/harness/scripts" "$n" "project-$(basename "$root")"
    exclude_line "$excl" "harness/scripts/$n"
  done
}

cmd_unproject() {
  local root="${1:?usage: install.sh unproject <repo-path>}"
  root="$(cd "$root" && pwd -P)"
  local d l
  for d in "$root/.agents/skills" "$root/.claude/skills" "$root/.claude/agents" "$root/.codex/agents" "$root/.opencode/agents" "$root/harness/workflows" "$root/harness/scripts"; do
    [ -d "$d" ] || continue
    # A folder that is a link, or sits under one, can lead out of the repo, for example to a
    # tool's global folder. Only clear folders that really are inside the repo.
    case "$(cd "$d" && pwd -P)/" in "$root"/*) ;; *) continue ;; esac
    for l in "$d"/*; do
      [ -L "$l" ] || continue
      case "$(readlink "$l")" in "$REPO"/*) run rm "$l"; say "  $(did "removed" "would remove") $(tilde "$l")";; esac
    done
  done
  say "The lines in .git/info/exclude stay; they are harmless."
}

# Print the "<tag>:<name>" entries of a profile (tag workflow or agent); every one in <dir> when it names none.
tagged_in() {
  local file="$1" tag="$2" dir="$3" ext="$4" line found=0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%%#*}"; line="$(printf '%s' "$line" | tr -d '[:space:]')"
    case "$line" in
      "$tag":*)
        line="${line#"$tag":}"
        [ -f "$dir/$line$ext" ] || { say "error: profile names $tag \"$line\", but ${dir#"$REPO"/}/$line$ext does not exist." >&2; exit 1; }
        say "$line"; found=1 ;;
    esac
  done < "$file"
  if [ "$found" = 0 ]; then local f; for f in "$dir"/*"$ext"; do [ -f "$f" ] && basename "$f" "$ext"; done; fi
  return 0
}

# Copy one file or folder with links resolved, then drop the Codex sidecars and caches.
copy_in() {
  local src="$1" dest="$2"
  if [ "$DRY" = 1 ]; then say "  would copy $(tilde "$dest")"; return; fi
  mkdir -p "$(dirname "$dest")"
  rm -rf "$dest"
  cp -RL "$src" "$dest"
  if [ -d "$dest" ]; then
    find "$dest" \( -name __pycache__ -o -name '*.pyc' -o -name .DS_Store \) -prune -exec rm -rf {} +
    find "$dest" -path '*/agents/openai.yaml' -exec rm -f {} +
    find "$dest" -type d -empty -name agents -exec rmdir {} + 2>/dev/null || true
  fi
  say "  copied  $(tilde "$dest")"
}

cmd_vendor() {
  local root="${1:?usage: install.sh vendor <repo-path> [profile] [--codex] [--force] [--dry-run]}" profile="${2:-timed}"
  [ -d "$root" ] || { say "error: $root is not a folder." >&2; exit 1; }
  root="$(cd "$root" && pwd -P)"
  git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || { say "error: $(tilde "$root") is not a git repository. Run git init there first." >&2; exit 1; }
  local home; home="$(cd "$HOME" && pwd -P)"
  case "$root/" in
    "$home/"|"$home/.claude/"*|"$home/.agents/"*|"$home/.codex/"*|"$home/.config/"*)
      say "error: $(tilde "$root") is the home folder or a tool's global folder. vendor writes only into a project repo." >&2; exit 1 ;;
    "$REPO/"*) say "error: $(tilde "$root") is inside the harness itself." >&2; exit 1 ;;
  esac
  local plist="$REPO/profiles/$profile.txt"
  local skills workflows agents
  skills="$(names_in "$plist")"
  workflows="$(tagged_in "$plist" workflow "$REPO/workflows" .md)"
  agents="$(tagged_in "$plist" agent "$REPO/agents" .md)"
  local settings_src="$REPO/templates/agent-harness.$profile.json"
  [ -f "$settings_src" ] || settings_src="$REPO/templates/agent-harness.default.json"

  # Every (source|target) pair, decided before anything is written
  local plan=() n f
  for n in $skills; do
    plan+=("$SKILLS/$n|.claude/skills/$n")
    [ "$CODEX" = 1 ] && plan+=("$SKILLS/$n|.agents/skills/$n")
  done
  for n in $agents; do
    plan+=("$REPO/.claude/agents/$n.md|.claude/agents/$n.md")
    [ "$CODEX" = 1 ] && plan+=("$REPO/.codex/agents/$n.toml|.codex/agents/$n.toml")
  done
  plan+=("$REPO/AGENTS.md|AGENTS.md" "$REPO/CLAUDE.md|CLAUDE.md")
  for f in "$REPO"/hooks/*.mjs; do plan+=("$f|harness/hooks/$(basename "$f")"); done
  plan+=("$REPO/scripts/compose-check.sh|harness/scripts/compose-check.sh" "$REPO/scripts/recovery-timing.mjs|harness/scripts/recovery-timing.mjs" "$REPO/scripts/check-clean.sh|harness/scripts/check-clean.sh")
  plan+=("$REPO/scripts/review.sh|harness/scripts/review.sh" "$REPO/scripts/land.sh|harness/scripts/land.sh" "$REPO/scripts/new-worktree.sh|harness/scripts/new-worktree.sh" "$REPO/scripts/check-doc-links.mjs|harness/scripts/check-doc-links.mjs")
  for n in $workflows; do
    plan+=("$REPO/workflows/$n.md|harness/workflows/$n.md")
    if [ "$n" = spec-conformance-loop ]; then
      if ! grep -qxF spec-to-tests <<< "$skills"; then
        say "error: workflow spec-conformance-loop requires spec-to-tests. Add the skill to profile \"$profile\"." >&2
        exit 1
      fi
      plan+=("$REPO/templates/conformance-agent-brief.md|harness/templates/conformance-agent-brief.md")
    fi
  done
  plan+=("$REPO/templates/harness-README.md|harness/README.md")
  plan+=("$REPO/templates/claude-settings.project.json|.claude/settings.json" "$settings_src|.agent-harness.json")

  local p src rel clash=()
  for p in "${plan[@]}" "|harness/HARNESS_VERSION"; do
    rel="${p#*|}"
    if [ -e "$root/$rel" ] || [ -L "$root/$rel" ]; then clash+=("$rel"); fi
  done
  if [ "${#clash[@]}" -gt 0 ] && [ "$FORCE" = 0 ]; then
    say "error: these already exist in $(tilde "$root"), so nothing was written:" >&2
    for rel in "${clash[@]}"; do say "  $rel" >&2; done
    say "Run again with --force to replace them (links from \"install.sh project\" are replaced too)." >&2
    exit 1
  fi

  say "Vendoring profile \"$profile\" into $(tilde "$root")$([ "$DRY" = 1 ] && printf ' (dry run)')"
  for p in "${plan[@]}"; do
    src="${p%%|*}"; rel="${p#*|}"
    copy_in "$src" "$root/$rel"
  done
  local commit dirty="" stamp=""
  [ -f "$REPO/VERSION" ] && stamp="$(tr -d '[:space:]' < "$REPO/VERSION")"
  case "$stamp" in *Format*) stamp="" ;; esac # a checkout, not an archive: git knows the commit
  commit="${COMMIT:-${AGENT_HARNESS_COMMIT:-}}"
  [ -n "$commit" ] || commit="$(git -C "$REPO" rev-parse HEAD 2>/dev/null)" || commit=""
  [ -n "$commit" ] || commit="${stamp:-unknown}"
  if git -C "$REPO" rev-parse --git-dir >/dev/null 2>&1 && [ -n "$(git -C "$REPO" status --porcelain 2>/dev/null)" ]; then
    dirty=" (with uncommitted changes)"
  fi
  if [ "$DRY" = 1 ]; then
    say "  would write $(tilde "$root/harness/HARNESS_VERSION")"
  else
    printf 'agent-harness %s%s\nprofile %s\ncopied %s\n' "$commit" "$dirty" "$profile" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$root/harness/HARNESS_VERSION"
    say "  wrote   $(tilde "$root/harness/HARNESS_VERSION")"
    local links ignored
    links="$( (cd "$root" && find .claude harness .agents .codex -type l 2>/dev/null) | head -5)" || true
    [ -z "$links" ] || say "warning: symlinks were copied, which a clone may not resolve: $links" >&2
    ignored="$(for p in "${plan[@]}"; do printf '%s\n' "${p#*|}"; done | git -C "$root" check-ignore --stdin 2>/dev/null)" || true
    [ -z "$ignored" ] || { say "warning: git ignores these, so they would not be committed:" >&2; say "$ignored" | sed 's/^/  /' >&2; }
  fi
  if [ "$DRY" = 1 ]; then
    say "Dry run: nothing was written. Run again without --dry-run to copy these files."
    return
  fi
  say "Done. Review, then commit: git -C $(tilde "$root") add -A && git -C $(tilde "$root") commit -m \"chore(harness): add the agent harness\""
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
    if [ "$(readlink "$(agent_dir "$tool")/$name" 2>/dev/null)" = "$src" ]; then where=" $(tilde "$(agent_dir "$tool")")"; else where=" (not global)"; fi
    printf 'agent %-18s%s\n' "$name" "$where"
  done < <(agent_files)
}

cmd_list() {
  local plist="$REPO/profiles/${1:-global}.txt" n src name tool
  [ -f "$plist" ] || { say "error: no profile file $(tilde "$plist")." >&2; exit 1; }
  for n in $(names_in "$plist"); do say "skill $n"; done
  while IFS='|' read -r src name tool; do
    [ -n "$src" ] && say "agent $name"
  done < <(agent_files "$plist")
  return 0
}

args=()
COMMIT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --force) FORCE=1 ;;
    --codex) CODEX=1 ;;
    --commit) shift; COMMIT="${1:?--commit needs a commit id}" ;;
    --commit=*) COMMIT="${1#--commit=}" ;;
    *) args+=("$1") ;;
  esac
  shift
done
set -- "${args[@]+"${args[@]}"}"

case "${1:-}" in
  global)    cmd_global ;;
  project)   shift; cmd_project "$@" ;;
  unproject) shift; cmd_unproject "$@" ;;
  vendor)    shift; cmd_vendor "$@" ;;
  status)    cmd_status ;;
  list)      shift; cmd_list "$@" ;;
  *) sed -n '2,40p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
