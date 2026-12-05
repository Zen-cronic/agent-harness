# Tool-specific notes

`AGENTS.md` holds the rules every coding tool follows. This folder holds what is true of one tool only: behaviour that changes how a session or a team of agents should be run in that tool. One file per tool. Each note says what happens, what it cost once, and what to do instead.

| Tool | Notes |
|---|---|
| Claude Code | [claude-code.md](claude-code.md) (plan mode, background agents, the recurring tick, reaching signal sources, calling Codex as the second tool) |
| Codex | [codex.md](codex.md) (calling Claude Code as the second tool) |
| OpenCode | [opencode.md](opencode.md) |

Add a note when a tool's own behaviour, not a project, caused the cost. Keep it general: no project names, paths or dates.
