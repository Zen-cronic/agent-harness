# Linux (Ubuntu) survey and cleanup map

Read this when the machine runs Linux. The two steps, the rules and the SAFE, ASK and KEEP
groups in `SKILL.md` stay the same. What changes is where things live and which commands
measure and remove them. Written from a cleanup on Ubuntu 24.04 on 2026-12-02.

`scripts/survey.sh` runs on Linux too (free space, sessions, worktrees, caches, Docker, apt,
snap, flatpak, journald and the Trash). The commands below fill in what it does not cover and
explain what its numbers mean.

## Measure

- Free space: `df -h /` (and `df -h "$HOME"` when home is a separate mount). There is no
  sealed system volume, so `/` is the right number.
- Biggest folders: `du -xh -d 2 "$HOME" 2>/dev/null | sort -h | tail -40`.
- Agent sessions and their folders: `ps -axo pid=,comm=` works as on macOS. For the working
  folder of every process, read `/proc`:

  ```sh
  for p in /proc/[0-9]*; do readlink "$p/cwd" 2>/dev/null; done | sort -u
  ```

  Any path you plan to clean that is, or contains, one of these folders is ASK.
- Docker Desktop: see `references/docker.md`. Its disk image is one large sparse file.

## Mac to Linux equivalents

| macOS | Linux |
| --- | --- |
| `df -h /System/Volumes/Data` | `df -h /` |
| `~/Library/Caches` | `~/.cache` |
| `~/Library/Application Support` | `~/.config`, `~/.local/share` |
| `/private/tmp` | `/tmp` |
| `stat -f %Sm <path>` | `stat -c %y <path>` |
| `lsof -a -d cwd -p <pid>` | `readlink /proc/<pid>/cwd` |
| `brew cleanup` | `sudo apt clean` (user runs it) |
| Trash (`~/.Trash`) | `~/.local/share/Trash`, plus one per snap app |
| Docker.raw in `~/Library/Containers/com.docker.docker/Data/vms/0/data` | `~/.docker/desktop/vms/0/data/Docker.raw` |
| (none) | snap revisions, journald logs |

## Groups that mattered

### Git worktrees

Same checks as "Git worktrees" in `SKILL.md`. A worktree was SAFE when it was merged, clean,
its HEAD was on a remote (`git branch -r --contains HEAD` prints something), and no process
had its cwd inside it. Remove with `git worktree remove <path>` from the owning repo, then
`git worktree prune` in each repo touched.

### Build folders in inactive projects

`node_modules`, `target`, `.venv`, `venv`, `.next`, `dist`, `build`, `out`, `.turbo`,
`.vercel`, `.cache`, `wheelhouse`. Delete one only when it holds no git-tracked files:

```sh
git -C "$(dirname "$d")" ls-files -- "$(basename "$d")" | head -1   # must print nothing
```

`dist`, `build` and `out` are sometimes committed, so this check matters. Also skip a folder
that a running process uses as its cwd.

### Caches

- npm: `npm cache clean --force`. In `~/.npm/_npx`, keep the entries that running MCP
  servers use. Find them by matching each running `npx` or MCP process's cwd and arguments
  (`ps -o args= -p <pid>`, `readlink /proc/<pid>/cwd`) to the `_npx/<hash>` folder; remove
  the rest.
- pnpm: remove `~/.cache/pnpm`, then `pnpm store prune`.
- Gradle: old versions in `~/.gradle/wrapper/dists/gradle-<v>-*` and `~/.gradle/caches/<v>`.
  Keep the versions that active projects' `gradle-wrapper.properties` name.
- Puppeteer and Playwright: old browser builds in `~/.cache/puppeteer/*/linux-<v>` and
  `~/.cache/ms-playwright/<browser>-<build>`. Keep the newest, and any a project pins.
