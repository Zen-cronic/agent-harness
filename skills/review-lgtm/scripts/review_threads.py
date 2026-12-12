#!/usr/bin/env python3
"""List a pull request's reviewer comments and whether each one has our reply.

Run from any checkout or worktree of the repository (the repo is inferred by `gh`):

    python3 -I review_threads.py [PR] [--json] [--all] [--bot-marker MARKER]

PR is a number, a URL, or omitted for the current branch's PR. "Us" is the `gh` account that
runs this, the one a reply would be posted as. Read-only: it only calls `gh` read commands.

It reports three kinds of reviewer comments, from humans, CODEOWNERS and external reviewers:

- Inline review threads, unresolved ones only unless --all. Each has the id to reply to, the
  author, path:line, and a status:
  - "needs reply": we never replied, or the reviewer wrote again after our last reply;
  - "replied": our comment is the last one, so it waits on the reviewer;
  - "resolved": only with --all.
- Review bodies (the summary text of a review) from others.
- Conversation comments from others.

Review bodies and conversation comments have no threads, so for them it only says whether we
posted anything after them. Comments by bots are kept but marked; the review bot's own
reviews (those with its marker) are left out, since the LGTM loop handles them.
"""

import argparse
import json
import os
import re
import subprocess
import sys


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
    return dict((settings.get("github") or {}).get("review_bot") or {})


DEFAULT_MARKER = load_bot_settings().get("marker", "<!-- ai-review:v1")
THREADS_QUERY = (
    "query($o:String!,$r:String!,$n:Int!,$after:String){repository(owner:$o,name:$r){pullRequest(number:$n){"
    "reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor}nodes{isResolved isOutdated path line "
    "originalLine comments(first:100){nodes{databaseId url createdAt body author{__typename login}}}}}}}}"
)


def run(args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(args[:3])}…\n{result.stderr.strip()}")
    return result.stdout


def gh_json(args):
    return json.loads(run(["gh", *args]) or "null")


def rest_list(path):
    """Every item of a paginated REST list, 100 per page."""
    items, page = [], 1
    while True:
        batch = gh_json(["api", f"{path}?per_page=100&page={page}"]) or []
        items.extend(batch)
        if len(batch) < 100:
            return items
        page += 1


def excerpt(body, size=160):
    text = re.sub(r"\s+", " ", body or "").strip()
    return text if len(text) <= size else text[: size - 1] + "…"


def is_bot(login, typename="", body="", marker=DEFAULT_MARKER):
    return typename == "Bot" or login.endswith("[bot]") or marker in (body or "")


def review_threads(owner, name, number):
    nodes, after = [], None
    while True:
        args = ["api", "graphql", "-f", f"query={THREADS_QUERY}", "-F", f"o={owner}", "-F", f"r={name}",
                "-F", f"n={number}"]
        if after:
            args += ["-f", f"after={after}"]
        page = gh_json(args)["data"]["repository"]["pullRequest"]["reviewThreads"]
        nodes.extend(page["nodes"])
        if not page["pageInfo"]["hasNextPage"]:
            return nodes
        after = page["pageInfo"]["endCursor"]


