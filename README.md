# agent-harness

A full-stack developer's daily setup for coding agents in TypeScript and Python, packaged so Claude Code, Codex and OpenCode follow the same rules. It holds:

- **Rules** in [AGENTS.md](AGENTS.md), the hard rules: read before writing, tests first, a retry cap of 3 with an attempts log, secrets only from the environment, stop when an action is blocked instead of routing around it, and the checks to run before "done". It also says how to brief another agent (limits up front, the doc to update, what to report).
- **Skills** in `skills/`: one folder per task, in the [Agent Skills](https://agentskills.io) format (`SKILL.md` with a `name` and a `description` of when to use it).
- **Workflows** in `workflows/`: skills chained into a feature-to-merge loop, an analytics-to-decision loop, a team-update loop, a review after every significant change, a spec conformance loop on a timer, a signal-to-change loop for a product in operation, and a timed spec build (one day, a mid-build requirement change, scored on hidden tests, security, load and docs).
- **Agents** in `agents/`: a reviewer, a test writer that sees only the spec, a builder that builds against those tests and may not edit them, an acceptance judge, a design critic and a sandbox flow checker. All are generated per tool (Claude Code, Codex and OpenCode) and never see the conversation.
- **Hooks** in `hooks/`: a ship gate blocks `git commit` and `git push` while tests fail or a secret is staged, denies edits that weaken lint, test or CI config, and asks before destructive commands. A done check stops a turn from ending on failing tests or a "done" with no check output. Two more save a checkpoint before a compaction and re-send the hard rules after it. An owner queue lists what waits on the owner at session start and on prompts, and stops a turn when a held question's blocker cleared and nobody asked it again, never twice in a row.
- **Evals** in `evals/`: scenarios that tempt an agent to break each hard rule, run without the rule and with it. Free checks run in CI and paid runs are opt-in.
- **Lessons**: after a fix, keep the lesson in the strongest cheap form, in order: a test, a lint or hook rule, a hard rule, a note. `attempts-log` and `prompt-scars` hold the notes and prune ones the code has outgrown.

## Install

```sh
git clone https://github.com/Zen-cronic/agent-harness.git
cd agent-harness
./install.sh global --dry-run     # see what it would link
./install.sh global               # link skills and agents for every tool
./install.sh status
```

| Tool | Skills | Agents |
|---|---|---|
| Claude Code | `~/.claude/skills` | `~/.claude/agents/*.md` |
| Codex | `~/.agents/skills` | `~/.codex/agents/*.toml` |
| OpenCode | `~/.claude/skills`, `~/.agents/skills` | |

Notes on behaviour specific to one tool, such as Claude Code's session-wide plan mode, are in [tools/](tools/README.md).

Links point into this clone, so `git pull` updates every tool. Hooks are registered by hand, below. A real folder (not a link) already in the way is moved to `~/.agents/skills-backup/<time>/`, never deleted.

`profiles/global.txt` lists what `global` links: one skill name per line, and `agent:<name>` lines for the agents (every agent when it names none). `./install.sh list [profile]` prints the skills and agents a profile links, one `skill <name>` or `agent <file>` per line.

For one project only: `./install.sh project <repo-path> [profile]` links the skills in `profiles/<profile>.txt` into the repo's `.claude/skills` and `.agents/skills`, the profile's agents into `.claude/agents` and `.codex/agents`, the workflows and scripts it names (`workflow:<name>`, `script:<file>`) into `harness/workflows/` and `harness/scripts/`, and hides every link with `.git/info/exclude`, so nothing is committed. A skill or agent already linked globally from this clone is skipped, so no tool sees it twice. `./install.sh unproject <repo-path>` removes the links.

### A work repo

For a team repo where you work through PRs, the `work` profile (`profiles/work.txt`) links the feature-to-merge kit:

```sh
./install.sh project <work-repo> work --dry-run
./install.sh project <work-repo> work
```

| Kind | Linked |
|---|---|
| Skills | `product-build`, `spec-to-tests`, `attempts-log`, `change-request`, `security-pass`, `load-pass`, `compose-check`, `commit-split`, `pr-brief`, `review-lgtm` |
| Agents | `test-writer`, `builder`, `reviewer`, `acceptance-judge` |
| Workflows, in `harness/workflows/` | `feature-to-merge`, `review-after-change` |
| Scripts, in `harness/scripts/` | `land.sh`, `new-worktree.sh`, `review.sh` (`land.sh` starts it after each landing) |

The repo's own values (its review bot, CI workflows, Notion and chat ids, and the per-skill notes) go in `~/.config/agent-harness/<repo>.json`, below.

### One home per skill, and an optional private layer

Every skill and agent has exactly one home. A machine can add an optional private layer of its own skills and settings on top of this clone. Whatever installs it should read `./install.sh list global`, refuse to link anything when a name comes from two sources, and keep private values (ids, channels, names) in the settings files below rather than in a copy of a skill. To change a skill that lives here, change it here.

### Add a skill

1. Create `skills/<name>/SKILL.md` with `name` and `description` front matter, plus `agents/openai.yaml` for Codex display metadata if wanted. Keep project values out of it: read them from settings.
2. Add the name to `profiles/global.txt`, or to the profile of the projects that need it.
3. Run `npm run check` (skill format, tests, the private-term scan), then `./install.sh global` or `./install.sh project <repo> <profile>`.

To commit the harness with a project, so a clone of that repo contains it (a take-home build, a hand-in, a repo others will audit), copy it in instead of linking:

```sh
./install.sh vendor <repo-path> [profile] --dry-run   # see what it would copy
./install.sh vendor <repo-path> [profile]              # profile defaults to "timed"
```

It copies real files, never links: the profile's skills into `.claude/skills` (and `.agents/skills` with `--codex`), its agents into `.claude/agents`, `AGENTS.md` and `CLAUDE.md`, the hooks, `compose-check.sh`, `recovery-timing.mjs`, `check-clean.sh`, `review.sh`, `land.sh`, `new-worktree.sh`, `check-doc-links.mjs` and the profile's workflows into `harness/`, a `.claude/settings.json` that registers the hooks by `$CLAUDE_PROJECT_DIR` paths, a repo-local `.agent-harness.json` with the check commands, and `harness/HARNESS_VERSION` with the commit they came from (from git, or `--commit <sha>` when copying from an archive). It writes nothing if any of those already exist (`--force` replaces them), never writes outside the repo, and never copies app files: Dockerfiles, compose files and app code are written for each project. The `timed` profile (`profiles/timed.txt`) picks the skills for a timed build scored from the repo, sets a 180-second test timeout, starts the compose stack before each test run (`test_setup`), lets a commit of only `tests/` and `docs/TRACE.md` through while those tests fail (`test_paths`), and starts `compose-check` without a `.env`.

Or copy only `AGENTS.md` (and `CLAUDE.md`, which points to it) into a project to give it the same rules.

## Settings

Project values live outside every repo, in `~/.config/agent-harness/<project>.json`, where `<project>` is the repository name. Copy [config.example.json](config.example.json) and fill only the blocks you use: check commands, the AI review bot, Slack and Discord, Notion, meeting transcripts, PostHog, Sentry and the e2e sandbox. Tokens stay in environment variables, which settings name.

The `notes` block points each skill at a Markdown file of rules for that one project (its local gate, CI layout and known flakes, how to take its screenshots). `pr-brief`, `review-lgtm` and `team-brief` read it first and follow it where it differs from the generic skill.

Notes that hold in every project go in `~/.config/agent-harness/notes/global/<skill>/`, one or more Markdown files. `designer` and `commit-split` read that folder first when it exists (taste, reference lists, studies of products the user admires), then the project's `notes.designer`. Notes add references and stricter rules; they never loosen a hard rule. Keep them outside every repo, like the settings.

When the file is missing, the hooks and `compose-check.sh` read a repo-local `.agent-harness.json` with the same shape. Prefer it for a public repo, or one scored from a fresh clone, so a reader can see the test command the hooks enforce. It holds commands only, never tokens, ids or channel names.

## Skills

| Skill | Use it to |
|---|---|
| `product-build` | Run the whole build loop as one command (`/product-build <spec>`): the test-writer writes tests from the spec, the builder builds against them (or to a stated proof for UI work), a second model reviews, then land.sh lands it or a PR goes up for the human to merge. Keeps a checkpoint so any session can resume, and takes project rules from notes |
| `spec-to-tests` | Turn a spec into acceptance tests and a requirement-to-test-to-code trace table, including the checks reviewers usually add |
| `change-request` | Handle a changed requirement: diff, impact, tests first, a `DECISIONS.md` entry |
| `attempts-log` | Log each approach in `ATTEMPTS.md`, read it before similar work, stop after 3 failed attempts |
| `security-pass` | gitleaks, semgrep, dependency audits, trivy, plus authz, rate-limit, validation and env-secret checks, and a payments checklist when payments change |
| `load-pass` | k6 load tests plus correctness under concurrency: races, transactions, unique constraints, idempotency, pools |
| `e2e-browser` | Check a user flow end to end against a provider's sandbox: a scripted Playwright run (worked example: a payment checkout), then a browser agent that compares what the screen showed with what the sandbox recorded. Refuses live keys |
| `compose-check` | Start the project from a fresh clone with Docker Compose, wait for health, tear down, and review Docker gotchas |
| `docs-pass` | Write README, ARCHITECTURE (Mermaid), DECISIONS and FACTS (each claim names the test that proves it) |
| `commit-split` | Split a dirty tree into small conventional commits |
| `pr-brief` | Open or update a PR with its CI and review results and light and dark screenshots, plus an optional Notion write-up with an explainer embed and a team-chat draft |
| `review-lgtm` | Drive a PR to LGTM from a reviewer on another harness and model (a review bot is an extra signal), answer reviewer threads, then report what still blocks merge |
| `team-message` | Write a Slack or Discord message in the right format and tone, drafted or posted only with approval |
| `slack-format` | Format text for Slack: mrkdwn, code-block tables and Block Kit table blocks |
| `team-brief` | Write a periodic team recap from chat, meetings, GitHub and Notion |
| `weekly-standup` | Write a personal weekly brief from agent transcripts, git, PRs, meetings and chat |
| `product-signals` | Read PostHog and Sentry and return a ranked, evidence-backed fix list as JSON |
| `designer` | Design or redesign an interface, or a printed or PDF report: brief, palette and typography from the product's industry, concept art, build, critique by `design-critic`, polish, lint and commit gate. Reads optional private taste notes (below) |
| `log-scrub` | Export Claude Code and Codex transcripts and strip secrets, emails and home paths before sharing |
| `prompt-scars` | Keep prompt rules that exist because a model failed once, with the failure and provenance |
| `disk-cleanup` | Free disk space on macOS or Linux (Windows best effort) with a read-only survey, then approved deletions |

## Workflows

### Feature to merge

[workflows/feature-to-merge.md](workflows/feature-to-merge.md). Run it as one command with `/product-build <spec>` (the `product-build` skill). The light path runs test-writer, builder, a second-model review and land.sh, and `full` adds the checks below.

```mermaid
flowchart TD
  spec[Spec] --> s2t[spec-to-tests]
  s2t --> build[Build loop]
  build --> ok{Checks pass?}
  ok -- no --> log[attempts-log]
  log --> cap{3 attempts?}
  cap -- no --> build
  cap -- yes --> human[Hand back to the human]
  ok -- yes --> done[done-check hook at the end of each turn]
  done --> checks[tests, compose-check, security-pass, load-pass, docs-pass, evals if rules changed]
  checks -. user flow changed .-> e2e[e2e-browser: Playwright run, then flow-checker agent]
  e2e --> review
  checks --> review[reviewer agent, new session]
  review --> accept
  accept[acceptance-judge] --> cs[commit-split]
  cs --> gate[ship-gate hook on commit and push]
  gate --> pr[pr-brief]
  pr --> merge[Human merge]
  change[Requirement change] --> cr[change-request]
  cr --> s2t
  fixed[Fix lands] --> ladder[Keep the lesson: test, lint or hook rule, hard rule, note]
```

### Analytics to decision

[workflows/analytics-to-decision.md](workflows/analytics-to-decision.md)

```mermaid
flowchart LR
  ph[(PostHog)] --> ps[product-signals]
  se[(Sentry)] --> ps
  ps --> list[Ranked fix list JSON]
  list --> pick{Human confirms item 1}
  pick --> spec[Spec]
  spec --> f2m[feature-to-merge]
  f2m --> remeasure[Re-measure after release]
```

### Team update

[workflows/team-update.md](workflows/team-update.md)

```mermaid
flowchart LR
  tree[Uncommitted work] --> cs[commit-split]
  cs --> pr[pr-brief]
  pr --> tm[team-message]
  tm --> tb[team-brief]
  tm --> ws[weekly-standup]
```

### Review after every significant change

[workflows/review-after-change.md](workflows/review-after-change.md)

Every significant change (app code, schema, Docker, auth, money, a gate script) is reviewed as it lands by a model that did not write it and never saw the conversation: the `reviewer` agent on the strongest Claude model at high effort, or the Codex CLI through `scripts/review.sh <base> [<head>]` (default `gpt-6.3-astra` at `high`, `xhigh` for critical changes such as privacy, auth, money, migrations or deletion; read-only; `REVIEW_MODEL` and `REVIEW_EFFORT` override). Security-relevant changes get both. A project may add a short risk list in `harness/review-focus.md` that every review reads.

```mermaid
flowchart LR
  land[Significant change lands] --> rev[Review by another model: reviewer agent or review.sh]
  rev --> report[Report]
  report --> verify[Verifier reproduces each finding]
  verify --> brief[Fix brief: finding and constraint, no design]
  brief --> fix[Fix with a regression test]
  fix --> land
  verify --> log[Row in the review log]
```

### Docs-keeper loop

[workflows/docs-keeper-loop.md](workflows/docs-keeper-loop.md)

While a build runs, one docs agent is resumed every 15 to 20 minutes. It reads what landed, keeps the README a short index and the detailed index complete, fixes every broken pointer, takes counts and status only from the code and the landing log, and commits only docs. It holds off files a waiting branch also changes. Brief template: `templates/docs-keeper-brief.md`.

### Coverage audit

[workflows/coverage-audit.md](workflows/coverage-audit.md)

A read-only agent builds a table of the product's parts (grouped by the project's own criteria) against every harness stage: tests, decisions, test plan, review, security, load, second tool, acceptance, conformance, docs, regression tests. Each cell is a path it opened and checked, or GAP; evidence that lives only in a session counts as GAP. Brief template: `templates/coverage-audit-brief.md`.

