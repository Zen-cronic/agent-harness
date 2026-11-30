#!/usr/bin/env python3
"""Block until the review bot has reviewed the PR's current head, then print one line and exit.

    python3 -I wait_review.py [PR] [--interval 60] [--timeout 1740] [--bot-marker MARKER]

Exit codes: 0 LGTM, 10 findings (or an unparsed review), 3 PR closed or merged, 4 PR is a draft
(the bot never reviews drafts), 2 timeout.
If someone pushes while it waits, it follows the new head. Read-only.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time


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



def snapshot(pr, marker):
    args = ["gh", "pr", "view", "--json", "state,isDraft,headRefOid,reviews"] + ([pr] if pr else [])
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode != 0:
        return None
    data = json.loads(result.stdout)
    head = data["headRefOid"]
    if data["isDraft"] and data["state"] == "OPEN":
        return "DRAFT", head, None, 0
    for review in reversed(data["reviews"]):
        body = review.get("body") or ""
        if marker not in body:
            continue
        match = re.search(r"head=([0-9a-f]{40})", body)
        reviewed = match.group(1) if match else (review.get("commit") or {}).get("oid", "")
        if reviewed == head:
            text = body.split("<!--")[0]
            findings = len(re.findall(r"^\s*-\s+\*\*\[P\d\]", text, re.MULTILINE))
            return data["state"], head, ("lgtm" if findings == 0 and re.search(r"\bLGTM\b", text) else "findings"), findings
    return data["state"], head, None, 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("pr", nargs="?", default="")
    parser.add_argument("--interval", type=int, default=60)
    parser.add_argument("--timeout", type=int, default=1740)
    parser.add_argument("--bot-marker", default=DEFAULT_MARKER)
    args = parser.parse_args()

    deadline = time.monotonic() + args.timeout
    while True:
        snap = snapshot(args.pr, args.bot_marker)
        if snap:
            state, head, outcome, count = snap
            if state == "DRAFT":
                print(f"PR is a draft; the review bot only reviews PRs that are ready for review "
                      f"(head {head[:8]}). Mark it ready, with the author's OK, then wait again.")
                sys.exit(4)
            if state != "OPEN":
                print(f"PR is {state.lower()}; stopping.")
                sys.exit(3)
            if outcome == "lgtm":
                print(f"review bot: LGTM on {head[:8]}")
                sys.exit(0)
            if outcome == "findings":
                print(f"review bot: {count} finding(s) on {head[:8]}; run review_state.py for details")
                sys.exit(10)
        if time.monotonic() >= deadline:
            print("no review of the current head before the timeout; run bot_last_seen.py to check "
                  "whether the bot is down or this PR is skipped (draft, skip label, oversized)")
            sys.exit(2)
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
