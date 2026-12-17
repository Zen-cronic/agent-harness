#!/usr/bin/env python3
"""Check that a saved team brief follows the team-brief template.

    python3 -I check_brief.py BRIEF.md [BRIEF.md ...]

Checks the file name (team-brief-YYYY-MM-DD-HHMM.md, US Eastern time, optional -2, -3 suffix),
the YAML metadata (keys, and that a strict YAML parser such as a Markdown preview accepts it),
the title line, the front block labels in order, and that every required section heading is
present, in order, with text under it. Read-only, standard library only.
Exit 0 when every file passes, 1 when any problem is found, 2 for a usage error.
"""

import json
import re
import sys
from datetime import datetime
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
    EASTERN = ZoneInfo("America/New_York")
except Exception:  # no time zone database: fall back to the offset written in the file
    EASTERN = None

NAME = re.compile(r"^team-brief-(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(?:-([2-9]|[1-9]\d+))?\.md$")
META_KEYS = [
    "project", "channels", "window_start", "window_end",
    "timezone", "generated_at", "previous_brief", "coverage",
]
FRONT_LABELS = ["Period", "Generated", "Sources", "Previous brief", "Coverage"]
SECTIONS = [
    "Where we are headed",
    "People and work",
    "Discussion and decisions",
    "Changes since the last brief",
    "Next steps and owners",
    "Open questions",
    "Sources and gaps",
]
TITLE = re.compile(r"^# \S.* team brief: .+ \((EST|EDT)\)$")
FRONT_LINE = re.compile(r"^- \*\*([^*:]+):\*\* \S")
BOX_OR_RULE = re.compile(r"[─-╿]|^\s*(={3,}|#+\s*[=\-]{3,})\s*$")
EMOJI = re.compile("[\U0001f000-\U0001faff☀-➿⬀-⯿️]")

# Metadata must parse under strict YAML 1.2, as Markdown previews do, or they reject the file.
META_LINE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*):(?:[ \t]+(.*?))?[ \t]*$")
DOUBLE_QUOTED = re.compile(r'^("(?:[^"\\]|\\.)*")(?:[ \t]+#.*)?$')
SINGLE_QUOTED = re.compile(r"^'((?:[^']|'')*)'(?:[ \t]+#.*)?$")
PLAIN_COMMENT = re.compile(r"[ \t]{2,}#.*$")
PLAIN_FIRST = set(",[]{}#&*!|>'\"%@`")
QUOTE_HINT = "quote it: put the whole value in single quotes and double any ' inside"


def meta_value(key, raw, problems):
    """Return one metadata value, adding a problem when a strict YAML parser would refuse it.

    Accepts the forms the template uses: a quoted string, a list written as a JSON array of
    double-quoted strings, or a plain value that YAML reads back unchanged.
    """
    if raw.startswith('"'):
        match = DOUBLE_QUOTED.match(raw)
        try:
            return json.loads(match.group(1) if match else raw)
        except ValueError:
            problems.append(f"metadata {key} is not a valid double-quoted string; {QUOTE_HINT}")
            return raw
    if raw.startswith("'"):
        match = SINGLE_QUOTED.match(raw)
        if not match:
            problems.append(f"metadata {key} is not a valid single-quoted string; {QUOTE_HINT}")
            return raw
        return match.group(1).replace("''", "'")
    if raw.startswith("["):
        try:
            items = json.loads(raw)
        except ValueError:
            items = None
        if not isinstance(items, list) or not all(isinstance(item, str) for item in items):
            problems.append(f'metadata {key} must be a list of double-quoted strings, like ["#a (C1)", "#b"]')
            return raw
        return items
    raw = PLAIN_COMMENT.sub("", raw)  # "value  # note": two spaces mark a trailing comment
    first = raw[:1]
    if raw and (first in PLAIN_FIRST or (first in "-?:" and raw[1:2] in ("", " "))
            or ": " in raw or raw.endswith(":") or " #" in raw or "\t#" in raw):
        problems.append(
            f"metadata {key} is not valid YAML as written (it has ': ' or ' #', ends with ':', "
            f"or starts with a character such as ` @ * & ! | > % {{ [); {QUOTE_HINT}"
        )
    return raw


def eastern(value):
    """Parse an ISO 8601 timestamp with an offset and return it in US Eastern time."""
    moment = datetime.fromisoformat(str(value).strip().strip('"').strip("'"))
    if moment.tzinfo is None:
        raise ValueError("it has no UTC offset")
    return moment.astimezone(EASTERN) if EASTERN else moment