def thread_entry(node, me, owner, name, number, marker):
    comments = node["comments"]["nodes"]
    if not comments:
        return None
    first, last = comments[0], comments[-1]
    login = lambda c: (c.get("author") or {}).get("login") or "ghost"  # noqa: E731
    others = [c for c in comments if login(c) != me]
    if not others:
        return None  # a thread we started that nobody answered: nothing to reply to
    ours = [c for c in comments if login(c) == me]
    if node["isResolved"]:
        status = "resolved"
    elif login(last) == me:
        status = "replied"
    else:
        status = "needs reply"
    line = node.get("line") or node.get("originalLine")
    top = first["databaseId"]
    return {
        "status": status,
        "comment_id": top,
        "url": first["url"],
        "author": login(first),
        "bot": is_bot(login(first), (first.get("author") or {}).get("__typename", ""), first.get("body"), marker),
        "path": node.get("path"),
        "line": line,
        "outdated": node["isOutdated"],
        "comments": len(comments),
        "our_replies": len(ours),
        "last_author": login(last),
        "last_at": last["createdAt"],
        "excerpt": excerpt(first.get("body")),
        "last_reply_excerpt": excerpt(ours[-1]["body"], 100) if ours else "",
        "reply_command": f"gh api -X POST repos/{owner}/{name}/pulls/{number}/comments/{top}/replies -f body=...",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("pr", nargs="?", default="")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--all", action="store_true", help="include resolved threads")
    parser.add_argument("--bot-marker", default=DEFAULT_MARKER)
    args = parser.parse_args()

    pr = gh_json(["pr", "view", "--json", "number,url,author"] + ([args.pr] if args.pr else []))
    owner, name = re.match(r"https://github.com/([^/]+)/([^/]+)/pull/", pr["url"]).groups()
    number = pr["number"]
    me = run(["gh", "api", "user", "--jq", ".login"]).strip()

    threads = []
    for node in review_threads(owner, name, number):
        entry = thread_entry(node, me, owner, name, number, args.bot_marker)
        if entry and (args.all or entry["status"] != "resolved"):
            threads.append(entry)
    order = {"needs reply": 0, "replied": 1, "resolved": 2}
    threads.sort(key=lambda t: (order[t["status"]], t["bot"], t["path"] or "", t["line"] or 0))

    reviews = rest_list(f"repos/{owner}/{name}/pulls/{number}/reviews")
    issue_comments = rest_list(f"repos/{owner}/{name}/issues/{number}/comments")
    # Anything we wrote, anywhere on the PR, with its time: a later one may answer a summary.
    our_times = [c["created_at"] for c in issue_comments if c["user"]["login"] == me]
    our_times += [r["submitted_at"] for r in reviews if r["user"]["login"] == me and r.get("submitted_at")]

    def answered_after(when):
        return any(t > when for t in our_times)

    review_bodies = [
        {
            "review_id": r["id"],
            "url": r["html_url"],
            "author": r["user"]["login"],
            "bot": is_bot(r["user"]["login"], r["user"].get("type", ""), r.get("body"), args.bot_marker),
            "state": r["state"],
            "submitted_at": r.get("submitted_at"),
            "we_posted_after": answered_after(r.get("submitted_at") or ""),
            "excerpt": excerpt(r.get("body")),
        }
        for r in reviews
        if r["user"]["login"] != me and (r.get("body") or "").strip() and args.bot_marker not in r["body"]
    ]
    conversation = [
        {
            "comment_id": c["id"],
            "url": c["html_url"],
            "author": c["user"]["login"],
            "bot": is_bot(c["user"]["login"], c["user"].get("type", ""), c.get("body"), args.bot_marker),
            "created_at": c["created_at"],
            "we_posted_after": answered_after(c["created_at"]),
            "excerpt": excerpt(c.get("body")),
        }
        for c in issue_comments
        if c["user"]["login"] != me and args.bot_marker not in (c.get("body") or "")
    ]

    report = {
        "pr": number,
        "url": pr["url"],
        "viewer": me,
        "pr_author": (pr.get("author") or {}).get("login"),
        "threads": threads,
        "counts": {s: sum(1 for t in threads if t["status"] == s) for s in order},
        "review_bodies": review_bodies,
        "conversation_comments": conversation,
    }
    if args.json:
        print(json.dumps(report, indent=2))
        return
    print_markdown(report)


def cell(text):
    return (text or "").replace("|", "\\|")


def print_markdown(r):
    c = r["counts"]
    print(f"## Reviewer comments on PR #{r['pr']}\n{r['url']}  replying as `{r['viewer']}`")
    print(f"\n**Inline threads:** {c['needs reply']} need a reply, {c['replied']} replied (waiting on the reviewer)"
          + (f", {c['resolved']} resolved" if c["resolved"] else ""))
    if r["threads"]:
        print("\n| Status | Comment id | Author | Where | Our replies | Comment |")
        print("| --- | --- | --- | --- | --- | --- |")
        for t in r["threads"]:
            where = f"`{t['path']}:{t['line']}`" if t["path"] else ""
            where += " (outdated)" if t["outdated"] else ""
            author = t["author"] + (" (bot)" if t["bot"] else "")
            print(f"| {t['status']} | [{t['comment_id']}]({t['url']}) | {author} | {where} | {t['our_replies']} "
                  f"| {cell(t['excerpt'])} |")
        print("\nReply in a thread: `gh api -X POST repos/<owner>/<repo>/pulls/<N>/comments/<comment id>/replies "
              "-f body=...` (`reply_command` in `--json`).")
    if r["review_bodies"]:
        print("\n**Review bodies from others:**")
        for b in r["review_bodies"]:
            later = "we posted after it" if b["we_posted_after"] else "nothing from us after it"
            print(f"- [{b['state']}]({b['url']}) by {b['author']}{' (bot)' if b['bot'] else ''}, "
                  f"{b['submitted_at']}, {later}: {b['excerpt']}")
    if r["conversation_comments"]:
        print("\n**Conversation comments from others:**")
        for k in r["conversation_comments"]:
            later = "we posted after it" if k["we_posted_after"] else "nothing from us after it"
            print(f"- [{k['comment_id']}]({k['url']}) by {k['author']}{' (bot)' if k['bot'] else ''}, "
                  f"{k['created_at']}, {later}: {k['excerpt']}")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as error:  # noqa: BLE001 - report, don't traceback, in an agent loop
        print(f"review_threads.py failed: {error}", file=sys.stderr)
        sys.exit(1)
