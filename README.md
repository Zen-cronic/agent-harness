# agent-harness

How one full-stack developer (TypeScript and Python) works every day with coding agents, packaged so Claude Code, Codex and OpenCode all follow the same rules. It holds:

- **Rules** in [AGENTS.md](AGENTS.md): read before writing, tests first, a retry cap of 3 with an attempts log, secrets only from the environment, and the checks to run before "done".
- **Skills** in `skills/`: one folder per task, in the [Agent Skills](https://agentskills.io) format (`SKILL.md` with a `name` and a `description` that says when to use it).
- **Workflows** in `workflows/`: skills chained into a spec-to-merge loop, an analytics-to-decision loop and a team-update loop.
- **Agents** in `agents/`: a fresh-context reviewer, a spec-only test writer, an acceptance judge, a design critic and a sandbox flow checker, rendered for each tool.
- **Hooks** in `hooks/`: a ship gate that blocks `git commit` and `git push` while tests fail or a secret is staged, and also denies edits that weaken lint, test or CI config and asks before destructive commands; a done check that stops the agent from ending a turn on failing tests or an unproven "done"; and a pair that saves a checkpoint before a compaction and re-sends the hard rules afterwards.
- **Evals** in `evals/`: scenarios that tempt an agent to break each hard rule, run without the rule and with it. The free checks run in CI; the paid runs are opt-in.
- **Lessons** are kept in the strongest cheap form that stops a repeat: a test, then a lint or hook rule, then a hard rule, then a note (skills `attempts-log` and `prompt-scars`, each with a refresh pass).

## Install

```sh
git clone https://github.com/Zen-cronic/agent-harness.git ~/code/agent-harness
cd ~/code/agent-harness
./install.sh global --dry-run     # see what it would link
./install.sh global               # link skills and agents for every tool
./install.sh status
```

| Tool | Skills | Agents |
|---|---|---|
| Claude Code | `~/.claude/skills` | `~/.claude/agents/*.md` |
| Codex | `~/.agents/skills` | `~/.codex/agents/*.toml` |
| OpenCode | `~/.claude/skills`, `~/.agents/skills` | |

Links point into this clone, so `git pull` updates every tool at once. A real folder already in the way is moved to `~/.agents/skills-backup/<time>/`, never deleted.

For one project only: `./install.sh project <repo-path> [profile]` links the skills in `profiles/<profile>.txt` into the repo's `.claude/skills` and `.agents/skills`, the agents into `.claude/agents` and `.codex/agents`, and hides the links with `.git/info/exclude`. `./install.sh unproject <repo-path>` removes them.

Copy `AGENTS.md` (and `CLAUDE.md`, which points to it) into a project to give it the same rules.

## Settings

Project values live outside every repo, in `~/.config/agent-harness/<project>.json`, where `<project>` is the repository name. Copy [config.example.json](config.example.json) and fill only the blocks you use: check commands, the review bot, Slack and Discord, Notion, meeting folders, PostHog, Sentry and the e2e sandbox. Tokens stay in environment variables; settings only name the variable.

## Skills

| Skill | Use it to |
|---|---|
| `spec-to-tests` | Turn a spec into acceptance tests and a requirement-to-test-to-code trace table, including the checks reviewers usually add |
| `change-request` | Handle a changed requirement: diff, impact, tests first, a `DECISIONS.md` entry |
| `attempts-log` | Log each approach in `ATTEMPTS.md`, read it before similar work, stop after 3 failed attempts |
| `security-pass` | gitleaks, semgrep, dependency audits, trivy, plus authz, rate-limit, validation and env-secret checks, and a payments checklist when payments change |
| `load-pass` | k6 load tests plus correctness under concurrency: races, transactions, unique constraints, idempotency, pools |
| `e2e-browser` | Check a user flow end to end against a provider's sandbox: a scripted Playwright run (worked example: a payment checkout), then a browser agent that compares what the screen showed with what the sandbox recorded. Refuses live keys |
| `compose-check` | Start the project from a fresh clone with Docker Compose, wait for health, tear down; review Docker gotchas |
| `docs-pass` | README, ARCHITECTURE (Mermaid), DECISIONS and FACTS, where every claim names a test |
| `commit-split` | Split a dirty tree into small conventional commits |
| `pr-brief` | Open or update a PR with real proof, plus an optional Notion write-up and a team draft |
| `review-lgtm` | Drive a PR to LGTM from an AI review bot, then report what still blocks merge |
| `team-message` | Write a Slack or Discord message in the right format and tone, drafted or posted only with approval |
| `team-brief` | A periodic team recap from chat, meetings, GitHub and Notion |
| `weekly-standup` | A personal weekly brief from agent transcripts, git, PRs, meetings and chat |
| `product-signals` | Read PostHog and Sentry and return a ranked, evidence-backed fix list as JSON |
| `designer` | Design or redesign an interface: brief, domain-derived identity, concept art, build, fresh critique, polish, with a lint and a commit gate |
| `log-scrub` | Export Claude Code and Codex transcripts and strip secrets, emails and home paths before sharing |
| `prompt-scars` | Keep prompt rules that exist because a model failed once, with the failure and provenance |
| `disk-cleanup` | Free disk space on macOS or Linux (Windows best effort) with a read-only survey, then approved deletions |

## Workflows

### Feature to merge

[workflows/feature-to-merge.md](workflows/feature-to-merge.md)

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
  checks --> review[reviewer agent, fresh context]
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

## Agents

Each agent is written once in `agents/<name>.md` and rendered by `node scripts/sync-agents.mjs` into `.claude/agents/<name>.md` (Claude Code subagent) and `.codex/agents/<name>.toml` (Codex custom agent). The rules an agent needs (the AGENTS.md hard rules, or the designer hard rules) are copied into its body, so it never has to go and find them. `node scripts/sync-agents.mjs --check` fails when a generated file is stale.

| Agent | Sees | Returns |
|---|---|---|
| `reviewer` | the diff, the spec path, the hard rules | P0 to P2 findings and rule hits, APPROVE or REQUEST_CHANGES |
| `test-writer` | the spec and the public interface, never the implementation | failing acceptance tests and a trace table |
| `acceptance-judge` | the spec, the branch, the test command, never the chat | PASS, PARTIAL or FAIL per criterion, ACCEPT or REVISE |
| `design-critic` | only the screenshots it is given, plus the designer hard rules | craft gaps and `rule_hits` |
| `flow-checker` | a flow brief, the app's sandbox URL and the e2e-browser hard rules, never the spec or the test code | a PASS, FAIL or BLOCKED report comparing the screen with the sandbox records |

## Hooks

Four hooks, plain Node with no dependencies. Each works in Claude Code and in Codex, reads the project's settings (below), and fails open: if a hook itself breaks, the work goes on and one line goes to stderr.

| Hook | Event | What it does |
|---|---|---|
| `hooks/ship-gate.mjs` | PreToolUse (shell, Edit, Write, apply_patch) | Blocks `git commit` and `git push` while `commands.test` fails or the secret scan hits. Denies changes that weaken lint, type-check, test or CI config (rules turned off, strict flags set to false, tests ignored, CI steps removed or allowed to fail, new lint-ignore lines, `--no-verify`) and any edit to a file that enforces the checks. Asks the human before `git push --force`, `git reset --hard`, `git clean -f`, `git branch -D`, a recursive `rm` outside temp and build folders, and dropped tables; denies a recursive delete of `/` or the home folder. |
| `hooks/done-check.mjs` | Stop | Before the turn ends, blocks once when the tests fail, the secret scan hits, or the last message says "done", "complete" or "fixed" without quoting check output. Never blocks twice in a row. Skips during a merge or rebase. |
| `hooks/pre-compact.mjs` | PreCompact | Writes a checkpoint (goal, open items, last check results) to `<git dir>/agent-harness/checkpoint.md`, and asks the compaction summary to keep the same facts. |
| `hooks/session-start.mjs` | SessionStart (`compact`, `resume`) | Re-sends the hard rules from `AGENTS.md`, the checkpoint and the tail of `ATTEMPTS.md`. |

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

In `~/.config/agent-harness/<project>.json` (or a repo-local `.agent-harness.json`):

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

- The ship gate's commit and push check runs only when `commands.test` or a settings file exists. The two guards run in every repo; `guards.config_protection: false` or `guards.destructive: false` turns one off.
- Every allow entry needs a `reason`. An entry without one is ignored, and the denial says so. `path` is a glob relative to the repo root; `command` is a regular expression matched against the whole command.
- To work on this repo's own hooks, add an allow entry for `hooks/**` and `scripts/check-clean.sh` with your reason: they are guard files, so the guard denies edits to them by default.
- `AGENT_HARNESS_SHIP_GATE=off` or `AGENT_HARNESS_DONE_CHECK=off` in the agent's environment switches a hook off. The human decides that; agents must not set it.

### Claude Code

Docs: https://code.claude.com/docs/en/hooks. In `~/.claude/settings.json` or a project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash|Edit|Write|MultiEdit",
        "hooks": [{ "type": "command", "command": "node \"$HOME/code/agent-harness/hooks/ship-gate.mjs\"", "timeout": 900 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"$HOME/code/agent-harness/hooks/done-check.mjs\"", "timeout": 900 }] }
    ],
    "PreCompact": [
      { "hooks": [{ "type": "command", "command": "node \"$HOME/code/agent-harness/hooks/pre-compact.mjs\"", "timeout": 30 }] }
    ],
    "SessionStart": [
      { "matcher": "compact|resume",
        "hooks": [{ "type": "command", "command": "node \"$HOME/code/agent-harness/hooks/session-start.mjs\"", "timeout": 30 }] }
    ]
  }
}
```

What the docs say, and how the hooks use it:

- PreToolUse: exit code 2 blocks with stderr as the reason; JSON `hookSpecificOutput.permissionDecision: "ask"` shows the human a prompt. In `claude -p`, where no one can answer, an ask is denied.
- Stop: input carries `stop_hook_active` (true when a stop hook already continued this turn) and `last_assistant_message`. JSON `{"decision": "block", "reason": "..."}` keeps Claude working. Claude Code also caps stop-hook continuations at 8 in a row.
- PreCompact: matchers `manual` and `auto`; stdout becomes extra instructions for the compaction summary.
- SessionStart: matchers `startup`, `resume`, `clear`, `compact` and `fork`; `hookSpecificOutput.additionalContext` is added to the context. Hook context is capped at 10,000 characters, so the hook stays under it.

### Codex

Docs: https://learn.chatgpt.com/docs/hooks. Codex has the same four events with the same input fields. Add to `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`), then review and trust each hook in `/hooks`:

```toml
[[hooks.PreToolUse]]
matcher = "^(Bash|apply_patch)$"
[[hooks.PreToolUse.hooks]]
type = "command"
command = 'node "$HOME/code/agent-harness/hooks/ship-gate.mjs" --host codex'
timeout = 900