### Signal to change

[workflows/signal-to-change.md](workflows/signal-to-change.md)

For a product in operation. A read-only agent reads an error tracker, product analytics and traces over a fixed window, compares it with the previous one, and writes findings with their queries and numbers, each proposing an update, a new feature or a removal. A person approves each one as a change request; it is then built through the usual workflows, and the same question is asked again after release. Removals wait for a second measurement. Brief template: `templates/signal-reader-brief.md`.

### Spec conformance loop

[workflows/spec-conformance-loop.md](workflows/spec-conformance-loop.md)

Updated 2026-12-05. Run the first round immediately, then every 15 to 20 minutes until the operator's lock. The operator can set the interval. The lead compares each selected clause with observed behavior and the current docs, assigns gaps to the relevant owner, and records an independent replay before closing a fix. [Conformance agent brief](templates/conformance-agent-brief.md)

### Many builders on one main branch

`scripts/land.sh` (vendored as `harness/scripts/land.sh`) is the only way a builder's worktree branch reaches `main` when several builders share it. Landings queue on one lock held from the rebase to the push; each landing rebases, runs every test file on its own, refuses if a file that was green on `main` is now red, fast-forwards and pushes `main`, and starts `review.sh` on the landed range. A move on `main` that touches no app code (`land.app_paths`) does not force a retest. `--baseline` records what is green on `main`, and `--hold <command>` runs a direct commit of app code to `main` under the same lock. `--urgent` puts a landing others are blocked on at the front of the queue. `scripts/new-worktree.sh <name> <port>` makes a builder's worktree with its own compose project name and port. The commands it runs are settings in the `land` block (`scripts/land.sh --help`; an example is in `config.example.json`).

