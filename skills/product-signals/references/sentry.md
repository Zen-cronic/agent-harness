# Sentry: access and queries

Checked against Sentry's docs on 2026-11-29. Re-check before relying on a tool name or parameter.

## MCP server

- URL: `https://mcp.sentry.dev/mcp`, OAuth. Docs: https://mcp.sentry.dev (source: https://github.com/getsentry/toolkit)
- Claude Code: `claude mcp add --transport http sentry https://mcp.sentry.dev/mcp`, then `/mcp` if the login does not open.
- Codex: `codex mcp add sentry --url https://mcp.sentry.dev/mcp`, or in `~/.codex/config.toml`:

  ```toml
  [mcp_servers.sentry]
  url = "https://mcp.sentry.dev/mcp"
  ```

- Scope to one org or project with the URL path: `https://mcp.sentry.dev/mcp/<org>/<project>`.
- Tools for this skill: `search_issues`, `get_issue_details`, `search_issue_events`, `get_event_stacktrace`, `find_releases`, `get_release_details`, `find_projects`. Do not call `update_issue`.

## CLI

- The newer `sentry` CLI (https://cli.sentry.dev/getting-started/): install with `brew install getsentry/tools/sentry` or `npm install -g sentry`. Log in with `sentry auth`. Issues: `sentry issue list <org>/<project> --query "is:unresolved" --sort user --period 7d -n 20` (https://cli.sentry.dev/commands/issue/).
- The older `sentry-cli` (https://docs.sentry.io/cli/installation/, https://docs.sentry.io/cli/configuration/): `brew install getsentry/tools/sentry-cli`. Auth with `SENTRY_AUTH_TOKEN`, plus `SENTRY_ORG` and `SENTRY_PROJECT`. `sentry-cli issues list --query "is:unresolved"` and `sentry-cli releases list`.

## REST API

- Base: `https://sentry.io/api/0/`, or the regional `https://us.sentry.io/api/0/` and `https://de.sentry.io/api/0/`. Auth: `Authorization: Bearer <token>`. https://docs.sentry.io/api/
- Issues: `GET /api/0/organizations/{org}/issues/` with `query` (default `is:unresolved`), `sort` (`date`, `freq`, `inbox`, `new`, `recommended`, `trends`, `user`), `statsPeriod` (`24h`, `14d`), `environment`, `project`, `limit` (max 100), `cursor`. Scope `event:read`. https://docs.sentry.io/api/events/list-an-organizations-issues/
- One issue: `GET /api/0/organizations/{org}/issues/{issue_id}/`. https://docs.sentry.io/api/events/retrieve-an-issue/
- Releases: `GET /api/0/organizations/{org}/releases/`. https://docs.sentry.io/api/releases/list-an-organizations-releases/
- Release health: `GET /api/0/organizations/{org}/sessions/` with `field` (`sum(session)`, `count_unique(user)`, `crash_free_rate(session)`, `crash_free_rate(user)`, `crash_rate(session)`), `groupBy` (`project`, `release`, `environment`, `session.status`), `statsPeriod` and `interval` (minimum `1h`). Scope `org:read`. https://docs.sentry.io/api/releases/retrieve-release-health-session-statistics/

`scripts/fetch_signals.py sentry-issues`, `sentry-issue`, `sentry-health` and `sentry-releases` wrap these.

## Searches

Issue search syntax: https://docs.sentry.io/concepts/search/searchable-properties/issues/

| Want | Search |
|---|---|
| New in the window | `is:unresolved firstSeen:-7d`, sorted by `user` |
| Seen again recently | `is:unresolved lastSeen:-7d`, then keep issues whose status history shows a regression (`substatus` of `regressed` in the issue payload) |
| Top by users affected | `is:unresolved`, `sort=user` |
| Unassigned and loud | `is:unresolved is:unassigned`, `sort=freq` |

The search-syntax page does not list an `is:regressed` filter, so read regressions from each issue's `substatus` (or the MCP's issue details) rather than relying on a search term.

## Release health in the fix list

Report crash-free sessions and users for the newest release and the one before, with the session counts, so a small release does not look like a big change. A drop of more than about one point with at least a few hundred sessions is worth an item. Below that, mention it in the summary only.
