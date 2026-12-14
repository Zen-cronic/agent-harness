#!/usr/bin/env python3
"""Collect one project's week of evidence into a Markdown digest.

Read-only. Python 3 standard library only. Sources:
  - Claude Code transcripts  (~/.claude/projects/<slug>/*.jsonl)
  - Codex transcripts        (~/.codex/sessions/**, ~/.codex/archived_sessions/**)
  - Local meeting transcripts (meeting folders under the project, --meetings, config)
  - GitHub via `gh`, and `git log` on the local repo

Slack and Notion are not read here: they need the harness's own connectors,
so the agent running the skill reads them after this script.

Usage:
  collect.py [--root DIR] [--window 7d|14d|week|since-last|since:YYYY-MM-DD]
             [--out-dir DIR] [--meetings DIR]... [--no-github] [--max-chars N]
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HOME = Path.home()
CONFIG_DIR = Path(os.environ.get("AGENT_HARNESS_CONFIG_DIR") or HOME / ".config" / "agent-harness")
LOCAL_TZ = dt.datetime.now().astimezone().tzinfo

PROMPT_CAP = 600
RECAP_CAP = 1200
MEETING_CAP = 6000
MEETING_LINE_CAP = 300

SKIP_DIRS = {
    ".git", "node_modules", ".build", "build", "out", "DerivedData", "Pods",
    "vendor", ".venv", "venv", "dist", "target", ".next", "__pycache__",
}
MEETING_DIR_HINTS = ("meeting", "transcript")
MEETING_SUFFIXES = {".txt", ".md", ".vtt"}

CORRECTION_RE = re.compile(
    r"^\s*(no\b|nope|wrong|why\b|that'?s not|that isn'?t|don'?t|do not|stop\b|"
    r"actually\b|instead\b|revert|undo|still (broken|failing|wrong|too)|it'?s still)",
    re.IGNORECASE,
)
ACTION_RE = re.compile(
    r"\b(can you|could you|will you|you'll|i'll|i will|we'll|let'?s|next week|"
    r"by (monday|tuesday|wednesday|thursday|friday|tomorrow|end of)|action item|"
    r"follow[- ]up|to-?do|take (a|the) look|own (this|that))\b",
    re.IGNORECASE,
)
STOPWORDS = set(
    "about above after again against their there these those which while would could "
    "should other where being doing under until feat chore update docs tools build "
    "test tests from into with that this what when your have more than then them".split()
)

# Redaction: tokens, keys and credentials never reach the digest.
REDACTIONS = [
    (re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]{8,}"), "Bearer [redacted]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}"), "[redacted key]"),
    (re.compile(r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}"), "[redacted token]"),
    (re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}"), "[redacted token]"),
    (re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"), "[redacted token]"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "[redacted key]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}"), "[redacted jwt]"),
    (re.compile(r"security\s+find-generic-password[^\n]*"), "[keychain lookup redacted]"),
    (re.compile(r"(?i)\b(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S+"), r"\1=[redacted]"),
]
MIXED_SECRET_RE = re.compile(r"(?<![-+=/.\w])[A-Za-z0-9+_=-]{32,}(?![-+=/.\w])")
EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def redact(text: str, keep_emails: set[str]) -> str:
    for pattern, repl in REDACTIONS:
        text = pattern.sub(repl, text)

    def secretish(m: re.Match) -> str:
        s = m.group(0)
        if re.search(r"[a-z]", s) and re.search(r"[A-Z]", s) and re.search(r"\d", s):
            return "[redacted]"
        return s

    text = MIXED_SECRET_RE.sub(secretish, text)
    return EMAIL_RE.sub(lambda m: m.group(0) if m.group(0).lower() in keep_emails else "[email]", text)


def clip(text: str, cap: int) -> str:
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s+", "", text.strip())  # quoted headings must not break the digest
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text if len(text) <= cap else text[: cap - 1].rstrip() + "…"


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 60) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        return p.returncode, (p.stdout if p.returncode == 0 else p.stderr)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)


def parse_ts(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(LOCAL_TZ)
    except ValueError:
        return None


def under(path: str | None, root: Path) -> bool:
    if not path:
        return False
    try:
        Path(path).resolve().relative_to(root)
        return True
    except (ValueError, OSError):
        return False


# Window


def resolve_window(spec: str, out_dir: Path, now: dt.datetime) -> tuple[dt.datetime, str]:
    spec = spec.strip().lower()
    if m := re.fullmatch(r"(\d+)d", spec):
        return now - dt.timedelta(days=int(m.group(1))), f"last {m.group(1)} days"
    if spec == "week":
        monday = (now - dt.timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        return monday, "calendar week"
    if spec == "since-last":
        briefs = sorted(
            (p for p in out_dir.glob("*-W*.md") if re.fullmatch(r"\d{4}-W\d{2}\.md", p.name)),
            key=lambda p: p.stat().st_mtime,
        ) if out_dir.is_dir() else []
        if briefs:
            last = dt.datetime.fromtimestamp(briefs[-1].stat().st_mtime, LOCAL_TZ)
            return last, f"since last brief ({briefs[-1].name})"
        return now - dt.timedelta(days=7), "last 7 days (no earlier brief found)"
    if m := re.fullmatch(r"since:(\d{4}-\d{2}-\d{2})", spec):
        start = dt.datetime.fromisoformat(m.group(1)).replace(tzinfo=LOCAL_TZ)
        return start, f"since {m.group(1)}"
    raise SystemExit(f"Unknown --window '{spec}'. Use 7d, 14d, week, since-last or since:YYYY-MM-DD.")


# Transcripts

Session = dict  # {source, id, cwd, turns: [(ts, prompt, recap)], errors: [str], corrections: [str]}

SYSTEM_PREFIXES = (
    "<command-", "<local-command", "<system-reminder", "Caveat:", "<environment_context",
    "<user_instructions", "# AGENTS.md", "<permissions", "<task-notification", "[Request interrupted",
    "This session is being continued from a previous conversation",
)


def clean_prompt(text: str) -> str | None:
    text = re.sub(r"<system-reminder>.*?</system-reminder>", "", text, flags=re.S)
    text = re.sub(r"<pasted_content[^>]*>.*?</pasted_content[^>]*>", "[pasted text]", text, flags=re.S)
    text = text.strip()
    if not text or text.startswith(SYSTEM_PREFIXES):
        return None
    return text


def block_texts(content, kind: str) -> list[str]:
    if isinstance(content, str):
        return [content]
    out = []
    for b in content or []:
        if isinstance(b, dict) and b.get("type") in (kind, "input_text", "output_text"):
            out.append(b.get("text", ""))
    return out


def add_turn(session: Session, ts, prompt: str | None, recap: str | None):
    if prompt is None and recap is None:
        return
    session["turns"].append((ts, prompt, recap))


def read_claude(root: Path, start: dt.datetime) -> list[Session]:
    base = HOME / ".claude" / "projects"
    if not base.is_dir():
        return []
    slug = re.sub(r"[^A-Za-z0-9]", "-", str(root))
    sessions = []
    for folder in base.iterdir():
        if not (folder.name == slug or folder.name.startswith(slug + "-")):
            continue
        for f in folder.glob("*.jsonl"):
            if dt.datetime.fromtimestamp(f.stat().st_mtime, LOCAL_TZ) < start:
                continue
            s: Session = {"source": "Claude Code", "id": f.stem[:8], "cwd": None,
                          "turns": [], "errors": [], "corrections": []}
            prompt, prompt_ts, last_text = None, None, None
            with f.open(errors="replace") as fh:
                for line in fh:
                    try:
                        rec = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if rec.get("type") not in ("user", "assistant") or rec.get("isSidechain"):
                        continue
                    if rec.get("cwd") and not under(rec["cwd"], root):
                        continue
                    s["cwd"] = s["cwd"] or rec.get("cwd")
                    ts = parse_ts(rec.get("timestamp"))
                    if ts is None or ts < start:
                        continue
                    content = (rec.get("message") or {}).get("content")
                    if rec["type"] == "user":
                        if isinstance(content, list):
                            for b in content:
                                if isinstance(b, dict) and b.get("type") == "tool_result" and b.get("is_error"):
                                    body = b.get("content")
                                    body = body if isinstance(body, str) else " ".join(block_texts(body, "text"))
                                    first = (body or "").strip().splitlines()[:1]
                                    if first and len(s["errors"]) < 3:
                                        s["errors"].append(clip(first[0], 160))
                        if rec.get("isMeta") or rec.get("isCompactSummary"):
                            continue
                        texts = [t for t in (clean_prompt(t) for t in block_texts(content, "text")) if t]
                        if not texts:
                            continue
                        add_turn(s, prompt_ts, prompt, last_text)
                        prompt, prompt_ts, last_text = "\n".join(texts), ts, None
                        if CORRECTION_RE.search(prompt):
                            s["corrections"].append(clip(prompt, 200))
                    else:
                        texts = [t for t in block_texts(content, "text") if t.strip()]
                        if texts:
                            last_text = texts[-1]
            add_turn(s, prompt_ts, prompt, last_text)
            s["turns"] = [t for t in s["turns"] if t[0] is not None]
            if s["turns"]:
                sessions.append(s)
    return sessions


def read_codex(root: Path, start: dt.datetime) -> list[Session]:
    sessions = []
    for base in (HOME / ".codex" / "sessions", HOME / ".codex" / "archived_sessions"):
        if not base.is_dir():
            continue
        for f in base.rglob("*.jsonl"):
            if dt.datetime.fromtimestamp(f.stat().st_mtime, LOCAL_TZ) < start:
                continue
            s: Session = {"source": "Codex", "id": f.stem[-8:], "cwd": None,
                          "turns": [], "errors": [], "corrections": []}
            prompt, prompt_ts, last_text, in_scope = None, None, None, False
            with f.open(errors="replace") as fh:
                for line in fh:
                    try:
                        rec = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    payload = rec.get("payload") or {}
                    if rec.get("type") == "session_meta":
                        in_scope = under(payload.get("cwd"), root)
                        s["cwd"] = payload.get("cwd")
                        if not in_scope:
                            break
                        continue
                    if not in_scope or rec.get("type") != "response_item" or payload.get("type") != "message":
                        continue
                    ts = parse_ts(rec.get("timestamp"))
                    if ts is None or ts < start:
                        continue
                    role = payload.get("role")
                    if role == "user":
                        texts = [t for t in (clean_prompt(t) for t in block_texts(payload.get("content"), "input_text")) if t]
                        if not texts:
                            continue
                        add_turn(s, prompt_ts, prompt, last_text)
                        prompt, prompt_ts, last_text = "\n".join(texts), ts, None
                        if CORRECTION_RE.search(prompt):
                            s["corrections"].append(clip(prompt, 200))
                    elif role == "assistant":
                        texts = [t for t in block_texts(payload.get("content"), "output_text") if t.strip()]
                        if texts:
                            last_text = texts[-1]
            add_turn(s, prompt_ts, prompt, last_text)
            s["turns"] = [t for t in s["turns"] if t[0] is not None]
            if s["turns"]:
                sessions.append(s)
    return sessions


# Meetings


def load_config(project: str) -> dict:
    """Settings from ~/.config/agent-harness/<project>.json: meetings.dirs, meetings.aliases,
    meetings.keep_emails and archives.standups. Returns flat keys the collector uses."""
    try:
        settings = json.loads((CONFIG_DIR / f"{project}.json").read_text())
    except (OSError, json.JSONDecodeError):
        return {}
    meetings = settings.get("meetings") or {}
    return {
        "meetingDirs": meetings.get("dirs", []),
        "aliases": meetings.get("aliases", []),
        "emails": meetings.get("keep_emails", []),
        "outDir": (settings.get("archives") or {}).get("standups"),
    }


def notes_dir(start: Path, root: Path, sub: str, legacy: Path) -> Path:
    """Default output folder: `local-notes/<sub>` in the nearest folder at or above `start`
    that has a `local-notes/` (the home folder and above are never searched), else in the git
    project root, else `legacy` in the home folder."""
    for folder in (start, *start.parents):
        if folder == HOME or folder in HOME.parents:
            break
        if (folder / "local-notes").is_dir():
            return folder / "local-notes" / sub
    if (root / ".git").exists():
        return root / "local-notes" / sub
    return legacy


def find_meeting_dirs(root: Path, extra: list[str], config: dict) -> list[Path]:
    found: list[Path] = []
    for rel in ("local-notes/meetings", "meetings", "notes/meetings", "docs/meetings"):
        if (root / rel).is_dir():
            found.append(root / rel)
    root_depth = len(root.parts)
    for dirpath, dirnames, _ in os.walk(root):
        depth = len(Path(dirpath).parts) - root_depth
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not (d.startswith(".") and d != ".notes")]
        if depth >= 3:
            dirnames[:] = []
        for d in dirnames:
            if any(h in d.lower() for h in MEETING_DIR_HINTS):
                found.append(Path(dirpath) / d)
    for p in list(extra) + list(config.get("meetingDirs", [])):
        path = Path(os.path.expanduser(p))
        if path.is_dir():
            found.append(path)
    seen, unique = set(), []
    for p in found:
        r = p.resolve()
        if r not in seen:
            seen.add(r)
            unique.append(r)
    return unique


def meeting_date(path: Path, head: str) -> dt.datetime:
    if m := re.match(r"(\d{4})(\d{2})(\d{2})", path.name):
        try:
            return dt.datetime(int(m[1]), int(m[2]), int(m[3]), tzinfo=LOCAL_TZ)
        except ValueError:
            pass
    if m := re.search(r"Meeting started:\s*(\d{1,2})/(\d{1,2})/(\d{4})", head):
        return dt.datetime(int(m[3]), int(m[1]), int(m[2]), tzinfo=LOCAL_TZ)
    return dt.datetime.fromtimestamp(path.stat().st_mtime, LOCAL_TZ)


LINE_RE = re.compile(r"^\s*>?\s*(\d{1,2}:\d{2}(?::\d{2})?)\s+([^:]{2,40}):\s*(.*)$")


def read_meetings(dirs: list[Path], start: dt.datetime, aliases: list[str], terms: list[str]) -> list[dict]:
    alias_re = re.compile(r"\b(" + "|".join(map(re.escape, aliases)) + r")\b", re.I) if aliases else None
    term_re = re.compile(r"\b(" + "|".join(map(re.escape, terms)) + r")\b", re.I) if terms else None
    meetings = []
    for d in dirs:
        for f in sorted(d.iterdir()):
            if f.suffix.lower() not in MEETING_SUFFIXES or not f.is_file():
                continue
            try:
                text = f.read_text(errors="replace")
            except OSError:
                continue
            when = meeting_date(f, text[:2000])
            if when < start.replace(hour=0, minute=0, second=0, microsecond=0):
                continue
            title = next((l.lstrip("# ").strip() for l in text.splitlines() if l.strip()), f.stem)
            header = {}
            for key in ("Meeting started", "Duration", "Participants"):
                if m := re.search(rf"{key}:\s*(.+)", text[:3000]):
                    header[key] = m.group(1).strip()
            highlights = []
            if "## Highlights" in text:
                block = text.split("## Highlights", 1)[1].split("## Transcript", 1)[0]
                highlights = [clip(l.strip().lstrip("> "), MEETING_LINE_CAP) for l in block.splitlines() if l.strip()]
            body = text.split("## Transcript", 1)[1] if "## Transcript" in text else text
            picked = []
            for raw in body.splitlines():
                m = LINE_RE.match(raw)
                if not m:
                    continue
                stamp, speaker, said = m.groups()
                by_user = bool(alias_re and alias_re.search(speaker))
                mentions_user = bool(alias_re and alias_re.search(said))
                action = bool(ACTION_RE.search(said))
                on_topic = bool(term_re and term_re.search(said))
                if mentions_user or (by_user and (action or on_topic)) or (action and on_topic):
                    picked.append(f"{stamp} {speaker.strip()}: {clip(said, MEETING_LINE_CAP)}")
            meetings.append({"file": f, "date": when, "title": title, "header": header,
                             "highlights": highlights, "lines": picked})
    meetings.sort(key=lambda m: m["date"])
    return meetings


# Git and github


def git_identity(root: Path) -> tuple[str, str]:
    _, name = run(["git", "config", "user.name"], cwd=root)
    _, email = run(["git", "config", "user.email"], cwd=root)
    return name.strip(), email.strip()


def git_log(root: Path, start: dt.datetime, name: str) -> list[str]:
    if not (root / ".git").exists():
        return []
    code, out = run(["git", "log", "--all", f"--since={start.isoformat()}", f"--author={name}",
                     "--no-merges", "--date=short", "--pretty=format:%h %ad %D|%s"], cwd=root)
    rows = []
    for line in out.splitlines() if code == 0 else []:
        head, _, subject = line.partition("|")
        rows.append(f"{head.split(' ')[0]} {head.split(' ')[1]} {subject}")
    return rows[:80]


def github(root: Path, start: dt.datetime) -> tuple[dict | None, str]:
    code, out = run(["gh", "auth", "status"])
    if code != 0:
        return None, "gh is not signed in; run `gh auth login`."
    code, out = run(["gh", "repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], cwd=root)
    if code != 0 or not out.strip():
        return None, "no GitHub remote for this folder."
    repo = out.strip()
    since = start.date().isoformat()
    fields = "number,title,state,author,createdAt,mergedAt,closedAt,url,isDraft,reviewDecision"
    code, prs = run(["gh", "pr", "list", "--repo", repo, "--state", "all", "--limit", "60",
                     "--search", f"involves:@me updated:>={since}", "--json", fields], cwd=root)
    prs = json.loads(prs) if code == 0 else []
    code, issues = run(["gh", "issue", "list", "--repo", repo, "--state", "all", "--limit", "60",
                        "--search", f"involves:@me updated:>={since}",
                        "--json", "number,title,state,author,createdAt,closedAt,url"], cwd=root)
    issues = json.loads(issues) if code == 0 else []
    for pr in prs[:12]:
        code, out = run(["gh", "pr", "view", str(pr["number"]), "--repo", repo, "--json", "reviews,body"], cwd=root)
        view = json.loads(out) if code == 0 else {}
        reviews = view.get("reviews") or []
        pr["lastReviews"] = [review_line(r) for r in reviews[-3:]]
        pr["writeups"] = writeup_links(view.get("body") or "")
    return {"repo": repo, "prs": prs, "issues": issues}, f"{repo}: {len(prs)} PRs, {len(issues)} issues"


WRITEUP_RE = re.compile(
    r"https://(?:www\.notion\.so|app\.notion\.com|[\w-]+\.notion\.site"
    r"|claude\.ai/(?:code/)?artifact"
    r"|(?:chatgpt\.com|chat\.openai\.com)/(?:canvas|share|s|codex))/[^\s)\]>\"']+")


def writeup_links(body: str) -> list[str]:
    """Write-ups linked from a PR description (Notion pages, Claude artifacts, and Codex or
    ChatGPT canvas, shared-chat and task links), in order, without repeats."""
    seen: list[str] = []
    for url in WRITEUP_RE.findall(body):
        url = url.rstrip(".,;")
        if url not in seen:
            seen.append(url)
    return seen[:4]


def review_line(r: dict) -> str:
    body = r.get("body") or ""
    who = (r.get("author") or {}).get("login", "?")
    state = (r.get("state") or "").lower()
    if re.search(r"\bLGTM\b", body):
        verdict = "LGTM"
    else:
        counts = collections.Counter(re.findall(r"\b(P[0-3])\b", body))
        verdict = ", ".join(f"{n} {k}" for k, n in sorted(counts.items())) or clip(
            next((l for l in body.splitlines() if l.strip() and not l.lstrip().startswith(("<!--", "AI review"))), ""), 120)
    head = re.search(r"last commit ([0-9a-f]{7})", body)
    return f"{who} {state}{' on ' + head.group(1) if head else ''}: {verdict or 'no summary'}"


def topic_terms(root: Path, gh: dict | None) -> list[str]:
    terms = {root.name.lower()}
    if gh:
        words = collections.Counter()
        for pr in gh["prs"]:
            terms.add(f"#{pr['number']}")
            for w in re.findall(r"[A-Za-z][A-Za-z-]{4,}", pr["title"]):
                if w.lower() not in STOPWORDS:
                    words[w.lower()] += 1
        terms.update(w for w, _ in words.most_common(8))
    return sorted(terms)


# Render


def fmt_day(ts: dt.datetime) -> str:
    return ts.strftime("%a %Y-%m-%d")


def render_session(s: Session, compact: bool, keep: set[str]) -> list[str]:
    turns = s["turns"]
    first = turns[0][0]
    where = s["cwd"] or ""
    out = [f"### {s['source']} session {s['id']} ({fmt_day(first)}, {len(turns)} prompts) {where}"]
    chosen = [turns[0], turns[-1]] if compact and len(turns) > 2 else turns
    for ts, prompt, recap in chosen:
        if prompt:
            when = ts.strftime("%H:%M") if ts.date() == first.date() else ts.strftime("%a %m-%d %H:%M")
            out.append(f"- **{when} user:** {redact(clip(prompt, PROMPT_CAP), keep)}")
        if recap:
            out.append(f"  - agent recap: {redact(clip(recap, RECAP_CAP), keep)}")
    if compact and len(turns) > 2:
        out.append(f"- ({len(turns) - 2} middle prompts omitted for length)")
    if s["corrections"]:
        out.append("- corrections and pushback: " + " | ".join(redact(c, keep) for c in s["corrections"][:5]))
    if s["errors"]:
        out.append("- errors seen: " + " | ".join(redact(e, keep) for e in s["errors"]))
    return out


def render(ctx: dict, compact_ids: set[str]) -> str:
    keep = ctx["keep_emails"]
    L = [f"# Weekly evidence: {ctx['project']}",
         f"Root: {ctx['root']}",
         f"Window: {ctx['start']:%Y-%m-%d %H:%M} to {ctx['now']:%Y-%m-%d %H:%M} ({ctx['window_label']})",
         f"User: {ctx['user']}",
         f"Default brief path: {ctx['out_path']}", ""]

    L.append("## Agent sessions")
    sessions = sorted(ctx["sessions"], key=lambda s: s["turns"][0][0])
    if not sessions:
        L.append("No Claude Code or Codex sessions for this folder in the window.")
    day = None
    for s in sessions:
        d = s["turns"][0][0].date()
        if d != day:
            L += ["", f"#### {fmt_day(s['turns'][0][0])}"]
            day = d
        L += render_session(s, s["source"] + s["id"] in compact_ids, keep)

    L += ["", "## Meetings"]
    if not ctx["meetings"]:
        L.append("No meeting transcripts dated in the window.")
    for m in ctx["meetings"]:
        L.append(f"### {m['date']:%Y-%m-%d} {m['title']} ({m['file'].name})")
        for k, v in m["header"].items():
            L.append(f"- {k}: {v}")
        chunk = []
        if m["highlights"]:
            chunk.append("- Highlights:")
            chunk += [f"  - {redact(h, keep)}" for h in m["highlights"]]
        if m["lines"]:
            chunk.append("- Lines about the user, assigned actions, or this project:")
            chunk += [f"  - {redact(l, keep)}" for l in m["lines"]]
        text = "\n".join(chunk)
        L.append(clip(text, MEETING_CAP) if text else "- No lines matched the user or this project.")

    L += ["", "## Commits by the user (all branches and worktrees)"]
    L += [f"- {c}" for c in ctx["commits"]] or ["None in the window."]

    L += ["", "## GitHub"]
    gh = ctx["github"]
    if gh is None:
        L.append(f"Unavailable: {ctx['github_status']}")
    else:
        L.append(f"Repo: {gh['repo']}")
        for pr in gh["prs"]:
            state = "merged" if pr.get("mergedAt") else pr["state"].lower()
            draft = " draft" if pr.get("isDraft") else ""
            L.append(f"- PR #{pr['number']} [{state}{draft}] {pr['title']} (author {pr['author']['login']}, "
                     f"opened {pr['createdAt'][:10]}{', merged ' + pr['mergedAt'][:10] if pr.get('mergedAt') else ''}"
                     f"{', review ' + pr['reviewDecision'].lower() if pr.get('reviewDecision') else ''}) {pr['url']}")
            for r in pr.get("lastReviews", []):
                L.append(f"  - review: {redact(r, keep)}")
            for url in pr.get("writeups", []):
                L.append(f"  - write-up: {url}")
        for i in gh["issues"]:
            L.append(f"- Issue #{i['number']} [{i['state'].lower()}] {i['title']} (author {i['author']['login']}) {i['url']}")
        if not gh["prs"] and not gh["issues"]:
            L.append("No PRs or issues involving the user in the window.")

    L += ["", "## Source status"]
    L += [f"- {k}: {v}" for k, v in ctx["status"].items()]
    L.append("- Slack: not read by this script; the agent reads it with its Slack tools, or reports them missing.")
    L.append("- Notion: not read by this script; write-up links found in PR descriptions are listed under each PR. "
             "The agent reads those pages for approach and results, or reports Notion missing.")
    return "\n".join(L) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root")
    ap.add_argument("--window", default="7d")
    ap.add_argument("--out-dir")
    ap.add_argument("--meetings", action="append", default=[])
    ap.add_argument("--no-github", action="store_true")
    ap.add_argument("--max-chars", type=int, default=60000)
    args = ap.parse_args()

    if args.root:
        root = Path(os.path.expanduser(args.root)).resolve()
    else:
        code, top = run(["git", "rev-parse", "--show-toplevel"])
        root = Path(top.strip()).resolve() if code == 0 and top.strip() else Path.cwd().resolve()
        # A worktree's toplevel is the worktree; report on the main checkout instead.
        code, common = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=root)
        if code == 0 and common.strip().endswith("/.git"):
            root = Path(common.strip()).parent.resolve()
    if not root.is_dir():
        raise SystemExit(f"Root folder {root} does not exist. Pass --root with the project folder.")

    now = dt.datetime.now(LOCAL_TZ)
    project = root.name
    config = load_config(project)
    default_out = (Path(os.path.expanduser(config["outDir"])) if config.get("outDir")
                   else notes_dir(root if args.root else Path.cwd().resolve(), root, "weekly-standups",
                                  HOME / "standups" / project))
    out_dir = Path(os.path.expanduser(args.out_dir)) if args.out_dir else default_out
    start, label = resolve_window(args.window, out_dir, now)
    iso = now.isocalendar()
    out_path = out_dir / f"{iso[0]}-W{iso[1]:02d}.md"

    name, email = git_identity(root)
    aliases = sorted({a for a in [name, name.split(" ")[0] if name else ""] + config.get("aliases", []) if a})
    keep_emails = {e.lower() for e in [email] + config.get("emails", []) if e}

    status = {}
    sessions = read_claude(root, start)
    status["Claude Code transcripts"] = f"{len(sessions)} sessions"
    codex = read_codex(root, start)
    status["Codex transcripts"] = f"{len(codex)} sessions"
    sessions += codex

    if args.no_github:
        gh, gh_status = None, "skipped with --no-github."
    else:
        gh, gh_status = github(root, start)
    status["GitHub"] = gh_status
    commits = git_log(root, start, name) if name else []
    status["git log"] = f"{len(commits)} commits" if (root / ".git").exists() else "not a git repository"

    dirs = find_meeting_dirs(root, args.meetings, config)
    meetings = read_meetings(dirs, start, aliases, topic_terms(root, gh))
    status["Meeting transcripts"] = (f"{len(meetings)} in window from {', '.join(str(d) for d in dirs)}"
                                     if dirs else "no meeting folders found; pass --meetings DIR or set meetings.dirs in "
                                     f"{CONFIG_DIR / (project + '.json')}")

    ctx = dict(project=project, root=root, now=now, start=start, window_label=label,
               user=f"{name} <{email}>" if email else name, out_path=out_path, sessions=sessions,
               meetings=meetings, commits=commits, github=gh, github_status=gh_status,
               status=status, keep_emails=keep_emails)

    compact: set[str] = set()
    text = render(ctx, compact)
    for s in sorted(sessions, key=lambda s: s["turns"][0][0]):
        if len(text) <= args.max_chars:
            break
        compact.add(s["source"] + s["id"])
        text = render(ctx, compact)
    if len(text) > args.max_chars:
        text = text[: args.max_chars - 200] + "\n\n(Digest cut at --max-chars; rerun with a shorter window or a larger cap.)\n"
    sys.stdout.write(text)


if __name__ == "__main__":
    main()