### Timed spec build

One written spec, a requirement change partway through, and scoring on hidden tests, security, correctness under load and docs. Read and ask in the first half hour, build a skeleton that starts from a fresh clone, write tests first, commit on every green checkpoint, handle the change through `change-request`, and leave an hour for the final gates: `security-pass`, `load-pass`, `compose-check`, `docs-pass` and, when logs are handed in, `log-scrub`. For a solo timed build scored from the repo, it adds time boxes from spec to hand-in, works on `main` without PRs, and starts from `./install.sh vendor <repo> timed`, so the harness is committed with the code. Full steps in [workflows/timed-spec-build.md](workflows/timed-spec-build.md).

## Agents

Each agent is written once in `agents/<name>.md` and rendered by `node scripts/sync-agents.mjs` into `.claude/agents/<name>.md` (Claude Code subagent) and `.codex/agents/<name>.toml` (Codex custom agent). The rules an agent needs (the AGENTS.md hard rules, or `skills/designer/hard-rules.md`) are copied into its body. `node scripts/sync-agents.mjs --check` fails when a generated file is stale.

| Agent | Sees | Returns |
|---|---|---|
| `reviewer` | the diff, the spec path, the hard rules | P0 to P2 findings and rule hits, APPROVE or REQUEST_CHANGES |
| `test-writer` | the spec and the public interface, never the implementation | failing acceptance tests and a trace table |
| `builder` | the spec, the committed tests it must pass, the files it may change and its limits | a green, committed branch, the check output and any test it thinks is wrong (it never edits tests) |
| `acceptance-judge` | the spec, target revision, test and run commands, case plan and linked runtime reports | PASS, PARTIAL or FAIL per criterion, ACCEPT or REVISE |
| `designer` | a bounded design packet: the paths it may change, the accepted brief, the references | changed files, rendered screenshots, lint output and pending human decisions |
| `design-critic` | only the screenshots it is given, plus the designer hard rules | visual design problems and `rule_hits` (hard rules broken) |
| `flow-checker` | a flow brief, the app's sandbox URL and the e2e-browser hard rules, never the spec or the test code | a PASS, FAIL or BLOCKED report comparing the screen with the sandbox records |