- Volta: Node versions in `~/.volta/tools/image/node` that nothing pins.
  - First read `~/.volta/tools/user/platform.json` and keep the default Node, npm, pnpm and
    yarn it names. Then keep every version pinned in any project's `package.json` `volta`
    block:
    `grep -rl '"volta"' --include=package.json ~/code | grep -v node_modules`, then `jq .volta`
    on each. Follow `extends`. Pins often sit in deep test folders, so don't rely on the
    top-level projects alone.
  - Never wipe `~/.volta/tools/inventory/node/*` wholesale. Remove only the
    `node-v<v>-linux-x64.tar.gz` download archives. Next to each archive is a small
    `node-v<v>-npm` file that records the npm bundled with that Node. Volta reads that file
    every time it runs a Node that is still installed. On 2026-12-02 a wholesale `rm -rf` of
    `inventory/node/*` deleted the marker for the default `node@24.13.1`. After that, every
    `node`, `npm` and `npx` call failed with
    `Volta error: Could not read default npm version from .../inventory/node/node-v24.13.1-npm`.
    This broke Claude Code hooks that run bare `node` (for example the Stripe plugin's
    `UserPromptSubmit` and `PostToolBatch` hooks). Deleting the Node images did not cause it.
  - `volta install` won't repair a missing marker. When the image is already present, Volta
    skips the download and reads the marker. To fix it, write each marker again from the npm
    bundled in its image, with no trailing newline. That is the same format Volta writes:
    `printf '%s' "$(jq -r .version ~/.volta/tools/image/node/<v>/lib/node_modules/npm/package.json)" > ~/.volta/tools/inventory/node/node-v<v>-npm`.
  - To restore a pinned version that was deleted, use `volta fetch node@<v>`, not `install`,
    so the default doesn't change.
- ccache (`~/.cache/ccache`), `go clean -cache`, and `~/.cache/pip`, `~/.cache/pypoetry`,
  `~/.cache/node-gyp`.
- Claude Code: old folders in `~/.local/share/claude/versions`. Keep the one
  `readlink -f ~/.local/bin/claude` points at, and any version a running session uses.
- Codex: leftover `~/.cache/codex-runtimes/codex-runtime-install-*` temp folders.
- Downloaded app copies and tarballs in `~` or `~/Downloads` for apps already installed
  elsewhere.

### Snap

- **Disabled revisions.** Snap keeps old revisions of each snap. List and remove them (sudo,
  so the user runs it):

  ```sh
  snap list --all | awk '/disabled/{print $1, $3}'
  sudo snap remove <name> --revision=<rev>
  ```

- **The VS Code snap keeps its own Trash** at `~/snap/code/<rev>/.local/share/Trash`. Files
  deleted from inside VS Code land there, not in `~/.local/share/Trash`, and the desktop's
  "Empty Trash" does not touch it. It held 14.5 GB on this machine. A disabled revision's
  folder (`~/snap/code/<old rev>`) carries a stale copy, which goes when that revision is
  removed. Other snap apps can do the same: check `~/snap/*/*/.local/share/Trash`.
  **Don't trust `~/snap/code/current` for the revision:** on 2026-12-02 it pointed at `270`, a
  revision no longer installed, while `snap list code` showed `282`. A script that followed the
  link emptied nothing, left 7.1 GB in `282`, and its `mkdir -p` created a stray `270` folder.
  Take the revision from `snap list <name>` (the Rev column), or just measure every
  `~/snap/<name>/*/.local/share/Trash` and act on the ones that hold data.

### System (sudo, user runs it)

- journald: `sudo journalctl --vacuum-size=200M`.
- apt: `sudo apt clean`.

### Trash

- `gio trash <path>` moves to the Trash, so the user can restore it.
- `gio trash --empty` empties ALL of the Trash, including items the user put there long ago.
  Always say so before asking, and list the Trash first with `gio trash --list` and
  `du -sh ~/.local/share/Trash`.

## KEEP on Linux

- Agent folders: `~/.claude`, `~/.codex`, `~/.agents`.
- Profiles of running apps (browsers, VS Code, Slack and so on under `~/.config` and `~/snap`).
- pyenv environments that live virtualenvs use (`~/.pyenv/versions/<v>` that a
  `~/.pyenv/versions/.<env>` or a `.python-version` points at).
- `.env` files, signing keys, and the user's media (photos, recordings, videos).
- Any folder where a live session or server has its cwd.

## Example from 2026-12-02

The survey found about 102 GB SAFE and about 179 GB ASK. SAFE was merged worktrees, build
folders in inactive projects and the caches above. Most of ASK was the Docker Desktop disk
image (126 GB on disk, see `references/docker.md`); the Android SDK was ASK too, and the user
kept both. The VS Code snap Trash was ASK and the user approved it by name. The user-run
cleanup had two scripts: one
without sudo for worktrees, build folders, caches and the snap Trash, and one with sudo for
snap revisions, journald and apt. See `references/harness-blocks.md` for why.
