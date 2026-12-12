#!/usr/bin/env bash
# shellcheck disable=SC2012  # ls output here is only printed for a human, never parsed
# Read-only disk survey for the disk-cleanup skill. Prints sizes and states; deletes nothing.
# Works on macOS and Linux (including WSL). Usage: bash survey.sh [code_root]
# code_root defaults to ~/code.
set -u
CODE_ROOT="${1:-$HOME/code}"
OS="$(uname -s)"
IS_WSL=0
grep -qi microsoft /proc/version 2>/dev/null && IS_WSL=1

size() { du -sh "$1" 2>/dev/null | cut -f1 | tr -d " "; }
section() { printf '\n## %s\n' "$1"; }
show() { [ -e "$1" ] && printf '%s\t%s\n' "$(size "$1")" "$1"; return 0; }
cwd_of() {
  if [ "$OS" = Linux ]; then readlink "/proc/$1/cwd" 2>/dev/null
  else lsof -a -d cwd -p "$1" -Fn 2>/dev/null | sed -n 's/^n//p' | head -1; fi
}

section "System"
printf 'os=%s wsl=%s code_root=%s\n' "$OS" "$IS_WSL" "$CODE_ROOT"

section "Free space"
if [ "$OS" = Darwin ]; then
  echo "(data volume; df -h / shows only the sealed system volume on macOS)"
  df -h /System/Volumes/Data | tail -1
  diskutil info / 2>/dev/null | grep -E 'Container (Total|Free) Space' | sed 's/^ *//'
  tmutil listlocalsnapshots / 2>/dev/null | sed 's/^/snapshot: /' | head -5
else
  df -h "$HOME" / 2>/dev/null | sort -u
  [ "$IS_WSL" = 1 ] && df -h /mnt/c 2>/dev/null | tail -1 | sed 's/^/windows C: /'
fi

section "Agent sessions and builds, with working folders"
ps -axo pid=,comm= 2>/dev/null | while read -r pid comm; do
  name=${comm##*/}
  case "$name" in
    claude|codex|Codex|opencode|cargo|rustc|clippy-driver|xcodebuild|swift-build|swift-test|just|gradle|java|go|npm|pnpm|node|python|python3|docker|dockerd)
      printf '%s\t%s\tcwd=%s\n' "$pid" "$name" "$(cwd_of "$pid")" ;;
  esac
done | sort -k2 | head -40
for pid in $(pgrep -x claude 2>/dev/null); do
  if [ "$OS" = Linux ]; then readlink "/proc/$pid/exe" 2>/dev/null
  else lsof -a -d txt -p "$pid" -Fn 2>/dev/null | sed -n 's/^n//p'; fi | grep 'claude/versions' |
    sed "s/^/claude version in use (pid $pid): /"
done

section "Largest folders in the home directory (2 levels)"
du -xh -d 2 "$HOME" 2>/dev/null | sort -h | tail -30

section "Git worktrees under $CODE_ROOT"
find "$CODE_ROOT" -maxdepth 6 -name .git -not -path '*/node_modules/*' 2>/dev/null |
while read -r gitpath; do
  repo=$(dirname "$gitpath")
  [ -d "$gitpath" ] || continue   # main checkouts only; worktrees are listed through them
  git -C "$repo" worktree list --porcelain 2>/dev/null | awk '/^worktree /{print substr($0,10)}' |
  while read -r wt; do
    [ "$wt" = "$repo" ] && continue
    branch=$(git -C "$wt" rev-parse --abbrev-ref HEAD 2>/dev/null)
    dirty=$(git -C "$wt" status --porcelain 2>/dev/null | wc -l | tr -d ' ')
    ahead=$(git -C "$wt" log --oneline '@{u}..' 2>/dev/null | wc -l | tr -d ' ')
    build=
    for b in target .build node_modules build dist .next .venv; do
      if [ -L "$wt/$b" ]; then build="${build:+$build }link($b -> $(readlink "$wt/$b"))"
      elif [ -d "$wt/$b" ]; then build="${build:+$build }$(size "$wt/$b")($b)"; fi
    done
    printf '%s\n  branch=%s uncommitted=%s unpushed=%s total=%s build=%s\n' \
      "$wt" "$branch" "$dirty" "$ahead" "$(size "$wt")" "${build:-none}"
  done
done

section "Build and dependency folders in $CODE_ROOT; symlinks skipped"
find "$CODE_ROOT" -maxdepth 7 \( -name target -o -name .build -o -name node_modules -o -name .next \
  -o -name dist -o -name .venv -o -name __pycache__ -o -name .gradle -o -name .turbo \) -type d \
  -prune 2>/dev/null | while read -r d; do printf '%s\t%s\n' "$(size "$d")" "$d"; done | sort -h | tail -40

section "Cargo targets over 5 GB, by subfolder (1 GB and up)"
find "$CODE_ROOT" -maxdepth 7 -name target -type d -prune 2>/dev/null | while read -r d; do
  kb=$(du -sk "$d" 2>/dev/null | cut -f1)
  [ "${kb:-0}" -ge 5242880 ] || continue
  echo "$d"
  du -k -d 2 "$d" 2>/dev/null | awk -v root="$d" '$1 >= 1048576 && $2 != root {printf "  %5.1f GB  %s\n", $1/1048576, substr($2, length(root)+2)}' | sort -rn
done