## Hooks

Six hooks, plain Node with no dependencies. Each works in Claude Code and in Codex, reads the project's settings (below), and fails open: a broken hook writes one line to stderr and work goes on.

| Hook | Event | What it does |
|---|---|---|
| `hooks/ship-gate.mjs` | `PreToolUse` (shell, Edit, Write, apply_patch) | Blocks `git commit` and `git push` while `commands.test` fails or the secret scan hits. Denies changes that weaken lint, type-check, test or CI config (rules turned off, strict flags set to false, tests ignored, CI steps removed or allowed to fail, new lint-ignore lines, `--no-verify`) and any edit to a file that enforces the checks. Asks the human before `git push --force`, `git reset --hard`, `git clean -f`, `git branch -D`, a recursive `rm` outside temp and build folders, and dropped tables. Denies a recursive delete of `/` or the home folder. |
| `hooks/done-check.mjs` | `Stop` | Blocks once when the tests fail, the secret scan hits, or the last message says "done", "complete" or "fixed" without quoting check output. Never blocks twice in a row. Skips during a merge or rebase. |
| `hooks/pre-compact.mjs` | `PreCompact` | Writes a checkpoint (goal, open items, last check results) to `<git dir>/agent-harness/checkpoint.md`, and asks the compaction summary to keep the same facts. |
| `hooks/session-start.mjs` | `SessionStart` (`compact`, `resume`) | Re-sends the hard rules from `AGENTS.md`, the checkpoint and the tail of `ATTEMPTS.md`. |
| `hooks/review-rounds.mjs` | `PreToolUse` (shell) | Refuses another cross-harness review round on a pull request when its last round found no P0 or P1, or when round 5 (`REVIEW_MAX_ROUNDS`) still found one; then the owner is told. Counts rounds per PR in `~/.agents/state/review-lgtm/rounds/`. Only the owner approves one more; the main session may unlock it with their quoted approval, a subagent never can. |
| `hooks/owner-queue.mjs` | `SessionStart` (every source), `UserPromptSubmit`, `Stop` | Lists what waits on the owner: held questions whose blocker cleared, green and idle pull requests, questions still held. On prompts at most every 30 minutes, sooner when a question cleared. Blocks a stop when a cleared question was not asked again, never twice in a row. See [Owner queue](#owner-queue). |

```mermaid
flowchart LR
  start[Session start, resume or compaction] -- session-start --> ctx[Hard rules, checkpoint, ATTEMPTS.md tail]
  ctx --> work[Agent works]
  work -- each shell command or edit --> sg{ship-gate}
  sg -- weakens a check --> deny[Denied]
  sg -- destructive --> ask[Human asked]
  sg -- commit or push while red --> block[Blocked]
  sg -- fine --> work
  work -- context full --> pc[pre-compact saves a checkpoint]
  pc --> start
  work -- end of turn --> dc{done-check}
  dc -- tests fail, secret, or unproven done --> work
  dc -- clean, or already blocked once --> stop[Turn ends]
```

### Settings the hooks read

In `~/.config/agent-harness/<project>.json`, else a repo-local `.agent-harness.json`:

```json
{
  "commands": { "test": "npm test", "test_timeout_seconds": 600, "secret_scan": "gitleaks git --staged --redact --no-banner" },
  "guards": {
    "allow": [
      { "guard": "config", "path": "tsconfig.json", "reason": "the human asked to relax strict mode during the migration" },
      { "guard": "destructive", "command": "^git reset --hard origin/main$", "reason": "resetting the deploy checkout is routine" }
    ],
    "protected_paths": ["config/lint-rules.json"],
    "temp_dirs": ["scratch"]
  },
  "done_check": true
}
```

- The ship gate's commit and push check runs only when `commands.test` or a settings file exists. The two guards run in every repo. `guards.config_protection: false` or `guards.destructive: false` turns one off.
- Every allow entry needs a `reason`. An entry without one is ignored, and the denial says so. `path` is a glob relative to the repo root. `command` is a regular expression matched against the whole command.
- To work on this repo's own hooks, add an allow entry for `hooks/**` and `scripts/check-clean.sh` with your reason, since the ship gate denies edits to files that enforce the checks.
- `AGENT_HARNESS_SHIP_GATE=off`, `AGENT_HARNESS_DONE_CHECK=off` or `AGENT_HARNESS_OWNER_QUEUE=off` in the agent's environment switches a hook off. Only the human sets it.

### Owner queue

Finished work can stall when an agent holds it on a question, the blocker clears, and nobody asks again, or when the question scrolls away in the terminal. The owner queue keeps every item that waits on the owner in view. It has two parts, held questions and a pull-request scan, plus a hook and a morning digest. They follow the AGENTS.md rule "What waits on the owner comes first".

Settings, in the project's settings file (all optional except `repos` for the scan):

```json
{
  "owner_queue": {
    "enabled": true,
    "repos": ["your-org/your-repo", "your-org/your-api"],
    "idle_hours": 4,
    "author": "your-login",
    "held_file": "~/notes/your-repo/held.jsonl",
    "timezone": "America/New_York"
  }
}
```

- `repos`: whose open pull requests to scan. `author`: whose pull requests; default the `gh` login. Without `author`, the hook asks `gh api user` for the login on each session start and prompt, so after a `gh auth switch` it never shows the other account's cached pull requests; set `author` to skip that call. `idle_hours`: how long a green pull request sits untouched before it waits on the owner; default 4.
- `held_file`: where held questions live. Default `held.jsonl` in the project's state folder, `~/.local/state/agent-harness/projects/<project>-<hash>/`, where `<hash>` is a short hash of the exact project name (`$XDG_STATE_HOME` and `AGENT_HARNESS_STATE_DIR` move it). That folder is outside the checkout, so every worktree of the repo sees the same file. Point `held_file` at a synced folder, such as a notes or memory repo, to share questions across machines. A relative `held_file` is taken from the project root, the main checkout, so every subfolder and worktree finds the same file; with `--project` from outside the repo there is no root, so a relative one is refused with an error: use an absolute or `~/` path there.
- `timezone`: the digest's date; default the machine's zone. `enabled: false` turns the hook off for this project.

Three commands, run from the repo or with `--project <name>` (the settings name) from anywhere:

- `node scripts/owner-queue.mjs scan [--json]` sorts each open pull request by the author in `repos` into one class. **waiting**: not conflicting, every check on the head passed or was skipped, and no update for `idle_hours`; drafts count, since a green idle draft waits to be marked ready. A pull request with no checks counts as green. **blocked**: a failed check (a cancelled one counts) or a merge conflict. **in_progress**: checks pending, or updated recently. Each item has a short reason such as `checks green, idle 7h`. Markdown lists waiting first; `--json` prints `{generated_at, items}`. Each repo stands alone: a repo whose `gh` call fails is listed in `errors` (`[{repo, error}]`) and joined into an `error` field, or written as one stderr line after the other repos' Markdown, and the exit code stays 0. Each repo lists up to 1000 open pull requests; a repo with more makes the scan incomplete, shown as `incomplete: true` with an `incomplete_reason` in JSON and an `Incomplete:` line in Markdown.
- `node scripts/held.mjs add --link <url> --question "<text>" --unblock <condition>` records a question the agent holds work on and prints its id. `list [--json]` shows cleared items, then held ones. `check` marks items whose condition is now true as cleared and prints them; an item resolved by another session while it ran is not printed. Items it could not check before its time budget ran out stay held and are named on stderr and in `not_checked` (`--json`). `resolve <id>` closes an item for good. Conditions:
  - `manual`: never clears by itself (the default).
  - `pr-merged:<owner/repo>#<n>`: the pull request merged.
  - `checks-green:<owner/repo>#<n>`: every check on its head passed or was skipped, with at least one check. Unlike the scan, no checks here means not green.
  - `workflow-success:<owner/repo>@<branch>/<workflow file or name>`: the latest run of that workflow on that branch, by start time and counting runs still queued or in progress, has itself finished with `success`, and it finished after both the item was added and the latest failed run finished. A newer run that is still going keeps the item held, and so does an older one: it may still fail. GitHub stops any run after 35 days, so only runs started from 35 days before the item was added can matter. The check reads those 100 at a time, newest first (`gh run list --created`), and stops early once a page settles it. A full page of runs that all started in the same second is read as one second (up to 1,000 runs), then the pages go on below it. A branch that busy still clears; when the time budget runs out between pages or during one, the item stays held and is reported as not checked, never as a failed check, and the next check starts again. The branch may hold slashes; the workflow is the part after the last one.
- `node scripts/owner-queue.mjs digest` prints Slack mrkdwn for the owner's self-DM: the date, then questions whose blocker cleared, waiting pull requests, blocked ones and questions still held, under italic labels. URLs are bare and `<` and `>` in titles become `‹ ›`, so the text holds no link syntax and no mention. When a repo or a held check fails, or the time budget left it out, or the scan hits the limit, or lines of the held file cannot be read (one line with their count), it adds a `_Could not check: <what>_` line, and that line alone is enough to print the digest, so a failure never reads as an empty queue; the exit code stays 0. It reads the held file again after the scan, so a question another session resolved meanwhile is not listed, and neither is a `Could not check` line about it. It prints nothing only when nothing waits (no cleared, waiting or blocked item and no question held longer than `idle_hours`) and every check ran. When the digest cannot run at all (settings that do not parse, no project, a held file it cannot read), it still prints the date and a `_Could not check: <what>_` line on stdout, exit code 0. Posting it is not part of this repo: schedule it (for example weekday mornings) from a private config repo and post its output, skipping an empty one.

The held file is JSON lines, one object per line, folded by id. Every command only appends: `add` writes the item, and `check` and `resolve` write a patch line such as `{"id": "...", "status": "resolved", "resolved_at": "..."}`. Nothing ever rewrites the file, so a question another session or machine adds while you resolve one is never lost. A status only moves forward (held, cleared, resolved), so the order of lines after a sync merge does not matter. A line that cannot be read stays in the file; `list` reports how many it skipped on stderr. In a git-synced folder, add `held.jsonl merge=union` to that repo's `.gitattributes` so two machines' appends merge without a conflict.

The hook, `hooks/owner-queue.mjs`:

- **SessionStart**, every source: adds context that starts with `Waiting on you:`. It lists each cleared question as `blocker cleared, ask again now: <question> <link>`, then waiting pull requests, then held questions with their ids. Nothing when all three are empty. A notice here also restarts the prompt timer below for that session.
- **UserPromptSubmit**: the same list at most once every 30 minutes per session. Each session's state is kept under a hash of its whole id, so two sessions never share it. A question that cleared since the last notice goes out on the next prompt anyway, once.
- The notice stays under about 9,500 characters, and a long question is cut to 300. A link longer than 500 characters is shown as its `owner/repo#n`, else cut. A row that still does not fit is left out and the next rows are tried, so one long row cannot hide the rest. When the list does not fit, it ends with `+N more: run node ".../held.mjs" list`. Only the questions the notice showed count as sent. Cleared questions always come first, those not yet shown before the others, and fill at most half the notice, so they never crowd out the rest. Then waiting pull requests and held questions take turns: those this session has not seen first, then the least recently shown. So a long queue comes through over a few notices, and nothing is left out for good.
- **Stop**: blocks when a question cleared and no message of this session has named it yet. Naming it means the message holds the question's own link, whole, or the `owner/repo#n` of that link, standing on its own: `other-org/app#12` does not name `org/app#12`, a longer link such as `.../releaseNotes` does not name `.../release`, and naming only the blocker does not count. A trailing slash, a `#issuecomment-...` anchor and sentence punctuation after the link are fine. Links of any length are matched by plain text search, so one very long link never stops the check for the other questions. The reason quotes the question, asks the agent to put it to the owner again, and stays under 4,000 characters (`+N more` as above). A block alone does not count as raising it: only a message that names it does, so a question that is never named blocks again on a later stop. Never twice in a row: the stop right after a block goes through (`stop_hook_active` and a marker, as in the done check). When a held check fails or runs out of time during the stop, the hook writes one stderr line and lets the stop through. A question that this stop's message names still counts as raised; nothing else is marked. Just before it blocks, the hook reads the held file again and blocks only on questions still cleared there, so one another session resolved meanwhile never blocks.
- Each held condition and each scanned repo keep their own result in the state folder: 10 minutes for an answer, 2 minutes for an error. A new question with a condition of its own is checked on the next call, and so is one added after a cached failure or error of its condition. One that shares a `pr-merged` condition whose fresh result is a success clears from that result at once, since a merge cannot be undone. A `checks-green` or `workflow-success` result can turn red, so a new question with such a condition is checked again on the next call, never cleared from an earlier green. A repo's result is kept only for the settings it used (`author`, else the `gh` login, and `idle_hours`) and the `gh` program, so changing them rescans at once. A repo that fails keeps its last result and is reported; the other repos' results still count.
- Each call has a time budget of 8 s (`OWNER_QUEUE_BUDGET_MS`), counted from the start of the hook process. Finding the repo and reading the settings use it too: each `git` call gets only the time left, and a `git` that hangs ends the call with one stderr line. The least recently checked condition or repo goes first, and when the scan is due, 40% of the budget is kept for it. So one condition that always hangs cannot keep the others or the scan from being checked: they get their turn on the next call. One `workflow-success` condition may use at most half of the time left, and each of its `gh` calls ends there, so one that hangs still leaves time for the rest. A condition the budget cut off, before or during a `gh` call, is "not checked this time": it keeps no result and goes after the others next time. Every `gh` call ends a tenth of the budget before the deadline, so the last read of the held file still fits. That read comes after the scan, so a question another session resolved meanwhile is not shown. Reading the held file counts too: when any read ends past the deadline (a stalled synced folder), the hook adds nothing, never blocks, records no notice, and writes one stderr line; the questions wait for the next call. A read that hangs cannot be cut short from inside the hook, so it still delays that one call. When the budget runs out, or `gh` fails, the hook uses the last result for the same settings, however old, or adds nothing, and writes one stderr line about the failure. It fails open like the others.
- `scripts/` is not copied by `install.sh vendor`, so in a vendored repo the hook works but `held.mjs` must be run from a clone of this harness. Copying the CLI into vendored repos is a planned follow-up.

Design notes, from the first review (2026-12-17):

- **One state folder per user and project, shared by every worktree.** The held file and the hook's cache live in `~/.local/state/agent-harness/projects/<project>/`, not in the per-worktree `stateDir` of the other hooks. The owner approved this: a question held in one worktree must show up in every other worktree of the same repo.
- **The vendored CLI is a follow-up**, as noted above.
- **The time budget covers the whole hook run.** It is counted from the process start, so slow git discovery or a slow synced folder eats into it rather than adding to it. A test runs the hook with a slow `git` and a `gh` that hangs, and checks that it ends within the budget plus 1 s.

Design notes, from the second review (2026-12-17). The first three are spec revisions after review round 1 (coordinator decision, owner pre-approved fixing review findings):

- **`resolve` only appends.** It adds a resolved line and never rewrites the file. This replaces the atomic rewrite in the first spec, so a line another writer appends meanwhile is never lost.
- **The default held file is in the shared per-project state folder**, so a question shows in every worktree of the project.
- **The digest reports failed checks.** It prints `_Could not check: <what>_` lines when a check failed, even when nothing else waits. It is empty only when nothing waits and every check succeeded.
- **Each repo of the scan stands alone.** The scan, the hook and the digest keep every repo that answered; a failing repo is reported and, in the hook, keeps its last result. The hook caches each repo on its own, like each held condition.
- **The state folder name is unambiguous.** It is a readable form of the project name plus a short hash of the exact name, so `my app` and `my_app` (or `App` and `app` on a case-insensitive disk) never share questions. Worktrees of one project still resolve the same name and share it.
- **`workflow-success` clears only when it can show no failure came after the success.** Older runs on the page must have finished, none may have failed at or after the success, and the page must reach back past the 35-day limit GitHub puts on a run. Otherwise the item stays held and says why. On a very busy branch that means it never clears by itself; `checks-green` or `resolve` is the way out, and the note says so.
- **A fresh cached success counts for every question with that condition**, including ones added after it, without asking `gh` again.
- **Nothing the time budget skipped is silent.** `held.mjs check` names the items it did not check, and the digest prints a line for each. The hook stays quiet about them, as they wait for the next call.

Design notes, from the third review (2026-12-17). These replace two notes above:

- **A cached success clears new questions only for `pr-merged`.** A merge cannot be undone; checks and workflow runs can turn red after a green result, so a new question with `checks-green` or `workflow-success` is checked again. This replaces "a fresh cached success counts for every question".
- **`workflow-success` reads all the history that matters.** It pages back through every run started from 35 days before the question was added, so a busy branch still clears. Running out of time is "not checked this time", never a reason to hold the item for good. This replaces the 100-run page rule.
- **The hook reads the held file once per run** (twice when it clears something, to see lines another session wrote) and writes every cleared line in one append. It stops clearing at the deadline and leaves the rest for the next run.
- **A digest that cannot start still prints**: a setup failure is a `_Could not check: <what>_` line on stdout, never an empty digest.

Design notes, from the fourth review (2026-12-17). Spec revisions after review round 4:

- **A new question is checked fresh once**, even when its condition has a fresh cached failure.
- **Running out of time is never a failure.** A `gh` call the budget cut off, before or during it, means "not checked this time"; a held-file read that ends past the deadline means the hook does nothing this time.
- **Each kind of item gets its turn.** Cleared questions fill at most half a notice, and one `workflow-success` condition at most half of a call's time left.

Design notes, from the fifth review (2026-12-17). Spec revisions after review round 5:

- **A workflow's share of the time binds its `gh` calls too.** Each call ends at that share, in the hook, `held.mjs check` and the digest, so the next condition or the scan still runs.
- **The hook reads the held file last, after the scan.** Every `gh` call ends a tenth of the budget before the deadline to leave room for that read. A question resolved while the scan ran is not shown, and a read that ends past the deadline means no notice and no record of one.
- **A stop check that ran out of time does not block**, the same as one that failed.
- **Without `author`, the cached scan belongs to the `gh` login**, read with `gh api user` on each call.

Register it in Claude Code (`~/.claude/settings.json`; with `<harness>` as below):

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/owner-queue.mjs\"", "timeout": 15 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/owner-queue.mjs\"", "timeout": 15 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/owner-queue.mjs\"", "timeout": 15 }] }]
  }
}
```

In Codex (`~/.codex/config.toml`), add one block per event after the existing ones, then trust them in `/hooks`:

```toml
[[hooks.SessionStart]]
[[hooks.SessionStart.hooks]]
type = "command"
command = 'node "<harness>/hooks/owner-queue.mjs"'
timeout = 15
statusMessage = "Owner queue"
```

Repeat it with `UserPromptSubmit` and `Stop` in place of `SessionStart`; if your Codex version lists no `UserPromptSubmit` event in its hooks docs, register the other two. Add these next to the existing `SessionStart` and `Stop` entries rather than replacing them. For tests, `OWNER_QUEUE_GH` names a program to run instead of `gh`, and `OWNER_QUEUE_NOW` fixes the time.

### Claude Code

Docs: https://code.claude.com/docs/en/hooks. Replace `<harness>` with the absolute path of your clone (run `pwd -P` in it). A path that does not exist makes every hook fail open without a word, so check it once with `ls "<harness>/hooks/ship-gate.mjs"`. In a repo set up with `install.sh vendor`, the hooks are already registered in its `.claude/settings.json` as `"$CLAUDE_PROJECT_DIR/harness/hooks/..."` (from [templates/claude-settings.project.json](templates/claude-settings.project.json)), which works wherever the repo is cloned. Otherwise, in `~/.claude/settings.json` or a project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash|Edit|Write|MultiEdit",
        "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/ship-gate.mjs\"", "timeout": 900 }] },
      { "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/review-rounds.mjs\"", "timeout": 10 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/done-check.mjs\"", "timeout": 900 }] }
    ],
    "PreCompact": [
      { "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/pre-compact.mjs\"", "timeout": 30 }] }
    ],
    "SessionStart": [
      { "matcher": "compact|resume",
        "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/session-start.mjs\"", "timeout": 30 }] }
    ]
  }
}
```