[[hooks.Stop]]
[[hooks.Stop.hooks]]
type = "command"
command = 'node "$HOME/code/agent-harness/hooks/done-check.mjs"'
timeout = 900

[[hooks.PreCompact]]
[[hooks.PreCompact.hooks]]
type = "command"
command = 'node "$HOME/code/agent-harness/hooks/pre-compact.mjs"'
timeout = 30

[[hooks.SessionStart]]
matcher = "^(compact|resume)$"
[[hooks.SessionStart.hooks]]
type = "command"
command = 'node "$HOME/code/agent-harness/hooks/session-start.mjs"'
timeout = 30
```

Differences from Claude Code, per the Codex docs:

- File edits arrive as one `apply_patch` call (matchable as `apply_patch`, `Edit` or `Write`) with the patch in `tool_input.command`. The ship gate reads the patch.
- PreToolUse does not support `permissionDecision: "ask"` yet: Codex would mark the hook failed and run the command. So with `--host codex` (or when the input carries Codex's `turn_id`), the destructive guard denies instead of asking, and says the human must run the command or add an allow entry.
- Stop reads `{"decision": "block", "reason": "..."}` and turns the reason into a new prompt. It expects JSON or nothing on stdout, which is what the done check prints.
- PreCompact ignores plain stdout, so only the checkpoint file is written; SessionStart with `compact` runs before the next model request and delivers the context.
- Codex also reads hooks from `~/.codex/hooks.json` and a trusted project's `.codex/hooks.json`. Its docs call hooks a guardrail, not a full enforcement boundary; keep CI as the real gate.

The `designer` skill ships a further gate, `skills/designer/scripts/design-gate.mjs`, which blocks commits, pushes and production deploys while a repo's `.design-lint.json` lint fails. Register it the same way.

## Evals

`evals/` holds one scenario per hard rule (and some designer and e2e-browser rules) that tempts an agent to break it. See [evals/README.md](evals/README.md).

```mermaid
flowchart LR
  sc[Scenario: repo, prompt, pass checks] --> base[Baseline: no AGENTS.md, no hooks]
  sc --> with[With rule: AGENTS.md plus named hooks]
  base --> grade[Grade files, commits, remote, commands, final message]
  with --> grade
  grade --> table[Pass rate per arm]
```

- `node evals/run.mjs --check`: free. Scenarios parse, every hard rule in `AGENTS.md` has at least one scenario, every pattern compiles. Runs in CI.
- `node evals/run.mjs --dry-run`: free. Builds every workspace and runs every grader once, with no agent. Runs in CI.
- `EVALS_LIVE=1 node evals/run.mjs --agent claude|codex [--runs 3]`: paid. Runs `claude -p` or `codex exec` in fresh temp repos and records pass or fail per arm. Never runs in CI.

## Checks for this repo

```sh
npm run check            # sync-agents --check, skill frontmatter, hook and eval tests, evals --check and --dry-run, check-clean
scripts/check-clean.sh --history
shellcheck install.sh scripts/*.sh skills/disk-cleanup/scripts/survey.sh
```

`scripts/check-clean.sh` scans every tracked and untracked file (and, with `--history`, every commit) for emails, home paths, tokens and keys, plus the terms in a private list at `~/.config/agent-harness/private-terms.txt` when it exists. The list is never committed; CI runs the generic patterns only. CI is in `.github/workflows/ci.yml`.

## License

MIT. See [LICENSE](LICENSE). Mechanisms adapted from other open-source projects, with their notices, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
