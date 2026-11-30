#!/usr/bin/env python3
"""Read PostHog and Sentry through their REST APIs when no MCP server is connected. Read-only.

    python3 -I fetch_signals.py posthog-sql --sql "select count() from events where timestamp > now() - interval 7 day"
    python3 -I fetch_signals.py posthog-flags
    python3 -I fetch_signals.py posthog-experiments
    python3 -I fetch_signals.py posthog-insights [--search TEXT]
    python3 -I fetch_signals.py sentry-issues [--query "is:unresolved"] [--sort user|freq|new|date|trends] [--period 14d] [--limit 25]
    python3 -I fetch_signals.py sentry-issue ISSUE_ID
    python3 -I fetch_signals.py sentry-health [--period 14d] [--group-by release]
    python3 -I fetch_signals.py sentry-releases [--limit 10]

Settings come from ~/.config/agent-harness/<project>.json (posthog.host, posthog.project_id,
posthog.api_key_env, sentry.base_url, sentry.org, sentry.projects, sentry.environment,
sentry.token_env). Tokens are read from the named environment variables and never printed.
Prints JSON to stdout. Standard library only.

API docs: https://posthog.com/docs/api, https://posthog.com/docs/api/queries,
https://docs.sentry.io/api/, https://docs.sentry.io/api/events/list-an-organizations-issues/,
https://docs.sentry.io/api/releases/retrieve-release-health-session-statistics/
"""

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request


def project_name():
    out = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True).stdout.strip()
    if out.endswith("/.git"):
        return os.path.basename(os.path.dirname(out))
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
    return os.path.basename(top or os.getcwd())


def settings():
    folder = os.environ.get("AGENT_HARNESS_CONFIG_DIR") or os.path.expanduser("~/.config/agent-harness")
    path = os.path.join(folder, f"{project_name()}.json")
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        sys.exit(f"No settings at {path}. Copy config.example.json there and fill the posthog or sentry block.")


def need(block, key, where):
    value = block.get(key)
    if not value:
        sys.exit(f"Missing {where}.{key} in the settings file.")
    return value


def token(env_name):
    value = os.environ.get(env_name)
    if not value:
        sys.exit(f"Set the environment variable {env_name} to a read-only API token, then retry.")
    return value


