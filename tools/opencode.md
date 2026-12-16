# OpenCode notes

Behaviour specific to OpenCode that changes how to run it. Each note: what happens, what it cost once, what to do instead. None yet; see [README.md](README.md) for the format, and [claude-code.md](claude-code.md) for an example.

## Agents and the build loop (2026-12-16)

- **Agents:** `node scripts/sync-agents.mjs` renders each agent to `.opencode/agents/<name>.md` (`mode: subagent`; edit denied for read-only agents), and `./install.sh global` links them into `~/.config/opencode/agents/`. OpenCode reads skills from `~/.agents/skills` and `~/.claude/skills`, so `product-build` needs nothing extra.
- **The loop:** OpenCode subagents can't start their own subagents, and they run in the background, so the main session coordinates `product-build` the same way Claude Code does. For the second-model review, call `scripts/review.sh` (Codex CLI) or the Claude Code CLI.
- **T3 Code** and other front ends run these CLIs, so they use whatever the CLI has installed.
