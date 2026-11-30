#!/usr/bin/env python3
"""Edit a PR description without clobbering anyone else's changes.

    python3 -I pr_body.py fetch PR --out BASE.md [--repo OWNER/NAME]
    python3 -I pr_body.py apply PR --base BASE.md --edits EDITS.json --out AFTER.md [--write]
    python3 -I pr_body.py replace PR --base BASE.md --body NEW.md [--write]

`apply` takes a JSON list of {"old": ..., "new": ...} edits. Each `old` must occur exactly
once in BASE (or exactly `count` times when an edit sets "count"), otherwise nothing is
written. To insert a section, use a unique heading as `old` and put the section before it
in `new`. Without --write, both commands only print a diff (dry run).

With --write, the live body is fetched again and must equal BASE byte for byte before
`gh pr edit --body-file` runs, and the result is fetched and checked afterwards. Why: an
earlier run reused a stale AFTER file when its replace step failed, and overwrote newer text
by another agent. Here AFTER is deleted before it is rebuilt, and edits only run after every
replacement succeeded.
"""

import argparse
import difflib
import json
import os
import subprocess
import sys


def run_gh(*args):
    result = subprocess.run(["gh", *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"gh {' '.join(args[:3])} failed: {result.stderr.strip()}. Check `gh auth status` and the PR number.")
    return result.stdout


def live_body(pr, repo):
    args = ["pr", "view", pr, "--json", "body"]
    if repo:
        args += ["--repo", repo]
    return json.loads(run_gh(*args))["body"] or ""


def same(left, right):
    # GitHub may drop trailing newlines and convert line endings; nothing else counts as equal.
    return left.replace("\r\n", "\n").rstrip("\n") == right.replace("\r\n", "\n").rstrip("\n")


def show_diff(before, after, label):
    lines = list(difflib.unified_diff(before.splitlines(), after.splitlines(), "base", label, lineterm="", n=1))
    print("\n".join(lines) if lines else "(no change)")


def write_guarded(pr, repo, base, after_path, after):
    if not same(live_body(pr, repo), base):
        raise SystemExit("The PR description changed after BASE was fetched. Nothing was written. "
                         "Run `fetch` again, redo the edits on the new text, and retry.")
    args = ["pr", "edit", pr, "--body-file", after_path]
    if repo:
        args += ["--repo", repo]
    run_gh(*args)
    if not same(live_body(pr, repo), after):
        raise SystemExit("gh pr edit ran, but the live description does not match AFTER. Fetch it and compare by hand.")
    print(f"Updated and verified the description of PR {pr}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("fetch", "apply", "replace"):
        cmd = sub.add_parser(name)
        cmd.add_argument("pr")
        cmd.add_argument("--repo")
    sub.choices["fetch"].add_argument("--out", required=True)
    sub.choices["apply"].add_argument("--base", required=True)
    sub.choices["apply"].add_argument("--edits", required=True)
    sub.choices["apply"].add_argument("--out", required=True)
    sub.choices["apply"].add_argument("--write", action="store_true")
    sub.choices["replace"].add_argument("--base", required=True)
    sub.choices["replace"].add_argument("--body", required=True)
    sub.choices["replace"].add_argument("--write", action="store_true")
    args = parser.parse_args()

    if args.command == "fetch":
        body = live_body(args.pr, args.repo)
        with open(args.out, "w") as handle:
            handle.write(body)
        print(f"Saved {len(body)} characters to {args.out}.")
        return

    with open(args.base) as handle:
        base = handle.read()

    if args.command == "replace":
        with open(args.body) as handle:
            after = handle.read()
        show_diff(base, after, args.body)
        if args.write:
            write_guarded(args.pr, args.repo, base, args.body, after)
        return

    if os.path.exists(args.out):
        os.remove(args.out)
    with open(args.edits) as handle:
        edits = json.load(handle)
    after = base
    for number, edit in enumerate(edits, 1):
        expected = edit.get("count", 1)
        found = after.count(edit["old"])
        if found != expected:
            raise SystemExit(f"Edit {number} matched {found} times, expected {expected}: {edit['old'][:80]!r}. "
                             "Make `old` longer so it is unique, or set \"count\". Nothing was written.")
        after = after.replace(edit["old"], edit["new"])
    with open(args.out, "w") as handle:
        handle.write(after)
    show_diff(base, after, args.out)
    if args.write:
        write_guarded(args.pr, args.repo, base, args.out, after)
    else:
        print(f"Dry run: wrote {args.out}. Add --write to apply it.")


if __name__ == "__main__":
    main()
