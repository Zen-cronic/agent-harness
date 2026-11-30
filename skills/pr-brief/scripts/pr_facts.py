#!/usr/bin/env python3
"""Collect the facts a PR brief must state, read-only, from GitHub.

    python3 -I pr_facts.py [PR] [--repo OWNER/NAME] [--since SHA] [--json]

PR is a number, URL or branch; without it, the current branch. When the branch has no PR, it
prints "no PR for branch <name>" (or {"pr": null, ...} with --json) and exits 0.

Reports the head SHA, commits since --since, the review bot's verdict on the head (keyed on
the marker's head=<sha>, so a review of an older commit never counts; the marker comes from
github.review_bot.marker in ~/.config/agent-harness/<project>.json), CI runs on the head
with failing jobs and steps, mergeability and how far the base is ahead, and the changed areas.
Only `gh` read calls are made. Run it as one plain command; worktree-isolated sessions refuse
compound shell commands around git or gh.
"""

import argparse
import json
import os
import subprocess
import sys
from collections import Counter

class NoPullRequest(Exception):
    pass


def gh(*args):
    result = subprocess.run(["gh", *args], capture_output=True, text=True)
    if result.returncode != 0:
        if "no pull requests found" in result.stderr:
            raise NoPullRequest(result.stderr.strip())
        raise SystemExit(f"gh {' '.join(args[:3])} failed: {result.stderr.strip()}. Check `gh auth status` and the PR number.")
    return result.stdout


def gh_json(*args):
    out = gh(*args)
    return json.loads(out) if out.strip() else None


def project_name():
    """The repository name of the main checkout, also from inside a worktree."""
    out = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True).stdout.strip()
    if out.endswith("/.git"):
        return os.path.basename(os.path.dirname(out))
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
    return os.path.basename(top or os.getcwd())


def load_settings():
    """Private per-project settings: ~/.config/agent-harness/<project>.json (see config.example.json).
    AGENT_HARNESS_CONFIG_DIR overrides the folder. Returns {} when the file is missing."""
    folder = os.environ.get("AGENT_HARNESS_CONFIG_DIR") or os.path.expanduser("~/.config/agent-harness")
    path = os.path.join(folder, f"{project_name()}.json")
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return {}


def bot_reviews(pr, marker):
    """Return (time, head, verdict, findings) for every marked bot review, oldest first."""
    found = []
    for item in pr.get("comments", []) + pr.get("reviews", []):
        body = item.get("body") or ""
        if marker not in body:
            continue
        head = ""
        tail = body[body.index(marker):]
        for token in tail.split():
            if token.startswith("head="):
                head = token[len("head="):]
        findings = sum(1 for line in body.splitlines() if line.lstrip().startswith("- **[P"))
        verdict = "LGTM" if "LGTM" in body.split(marker)[0] else f"{findings} finding(s)"
        found.append((item.get("createdAt") or item.get("submittedAt") or "", head, verdict, findings))
    return sorted(found)


def ci_runs(repo, branch, workflow, head):
    runs = gh_json("run", "list", "--repo", repo, "--branch", branch, "--workflow", workflow, "--limit", "30",
                   "--json", "databaseId,headSha,status,conclusion,createdAt,url,event") or []
    on_head = [run for run in runs if run["headSha"] == head]
    detail = []
    for run in on_head:
        jobs = (gh_json("run", "view", str(run["databaseId"]), "--repo", repo, "--json", "jobs") or {}).get("jobs", [])
        job_rows = []
        for job in jobs:
            steps = [f"{step['name']}: {step['conclusion'] or step['status']}" for step in job.get("steps", [])
                     if (step.get("conclusion") or "") not in ("success", "skipped", "")]
            skipped = [step["name"] for step in job.get("steps", []) if step.get("conclusion") == "skipped"]
            # Steps that still passed after an earlier failure (e.g. a step guarded by `if: !cancelled()`).
            passed_after_failure, failed = [], False
            for step in job.get("steps", []):
                if step.get("conclusion") == "failure":
                    failed = True
                elif failed and step.get("conclusion") == "success" and not step["name"].startswith(("Post ", "Complete ")):
                    passed_after_failure.append(step["name"])
            job_rows.append({"name": job["name"], "conclusion": job.get("conclusion") or job.get("status"),
                             "url": job.get("url"), "nonPassingSteps": steps, "skippedSteps": skipped,
                             "passedAfterFailure": passed_after_failure})
        detail.append({**run, "jobs": job_rows})
    return detail


def workflows_of(github):
    """The CI workflows of the repo and how each starts. `ci_workflows` lists them; an older
    config's single `ci_workflow` with `ci_label` reads as one label-started workflow."""
    listed = github.get("ci_workflows")
    if listed:
        return listed
    if github.get("ci_workflow"):
        label = github.get("ci_label")
        return [{"file": github["ci_workflow"], "name": github["ci_workflow"],
                 "start": "label" if label else "push", "label": label, "role": "CI"}]
    return []