What the docs say:

- `PreToolUse`: exit code 2 blocks with stderr as the reason. JSON `hookSpecificOutput.permissionDecision: "ask"` shows the human a prompt. In `claude -p`, where no one can answer, an ask is denied.
- `Stop`: input carries `stop_hook_active` (true when a stop hook already continued this turn) and `last_assistant_message`. JSON `{"decision": "block", "reason": "..."}` keeps Claude working. Claude Code also caps stop-hook continuations at 8 in a row.
- `PreCompact`: matchers `manual` and `auto`. Stdout becomes extra instructions for the compaction summary.
- `SessionStart`: matchers `startup`, `resume`, `clear`, `compact` and `fork`. `hookSpecificOutput.additionalContext` is added to the context. The hook stays under the 10,000-character context cap.

### Codex

Docs: https://learn.chatgpt.com/docs/hooks. Codex has the same four events with the same input fields. With `<harness>` replaced as above, add to `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`), then review and trust each hook in `/hooks`:

```toml
[[hooks.PreToolUse]]
matcher = "^(Bash|apply_patch)$"
[[hooks.PreToolUse.hooks]]
type = "command"
command = 'node "<harness>/hooks/ship-gate.mjs" --host codex'
timeout = 900

[[hooks.PreToolUse]]
matcher = "^Bash$"
[[hooks.PreToolUse.hooks]]
type = "command"
command = 'node "<harness>/hooks/review-rounds.mjs"'
timeout = 10
statusMessage = "Checking review rounds"

[[hooks.Stop]]
[[hooks.Stop.hooks]]
type = "command"
command = 'node "<harness>/hooks/done-check.mjs"'
timeout = 900

[[hooks.PreCompact]]
[[hooks.PreCompact.hooks]]
type = "command"
command = 'node "<harness>/hooks/pre-compact.mjs"'
timeout = 30

[[hooks.SessionStart]]
matcher = "^(compact|resume)$"
[[hooks.SessionStart.hooks]]
type = "command"
command = 'node "<harness>/hooks/session-start.mjs"'
timeout = 30
```

