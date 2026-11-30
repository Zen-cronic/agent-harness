#!/usr/bin/env python3
"""Report when the review bot last posted anywhere in this repo, and which open PRs await it.

    python3 -I bot_last_seen.py [--prs 15] [--bot-marker MARKER]

Checks the most recently updated PRs. Use it when a wait times out, to tell "bot is down or
backlogged" from "this PR is skipped" (draft, skip label, oversized diff). Read-only.
"""

import argparse
import datetime
import json
import os
import re
import subprocess


def _project_name():
    out = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True).stdout.strip()
    if out.endswith("/.git"):
        return os.path.basename(os.path.dirname(out))
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
    return os.path.basename(top or os.getcwd())


def load_bot_settings():
    """github.review_bot from ~/.config/agent-harness/<project>.json (AGENT_HARNESS_CONFIG_DIR overrides
    the folder). Returns {} when the file or block is missing."""
    folder = os.environ.get("AGENT_HARNESS_CONFIG_DIR") or os.path.expanduser("~/.config/agent-harness")
    try:
        with open(os.path.join(folder, f"{_project_name()}.json")) as handle:
            settings = json.load(handle)
    except (OSError, ValueError):
        return {}
    github = settings.get("github") or {}
    bot = dict(github.get("review_bot") or {})
    for key in ("sensitive_paths", "ui_paths"):
        if github.get(key):
            bot[key] = github[key]
    return bot


BOT = load_bot_settings()
DEFAULT_MARKER = BOT.get("marker", "<!-- ai-review:v1")
SKIP_LABEL = BOT.get("skip_label", "no-bot-review")



def gh(args):
    result = subprocess.run(["gh", *args], capture_output=True, text=True)
    return json.loads(result.stdout) if result.returncode == 0 and result.stdout.strip() else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--prs", type=int, default=15)
    parser.add_argument("--bot-marker", default=DEFAULT_MARKER)
    args = parser.parse_args()

    repo = gh(["repo", "view", "--json", "nameWithOwner"])["nameWithOwner"]
    prs = gh(["api", f"repos/{repo}/pulls?state=all&sort=updated&direction=desc&per_page={args.prs}"]) or []
    last = None
    waiting = []
    for pr in prs:
        reviews = gh(["api", f"repos/{repo}/pulls/{pr['number']}/reviews?per_page=100"]) or []
        bot = [r for r in reviews if args.bot_marker in (r.get("body") or "")]
        for review in bot:
            if not last or review["submitted_at"] > last[0]:
                last = (review["submitted_at"], pr["number"])
        if pr["state"] == "open":
            head = pr["head"]["sha"]
            reviewed = any(re.search(rf"head={head}", r.get("body") or "") for r in bot)
            labels = [label["name"] for label in pr.get("labels") or []]
            if not reviewed:
                why = "draft" if pr.get("draft") else (f"{SKIP_LABEL} label" if SKIP_LABEL in labels else "")
                waiting.append(f"#{pr['number']} head {head[:8]} pushed/updated {pr['updated_at']}"
                               + (f" (skipped: {why})" if why else ""))
    now = datetime.datetime.now(datetime.timezone.utc)
    if last:
        age = now - datetime.datetime.fromisoformat(last[0].replace("Z", "+00:00"))
        hours = age.total_seconds() / 3600
        print(f"bot last reviewed: {last[0]} on #{last[1]} ({hours:.1f} h ago)")
    else:
        print(f"no bot review found in the {args.prs} most recently updated PRs")
    print("open PRs whose current head has no bot review:" if waiting else "every open PR head is reviewed")
    for line in waiting:
        print(f"- {line}")


if __name__ == "__main__":
    main()
