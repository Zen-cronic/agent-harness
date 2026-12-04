#!/usr/bin/env python3
"""Export Claude Code and Codex session transcripts and scrub them before sharing.

    python3 -I scrub_logs.py list   [--project DIR] [--tool claude|codex|all]
    python3 -I scrub_logs.py export [--project DIR] [--tool claude|codex|all] [--session ID|latest|all]
                                    --out DIR [--format jsonl|md] [--terms FILE] [--keep-email ADDR]...
    python3 -I scrub_logs.py scrub  FILE... --out DIR [--terms FILE] [--keep-email ADDR]...
    python3 -I scrub_logs.py audit  FILE_OR_DIR... [--terms FILE]

Method: audit (count what would leak), rewrite (replace each hit with a readable placeholder),
re-sweep (audit the output again; it must come back clean). `export` and `scrub` do all three and
exit 1 if the re-sweep still finds anything.

Replaced: API keys and tokens (sk-, Slack xox, GitHub, AWS, Google, Stripe, JWT, Bearer, private key
blocks, key=value secrets), the values of secret-looking environment variables set in this shell,
values from .env files in the project, email addresses, absolute home paths (made into ~), and the
terms of the private term list (~/.config/agent-harness/private-terms.txt by default) when present.
Reports counts per category, never the matched text. Standard library only.

Sources: Claude Code keeps sessions in ~/.claude/projects/<encoded project path>/<id>.jsonl (with a
<id>/ sidecar folder for sub-agents and large tool output). Codex keeps them in
~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl and ~/.codex/archived_sessions/.
"""

import argparse
import getpass
import json
import os
import re
import sys
from pathlib import Path

HOME = Path.home()
DEFAULT_TERMS = HOME / ".config" / "agent-harness" / "private-terms.txt"

SECRET_PATTERNS = [
    ("private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----", re.S)),
    ("bearer token", re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{12,}")),
    ("api key", re.compile(r"\b(?:sk|pk|rk)-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}")),
    ("stripe key", re.compile(r"\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}")),
    ("github token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}")),
    ("slack token", re.compile(r"\bxox[abposr]-[A-Za-z0-9-]{10,}")),
    ("aws key id", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("google api key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}")),
    ("key=value secret", re.compile(r"(?i)\b([A-Z0-9_]*(?:api[_-]?key|secret|password|passwd|token|auth)[A-Z0-9_]*)(\s*[:=]\s*)(\"?)([^\s\"',;]{6,})")),
]
EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b")
SECRET_ENV_NAME = re.compile(r"(?i)(key|token|secret|password|passwd|auth|credential|dsn|webhook|private)")


def encoded(path):
    return re.sub(r"[^A-Za-z0-9]", "-", str(path))


def load_terms(path):
    terms, allows = [], []
    if not path or not Path(path).is_file():
        return terms, allows
    for line in Path(path).read_text().splitlines():
        line = line.rstrip("\r")
        if not line.strip() or line.startswith("#"):
            continue
        if line.startswith("!"):
            allows.append(re.compile(line[1:], re.I))
        elif line.startswith("w:"):
            terms.append(re.compile(r"(?<![A-Za-z0-9_])" + re.escape(line[2:]) + r"(?![A-Za-z0-9_])", re.I))
        elif line.startswith("re:"):
            terms.append(re.compile(line[3:], re.I))
        else:
            terms.append(re.compile(re.escape(line), re.I))
    return terms, allows


def env_values(project):
    """Secret-looking values from this shell's environment and the project's .env files."""
    values = set()
    for name, value in os.environ.items():
        if SECRET_ENV_NAME.search(name) and len(value) >= 8:
            values.add(value)
    for env_file in list(Path(project).glob(".env")) + list(Path(project).glob(".env.*")):
        if env_file.name.endswith(".example"):
            continue
        try:
            for line in env_file.read_text(errors="replace").splitlines():
                if "=" in line and not line.lstrip().startswith("#"):
                    value = line.split("=", 1)[1].strip().strip("'\"")
                    if len(value) >= 8:
                        values.add(value)
        except OSError:
            pass
    return sorted(values, key=len, reverse=True)


