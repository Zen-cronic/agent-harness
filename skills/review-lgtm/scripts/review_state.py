#!/usr/bin/env python3
"""Summarize a pull request's review-bot state and what still stands between it and merge.

Run from any checkout or worktree of the repository (the repo is inferred by `gh`):

    python3 -I review_state.py [PR] [--json] [--bot-marker MARKER]

PR is a number, a URL, or omitted for the current branch's PR. Prints a Markdown report, or
JSON with --json. Read-only: it only calls `gh` and `git` read commands.

CI is reported per workflow by how it starts, read from the workflow files' `on:` triggers:
automatic (runs on PR pushes, possibly path-filtered), label-gated (a `pull_request` `labeled`
trigger), or manual only (`workflow_dispatch`, optional). It never assumes a label.
"""

import argparse
import base64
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
    github = settings.get("github") or {}
    bot = dict(github.get("review_bot") or {})
    for key in ("sensitive_paths", "ui_paths"):
        if github.get(key):
            bot[key] = github[key]
    return bot


BOT = load_bot_settings()
DEFAULT_MARKER = BOT.get("marker", "<!-- ai-review:v1")
SKIP_LABEL = BOT.get("skip_label", "no-bot-review")

FINDING = re.compile(r"^\s*-\s+\*\*\[(P\d)\]\s*(.+?)\*\*\s*(?:[—-]+\s*`([^`]+)`)?", re.MULTILINE)
# Paths whose changes usually need human review (privacy, persistence, egress, permissions,
# signing, CI). Broad on purpose: a false flag costs one look. Override with
# github.sensitive_paths and github.ui_paths (regex strings) in the settings file.
SENSITIVE = re.compile(
    BOT.get("sensitive_paths")
    or r"(auth|permission|privacy|secret|credential|token|migration|schema|storage|upload|payment|billing"
    r"|keychain|signing|codesign|\.entitlements$|\.github/workflows/|^scripts/|^infra/|terraform|dockerfile)",
    re.IGNORECASE,
)
# Synthetic corpora and fixtures name scenarios, not code paths.
NOT_SENSITIVE = re.compile(r"(/corpus/|/fixtures?/|\.github/pr-assets/)")
UI = re.compile(BOT.get("ui_paths") or r"(\.(tsx|jsx|vue|svelte|css|scss|html)$|View\.swift$|/components?/|/pages?/|/app/)")


def run(args, check=True):
    result = subprocess.run(args, capture_output=True, text=True)
    if check and result.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(args[:3])}…\n{result.stderr.strip()}")
    return result.stdout


def gh_json(args):
    return json.loads(run(["gh", *args]) or "null")


def gh_json_quiet(args):
    """Like gh_json, but None on any failure, for optional lookups."""
    out = run(["gh", *args], check=False)
    try:
        return json.loads(out) if out.strip() else None
    except ValueError:
        return None


def bot_reviews(reviews, marker):
    return [r for r in reviews if marker in (r.get("body") or "")]


def review_head(review):
    match = re.search(r"head=([0-9a-f]{40})", review.get("body") or "")
    if match:
        return match.group(1)
    return (review.get("commit") or {}).get("oid", "")


def verdict(review):
    body = (review.get("body") or "").split("<!--")[0]
    findings = [
        {"severity": s, "title": t.strip(), "location": (loc or "").strip()} for s, t, loc in FINDING.findall(body)
    ]
    if not findings and re.search(r"\bLGTM\b", body):
        return "lgtm", findings
    return ("findings" if findings else "unparsed"), findings


def checks_summary(check_items):
    failing, pending, passing = [], [], 0
    for item in check_items or []:
        name = item.get("name") or item.get("context") or "check"
        state = (item.get("conclusion") or item.get("state") or item.get("status") or "").upper()
        if state in ("SUCCESS", "NEUTRAL", "SKIPPED"):
            passing += 1
        elif state in ("FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"):
            failing.append(name)
        else:
            pending.append(name)
    return {"passing": passing, "failing": failing, "pending": pending}