def zone_label(moment):
    if EASTERN:
        return moment.tzname()
    return {-5: "EST", -4: "EDT"}.get(int(moment.utcoffset().total_seconds() // 3600))


def check(path):
    problems = []
    name = NAME.match(path.name)
    if not name:
        problems.append(f"file name {path.name!r} is not team-brief-YYYY-MM-DD-HHMM.md")
    text = path.read_text(encoding="utf-8")
    lines = text.split("\n")

    # YAML metadata
    if not lines or lines[0].strip() != "---":
        return problems + ["the file does not start with YAML metadata (---)"]
    try:
        end = lines.index("---", 1)
    except ValueError:
        return problems + ["the YAML metadata has no closing ---"]
    meta = {}
    for number, line in enumerate(lines[1:end], 2):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = META_LINE.match(line)
        if not match:
            problems.append(f"metadata line {number} is not 'key: value' on one line: {line.strip()[:60]!r}")
            continue
        key = match.group(1)
        if key in meta:
            problems.append(f"metadata key {key} appears twice")
        meta[key] = meta_value(key, match.group(2) or "", problems)
    keys = [key for key in meta if key in META_KEYS]
    missing = [key for key in META_KEYS if key not in meta]
    if missing:
        problems.append("YAML metadata is missing: " + ", ".join(missing))
    elif keys != META_KEYS:
        problems.append("YAML metadata keys are out of order; expected " + ", ".join(META_KEYS))
    if "coverage" in meta and meta["coverage"] not in ("complete", "partial"):
        problems.append(f"coverage must be complete or partial, not {meta['coverage']!r}")
    if "timezone" in meta and not str(meta["timezone"]).startswith("America/New_York"):
        problems.append("timezone must be America/New_York (US Eastern)")
    for key in ("window_start", "window_end", "generated_at"):
        if key in meta:
            try:
                eastern(meta[key])
            except ValueError as error:
                problems.append(f"{key} is not an ISO 8601 time with an offset: {error}")
    if name and "generated_at" in meta:
        try:
            made = eastern(meta["generated_at"])
            stamp = (made.strftime("%Y-%m-%d"), made.strftime("%H"), made.strftime("%M"))
            if stamp != name.group(1, 2, 3):
                problems.append(
                    f"file name time {name.group(1)} {name.group(2)}:{name.group(3)} does not match "
                    f"generated_at in US Eastern ({stamp[0]} {stamp[1]}:{stamp[2]} {zone_label(made)})"
                )
        except ValueError:
            pass

    body = lines[end + 1:]
    content = [(i, line) for i, line in enumerate(body) if line.strip()]

    # Title line, then the front block
    if not content or not TITLE.match(content[0][1]):
        problems.append("the first line after the metadata must be '# <Project> team brief: <start> to <end> (EST|EDT)'")
    labels = []
    for _, line in content[1:1 + len(FRONT_LABELS)]:
        match = FRONT_LINE.match(line)
        labels.append(match.group(1) if match else None)
    if labels != FRONT_LABELS:
        problems.append(
            "the front block under the title must be these lines in order: "
            + ", ".join(f"- **{label}:** ..." for label in FRONT_LABELS)
        )

    # Section headings: exactly the required ones, in order, none empty
    headings = [(i, line[3:].strip()) for i, line in enumerate(body) if line.startswith("## ")]
    found = [title for _, title in headings]
    if found != SECTIONS:
        absent = [title for title in SECTIONS if title not in found]
        extra = [title for title in found if title not in SECTIONS]
        if absent:
            problems.append("missing section headings: " + ", ".join(f"## {title}" for title in absent))
        if extra:
            problems.append("headings not in the template: " + ", ".join(f"## {title}" for title in extra))
        if not absent and not extra:
            problems.append("section headings are out of order; expected " + ", ".join(SECTIONS))
    for n, (start, title) in enumerate(headings):
        stop = headings[n + 1][0] if n + 1 < len(headings) else len(body)
        if not any(line.strip() for line in body[start + 1:stop]):
            problems.append(f"## {title} is empty; write 'None this period.' instead")

    # Plain labels only
    for i, line in enumerate(lines, 1):
        if BOX_OR_RULE.search(line):
            problems.append(f"line {i}: box-drawing characters or a ==== rule; use plain labels")
        if line.startswith("#") and EMOJI.search(line):
            problems.append(f"line {i}: emoji in a heading")
    return problems


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__.strip())
        return 2 if not argv else 0
    failed = False
    for arg in argv:
        path = Path(arg)
        if not path.is_file():
            print(f"{arg}: no such file")
            failed = True
            continue
        problems = check(path)
        for problem in problems:
            print(f"{arg}: {problem}")
        if problems:
            failed = True
        else:
            print(f"{arg}: ok")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
