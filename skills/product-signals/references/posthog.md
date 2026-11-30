# PostHog: access and queries

Checked against PostHog's docs on 2026-11-29. Re-check before relying on a tool name or limit.

## MCP server

- URL: `https://mcp.posthog.com/mcp`. The login routes you to the US or EU region. Docs: https://posthog.com/docs/model-context-protocol
- Claude Code: `claude mcp add --transport http posthog https://mcp.posthog.com/mcp -s user`, then log in on first use. https://posthog.com/docs/model-context-protocol/claude-code
- Codex: `codex mcp add posthog --url https://mcp.posthog.com/mcp` (Codex handles the OAuth login). https://posthog.com/docs/model-context-protocol/codex
- Auth: OAuth is recommended. Without OAuth, a personal API key made with the "MCP Server" preset, sent as `Authorization: Bearer <key>`.
- Useful URL options (https://posthog.com/docs/model-context-protocol/faq): `?readonly=true` for read-only tools; `?features=insights,sql,flags,experiments,error_tracking` to limit the tool set; `project_id=<id>` (or the `x-posthog-project-id` header) to pin a project.
- In CLI mode (the default for Claude Code and Codex) the server exposes one `exec` tool that runs `search <x>`, `info <tool>` and `call <tool> {json}`.

Tools for this skill (https://posthog.com/docs/model-context-protocol/tools):

| Need | Tool |
|---|---|
| Funnels, retention, trends | `query-funnel`, `query-retention`, `query-trends` (and `query-lifecycle`, `query-paths`) |
| Saved insights | `insights-list`, `insight-get`, `insight-query` |
| SQL | `execute-sql`, with `read-data-schema` for table and column names |
| Feature flags | `feature-flag-get-all`, `feature-flag-get-definition`, `feature-flags-status-retrieve` |
| Experiments | `experiment-list`, `experiment-get`, `experiment-results-get` |
| Error tracking | `query-error-tracking-issues-list`, `query-error-tracking-issue`, `query-error-tracking-issue-events` |

Do not call the create, update, enable, disable, launch, end or ship tools.

## CLI

`posthog-cli` is official (https://posthog.com/docs/cli). Install with `npm install -g @posthog/cli` or `brew install posthog/tap/posthog-cli`. For headless use set `POSTHOG_CLI_HOST`, `POSTHOG_CLI_PROJECT_ID` and `POSTHOG_CLI_API_KEY`. `posthog-cli api search <x>` and `posthog-cli api --agent-help` explore the API and the same tool catalog as the MCP, including SQL.

## REST API

- Hosts: `https://us.posthog.com` or `https://eu.posthog.com`. Auth: `Authorization: Bearer $POSTHOG_PERSONAL_API_KEY`. https://posthog.com/docs/api
- Query: `POST /api/projects/:project_id/query/` with `{"query": {"kind": "HogQLQuery", "query": "<sql>"}, "name": "<label>"}`. Needs the Query Read scope. Default 100 rows, up to 50,000 with an explicit `LIMIT`. `OFFSET` is refused for personal keys: page on `timestamp` instead. https://posthog.com/docs/api/queries
- Query limits: per project 240 per minute, 2,400 per hour, 3 concurrent, 10 seconds per query. A `429 api_queries_budget_exceeded` carries `Retry-After`.
- Other limits: analytics endpoints 240 per minute and 1,200 per hour per key; other endpoints 480 per minute.
- Read endpoints: `/api/projects/:id/feature_flags/` (https://posthog.com/docs/api/feature-flags), `/experiments/` (https://posthog.com/docs/api/experiments), `/insights/` (https://posthog.com/docs/api/insights).

`scripts/fetch_signals.py posthog-sql --sql "..."` wraps the query endpoint.

## HogQL starting points

Replace event names with the project's own (`posthog.key_events`). Keep the window explicit.

Trend with baseline:

```sql
select event,
  countIf(timestamp >= now() - interval 7 day) as this_week,
  countIf(timestamp < now() - interval 7 day) as last_week
from events
where timestamp >= now() - interval 14 day and event in ('signed_up', 'activated')
group by event
```

Sessions with errors (error tracking stores errors as `$exception` events; https://posthog.com/docs/error-tracking/issues-and-exceptions and https://posthog.com/learn/error-tracking/pocket-guide/querying-exceptions). There is no built-in crash-free metric, so compute it:

```sql
with errored as (
  select distinct `$session_id` as sid from events
  where event = '$exception' and properties.$exception_handled = false
    and timestamp >= now() - interval 7 day
)
select count() as sessions,
  countIf(session_id in (select sid from errored)) as sessions_with_errors,
  round(100 * (1 - sessions_with_errors / sessions), 2) as error_free_pct
from sessions
where $start_timestamp >= now() - interval 7 day
```

Funnels and retention are easier and more reliable through `query-funnel` and `query-retention` (or a `FunnelsQuery` / `RetentionQuery` body on the query endpoint) than hand-written SQL. Link the saved insight in `evidence.link`.
