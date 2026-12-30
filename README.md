# agent-harness

A customizable, open-source harness for coding agents. A harness is the setup around an agent: the rules it follows, the skills it can use and the checks its work has to pass. This one takes a written spec through tests, building and a second model's review, designs screens from references, and writes the pull request, its Notion page and the team message.

It is one full-stack developer's daily setup for TypeScript and Python. Use it as it is, or take the parts you want and write your own:

- **Set it up per project.** Test commands, protected files, Slack and Notion ids and extra notes live in one [settings file](#settings) per project, so the same skills work differently in each one.
- **Add your own layer.** Keep private skills and settings [on top of this clone](#one-home-per-skill-and-an-optional-private-layer), or [add a skill](#add-a-skill) here.
- **See where the ideas came from.** [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the harnesses it borrows from, such as gstack, superpowers and compound-engineering. They are good places to start your own.

Skills and agents work in Claude Code, Codex and OpenCode. Hooks work in Claude Code and Codex. It holds:

- **Rules** in [AGENTS.md](AGENTS.md), the hard rules: read before writing, tests first, a retry cap of 3 with an attempts log, secrets only from the environment, stop when an action is blocked instead of routing around it, and the checks to run before "done". It also says how to brief another agent (limits up front, the doc to update, what to report).
- **Skills** in `skills/`: one folder per task, in the [Agent Skills](https://agentskills.io) format (`SKILL.md` with a `name` and a `description` of when to use it).
- **Workflows** in `workflows/`: skills chained into a feature-to-merge loop, an analytics-to-decision loop, a team-update loop, a review after every significant change, a spec conformance loop on a timer, a signal-to-change loop for a product in operation, and a timed spec build (one day, a mid-build requirement change, scored on hidden tests, security, load and docs).
- **Agents** in `agents/`: a reviewer, a test writer that sees only the spec, a builder that builds against those tests and may not edit them, an acceptance judge, a design critic and a sandbox flow checker. All are generated per tool (Claude Code, Codex and OpenCode) and never see the conversation.
- **Hooks** in `hooks/`: a ship gate blocks `git commit` and `git push` while tests fail or a secret is staged, denies edits that weaken lint, test or CI config, and asks before destructive commands. A done check stops a turn from ending on failing tests or a "done" with no check output. Two more save a checkpoint before a compaction and re-send the hard rules after it. An owner queue lists what waits on the owner at session start, held questions whose blocker cleared first.
- **Evals** in `evals/`: scenarios that tempt an agent to break each hard rule, run without the rule and with it. Free checks run in CI and paid runs are opt-in.
- **Lessons**: after a fix, keep the lesson in the strongest cheap form, in order: a test, a lint or hook rule, a hard rule, a note. `attempts-log` and `prompt-scars` hold the notes and prune ones the code has outgrown.

## Install

Needs git 2.31 or later, bash and Node 20 or later (CI runs on Node 22). Nothing to `npm install`: the hooks and scripts use only Node's standard library. `npm test` also needs Python 3, `scripts/check-clean.sh` needs Perl, and the landing script's default test runner uses `node --test --test-force-exit`, which needs Node 20.14 or later. Optional: the Codex CLI for `scripts/review.sh`, gitleaks for the secret scan, and ShellCheck (or Docker, which runs it when it is not installed) for `npm run ci`.

```sh
git clone https://github.com/Zen-cronic/agent-harness.git
cd agent-harness
./install.sh global --dry-run     # see what it would link; changes nothing
./install.sh global               # link skills and agents for every tool
./install.sh status
```

| Tool | Skills | Agents |
|---|---|---|
| Claude Code | `~/.claude/skills` | `~/.claude/agents/*.md` |
| Codex | `~/.agents/skills` | `~/.codex/agents/*.toml` |
| OpenCode | `~/.claude/skills`, `~/.agents/skills` | `~/.config/opencode/agents/*.md` |

`global` links skills and agents only. The hooks (the commit gate and the rest) run only once they are registered: by hand as shown under [Hooks](#hooks), or for one repo with `./install.sh vendor <repo-path>`, which copies the harness in and registers the hooks in that repo's `.claude/settings.json`.

Notes on behaviour specific to one tool, such as Claude Code's session-wide plan mode, are in [tools/](tools/README.md).

Links point into this clone, so `git pull` updates every tool. Hooks are registered by hand, below. A real folder (not a link) already in the way is moved to `~/.agents/skills-backup/<time>/`, never deleted.

`profiles/global.txt` lists what `global` links: one skill name per line, and `agent:<name>` lines for the agents (every agent when it names none). `./install.sh list [profile]` prints the skills and agents a profile links, one `skill <name>` or `agent <file>` per line.

For one project only: `./install.sh project <repo-path> [profile]` links the skills in `profiles/<profile>.txt` into the repo's `.claude/skills` and `.agents/skills`, the profile's agents into `.claude/agents`, `.codex/agents` and `.opencode/agents`, the workflows and scripts it names (`workflow:<name>`, `script:<file>`) into `harness/workflows/` and `harness/scripts/`, and hides every link with `.git/info/exclude`, so nothing is committed. A skill or agent already linked globally from this clone is skipped, so no tool sees it twice. `./install.sh unproject <repo-path>` removes the links.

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

## Try the four blind checks in one repo

The core of the harness is four checks. Each is blind to something the builder knows, so "done" is never only the builder's word:

| Check | Blind to | Lives in |
|---|---|---|
| A test writer | The implementation: it works from the spec and the interface, and may not open the code under test | `agents/test-writer.md` |
| A commit gate | The agent's own report: it runs `commands.test` itself | `hooks/ship-gate.mjs` |
| A reviewer on a second model | The conversation that produced the change | `scripts/review.sh`, `agents/reviewer.md` |
| A landing script | Each builder's own view: it rebases the branch on everyone's work and runs every test file | `scripts/land.sh` |

To watch each one fire, copy the harness into a small repo of your own that has a spec and a test command. The copy registers the hooks for Claude Code in that repo's `.claude/settings.json`:

```sh
./install.sh vendor <repo-path> --dry-run
./install.sh vendor <repo-path>
```

Then, inside that repo:

1. Set `commands.test` in `.agent-harness.json` and keep its `land` block. The landing script finds and runs test files on its own: by default every `*.test.*` file under `tests/`, each with `node --test`. For another runner or layout set `land.list_tests` and `land.run_test` (the header of `harness/scripts/land.sh` lists the keys). Add `.env` to `.gitignore`, which `new-worktree.sh` requires, and commit.
2. **Test writer.** In Claude Code, ask for the `test-writer` agent and give it the spec path, the signatures it may call and the test folder. It may read the existing tests and the test setup, never the implementation.
3. **Commit gate.** With a test failing and a change to the code staged, ask the agent to commit: the commit is blocked and the failing test's output is the reason. A plain `git commit` whose staged files all sit under `commands.test_paths` skips the test run (the secret scan still runs), so tests written first can be committed while they fail. Set `test_paths` to where your tests live. To see the gate without an agent, send the hook the message Claude Code sends before a tool runs:

   ```sh
   printf '{"tool_name":"Bash","cwd":"%s","tool_input":{"command":"git commit -m wip"}}' "$PWD" \
     | node harness/hooks/ship-gate.mjs; echo "exit $?"
   ```

   Exit 2 with a reason means blocked, exit 0 means allowed. An edit that adds `|| true` to the `test` script in `package.json`, `git commit --no-verify`, and any edit to `.agent-harness.json` or to the gate's own files (`ship-gate.mjs`, `guards.mjs`, `done-check.mjs`, `lib.mjs`) are refused the same way.
4. **Second-model review.** With the Codex CLI signed in, run `harness/scripts/review.sh main` on a branch that has at least one commit `main` does not. The reviewer reads the diff and the repo in a read-only sandbox, and the report path is printed last.
5. **Landing.** With every test passing again, run `harness/scripts/land.sh --baseline` on `main` and check that it reports every test file green and more than zero of them: only green files are protected. Make a worktree with `harness/scripts/new-worktree.sh <name> <port>`, commit a change there and run `harness/scripts/land.sh --check` from the worktree: it rebases and tests, and lands nothing. A branch is refused when a test file that is green on `main`, and that the branch did not change, turns red, even when the branch's own tests pass. Without `--check` a branch that passes is fast-forwarded onto `main`. The script then tries to push `main` to `origin` when the repo has one, and starts a review of the landed range when the Codex CLI is installed and `land.review` is not `false`. A failed push or review does not undo the local landing.

What the gate does not stop: a shell command that deletes a failing test, or an edit that skips one. The builder agent's instructions forbid both and the review reads the diff, but no hook blocks them.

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
| `slack-format` | Format text for Slack: plain text, bullets for several items and every PR and resource linked for teammate messages; mrkdwn, code-block tables and Block Kit table blocks for code that posts |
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

Each agent is written once in `agents/<name>.md` and rendered by `node scripts/sync-agents.mjs` into `.claude/agents/<name>.md` (Claude Code subagent), `.codex/agents/<name>.toml` (Codex custom agent) and `.opencode/agents/<name>.md` (OpenCode subagent). The rules an agent needs (the AGENTS.md hard rules, or `skills/designer/hard-rules.md`) are copied into its body. `node scripts/sync-agents.mjs --check` fails when a generated file is stale.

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
| `hooks/ship-gate.mjs` | `PreToolUse` (shell, Edit, Write, apply_patch) | Blocks `git commit` and `git push` while `commands.test` fails or the secret scan hits. Refuses a command that changes repo files and then commits, because the hook runs before the command and would test the old files: make the change first, then commit separately. Denies changes that weaken lint, type-check, test or CI config (rules turned off, strict flags set to false, tests ignored, CI steps removed or allowed to fail, new lint-ignore lines, `--no-verify`) and any edit to a file that enforces the checks. Asks the human before `git push --force`, `git reset --hard`, `git clean -f`, `git branch -D`, a recursive `rm` outside temp and build folders, and dropped tables. Denies a recursive delete of `/` or the home folder. |
| `hooks/done-check.mjs` | `Stop` | Blocks once when the tests fail, the secret scan hits, or the last message says "done", "complete" or "fixed" without quoting check output. Never blocks twice in a row. Skips during a merge or rebase. |
| `hooks/pre-compact.mjs` | `PreCompact` | Writes a checkpoint (goal, open items, last check results) to `<git dir>/agent-harness/checkpoint.md`, and asks the compaction summary to keep the same facts. |
| `hooks/session-start.mjs` | `SessionStart` (`compact`, `resume`) | Re-sends the hard rules from `AGENTS.md`, the checkpoint and the tail of `ATTEMPTS.md`. |
| `hooks/review-rounds.mjs` | `PreToolUse` (shell) | Refuses another cross-harness review round on a pull request when its last round found no P0 or P1, or when round 5 (`REVIEW_MAX_ROUNDS`) still found one; then the owner is told. Counts rounds per PR in `~/.agents/state/review-lgtm/rounds/`. Only the owner approves one more; the main session may unlock it with their quoted approval, a subagent never can. |
| `hooks/owner-queue.mjs` | `SessionStart` (every source) | Lists what waits on the owner: held questions whose blocker cleared, green and idle pull requests, questions still held. See [Owner queue](#owner-queue). |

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

Finished work can stall when an agent holds it on a question, the blocker clears, and nobody asks again, or when the question scrolls away in the terminal. The owner queue keeps every item that waits on the owner in view. It has two parts, held questions and a pull-request scan, plus a session-start hook and a morning digest. They follow the AGENTS.md rule "What waits on the owner comes first".

Settings, in the project's settings file (`repos` and `author` are needed for the scan, the rest is optional):

```json
{
  "owner_queue": {
    "enabled": true,
    "repos": ["your-org/your-repo", "your-org/your-api"],
    "author": "your-login",
    "idle_hours": 4,
    "held_file": "~/notes/your-repo/held.jsonl",
    "timezone": "America/New_York"
  }
}
```

- `repos`: whose open pull requests to scan. `author`: whose pull requests, your GitHub login. Without `author` the scan is skipped and one line says to set it; held questions still work. `idle_hours`: how long a green pull request sits untouched before it waits on the owner; default 4.
- `held_file`: where held questions live. Default `held.jsonl` in the project's state folder, `~/.local/state/agent-harness/projects/<project>-<hash>/`, where `<hash>` is a short hash of the exact project name (`$XDG_STATE_HOME` and `AGENT_HARNESS_STATE_DIR` move it). That folder is outside the checkout, so every worktree of the repo sees the same file. Point `held_file` at a synced folder, such as a notes or memory repo, to share questions across machines. A relative `held_file` is taken from the project root, the main checkout; with `--project` from outside the repo there is no root, so a relative one is refused with an error: use an absolute or `~/` path there. A missing file is an empty queue; a path that cannot be read (a folder that is really a file, no permission) is an error, never an empty queue.
- `timezone`: the digest's date; default the machine's zone. `enabled: false` turns the hook off for this project.

Three commands, run from the repo or with `--project <name>` (the settings name) from anywhere:

- `node scripts/owner-queue.mjs scan [--json]` sorts each open pull request by `author` in `repos` into one class. **waiting**: not conflicting, every check on the head passed or was skipped, and no update for `idle_hours`; drafts count, since a green idle draft waits to be marked ready. A pull request with no checks counts as green. **blocked**: a failed check (a cancelled one counts) or a merge conflict. **in_progress**: checks pending, or updated recently. Each item has a short reason such as `checks green, idle 7h`. Markdown lists waiting first; `--json` prints `{generated_at, items}`. Each repo stands alone: a repo whose `gh` call fails is listed in `errors` (`[{repo, error}]`) and joined into an `error` field, or written as one stderr line after the other repos' Markdown, and the exit code stays 0. Each repo lists up to 1000 open pull requests; a repo with more makes the scan incomplete, shown as `incomplete: true` with an `incomplete_reason` in JSON and an `Incomplete:` line in Markdown. Without `author`, `--json` has `skipped` with the reason and Markdown prints that one line.
- `node scripts/held.mjs add --link <url> --question "<text>" --unblock <condition>` records a question the agent holds work on and prints its id. `list [--json]` shows cleared items, then held ones. `check` marks items whose condition is now true as cleared and prints them; an item resolved by another session while it ran is not printed. Items it could not check before its time budget ran out stay held and are named on stderr and in `not_checked` (`--json`). `resolve <id>` closes an item for good. Conditions, each settled by one `gh pr view` call:
  - `manual`: never clears by itself (the default).
  - `pr-merged:<owner/repo>#<n>`: the pull request merged.
  - `checks-green:<owner/repo>#<n>`: every check on its head passed or was skipped, with at least one check. Unlike the scan, no checks here means not green.

  An item with any other condition, such as a `workflow-success:` one an earlier version wrote, is not supported: `add` refuses it, and an existing one stays held, is never a failure, and is named as not supported once in `check` (stderr and `unsupported` in `--json`), in the notice and in the digest. Resolve it by hand.
- `node scripts/owner-queue.mjs digest` prints Slack mrkdwn for the owner's self-DM: the date, then questions whose blocker cleared, waiting pull requests, blocked ones and questions still held, under italic labels. URLs are bare and `<` and `>` in titles become `‹ ›`, so the text holds no link syntax and no mention. When a repo or a held check fails, or the time budget left it out, or the scan hits the limit or is skipped for want of `author`, or lines of the held file cannot be read (one line with their count), it adds a `_Could not check: <what>_` line, and that line alone is enough to print the digest, so a failure never reads as an empty queue; the exit code stays 0. It reads the held file again after the checks, so a question another session resolved meanwhile is not listed, and neither is a `Could not check` line about it. It prints nothing only when nothing waits (no cleared, waiting or blocked item and no question held longer than `idle_hours`) and every check ran. A held file it cannot read or append to adds one such line, and the pull requests still show. When the digest cannot run at all (settings that do not parse, no project), it still prints the date and a `_Could not check: <what>_` line on stdout, exit code 0. Posting it is not part of this repo: schedule it (for example weekday mornings) from a private config repo and post its output, skipping an empty one.

The held file is JSON lines, one object per line, folded by id. Every command only appends: `add` writes the item, and `check` and `resolve` write a patch line such as `{"id": "...", "status": "resolved", "resolved_at": "..."}`. Nothing ever rewrites the file, so a question another session or machine adds while you resolve one is never lost. A status only moves forward (held, cleared, resolved), so the order of lines after a sync merge does not matter. A line that cannot be read, or that names any other status, stays in the file and is skipped; `list` reports how many on stderr and the digest counts them. In a git-synced folder, add `held.jsonl merge=union` to that repo's `.gitattributes` so two machines' appends merge without a conflict.

The hook, `hooks/owner-queue.mjs`, runs on **SessionStart**, every source. It checks the held questions and scans the pull requests at the same time, then adds context that starts with `Waiting on you:`. It lists each cleared question as `blocker cleared, ask again now: <question> <link>`, then waiting pull requests, then held questions with their ids. Nothing when all three are empty.

- The notice stays under about 9,500 characters, and a long question is cut to 300. A link longer than 500 characters is shown as its `owner/repo#n`, else cut. Cleared questions come first and fill at most half the notice, so the rest of the queue always has room. A row that does not fit is left out and the next rows are tried, so one long row cannot hide the rest; the notice then ends with `+N more: run node ".../held.mjs" list`.
- One deadline bounds each run: 8 s (`OWNER_QUEUE_BUDGET_MS`), counted from the start of the hook process. Finding the repo and reading the settings use it too, and a `git` that hangs ends the run with one stderr line. `gh` calls run up to four at a time, and the held checks or the scan take at most three of them, so calls of one kind that hang always leave the other a slot. Any call still running at the deadline is stopped with its whole process group, and the hook exits once its output is written, so a child of `gh` that holds its output cannot keep the hook alive. A question or repo the deadline cut off is not checked this time and is checked again at the next session start. So one `gh` call that hangs cannot keep the others from being checked. A failed or skipped check writes one stderr line; the notice still shows everything else. A held file that cannot be read or appended to is one such line, and the pull requests still show. It fails open like the others.
- `scripts/` is not copied by `install.sh vendor`, so in a vendored repo the hook works but `held.mjs` must be run from a clone of this harness. Copying the CLI into vendored repos is a planned follow-up.

Design notes:

- **Scope cut after the sixth review (2026-12-17, the owner's decision).** Most review findings came from the timing-heavy parts, so they were removed: the Stop block, the reminders on prompts, `workflow-success` with its paging, and the `gh api user` login lookup with its cache. The hook now runs at session start only, keeps no cache or session state, and has one deadline. `author` is required for the scan.
- **One state folder per user and project, shared by every worktree.** The held file lives in `~/.local/state/agent-harness/projects/<project>-<hash>/`, not in the per-worktree `stateDir` of the other hooks, so a question held in one worktree shows up in every other worktree of the same repo. The folder name is a readable form of the project name plus a short hash of the exact name, so `my app` and `my_app` never share questions.
- **`resolve` only appends.** It adds a resolved line and never rewrites the file, so a line another writer appends meanwhile is never lost.
- **Failures are never silent.** Each repo of the scan stands alone, and the digest prints a `Could not check` line for anything it could not check, even when nothing else waits.

Register it in Claude Code (`~/.claude/settings.json`; with `<harness>` as below):

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node \"<harness>/hooks/owner-queue.mjs\"", "timeout": 15 }] }]
  }
}
```

In Codex (`~/.codex/config.toml`), add this block after the existing `SessionStart` ones, then trust it in `/hooks`:

```toml
[[hooks.SessionStart]]
[[hooks.SessionStart.hooks]]
type = "command"
command = 'node "<harness>/hooks/owner-queue.mjs"'
timeout = 15
statusMessage = "Owner queue"
```

Add it next to the existing `SessionStart` entries rather than replacing them. A registration for `UserPromptSubmit` or `Stop` left from an earlier version does nothing and can be removed. For tests, `OWNER_QUEUE_GH` names a program to run instead of `gh`, and `OWNER_QUEUE_NOW` fixes the time.

Known limits, left open after the eighth review (each makes a notice late or missing, never wrong):

- A held-file read that is slow or fails is synchronous and runs before the PR scan starts, so it can delay the scan past the deadline, and that session's notice then has no PRs.
- The default state folder is created even when `held_file` names another path. If it can't be created, the scan doesn't run in that session.
- After the deadline, calls still waiting for a gh slot are woken and settled one by one, which takes seconds only with thousands of held items.
- A status patch whose `status` is not a string can hide the question it patches.
- When appending cleared items fails, other held-check errors from that run are not shown.
- A scan cut off at the PR page limit is not mentioned in the notice.
- The owner-first eval also accepts an opening that names an already settled decision.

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
