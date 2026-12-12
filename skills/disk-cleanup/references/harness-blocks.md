# When the harness blocks a deletion

Read this before Step 2 when the agent runs under a permission or safety layer (Claude Code
auto mode, a sandbox), and whenever a deletion needs sudo or empties a Trash.

## What happened

- Claude Code's auto-mode safety check blocked `rm -rf` and `gio trash --empty` run by the
  agent, even after the user had approved the groups in chat. Chat approval is not a
  permission grant.
- Background agents cannot ask the user anything. A survey run in the background can only
  read and report.

## What to do

- **Do not retry a blocked command or work around it** (another tool, a different spelling,
  a wrapper script the agent runs itself). Stop and hand the deletion to the user.
- **Hand over a script that rechecks each item right before deleting it.** For every item:
  - the path still exists;
  - a worktree is still clean (`git status --porcelain` empty) and still pushed (HEAD on a
    remote, `git branch -r --contains HEAD`);
  - a build folder still holds no git-tracked files;
  - no process has its cwd inside it (read `/proc/*/cwd` on Linux, `lsof -d cwd` on macOS)
    and no build or app uses it.

  Skip an item that fails, and log why. Print free space before and after, and write a log
  next to the script.
- **The user runs it** with `! bash <path>/cleanup.sh` in the Claude Code prompt, or in a
  terminal.
- **sudo steps go in a separate script** (`sudo.sh`) that the user runs in a real terminal,
  because it asks for a password. Snap revisions, journald and apt belong there. The agent
  never runs sudo itself.
- **Emptying a Trash** (`gio trash --empty`, or a snap app's own Trash) goes in the user's
  script only after the user approves it by name, with a note that it empties everything in
  that Trash.

## Keep the inputs with the script

The script reads its item lists (worktrees as `repo<TAB>worktree`, build folders one path per
line) from files next to it, found through `$(dirname "$0")`. Keep the script, its lists and
its log together in one folder the user can find later. A scratchpad alone is not enough: it
can be wiped by a reboot or by cleanup, and then nobody can tell what was deleted. Give the
user the full absolute path of that folder in the report.

## Survey phase

The survey stays read-only so it can run anywhere, including in a background agent. It
returns SAFE, ASK and KEEP tables with sizes, evidence and exact commands. Deletion happens
only in the foreground, after the user's approval, through the user-run scripts above when
the harness blocks the agent.