def no_run_advice(workflow, branch):
    """What to say when a workflow has no run on the head, by how it starts."""
    start = workflow.get("start")
    if start == "push":
        return (" It starts by itself on each push that matches its paths filter; a newer push "
                f"cancels an older run. Check `gh run list --workflow {workflow['file']} --branch {branch}`.")
    if start == "label":
        return f" Add the `{workflow.get('label')}` label to start it (it tests the PR merge ref)."
    if start == "manual":
        return (f" Optional and manual only; start it only when asked: "
                f"`gh workflow run {workflow['file']} --ref {branch}`. No label starts it.")
    return ""


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pr", nargs="?", help="PR number, URL or branch (default: the current branch)")
    parser.add_argument("--repo")
    parser.add_argument("--since", help="earlier head SHA; lists the commits after it")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    repo = args.repo or gh("repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner").strip()
    config = load_settings()
    github = config.get("github", {})
    marker = (github.get("review_bot") or {}).get("marker", "<!-- ai-review:v1")
    workflows = workflows_of(github)

    if not args.pr:
        branch = subprocess.run(["git", "branch", "--show-current"], capture_output=True, text=True).stdout.strip()
        if not branch:
            raise SystemExit("No PR given and no current branch (detached HEAD?). Pass a PR number or branch.")
        args.pr = branch
    try:
        pr = gh_json("pr", "view", args.pr, "--repo", repo, "--json",
                     "number,title,url,state,isDraft,headRefName,headRefOid,baseRefName,mergeable,mergeStateStatus,"
                     "labels,comments,reviews,updatedAt")
    except NoPullRequest:
        if args.json:
            json.dump({"repo": repo, "pr": None, "branch": args.pr}, sys.stdout, indent=2)
            print()
        else:
            print(f"no PR for branch {args.pr} in {repo}. Open one with the new-PR flow in SKILL.md section 2.")
        return
    args.pr = str(pr["number"])
    head = pr["headRefOid"]
    compare = gh_json("api", f"repos/{repo}/compare/{pr['baseRefName']}...{head}") or {}
    files = gh("pr", "diff", args.pr, "--repo", repo, "--name-only").split()
    areas = Counter("/".join(path.split("/")[:2]) if "/" in path else path for path in files)

    reviews = bot_reviews(pr, marker)
    on_head = [review for review in reviews if review[1] == head]
    facts = {
        "repo": repo,
        "pr": pr["number"],
        "title": pr["title"],
        "url": pr["url"],
        "state": pr["state"],
        "draft": pr["isDraft"],
        "branch": pr["headRefName"],
        "head": head,
        "labels": [label["name"] for label in pr.get("labels", [])],
        "mergeable": pr["mergeable"],
        "mergeState": pr["mergeStateStatus"],
        "baseAheadBy": compare.get("behind_by"),
        "headAheadBy": compare.get("ahead_by"),
        "botReviewOnHead": ({"time": on_head[-1][0], "verdict": on_head[-1][2]} if on_head else None),
        "lastBotReview": ({"time": reviews[-1][0], "head": reviews[-1][1], "verdict": reviews[-1][2]} if reviews else None),
        "ci": [{**workflow, "runsOnHead": ci_runs(repo, pr["headRefName"], workflow["file"], head)}
               for workflow in workflows],
        "changedAreas": dict(areas.most_common()),
    }
    if args.since:
        since = gh_json("api", f"repos/{repo}/compare/{args.since}...{head}") or {}
        facts["commitsSince"] = [f"{c['sha'][:8]} {c['commit']['message'].splitlines()[0]}" for c in since.get("commits", [])]

    if args.json:
        json.dump(facts, sys.stdout, indent=2)
        print()
        return

    print(f"# {repo}#{facts['pr']}: {facts['title']}\n")
    print(f"- {facts['url']} | {facts['state']}{' (draft)' if facts['draft'] else ''} | branch `{facts['branch']}`")
    print(f"- head `{head[:8]}` | mergeable {facts['mergeable']} ({facts['mergeState']}) | base ahead by {facts['baseAheadBy']}")
    review = facts["botReviewOnHead"]
    last = facts["lastBotReview"]
    if review:
        print(f"- review bot on head: **{review['verdict']}** at {review['time']}")
    else:
        where = f" (last review: {last['verdict']} on `{last['head'][:8]}` at {last['time']})" if last else ""
        print(f"- review bot on head: **none yet**{where}. Do not claim LGTM for this head.")
    for workflow in facts["ci"]:
        title = f"{workflow.get('name', workflow['file'])} (`{workflow['file']}`, {workflow.get('role', 'CI')})"
        runs = workflow["runsOnHead"]
        if not runs:
            print(f"- {title} on head: **no run**.{no_run_advice(workflow, facts['branch'])}")
        for run in runs:
            print(f"- {title} run {run['databaseId']} ({run['event']}): **{run['status']} {run['conclusion'] or ''}** {run['url']}")
            if run["conclusion"] == "cancelled":
                continue
            for job in run["jobs"]:
                extra = ""
                if job["nonPassingSteps"]:
                    extra += " | steps: " + "; ".join(job["nonPassingSteps"])
                if job["passedAfterFailure"]:
                    extra += " | passed after the failure: " + ", ".join(job["passedAfterFailure"])
                if job["skippedSteps"] and job["conclusion"] != "skipped":
                    extra += " | skipped: " + ", ".join(job["skippedSteps"])
                print(f"  - {job['name']}: {job['conclusion']}{extra}")
    print("- changed areas: " + ", ".join(f"{area} ({count})" for area, count in facts["changedAreas"].items()))
    if args.since:
        print(f"- commits since `{args.since[:8]}`: {len(facts['commitsSince'])}")
        for line in facts["commitsSince"]:
            print(f"  - {line}")


if __name__ == "__main__":
    main()