class Scrubber:
    def __init__(self, project, terms_path, keep_emails):
        self.terms, self.allows = load_terms(terms_path)
        self.env = env_values(project)
        self.keep = {e.lower() for e in keep_emails}
        user = getpass.getuser()
        self.home_patterns = [re.compile(re.escape(str(HOME))), re.compile(rf"/(?:Users|home)/{re.escape(user)}\b"),
                              re.compile(r"/(?:Users|home)/(?!you\b|me\b|user\b|runner\b)[A-Za-z0-9_][A-Za-z0-9_.-]*")]
        self.user = user
        self.counts = {}

    def bump(self, label, n=1):
        if n:
            self.counts[label] = self.counts.get(label, 0) + n

    def scrub(self, text):
        for label, pattern in SECRET_PATTERNS:
            if label == "key=value secret":
                text, n = pattern.subn(lambda m: f"{m.group(1)}{m.group(2)}{m.group(3)}[redacted]", text)
            else:
                text, n = pattern.subn(f"[redacted {label}]", text)
            self.bump(label, n)
        for value in self.env:
            n = text.count(value)
            if n:
                text = text.replace(value, "[redacted env value]")
                self.bump("env value", n)
        replaced = []

        def email(m):
            if m.group(0).lower() in self.keep:
                return m.group(0)
            replaced.append(1)
            return "[email]"
        text = EMAIL.sub(email, text)
        self.bump("email", len(replaced))
        for pattern in self.home_patterns:
            text, n = pattern.subn("~", text)
            self.bump("home path", n)
        for pattern in self.terms:
            def repl(m):
                if any(a.fullmatch(m.group(0)) or a.search(m.group(0)) for a in self.allows):
                    return m.group(0)
                return "[private]"
            text, n = pattern.subn(repl, text)
            self.bump("private term", n)
        return text

    def audit(self, text):
        found = {}
        for label, pattern in SECRET_PATTERNS:
            hits = [m.group(0) for m in pattern.finditer(text) if "[redacted" not in m.group(0)]
            hits = [h for h in hits if not h.endswith("[redacted]")]
            if hits:
                found[label] = len(hits)
        n = sum(1 for v in self.env if v in text)
        if n:
            found["env value"] = n
        n = sum(1 for m in EMAIL.finditer(text) if m.group(0).lower() not in self.keep)
        if n:
            found["email"] = n
        n = sum(len(p.findall(text)) for p in self.home_patterns)
        if n:
            found["home path"] = n
        n = 0
        for pattern in self.terms:
            n += sum(1 for m in pattern.finditer(text) if not any(a.search(m.group(0)) for a in self.allows))
        if n:
            found["private term"] = n
        return found


def claude_sessions(project):
    folder = HOME / ".claude" / "projects" / encoded(Path(project).resolve())
    return sorted(folder.glob("*.jsonl"), key=lambda p: p.stat().st_mtime) if folder.is_dir() else []


def codex_sessions(project):
    want = str(Path(project).resolve())
    found = []
    for base in (HOME / ".codex" / "sessions", HOME / ".codex" / "archived_sessions"):
        if not base.is_dir():
            continue
        for f in base.rglob("*.jsonl"):
            try:
                with f.open(errors="replace") as handle:
                    first = json.loads(handle.readline() or "{}")
            except (OSError, ValueError):
                continue
            cwd = (first.get("payload") or {}).get("cwd") or ""
            if cwd == want or cwd.startswith(want + "/"):
                found.append(f)
    return sorted(found, key=lambda p: p.stat().st_mtime)


def to_markdown(path, tool):
    """A readable transcript: user and assistant text, tool calls as one line each."""
    out = [f"# {tool} session {path.stem}", ""]
    with path.open(errors="replace") as handle:
        for line in handle:
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            if tool == "claude":
                if rec.get("type") not in ("user", "assistant") or rec.get("isSidechain"):
                    continue
                role, content = rec["type"], (rec.get("message") or {}).get("content")
            else:
                payload = rec.get("payload") or {}
                if rec.get("type") != "response_item":
                    continue
                if payload.get("type") == "function_call":
                    out.append(f"- tool call: `{payload.get('name')}`")
                    continue
                if payload.get("type") != "message" or payload.get("role") not in ("user", "assistant"):
                    continue
                role, content = payload["role"], payload.get("content")
            parts = []
            if isinstance(content, str):
                parts.append(content)
            for block in content if isinstance(content, list) else []:
                if not isinstance(block, dict):
                    continue
                kind = block.get("type")
                if kind in ("text", "input_text", "output_text"):
                    parts.append(block.get("text", ""))
                elif kind == "tool_use":
                    parts.append(f"(tool call: `{block.get('name')}`)")
                elif kind == "tool_result":
                    parts.append("(tool result omitted)")
            text = "\n".join(p for p in parts if p and not p.lstrip().startswith("<system-reminder"))
            if text.strip():
                out += [f"## {role}", "", text.strip(), ""]
    return "\n".join(out) + "\n"


