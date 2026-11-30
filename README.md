# agent-harness

How one full-stack developer (TypeScript and Python) works every day with coding agents, packaged so Claude Code, Codex and OpenCode all follow the same rules. It holds:

- **Rules** in [AGENTS.md](AGENTS.md): read before writing, tests first, a retry cap of 3 with an attempts log, secrets only from the environment, and the checks to run before "done".
- **Skills** in `skills/`: one folder per task, in the [Agent Skills](https://agentskills.io) format (`SKILL.md` with a `name` and a `description` that says when to use it).
- **Workflows** in `workflows/`: skills chained into a spec-to-merge loop, an analytics-to-decision loop and a team-update loop.
- **Agents** in `agents/`: a fresh-context reviewer, a spec-only test writer, an acceptance judge and a design critic, rendered for each tool.
- **Hooks** in `hooks/`: a gate that blocks `git commit` and `git push` while tests fail or a secret is staged.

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

Project values live outside every repo, in `~/.config/agent-harness/<project>.json`, where `<project>` is the repository name. Copy [config.example.json](config.example.json) and fill only the blocks you use: check commands, the review bot, Slack and Discord, Notion, meeting folders, PostHog and Sentry. Tokens stay in environment variables; settings only name the variable.

## Skills

| Skill | Use it to |
|---|---|
| `spec-to-tests` | Turn a spec into acceptance tests and a requirement-to-test-to-code trace table, including the checks reviewers usually add |
| `change-request` | Handle a changed requirement: diff, impact, tests first, a `DECISIONS.md` entry |
| `attempts-log` | Log each approach in `ATTEMPTS.md`, read it before similar work, stop after 3 failed attempts |
| `security-pass` | gitleaks, semgrep, dependency audits, trivy, plus authz, rate-limit, validation and env-secret checks |
| `load-pass` | k6 load tests plus correctness under concurrency: races, transactions, unique constraints, idempotency, pools |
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
  ok -- yes --> checks[tests, compose-check, security-pass, load-pass, docs-pass]
  checks --> review[reviewer agent, fresh context]
  review --> accept
  accept[acceptance-judge] --> cs[commit-split]
  cs --> pr[pr-brief]
  pr --> merge[Human merge]
  change[Requirement change] --> cr[change-request]
  cr --> s2t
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

## Hooks

`hooks/ship-gate.mjs` is a PreToolUse hook on shell commands. When the command is `git commit` or `git push`, it runs the project's `commands.test` and secret scan (`commands.secret_scan`, or a built-in scan of the staged or unpushed diff) and blocks the command (exit code 2, with the reason on stderr) while either fails. Projects without settings are not affected.

**Claude Code** (docs: https://code.claude.com/docs/en/hooks). In `~/.claude/settings.json` or a project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/code/agent-harness/hooks/ship-gate.mjs\"", "timeout": 900 }
        ]
      }
    ]
  }
}
```

**Codex** (docs: https://learn.chatgpt.com/docs/hooks). Codex supports hooks with the same PreToolUse event, the same stdin fields and exit code 2 to block. Add it to `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`), then review and trust it in `/hooks`:

```toml
[[hooks.PreToolUse]]
matcher = "Bash"

[[hooks.PreToolUse.hooks]]
type = "command"
command = 'node "$HOME/code/agent-harness/hooks/ship-gate.mjs"'
timeout = 900
```

Codex also reads hooks from `~/.codex/hooks.json` and a trusted project's `.codex/hooks.json`. Its docs describe hooks as a guardrail, not a full enforcement boundary; keep CI as the real gate.

The `designer` skill ships a second gate, `skills/designer/scripts/design-gate.mjs`, which blocks commits, pushes and production deploys while a repo's `.design-lint.json` lint fails. Register it the same way.

## Checks for this repo

```sh
npm run check            # sync-agents --check, skill frontmatter, ship-gate tests, check-clean
scripts/check-clean.sh --history
shellcheck install.sh scripts/*.sh skills/disk-cleanup/scripts/survey.sh
```

`scripts/check-clean.sh` scans every tracked and untracked file (and, with `--history`, every commit) for emails, home paths, tokens and keys, plus the terms in a private list at `~/.config/agent-harness/private-terms.txt` when it exists. The list is never committed; CI runs the generic patterns only. CI is in `.github/workflows/ci.yml`.

## License

MIT. See [LICENSE](LICENSE).
