# Sources

Where each source lives, how `scripts/collect.py` reads it, and how to extend it.

## Project scope

The project root is the git top level of the current folder. A worktree maps back to its
main checkout, so worktree sessions count toward the same project. Outside git, the current
folder is the root. Override with `--root`.

## Previous standups and related documents

- Read by the agent, not the collector. Start in the resolved output folder (the collector's
  `Default brief path`; normally `local-notes/weekly-standups/`, see Settings). Read the latest two or three earlier briefs by their reporting
  dates, plus the current output file if this is a rerun. Prefer the document's reporting
  date over modification time, which can change when an old brief is edited.
- For a custom output folder with no history, check the default folder and the old
  `~/standups/<project>/` folder too. Deduplicate
  copies. Include earlier project assessments or team briefs named by the user, and follow
  their links only for active work that needs context.
- Extract previous next steps, blockers, owners, decisions and write-up links. Recheck
  mutable claims against this run's primary sources. Do not treat silence in the current
  window as completion or proof that work never started.
- `since-last` uses the previous file to choose a time boundary. It does not load the brief
  or reconcile commitments. The manual reading step applies to all windows.
- Report which prior documents were read in Sources and gaps. Missing history does not
  block a new brief. Never modify earlier briefs as part of writing the current one.

## Claude Code transcripts

- Path: `~/.claude/projects/<slug>/*.jsonl`, where `<slug>` is the absolute folder path with
  every non-alphanumeric character replaced by `-`. Worktrees under the root get longer
  slugs starting with the root's slug, and are included.
- Each line is a JSON record. Used: `type` (`user` or `assistant`), `cwd`, `timestamp`,
  `message.content` (a string, or blocks of `text`, `tool_use`, `tool_result`).
- Skipped: `isSidechain` (subagent) and `isMeta` records, `isCompactSummary` records and
  "This session is being continued" summaries, `<system-reminder>` blocks, slash-command
  wrappers, and pasted blocks.
- Kept per turn: the user's prompt and the last assistant text before the next prompt.
  Prompts that push back ("no", "why", "that's wrong", "still broken") are listed as
  corrections. The first line of up to three failed tool results is listed as errors.

## Codex transcripts

- Paths: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` and `~/.codex/archived_sessions/`.
- First line is `session_meta`. Its `payload.cwd` decides the project. Messages are
  `response_item` records with `payload.type == "message"` and `payload.role` `user` or
  `assistant` (`developer` is skipped). Text is in `payload.content[].text`.
- Environment and instruction blocks (`<environment_context>`, `# AGENTS.md`) are skipped.

## Meeting transcripts

- Folders searched under the root: `local-notes/meetings`, `meetings`, `notes/meetings`,
  `docs/meetings`, and any folder whose name contains `meeting` or `transcript`, up to three
  levels deep (git-ignored folders included, build and dependency folders skipped).
- Extra folders: `--meetings DIR` (repeatable), or `meetingDirs` in the config file.
- Files: `.txt`, `.md`, `.vtt`. Date from a leading `YYYYMMDD` in the file name, else a
  `Meeting started: M/D/YYYY` header, else the file's modified time.
- Meeting-recorder export format:

  ```
  # Weekly team sync
    Meeting started: 10/13/2026, 11:56:30 AM
    Duration: 56 minutes
    Participants: ...
    ## Highlights
    > 00:48 Speaker Name: text
    ## Transcript
    00:00 Speaker Name: text
  ```

- Emitted per meeting: title, header fields, all highlights, and transcript lines that
  mention the user, lines the user spoke that contain an action or a project term, and
  action lines ("can you", "I'll", "next week", "by Friday") that mention a project term.
  Project terms are the repo name, PR numbers and frequent words from PR titles. Capped at
  about 6,000 characters per meeting.

## GitHub and git

- `gh auth status` must pass and the folder must have a GitHub remote. Otherwise the digest
  says why and continues.
- PRs and issues: `gh pr list` and `gh issue list` with `involves:@me updated:>=<start>`.
  For up to 12 PRs, the last three reviews are summarized as `LGTM` or a count of `P0` to
  `P3` findings, with the reviewed commit.
- Write-up links: for the same PRs, the description is scanned for:
  - Notion pages (`notion.so`, `app.notion.com`, `*.notion.site`)
  - Claude artifacts (`claude.ai/artifact`, `claude.ai/code/artifact`)
  - Codex or ChatGPT links (`chatgpt.com` or `chat.openai.com` paths under `/canvas`,
    `/share`, `/s` and `/codex`).

  Up to four are printed as `write-up:` lines under the PR. The script only lists them. The
  agent reads them (SKILL.md step 4).
- Commits: `git log --all --author=<git user.name> --since=<start>`, so every branch and
  worktree is covered.

## Slack and Notion

Read by the agent, not the script, because they need the harness's connectors.

- Slack search patterns (Discord: the same queries in its search): `from:@me after:<start-1d> <project>`. `to:@me after:<start-1d>`.
  `<PR number> after:<start-1d>`. Add one search per teammate named in the digest's
  meetings or reviews. Read the thread for each hit that matters.
- Notion: start from the digest's `write-up:` links, then "notion page:" links in the user's
  Slack briefs, then a search by PR number or title. Read only the summary, method, results
  and latest dated update of each page, about 6 pages at most.
- Claude artifacts are read with the Artifact tool's `read` action where the harness has it.
  Codex and ChatGPT links are read with a web fetch only when publicly shared. Otherwise keep
  the link and take Approach and Results from the PR description.

## Settings

The collector reads `~/.config/agent-harness/<project>.json` (`AGENT_HARNESS_CONFIG_DIR`
overrides the folder). Every key is optional:

```json
{
  "meetings": {
    "dirs": ["~/meetings/your-repo"],
    "aliases": ["Your first name"],
    "keep_emails": ["you@example.com"]
  },
  "archives": { "standups": "~/notes/your-repo/weekly-standups" }
}
```

- `meetings.aliases`: extra names that mean the user in meeting transcripts. The git
  `user.name` and its first word are always included.
- `meetings.keep_emails`: addresses kept unredacted. All other addresses become `[email]`.
- `meetings.dirs`: meeting folders outside the project, filtered by the window.
- `archives.standups`: the default output folder. Without it, the collector uses
  `local-notes/weekly-standups/` in the first folder at or above the working folder (or
  `--root`) that has a `local-notes/`, never searching the home folder or above; else the git
  project root's `local-notes/weekly-standups/`; else `~/standups/<project>/`.

## Redaction

Before printing, the digest replaces bearer tokens, `sk-` keys, GitHub and Slack tokens,
AWS keys, JWTs, Keychain lookups, `key=value` secrets, long mixed-case random strings, and
email addresses not in the config. Check the digest before sharing it anyway.

## Adding a source

Add a `read_<source>(root, start)` function in `scripts/collect.py` that returns plain
data, render it as its own `##` section in `render()`, and add one line to `status` so a
missing source is always reported.