def write_scrubbed(scrubber, sources, out_dir, fmt):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for tool, path in sources:
        raw = to_markdown(path, tool) if fmt == "md" else path.read_text(errors="replace")
        target = out_dir / (f"{tool}-{path.stem}.{'md' if fmt == 'md' else 'jsonl'}")
        target.write_text(scrubber.scrub(raw))
        written.append(target)
    return written


def resweep(scrubber, files):
    clean = True
    for f in files:
        found = scrubber.audit(Path(f).read_text(errors="replace"))
        if found:
            clean = False
            print(f"re-sweep: {f.name}: " + ", ".join(f"{k} {v}" for k, v in sorted(found.items())))
    print("re-sweep: clean" if clean else "re-sweep: hits remain. Add patterns or terms, then run again.")
    return clean


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("list", "export", "scrub", "audit"):
        cmd = sub.add_parser(name)
        cmd.add_argument("--project", default=os.getcwd())
        cmd.add_argument("--terms", default=os.environ.get("AGENT_HARNESS_TERMS") or str(DEFAULT_TERMS))
        cmd.add_argument("--keep-email", action="append", default=[])
    sub.choices["list"].add_argument("--tool", default="all", choices=["claude", "codex", "all"])
    sub.choices["export"].add_argument("--tool", default="claude", choices=["claude", "codex", "all"])
    sub.choices["export"].add_argument("--session", default="latest")
    sub.choices["export"].add_argument("--out", required=True)
    sub.choices["export"].add_argument("--format", default="md", choices=["md", "jsonl"])
    sub.choices["scrub"].add_argument("files", nargs="+")
    sub.choices["scrub"].add_argument("--out", required=True)
    sub.choices["audit"].add_argument("paths", nargs="+")
    args = parser.parse_args()

    if args.command == "list":
        project = Path(args.project).resolve()
        where = {
            "claude": f"~/.claude/projects/{encoded(project)}/",
            "codex": f"~/.codex/sessions and ~/.codex/archived_sessions, sessions whose cwd is in {project}",
        }
        for tool, finder in (("claude", claude_sessions), ("codex", codex_sessions)):
            if args.tool in (tool, "all"):
                found = finder(args.project)
                for f in found:
                    print(f"{tool}\t{f.stem}\t{f.stat().st_size // 1024} KB")
                print(f"{tool}: {len(found)} session{'' if len(found) == 1 else 's'} in {where[tool]}", file=sys.stderr)
                if not found and tool == "claude":
                    print("  Claude Code files each session under the folder it was started in."
                          " Start it in this repo so its sessions land here.", file=sys.stderr)
        return

    scrubber = Scrubber(args.project, args.terms, args.keep_email)

    if args.command == "audit":
        files = []
        for p in map(Path, args.paths):
            files += sorted(x for x in p.rglob("*") if x.is_file()) if p.is_dir() else [p]
        sys.exit(0 if resweep(scrubber, files) else 1)

    if args.command == "export":
        tools = ("claude", "codex") if args.tool == "all" else (args.tool,)
        sources = []
        for tool in tools:
            sessions = (claude_sessions if tool == "claude" else codex_sessions)(args.project)
            if args.session == "all":
                chosen = sessions
            elif args.session == "latest":
                chosen = sessions[-1:]
            else:
                chosen = [s for s in sessions if s.stem.startswith(args.session) or args.session in s.stem][:1]
            sources += [(tool, s) for s in chosen]
        if not sources:
            sys.exit(f"No sessions found for {args.project} (tool {args.tool}, session {args.session}). Run `list` to see ids.")
        fmt = args.format
    else:
        sources = [("file", Path(f)) for f in args.files]
        fmt = "jsonl"

    before = {}
    for _, path in sources:
        for k, v in scrubber.audit(path.read_text(errors="replace")).items():
            before[k] = before.get(k, 0) + v
    print("audit before: " + (", ".join(f"{k} {v}" for k, v in sorted(before.items())) or "nothing found"))
    files = write_scrubbed(scrubber, sources, args.out, fmt)
    print("rewritten: " + (", ".join(f"{k} {v}" for k, v in sorted(scrubber.counts.items())) or "nothing"))
    for f in files:
        print(f"wrote {f}")
    sys.exit(0 if resweep(scrubber, files) else 1)


if __name__ == "__main__":
    main()
