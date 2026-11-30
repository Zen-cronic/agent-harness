#!/usr/bin/env python3
"""Find stale hashed build outputs in Cargo `deps` folders. Dry run by default.

Usage:
    python3 -I prune_cargo_deps.py <target-or-deps-dir> [...] [--apply]
        [--min-age-minutes 30] [--time-limit 300] [--top 10]

A path may be a `deps` folder or a Cargo `target` folder; for a target folder the
script checks `deps`, `*/deps` and `*/*/deps` under it (for example `debug/deps`
and `aarch64-apple-darwin/release/deps`).

What counts as stale:
  1. Older test and binary executables. Executables are grouped by crate name and
     root source file (the first input in their `.d` file), and only the newest of
     each group is kept. The older one's `.d`, `.o` and `.dSYM` go with it, unless a
     library shares its hash.
  2. Orphan object files: `<name>-<hash>.*.o` whose unit has no `.d`, no
     executable and no library left. They hold debug info for executables that are
     already gone.

Libraries (`.rlib`, `.rmeta`, `.dylib`) are never touched, and neither is any file
changed within --min-age-minutes. With --apply the script refuses to delete while a
cargo, rustc or clippy process runs, or while a program from the folder runs, and
checks again right before deleting. Deleted outputs only cost a rebuild or relink.
"""

import argparse
import glob
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from collections import defaultdict

UNIT = re.compile(r"^(?P<name>.+)-(?P<hash>[0-9a-f]{16})$")
LIB_EXTS = (".rlib", ".rmeta", ".dylib", ".so", ".a")
BUILD_TOOLS = {"cargo", "rustc", "clippy-driver", "cargo-clippy", "rustdoc"}


class TimeLimit(Exception):
    pass


def human(n):
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if abs(n) < 1000 or unit == "TB":
            return f"{n:.1f} {unit}" if unit != "B" else f"{n} B"
        n /= 1000
    return f"{n} B"


def disk_bytes(st):
    return st.st_blocks * 512 if hasattr(st, "st_blocks") else st.st_size


def free_bytes(path):
    s = os.statvfs(path)
    return s.f_bavail * s.f_frsize


def busy_processes(deps_dirs):
    """Return lines for running build tools, or programs launched from a deps folder."""
    try:
        out = subprocess.run(
            ["ps", "-axo", "pid=,comm="], capture_output=True, text=True, check=True
        ).stdout
    except (OSError, subprocess.CalledProcessError) as err:
        return [f"could not list processes ({err}); treat as busy"]
    me = os.getpid()
    hits = []
    for line in out.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) != 2 or int(parts[0]) == me:
            continue
        comm = parts[1]
        base = os.path.basename(comm)
        if base in BUILD_TOOLS or base.startswith("cargo-"):
            hits.append(line.strip())
        elif any(comm.startswith(d + os.sep) for d in deps_dirs):
            hits.append(line.strip())
    return hits


def find_deps_dirs(path):
    real = os.path.realpath(path)
    if os.path.basename(real) == "deps":
        return [real]
    found = []
    for pattern in ("deps", os.path.join("*", "deps"), os.path.join("*", "*", "deps")):
        for cand in glob.glob(os.path.join(real, pattern)):
            if os.path.isdir(cand) and not os.path.islink(cand):
                found.append(os.path.realpath(cand))
    return sorted(set(found))


def root_source(deps, name):
    """First input file named in `<name>.d`, used to tell same-named tests apart."""
    try:
        with open(os.path.join(deps, name + ".d"), errors="replace") as fh:
            first = fh.readline()
    except OSError:
        return None
    _, _, inputs = first.partition(": ")
    inputs = inputs.split()
    return inputs[0] if inputs else None


def scan(deps, deadline, min_age):
    """One scandir pass. Returns (plan, complete)."""
    now = time.time()
    units, libs = set(), set()
    exes = {}
    objs = defaultdict(list)
    dsyms = {}
    complete = True
    with os.scandir(deps) as it:
        for i, e in enumerate(it):
            if i % 5000 == 0 and time.time() > deadline:
                complete = False
                break
            n = e.name
            if n.endswith(".o"):
                objs[n.split(".", 1)[0]].append(n)
            elif n.endswith(".d"):
                units.add(n[:-2])
            elif n.endswith(LIB_EXTS):
                stem = n.rsplit(".", 1)[0]
                libs.add(stem)
                if stem.startswith("lib"):
                    libs.add(stem[3:])
            elif n.endswith(".dSYM") and e.is_dir(follow_symlinks=False):
                dsyms[n[:-5]] = n
            elif "." not in n and UNIT.match(n) and e.is_file(follow_symlinks=False):
                st = e.stat(follow_symlinks=False)
                if st.st_mode & stat.S_IXUSR:
                    exes[n] = st.st_mtime

    groups = defaultdict(list)
    for n, mtime in exes.items():
        groups[(UNIT.match(n).group("name"), root_source(deps, n))].append((mtime, n))

    plan = {"old_exe": [], "orphan_obj": [], "kept": [], "skipped_recent": []}

    def add(kind, rel, label):
        if time.time() > deadline:
            raise TimeLimit
        p = os.path.join(deps, rel)
        try:
            st = os.lstat(p)
        except FileNotFoundError:
            return
        if now - st.st_mtime < min_age:
            plan["skipped_recent"].append(rel)
            return
        if stat.S_ISDIR(st.st_mode):
            size = sum(
                disk_bytes(os.lstat(os.path.join(r, f)))
                for r, _, fs in os.walk(p)
                for f in fs
            )
        else:
            size = disk_bytes(st)
        plan[kind].append((rel, size, st.st_mtime, label))

    try:
        stale_prefixes = set()
        for (name, src), members in groups.items():
            members.sort(reverse=True)
            plan["kept"].append(members[0][1])
            for mtime, n in members[1:]:
                if now - mtime < min_age:
                    plan["skipped_recent"].append(n)
                    continue
                stale_prefixes.add(n)
                add("old_exe", n, name)
                if n not in libs:
                    add("old_exe", n + ".d", name)
                    for o in objs.get(n, []):
                        add("old_exe", o, name)
                    if n in dsyms:
                        add("old_exe", dsyms[n], name)

        live = units | libs | set(exes)
        for prefix, files in objs.items():
            if prefix in live or prefix in stale_prefixes:
                continue
            name = UNIT.match(prefix).group("name") if UNIT.match(prefix) else prefix
            for o in files:
                add("orphan_obj", o, name)
    except TimeLimit:
        complete = False
    return plan, complete