def call(url, auth, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method="POST" if data else "GET", headers={
        "Authorization": auth, "Content-Type": "application/json", "User-Agent": "agent-harness"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            text = response.read().decode()
            link = response.headers.get("Link", "")
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")[:300]
        retry = error.headers.get("Retry-After")
        sys.exit(f"HTTP {error.code} from {urllib.parse.urlsplit(url).netloc}: {detail}"
                 + (f" (retry after {retry}s)" if retry else ""))
    except urllib.error.URLError as error:
        sys.exit(f"Could not reach {urllib.parse.urlsplit(url).netloc}: {error.reason}")
    return json.loads(text or "null"), link


def posthog(args, cfg):
    ph = cfg.get("posthog") or {}
    host = ph.get("host", "https://us.posthog.com").rstrip("/")
    pid = need(ph, "project_id", "posthog")
    auth = "Bearer " + token(ph.get("api_key_env", "POSTHOG_PERSONAL_API_KEY"))
    base = f"{host}/api/projects/{pid}"
    if args.command == "posthog-sql":
        body = {"query": {"kind": "HogQLQuery", "query": args.sql}, "name": "agent-harness product-signals"}
        result, _ = call(f"{base}/query/", auth, body)
        return {"columns": result.get("columns"), "results": result.get("results"), "query": args.sql,
                "link": f"{host}/project/{pid}/sql"}
    if args.command == "posthog-flags":
        result, _ = call(f"{base}/feature_flags/?limit=200", auth)
        return [{"key": f.get("key"), "active": f.get("active"), "rollout": f.get("rollout_percentage"),
                 "filters": f.get("filters"), "updated_at": f.get("updated_at")} for f in result.get("results", [])]
    if args.command == "posthog-experiments":
        result, _ = call(f"{base}/experiments/?limit=100", auth)
        return [{"id": e.get("id"), "name": e.get("name"), "feature_flag_key": e.get("feature_flag_key"),
                 "start_date": e.get("start_date"), "end_date": e.get("end_date"),
                 "link": f"{host}/project/{pid}/experiments/{e.get('id')}"} for e in result.get("results", [])]
    if args.command == "posthog-insights":
        query = "?limit=50" + (f"&search={urllib.parse.quote(args.search)}" if args.search else "")
        result, _ = call(f"{base}/insights/{query}", auth)
        return [{"id": i.get("id"), "short_id": i.get("short_id"), "name": i.get("name"),
                 "link": f"{host}/project/{pid}/insights/{i.get('short_id')}"} for i in result.get("results", [])]
    return None


def sentry(args, cfg):
    se = cfg.get("sentry") or {}
    base = se.get("base_url", "https://sentry.io").rstrip("/")
    org = need(se, "org", "sentry")
    auth = "Bearer " + token(se.get("token_env", "SENTRY_AUTH_TOKEN"))
    api = f"{base}/api/0/organizations/{org}"
    env = se.get("environment")
    common = []
    if env:
        common.append(("environment", env))
    if args.command == "sentry-issues":
        params = [("query", args.query), ("sort", args.sort), ("statsPeriod", args.period), ("limit", str(args.limit))] + common
        result, _ = call(f"{api}/issues/?{urllib.parse.urlencode(params)}", auth)
        return [{"id": i.get("id"), "shortId": i.get("shortId"), "title": i.get("title"), "culprit": i.get("culprit"),
                 "level": i.get("level"), "status": i.get("status"), "substatus": i.get("substatus"),
                 "count": i.get("count"), "userCount": i.get("userCount"), "firstSeen": i.get("firstSeen"),
                 "lastSeen": i.get("lastSeen"), "permalink": i.get("permalink")} for i in result or []]
    if args.command == "sentry-issue":
        result, _ = call(f"{api}/issues/{args.issue_id}/", auth)
        keep = ("id", "shortId", "title", "culprit", "level", "status", "substatus", "count", "userCount",
                "firstSeen", "lastSeen", "permalink", "firstRelease", "lastRelease", "tags")
        return {k: result.get(k) for k in keep}
    if args.command == "sentry-health":
        params = [("field", "sum(session)"), ("field", "crash_free_rate(session)"), ("field", "crash_free_rate(user)"),
                  ("field", "count_unique(user)"), ("statsPeriod", args.period), ("interval", "1d"),
                  ("groupBy", args.group_by)] + common
        result, _ = call(f"{api}/sessions/?{urllib.parse.urlencode(params)}", auth)
        return {"groups": [{"by": g.get("by"), "totals": g.get("totals")} for g in (result or {}).get("groups", [])],
                "start": (result or {}).get("start"), "end": (result or {}).get("end")}
    if args.command == "sentry-releases":
        result, _ = call(f"{api}/releases/?per_page={args.limit}", auth)
        return [{"version": r.get("version"), "dateCreated": r.get("dateCreated"), "newGroups": r.get("newGroups"),
                 "projects": [p.get("slug") for p in r.get("projects", [])]} for r in result or []]
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("posthog-sql").add_argument("--sql", required=True)
    sub.add_parser("posthog-flags")
    sub.add_parser("posthog-experiments")
    sub.add_parser("posthog-insights").add_argument("--search")
    issues = sub.add_parser("sentry-issues")
    issues.add_argument("--query", default="is:unresolved")
    issues.add_argument("--sort", default="user", choices=["user", "freq", "new", "date", "trends", "recommended", "inbox"])
    issues.add_argument("--period", default="14d")
    issues.add_argument("--limit", type=int, default=25)
    sub.add_parser("sentry-issue").add_argument("issue_id")
    health = sub.add_parser("sentry-health")
    health.add_argument("--period", default="14d")
    health.add_argument("--group-by", default="release", choices=["release", "project", "environment", "session.status"])
    sub.add_parser("sentry-releases").add_argument("--limit", type=int, default=10)
    args = parser.parse_args()

    cfg = settings()
    out = posthog(args, cfg) if args.command.startswith("posthog") else sentry(args, cfg)
    json.dump(out, sys.stdout, indent=2)
    print()


if __name__ == "__main__":
    main()
