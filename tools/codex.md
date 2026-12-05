# Codex notes

Behaviour specific to Codex that changes how to run it. Each note: what happens, what it cost once, what to do instead. See [README.md](README.md) for the format, and [claude-code.md](claude-code.md) for an example.

## Calling Claude Code as the second tool

An owner running in Codex calls the Claude Code CLI for its independent contract and concurrency test (`workflows/feature-to-merge.md`, "One owner per sub-feature"). Flags checked against `claude --help` (2.1), not yet run from inside Codex:

```sh
cd <empty working folder> && claude -p "<brief: the spec section, the base URL, the scenarios; nothing else>" \
  --permission-mode acceptEdits --output-format text \
  < /dev/null > <report file> 2>&1 &
```

- `< /dev/null` stops it waiting on input; check that the report file grows.
- BLANK, to fill in from a real run: which tool permissions it needs to send requests to the stack (`--allowedTools`), and whether the Codex sandbox lets it reach the network.

## Scheduling the conformance loop's tick

Updated 2026-12-05. In an active session, run the [spec conformance loop](../workflows/spec-conformance-loop.md) now. Record the next due time and lock signal in the private log. Wait in short interruptible intervals and check for lock or operator updates on waking. When due, run one round on the latest snapshot. After a session restart, read the log and coalesce missed ticks into one current pass.

## Reaching signal sources

BLANK, to fill in from a real run: how a Codex session reaches an error tracker, product analytics or a tracing backend (MCP servers in its config, or command line clients), and how to keep that access read-only.

## Scheduling the docs-keeper tick

BLANK, to fill in from a real run: how a Codex session resumes the docs keeper every 15 to 20 minutes.