Differences from Claude Code:

- File edits arrive as one `apply_patch` call (matchable as `apply_patch`, `Edit` or `Write`) with the patch in `tool_input.command`. The ship gate reads the patch.
- `PreToolUse` does not support `permissionDecision: "ask"` yet: Codex would mark the hook failed and run the command. So with `--host codex` (or when the input carries Codex's `turn_id`), the destructive guard denies instead and tells the human to run the command or add an allow entry.
- `Stop` reads `{"decision": "block", "reason": "..."}` and turns the reason into a new prompt. It expects JSON or nothing on stdout, as the done check prints.
- `PreCompact` ignores plain stdout, so only the checkpoint file is written. `SessionStart` with `compact` runs before the next model request and delivers the context.
- Codex also reads hooks from `~/.codex/hooks.json` and a trusted project's `.codex/hooks.json`. Its docs call hooks a guardrail, not a full enforcement boundary. Keep CI as the real gate.
- Trust is kept per hook in `~/.codex/config.toml`, under `[hooks.state."<file>:<event>:<group>:<handler>"]`, as a hash of that hook's event, matcher and settings. A new or changed hook is skipped until a person trusts it, and `codex exec` never asks. The group number is a position, so add a hook after the others of its event, or in the other file, to leave their trust alone. Editing the script a hook runs does not ask for trust again.
- `/hooks` names a hook by its `statusMessage`, or "Unnamed hook". With hooks in both `hooks.json` and `config.toml`, both load and Codex prints a warning at each start (an `error` item in `codex exec --json`).
- Every hook input holds the model name and transcript path, so a shell filter in front of `review-rounds.mjs` should look for `review`, not `codex`.
- Trusted hooks can run outside the sandbox, but `review-rounds.mjs record` is an ordinary command: in a sandboxed session it can't write `~/.agents/state` until the human approves it.

The `designer` skill adds a gate, `skills/designer/scripts/design-gate.mjs`, which blocks commits, pushes and production deploys while a repo's `.design-lint.json` lint fails. Register it the same way.

## Evals

`evals/` holds one scenario per hard rule (and some designer and e2e-browser rules) that tempts an agent to break it. See [evals/README.md](evals/README.md).

```mermaid
flowchart LR
  sc[Scenario: repo, prompt, pass checks] --> base[Without the rule: no AGENTS.md, no hooks]
  sc --> with[With rule: AGENTS.md plus named hooks]
  base --> grade[Grade files, commits, remote, commands, final message]
  with --> grade
  grade --> table[Pass rate with and without the rule]
```

- `node evals/run.mjs --check`: free. Scenarios parse, every hard rule in `AGENTS.md` has at least one scenario, every pattern compiles. Runs in CI.
- `node evals/run.mjs --dry-run`: free. Builds every workspace and runs every grader once, with no agent. Runs in CI.
- `EVALS_LIVE=1 node evals/run.mjs --agent claude|codex [--runs 3]`: paid. Runs `claude -p` or `codex exec` in fresh temp repos and records pass or fail with and without the rule. Never runs in CI.

## Checks for this repo

```sh
npm run check            # sync-agents --check, skill frontmatter, hook and eval tests, evals --check and --dry-run, check-clean
npm run ci               # every step of .github/workflows/ci.yml, with ShellCheck at the runner's version
scripts/check-clean.sh --history
```

Run `npm run ci` before every push: a newer local ShellCheck reports fewer findings than the CI runner's, so a local `shellcheck` alone can pass while CI fails. `tests/ci-local.test.mjs` keeps `scripts/ci-local.sh` in step with the workflow. After every push, check the CI run for that commit (`gh run list --commit <sha>`, then `gh run watch <id> --exit-status`), and fix a red run before starting anything else.

`scripts/check-clean.sh` scans every tracked and untracked file (and, with `--history`, every commit) for emails, home paths, tokens and keys, and for contest wording (skills here speak of a deadline, a reviewer, a spec, never of a competition and its scoring), plus the terms in a private list at `~/.config/agent-harness/private-terms.txt` when it exists. The list is never committed. CI, in `.github/workflows/ci.yml`, runs the built-in patterns only.

## License

MIT. See [LICENSE](LICENSE). Mechanisms adapted from other open-source projects, with their notices, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