def report(deps, plan, top):
    print(f"\n== {deps}")
    for kind, title in (
        ("old_exe", "Older executables and their .d/.o/.dSYM"),
        ("orphan_obj", "Orphan object files (unit has no .d, executable or library)"),
    ):
        items = plan[kind]
        total = sum(s for _, s, _, _ in items)
        print(f"{title}: {len(items)} files, {human(total)}")
        by_name = defaultdict(lambda: [0, 0])
        for _, s, _, label in items:
            by_name[label][0] += 1
            by_name[label][1] += s
        for label, (count, size) in sorted(by_name.items(), key=lambda kv: -kv[1][1])[:top]:
            print(f"  {human(size):>10}  {count:>6} files  {label}")
    print(f"Kept newest executable for {len(plan['kept'])} groups")
    if plan["skipped_recent"]:
        print(f"Skipped {len(plan['skipped_recent'])} files changed too recently")


def delete(deps, plan):
    freed, removed, failed = 0, 0, []
    for kind in ("old_exe", "orphan_obj"):
        for rel, size, mtime, _ in plan[kind]:
            p = os.path.join(deps, rel)
            try:
                st = os.lstat(p)
            except FileNotFoundError:
                continue
            if st.st_mtime != mtime or stat.S_ISLNK(st.st_mode):
                failed.append(f"{rel}: changed since the scan, kept")
                continue
            try:
                if stat.S_ISDIR(st.st_mode):
                    shutil.rmtree(p)
                else:
                    os.unlink(p)
                freed += size
                removed += 1
            except OSError as err:
                failed.append(f"{rel}: {err}")
    return freed, removed, failed


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("paths", nargs="+", help="Cargo target folders or deps folders")
    ap.add_argument("--apply", action="store_true", help="delete what the dry run lists")
    ap.add_argument("--min-age-minutes", type=float, default=30)
    ap.add_argument("--time-limit", type=float, default=300, help="seconds for scanning")
    ap.add_argument("--top", type=int, default=10, help="groups to list per category")
    args = ap.parse_args()

    deps_dirs = []
    for p in args.paths:
        if not os.path.isdir(p):
            sys.exit(f"Not a folder: {p}")
        if os.path.realpath(p) != os.path.abspath(p):
            print(f"Note: {p} resolves to {os.path.realpath(p)} (a shared target?)")
        found = find_deps_dirs(p)
        if not found:
            print(f"No deps folder under {p}")
        deps_dirs.extend(found)
    if not deps_dirs:
        sys.exit("Nothing to scan.")

    busy = busy_processes(deps_dirs)
    if busy:
        print("Build or test processes are running:")
        for line in busy[:15]:
            print("  " + line)
        if args.apply:
            sys.exit("Refusing to delete while they run. Wait for them to finish and rerun.")
        print("Dry run continues, but the results may change when they finish.")

    deadline = time.time() + args.time_limit
    plans, complete = {}, True
    for deps in deps_dirs:
        plan, done = scan(deps, deadline, args.min_age_minutes * 60)
        plans[deps] = plan
        report(deps, plan, args.top)
        if not done:
            complete = False
            print(f"Scan stopped at the {args.time_limit:.0f} s limit; results are partial.")
            break

    grand = sum(s for p in plans.values() for k in ("old_exe", "orphan_obj") for _, s, _, _ in p[k])
    count = sum(len(p[k]) for p in plans.values() for k in ("old_exe", "orphan_obj"))
    free_before = free_bytes(deps_dirs[0])
    print(f"\nTotal: {count} files, {human(grand)}. Free now: {human(free_before)}.")

    if not args.apply:
        print("Dry run: nothing deleted. Rerun with --apply after the user approves.")
        return
    if not complete:
        sys.exit("Refusing to delete after a partial scan. Raise --time-limit and rerun.")
    busy = busy_processes(deps_dirs)
    if busy:
        sys.exit("A build started during the scan. Nothing deleted:\n  " + "\n  ".join(busy[:15]))

    total_freed, total_removed, all_failed = 0, 0, []
    for deps, plan in plans.items():
        freed, removed, failed = delete(deps, plan)
        total_freed += freed
        total_removed += removed
        all_failed += failed
    print(f"Deleted {total_removed} files, {human(total_freed)}.")
    for line in all_failed[:20]:
        print("  kept: " + line)
    print(f"Free before: {human(free_before)}. Free after: {human(free_bytes(deps_dirs[0]))}.")


if __name__ == "__main__":
    main()