def unresolved_threads(owner, name, number):
    query = (
        "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){"
        "reviewThreads(first:100){nodes{isResolved isOutdated comments(first:1){nodes{author{login} path body}}}}}}}"
    )
    data = gh_json(["api", "graphql", "-f", f"query={query}", "-F", f"o={owner}", "-F", f"r={name}", "-F", f"n={number}"])
    nodes = data["data"]["repository"]["pullRequest"]["reviewThreads"]["nodes"]
    out = []
    for node in nodes:
        if node["isResolved"]:
            continue
        first = (node["comments"]["nodes"] or [{}])[0]
        out.append(
            {
                "author": (first.get("author") or {}).get("login", "?"),
                "path": first.get("path"),
                "outdated": node["isOutdated"],
                "excerpt": (first.get("body") or "")[:140].replace("\n", " "),
            }
        )
    return out


WORKFLOW_DIR = ".github/workflows"
PR_EVENTS = ("pull_request", "pull_request_target")
# Activity types a pull_request workflow gets when it lists none.
DEFAULT_PR_TYPES = {"opened", "synchronize", "reopened"}


def _strip_comment(line):
    """Drop a YAML comment, leaving `#` inside quotes alone."""
    quote = None
    for i, ch in enumerate(line):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "'\"":
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            return line[:i].rstrip()
    return line.rstrip()


