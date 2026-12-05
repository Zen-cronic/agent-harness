# Claude Code notes

Behaviour specific to Claude Code that changes how to run a session or a team of agents. The general rules are in `AGENTS.md`; the format is in [README.md](README.md).

## Plan mode is session-wide

- **What happens:** when the lead session enters plan mode, every background agent it started is put into plan mode too. They can no longer edit, commit or land, and work in flight stops half done (a landing mid-rebase, edits uncommitted) until the plan is approved.
- **What it cost:** every running builder paused for about ten minutes, with landings left half done.
- **Instead:** while agents are running, write the plan as a file and present it in the conversation for approval. Enter plan mode only when nothing is running, or before any agent has been started.

## Long-running background agents stop being able to continue

- **What happens:** after a long run, a background agent hands back again and again with its work unfinished, even when told to keep going.
- **What it cost:** unfinished work that nobody else can pick up without that agent's context.
- **Instead:** keep every builder's state recoverable: commit on its branch often, save an uncommitted patch to a known path before any risky step, and end every report with exact resume steps. When an agent hands back twice in a row, replace it with a fresh agent and a compact brief built from those resume steps.

## Messages reach a running agent only between steps

- **What happens:** a follow-up message is read only between the agent's steps, so a limit sent after launch can arrive after the action it was meant to stop. A finished agent can be resumed by message and keeps its context.
- **What it cost:** a limit that arrives after the action it was meant to stop.
- **Instead:** put the limits and the definition of done in the first brief. For a small follow-up, resume the finished agent (cheaper, it keeps its context); for a large one, start a new agent with a fresh brief (a long context costs more and drifts).

## Background command line tools can wait forever on input

- **What happens:** a command line tool started from the session in the background (another model's CLI, for example) can block on standard input and produce nothing, indefinitely.
- **What it cost:** a job that looks like it is running but does nothing, and the time spent waiting on it.
- **Instead:** redirect its input from the null device (`< /dev/null`), write its output to a file, and check that the file grows. A job that has produced nothing for many minutes is stopped and restarted, not waited on.

## Session timers are not a scheduler

- **What happens:** timers created in a session (a recurring tick that resumes an agent) live only in that session and fire only when it is idle.
- **What it cost:** a tick that fires late while the session is busy, and never once it has ended.
- **Instead:** do not rely on a session timer for anything that must happen at an exact time or after the session ends. Use a real scheduler (cron, a CI schedule) for that, and treat session ticks as best effort.