section "Language and package caches"
for p in "$HOME/.cache" "$HOME/.npm" "$HOME/.pnpm-store" "$HOME/.local/share/pnpm" "$HOME/.yarn/cache" \
         "$HOME/.bun/install/cache" "$HOME/.cache/pip" "$HOME/.cache/pypoetry" "$HOME/.cache/uv" \
         "$HOME/.pyenv/versions" "$HOME/.cargo/registry" "$HOME/.cargo/git" "$HOME/.rustup/toolchains" \
         "$HOME/go/pkg/mod" "$HOME/.cache/go-build" "$HOME/.gradle/caches" "$HOME/.m2/repository" \
         "$HOME/.cache/huggingface" "$HOME/.cache/ms-playwright" "$HOME/.cache/puppeteer" \
         "$HOME/.local/share/claude/versions" "$HOME/.cache/codex-runtimes"; do
  show "$p"
done
[ -d "$HOME/.cache" ] && du -sh "$HOME/.cache"/* 2>/dev/null | sort -h | tail -12 | sed 's/^/  ~\/.cache: /'
ls "$HOME/.rustup/toolchains" 2>/dev/null | sed 's/^/  toolchain: /'
ls "$HOME/.pyenv/versions" 2>/dev/null | sed 's/^/  pyenv version: /'
ls "$HOME/.local/share/claude/versions" 2>/dev/null | sed 's/^/  claude version: /'

section "Docker"
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  docker system df 2>/dev/null
  docker ps --format '  running: {{.Names}} ({{.Image}})' 2>/dev/null | head -20
else
  echo "docker not running or not installed"
fi
for p in "$HOME/.docker" "$HOME/.colima" "$HOME/.lima" "$HOME/.orbstack" "$HOME/.local/share/containers"; do show "$p"; done
command -v colima >/dev/null 2>&1 && colima list 2>/dev/null | sed 's/^/  colima: /'

if [ "$OS" = Darwin ]; then
  section "macOS: Homebrew"
  command -v brew >/dev/null 2>&1 && show "$(brew --cache 2>/dev/null)"
  show "$HOME/Library/Caches/Homebrew"

  section "macOS: Xcode, simulators and Swift"
  for p in "$HOME/Library/Developer/Xcode/DerivedData" "$HOME/Library/Developer/Xcode/Archives" \
           "$HOME/Library/Developer/Xcode/iOS DeviceSupport" "$HOME/Library/Developer/CoreSimulator" \
           "$HOME/Library/Caches/org.swift.swiftpm"; do show "$p"; done
  ls -1t "$HOME/Library/Developer/Xcode/DerivedData" 2>/dev/null | head -20 | sed 's/^/  derived: /'

  section "macOS: Android"
  for p in "$HOME/Library/Android/sdk" "$HOME/.android/avd" "$HOME/.android/cache"; do show "$p"; done
  ls "$HOME/Library/Android/sdk/system-images" 2>/dev/null | sed 's/^/  system image: /'

  section "macOS: largest caches and app support folders"
  du -sh "$HOME/Library/Caches"/* 2>/dev/null | sort -h | tail -12
  du -sh "$HOME/Library/Application Support"/* 2>/dev/null | sort -h | tail -15

  section "macOS: temporary task outputs in /private/tmp"
  du -sh /private/tmp/* 2>/dev/null | sort -h | tail -10

  section "macOS: app copies and installers"
  ls -la "$HOME/Applications" 2>/dev/null | tail -n +2
  find "$HOME/Downloads" -maxdepth 1 \( -name '*.dmg' -o -name '*.zip' -o -name '*.pkg' \) -print0 2>/dev/null |
    xargs -0 du -sh 2>/dev/null | sort -h
else
  section "Linux: system package caches (read-only look)"
  show /var/cache/apt/archives
  command -v apt-get >/dev/null 2>&1 && echo "  apt: 'sudo apt-get clean' and 'sudo apt-get autoremove' need the user's approval and sudo"
  if command -v snap >/dev/null 2>&1; then
    show /var/lib/snapd/snaps
    snap list --all 2>/dev/null | awk '/disabled/{print "  disabled snap revision: "$1" rev "$3}'
  fi
  if command -v flatpak >/dev/null 2>&1; then
    show "$HOME/.local/share/flatpak"; show /var/lib/flatpak
    flatpak list --app --columns=application,size 2>/dev/null | head -20 | sed 's/^/  flatpak: /'
  fi
  command -v journalctl >/dev/null 2>&1 && journalctl --disk-usage 2>/dev/null | sed 's/^/  /'
  show "$HOME/.local/share/Trash"

  section "Linux: Homebrew on Linux"
  command -v brew >/dev/null 2>&1 && show "$(brew --cache 2>/dev/null)"

  section "Linux: temporary files"
  du -sh /tmp/* 2>/dev/null | sort -h | tail -10

  section "Linux: installers in Downloads"
  find "$HOME/Downloads" -maxdepth 1 \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' -o -name '*.tar.gz' -o -name '*.zip' -o -name '*.iso' \) -print0 2>/dev/null |
    xargs -0 du -sh 2>/dev/null | sort -h

  if [ "$IS_WSL" = 1 ]; then
    section "WSL: Windows side (best effort, read-only)"
    win_user="$(cmd.exe /c 'echo %USERNAME%' 2>/dev/null | tr -d '\r')"
    if [ -n "$win_user" ]; then
      for p in "/mnt/c/Users/$win_user/AppData/Local/Temp" "/mnt/c/Users/$win_user/AppData/Local/Docker" \
               "/mnt/c/Users/$win_user/AppData/Local/npm-cache" "/mnt/c/Users/$win_user/AppData/Local/pip/Cache" \
               "/mnt/c/Users/$win_user/AppData/Local/Packages"; do show "$p"; done
    fi
    echo "  The WSL disk itself (ext4.vhdx) does not shrink when files are deleted; see the skill's Windows section."
  fi
fi