def _scalar(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value


def _flow_list(value):
    value = value.strip()
    if value.startswith("[") and value.endswith("]"):
        return [_scalar(v) for v in value[1:-1].split(",") if v.strip()]
    return [_scalar(value)] if value else []


def _indent(line):
    return len(line) - len(line.lstrip(" "))


def _block(lines, start):
    """Lines after `start` that are indented deeper than lines[start]."""
    base = _indent(lines[start])
    out = []
    for line in lines[start + 1 :]:
        if line.strip() and _indent(line) <= base:
            break
        out.append(line)
    return [line for line in out if line.strip()]


def parse_triggers(text):
    """Map each event in a workflow's `on:` to its filters ({} when it has none).

    A small reader for the shapes GitHub workflows use (`on: push`, `on: [a, b]`, a block of
    events with `types`, `branches`, `paths` and `inputs`), not a general YAML parser."""
    lines = [_strip_comment(line) for line in text.splitlines()]
    for i, line in enumerate(lines):
        match = re.match(r"""^(?:on|"on"|'on'|true)\s*:(.*)$""", line)
        if match:
            break
    else:
        return {}
    inline = match.group(1).strip()
    if inline:
        return {event: {} for event in _flow_list(inline)}
    events = {}
    body = _block(lines, i)
    if not body:
        return events
    level = _indent(body[0])
    for j, line in enumerate(body):
        if _indent(line) != level:
            continue
        entry = line.strip()
        if entry.startswith("- "):
            events[_scalar(entry[2:])] = {}
            continue
        key = entry.partition(":")[0]
        filters = {}
        sub = _block(body, j)
        if sub:
            sub_level = _indent(sub[0])
            for k, sub_line in enumerate(sub):
                if _indent(sub_line) != sub_level:
                    continue
                name, _, value = sub_line.strip().partition(":")
                inner = _block(sub, k)
                if name == "inputs":
                    input_level = _indent(inner[0]) if inner else 0
                    filters[name] = [item.strip().split(":")[0] for item in inner if _indent(item) == input_level]
                elif value.strip():
                    filters[name] = _flow_list(value)
                else:
                    filters[name] = [_scalar(item.strip()[2:]) for item in inner if item.strip().startswith("- ")]
        events[_scalar(key)] = filters
    return events


def _glob(pattern):
    """GitHub filter glob: `*` stays inside one path segment, `**` crosses segments."""
    out, i = "", 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out, i = out + "(?:.*/)?", i + 3
        elif pattern.startswith("**", i):
            out, i = out + ".*", i + 2
        elif pattern[i] == "*":
            out, i = out + "[^/]*", i + 1
        elif pattern[i] == "?":
            out, i = out + "[^/]", i + 1
        else:
            out, i = out + re.escape(pattern[i]), i + 1
    return re.compile(f"^{out}$")


def _matches(value, patterns):
    """Apply GitHub's include and `!` exclude patterns in order."""
    hit = False
    for pattern in patterns:
        negate = pattern.startswith("!")
        if _glob(pattern[1:] if negate else pattern).match(value):
            hit = not negate
    return hit


def _filter_allows(values, include, ignore):
    """True if a filter lets the run through, None when there is nothing to decide."""
    if include is None and ignore is None:
        return True
    if not values:
        return None
    if include is not None:
        return any(_matches(v, include) for v in values)
    return not all(_matches(v, ignore) for v in values)


def classify_workflow(path, text, base, head_ref, pr_files, files_complete):
    """Describe how one workflow starts, relative to this PR."""
    triggers = parse_triggers(text)
    name_match = re.search(r"^name:\s*(.+)$", text, re.MULTILINE)
    name = _scalar(name_match.group(1)) if name_match else path
    entry = {
        "file": path.rsplit("/", 1)[-1],
        "path": path,
        "name": name,
        "events": sorted(triggers),
        "kind": "other",
        "labels": [],
        "paths_filter": None,
        "runs_for_pr": None,
        "dispatch_inputs": (triggers.get("workflow_dispatch") or {}).get("inputs", []),
    }
    automatic, labeled = False, False
    for event in PR_EVENTS:
        if event not in triggers:
            continue
        filters = triggers[event]
        types = set(filters.get("types") or DEFAULT_PR_TYPES)
        if _filter_allows([base], filters.get("branches"), filters.get("branches-ignore")) is False:
            continue
        if "labeled" in types:
            labeled = True
        if types & {"opened", "synchronize", "reopened"}:
            automatic = True
            if "paths" in filters or "paths-ignore" in filters:
                entry["paths_filter"] = filters.get("paths") or [f"!{p}" for p in filters.get("paths-ignore", [])]
                allowed = _filter_allows(pr_files, filters.get("paths"), filters.get("paths-ignore"))
                if allowed is False and not files_complete:
                    allowed = None
                entry["runs_for_pr"] = allowed
            else:
                entry["runs_for_pr"] = True
    push = triggers.get("push")
    if push is not None and not automatic:
        branch_ok = _filter_allows([head_ref], push.get("branches"), push.get("branches-ignore"))
        tags_only = ("tags" in push or "tags-ignore" in push) and "branches" not in push
        if branch_ok and not tags_only:
            automatic = True
            entry["runs_for_pr"] = _filter_allows(pr_files, push.get("paths"), push.get("paths-ignore"))
    if labeled:
        entry["labels"] = sorted(set(re.findall(r"github\.event\.label\.name\s*==\s*'([^']+)'", text))) or ["(any)"]
    if automatic:
        entry["kind"] = "automatic"
    elif labeled:
        entry["kind"] = "label"
    elif "workflow_dispatch" in triggers:
        entry["kind"] = "dispatch"
    return entry


def _remote_file(owner, name, path, ref):
    out = run(["gh", "api", f"repos/{owner}/{name}/contents/{path}?ref={ref}", "--jq", ".content"], check=False)
    if not out.strip():
        return None
    try:
        return base64.b64decode(out).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return None


def read_workflows(owner, name, base, head_oid, pr_files):
    """Workflow files as a pull_request run sees them: the base branch's, except files this PR
    changes, which come from the head. Reads GitHub first, then the local `origin/<base>`, then
    the working tree. Returns (source, {path: text})."""
    changed = {p for p in pr_files if p.startswith(f"{WORKFLOW_DIR}/")}
    listing = gh_json_quiet(["api", f"repos/{owner}/{name}/contents/{WORKFLOW_DIR}?ref={base}", "--jq", "[.[].path]"])
    if isinstance(listing, list):
        texts = {}
        for path in sorted(set(listing) | changed):
            if not path.endswith((".yml", ".yaml")):
                continue
            text = _remote_file(owner, name, path, head_oid if path in changed else base)
            if text is not None:
                texts[path] = text
        return f"GitHub `{base}`" + (" plus this PR's workflow changes" if changed else ""), texts
    for ref in (f"origin/{base}", "HEAD"):
        paths = run(["git", "ls-tree", "--name-only", f"{ref}:{WORKFLOW_DIR}"], check=False).split()
        if paths:
            texts = {}
            for leaf in paths:
                if leaf.endswith((".yml", ".yaml")):
                    texts[f"{WORKFLOW_DIR}/{leaf}"] = run(["git", "show", f"{ref}:{WORKFLOW_DIR}/{leaf}"], check=False)
            return f"local `{ref}`", texts
    return "none found", {}


def workflow_runs(entry, head_ref, head_oid):
    """Runs of a label or manual workflow on this branch, and how many were on the current head."""
    runs = gh_json_quiet(
        ["run", "list", "--workflow", entry["file"], "--branch", head_ref, "--limit", "20",
         "--json", "headSha,status,conclusion,event,databaseId"]
    ) or []
    on_head = [r for r in runs if r.get("headSha") == head_oid]
    entry["branch_runs"] = len(runs)
    entry["head_runs"] = [
        {"id": r.get("databaseId"), "event": r.get("event"), "status": r.get("status"), "conclusion": r.get("conclusion")}
        for r in on_head
    ]


def ci_workflows(owner, name, pr, pr_files):
    """How each workflow starts for this PR, with its checks on the head."""
    source, texts = read_workflows(owner, name, pr["baseRefName"], pr["headRefOid"], pr_files)
    files_complete = len(pr_files) < 100
    check_items = pr.get("statusCheckRollup") or []
    entries = []
    for path, text in sorted(texts.items()):
        entry = classify_workflow(path, text, pr["baseRefName"], pr["headRefName"], pr_files, files_complete)
        mine = [item for item in check_items if item.get("workflowName") == entry["name"]]
        entry["checks"] = checks_summary(mine)
        if entry["kind"] in ("label", "dispatch"):
            workflow_runs(entry, pr["headRefName"], pr["headRefOid"])
        entries.append(entry)
    return source, entries


def state_file(owner, name, number):
    """A per-PR loop log outside every checkout. It survives context compaction and session
    restarts, is writable from worktree-isolated sessions (which cannot write the shared .git),
    and is never committed."""
    return os.path.expanduser(f"~/.agents/state/review-lgtm/{owner}-{name}-pr-{number}.md")


def local_state(head_oid, head_ref, pr_files=()):
    state = {"on_pr_branch": False, "uncommitted": [], "unpushed": 0, "screenshots_stale": None}
    if run(["git", "rev-parse", "--is-inside-work-tree"], check=False).strip() != "true":
        return state
    branch = run(["git", "branch", "--show-current"], check=False).strip()
    state["on_pr_branch"] = branch == head_ref
    state["uncommitted"] = [line for line in run(["git", "status", "--porcelain"], check=False).splitlines() if line]
    if state["on_pr_branch"]:
        ahead = run(["git", "rev-list", "--count", f"{head_oid}..HEAD"], check=False).strip()
        state["unpushed"] = int(ahead) if ahead.isdigit() else 0
        last_assets = run(["git", "log", "-1", "--format=%H", "--", ".github/pr-assets"], check=False).strip()
        if last_assets:
            changed = run(["git", "diff", "--name-only", f"{last_assets}..HEAD"], check=False).splitlines()
            # Only the PR's own files: UI files that arrived by merging the base aren't this PR's change.
            own = set(pr_files)
            state["screenshots_stale"] = [p for p in changed if UI.search(p) and p in own]
    return state


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("pr", nargs="?", default="")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--bot-marker", default=DEFAULT_MARKER)
    args = parser.parse_args()

    fields = (
        "number,url,state,isDraft,title,headRefName,headRefOid,baseRefName,mergeable,mergeStateStatus,"
        "reviewDecision,reviews,statusCheckRollup,body,files,author,labels"
    )
    view = ["pr", "view", "--json", fields] + ([args.pr] if args.pr else [])
    pr = gh_json(view)
    owner, name = re.match(r"https://github.com/([^/]+)/([^/]+)/pull/", pr["url"]).groups()
    head = pr["headRefOid"]

    bots = bot_reviews(pr["reviews"], args.bot_marker)
    on_head = [r for r in bots if review_head(r) == head]
    latest = on_head[-1] if on_head else None
    status, findings = verdict(latest) if latest else ("waiting", [])
    humans = [
        {"author": r["author"]["login"], "state": r["state"]}
        for r in pr["reviews"]
        if args.bot_marker not in (r.get("body") or "") and r["state"] in ("APPROVED", "CHANGES_REQUESTED")
    ]
    compare = gh_json(["api", f"repos/{owner}/{name}/compare/{pr['baseRefName']}...{head}"])
    files = [f["path"] for f in pr.get("files") or []]
    unchecked = re.findall(r"^\s*- \[ \] (.+)$", pr.get("body") or "", re.MULTILINE)
    workflow_source, workflows = ci_workflows(owner, name, pr, files)
    ci_labels = sorted({label for w in workflows if w["kind"] == "label" for label in w["labels"] if label != "(any)"})

    report = {
        "pr": pr["number"],
        "url": pr["url"],
        "title": pr["title"],
        "state": pr["state"],
        "draft": pr["isDraft"],
        "head": head[:8],
        "head_ref": pr["headRefName"],
        "bot": {
            "status": status,
            "rounds": len(bots),
            "findings": findings,
            "reviewed_at": latest["submittedAt"] if latest else None,
            "last_any_head": review_head(bots[-1])[:8] if bots else None,
        },
        "checks": checks_summary(pr.get("statusCheckRollup")),
        "unresolved_threads": unresolved_threads(owner, name, pr["number"]),
        "human_reviews": humans,
        "review_decision": pr.get("reviewDecision") or "NONE",
        "mergeable": pr.get("mergeable"),
        "merge_state": pr.get("mergeStateStatus"),
        "behind_base_by": compare.get("behind_by", 0),
        "base": pr["baseRefName"],
        "sensitive_files": [f for f in files if SENSITIVE.search(f) and not NOT_SENSITIVE.search(f)],
        # Labels that really start a workflow (a pull_request `labeled` trigger); empty otherwise.
        "ci_labels": ci_labels,
        # Every workflow with how it starts: kind is "automatic" (runs on PR pushes, the merge
        # gate), "label" (label-gated), "dispatch" (manual only, optional) or "other".
        "workflows": workflows,
        "workflow_source": workflow_source,
        "labels": [label["name"] for label in pr.get("labels") or []],
        "author": (pr.get("author") or {}).get("login"),
        "viewer": run(["gh", "api", "user", "--jq", ".login"], check=False).strip(),
        "unchecked_template_items": unchecked,
        "local": local_state(head, pr["headRefName"], files),
        "state_file": state_file(owner, name, pr["number"]),
    }
    if args.json:
        print(json.dumps(report, indent=2))
        return
    print_markdown(report)


def _check_counts(checks):
    parts = [f"{len(checks['failing'])} failing" if checks["failing"] else "",
             f"{len(checks['pending'])} running" if checks["pending"] else "",
             f"{checks['passing']} passing" if checks["passing"] else ""]
    parts = [p for p in parts if p]
    return f"checks on head: {', '.join(parts)}" if parts else "no checks on head yet"


def ci_notes(r):
    """One line per workflow that matters for this PR, by how it starts."""
    notes = []
    head, ref = r["head"], r["head_ref"]
    workflows = r.get("workflows") or []
    auto = [w for w in workflows if w["kind"] == "automatic"]
    gated = [w for w in workflows if w["kind"] == "label"]
    manual = [w for w in workflows if w["kind"] == "dispatch"]
    for w in auto:
        if w["runs_for_pr"] is False:
            notes.append(f"Automatic CI {w['name']} (`{w['file']}`) skips this PR: no changed file matches its "
                         f"`paths` filter.")
            continue
        scope = " (path-filtered; this PR matches)" if w["paths_filter"] and w["runs_for_pr"] else ""
        notes.append(f"Merge-gate CI: {w['name']} (`{w['file']}`) runs on its own on every push{scope}; "
                     f"{_check_counts(w['checks'])}.")
    for w in gated:
        present = [label for label in w["labels"] if label in r["labels"]]
        wanted = w["labels"][0]
        notes.append(f"Label-gated CI: {w['name']} (`{w['file']}`) starts only when `{wanted}` is added; "
                     f"on the PR now: {'yes' if present else 'no'}; {_check_counts(w['checks'])}; "
                     f"runs on this head: {len(w.get('head_runs') or [])}.")
    for w in manual:
        inputs = f" (inputs: {', '.join(w['dispatch_inputs'])})" if w["dispatch_inputs"] else ""
        notes.append(f"Optional, manual only: {w['name']} (`{w['file']}`) never starts on its own. Start it with "
                     f"`gh workflow run {w['file']} --ref {ref}`{inputs} when the user asks or the change needs it; "
                     f"runs on this head: {len(w.get('head_runs') or [])}, on this branch: {w.get('branch_runs', 0)}.")
    c = r["checks"]
    if not (c["failing"] or c["pending"] or c["passing"]):
        running = [w for w in auto if w["runs_for_pr"] is not False]
        if running:
            hint = (f" {', '.join(w['name'] for w in running)} should start on its own; "
                    f"check `gh run list --branch {ref} --limit 3`.")
        elif gated:
            present = [label for w in gated for label in w["labels"] if label in r["labels"]]
            if present:
                hint = (f" `{present[0]}` is already on the PR from an earlier push, and only adding it starts CI: "
                        f"remove and re-add it to run CI on `{head}`.")
            else:
                hint = f" CI here starts only when the `{gated[0]['labels'][0]}` label is added."
        elif manual:
            hint = " No workflow runs on its own for this PR; only manual ones apply."
        else:
            hint = ""
        notes.append(f"No CI checks on head `{head}`." + hint)
    return notes


def print_markdown(r):
    bot = r["bot"]
    print(f"## PR #{r['pr']} · {r['title']}\n{r['url']}  head `{r['head']}` on `{r['head_ref']}`  state {r['state']}")
    label = {"lgtm": "LGTM on the current head", "findings": "findings on the current head",
             "waiting": "no review of the current head yet", "unparsed": "reviewed, but no LGTM or parsable findings"}
    print(f"\n**Review bot:** {label[bot['status']]} (bot rounds so far: {bot['rounds']}"
          + (f", last reviewed head `{bot['last_any_head']}`" if bot["last_any_head"] else "") + ")")
    for f in bot["findings"]:
        print(f"- [{f['severity']}] {f['title']}" + (f" — `{f['location']}`" if f["location"] else ""))

    notes = []
    c = r["checks"]
    if c["failing"]:
        notes.append(f"CI failing: {', '.join(c['failing'])}. Name the cause (regression vs known flake) before merge.")
    if c["pending"]:
        notes.append(f"CI still running: {', '.join(c['pending'])}.")
    notes.extend(ci_notes(r))
    owner_note = "your PR" if r["author"] and r["author"] == r["viewer"] else f"authored by {r['author']}"
    if r["ci_labels"]:
        present = [label for label in r["ci_labels"] if label in r["labels"]]
        notes.append(f"PR is {owner_note}; CI label present: {', '.join(present) or 'no'}.")
    else:
        notes.append(f"PR is {owner_note}.")
    if r["draft"]:
        notes.insert(0, "PR is a DRAFT: the review bot never reviews drafts. It must be marked ready for review "
                        "(`gh pr ready <PR>`, with the author's OK) before any LGTM can arrive.")
    if r["mergeable"] == "CONFLICTING":
        notes.append(f"Merge conflicts with `{r['base']}`.")
    if r["behind_base_by"]:
        notes.append(f"Branch is {r['behind_base_by']} commit(s) behind `{r['base']}`; recheck after updating.")
    if not r["human_reviews"] or r["review_decision"] != "APPROVED":
        notes.append("No human approval yet. A human owns merge.")
    if r["sensitive_files"]:
        shown = ", ".join(r["sensitive_files"][:6]) + (" …" if len(r["sensitive_files"]) > 6 else "")
        notes.append(f"Touches paths that may need human privacy/persistence/permission/signing/CI review: {shown}")
    for t in r["unresolved_threads"]:
        notes.append(f"Unresolved thread by {t['author']}" + (f" on `{t['path']}`" if t["path"] else "")
                     + (" (outdated)" if t["outdated"] else "") + f": {t['excerpt']}")
    if r["unchecked_template_items"]:
        notes.append("Unchecked PR template items (some may be the unused half of an either/or pair): "
                     + " | ".join(i[:90] for i in r["unchecked_template_items"]))
    local = r["local"]
    if local["uncommitted"]:
        notes.append(f"Uncommitted local changes: {len(local['uncommitted'])} path(s).")
    if local["unpushed"]:
        notes.append(f"{local['unpushed']} local commit(s) not pushed; the bot has not seen them.")
    if local["screenshots_stale"]:
        notes.append("UI files changed after the last .github/pr-assets commit: "
                     + ", ".join(local["screenshots_stale"][:5]) + ". Refresh screenshots and the PR body links.")
    if not local["on_pr_branch"]:
        notes.append("This checkout is not on the PR branch; local checks were skipped.")
    print("\n**Before merge:**" if notes else "\n**Before merge:** nothing flagged by the script.")
    for n in notes:
        print(f"- {n}")
    if r["state_file"]:
        print(f"\nLoop log: `{r['state_file']}`")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as error:  # noqa: BLE001 - report, don't traceback, in an agent loop
        print(f"review_state.py failed: {error}", file=sys.stderr)
        sys.exit(1)
