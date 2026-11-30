#!/usr/bin/env python3
"""Convert between an artifact source page and the standalone HTML file Notion embeds.

    python3 -I standalone_html.py wrap SOURCE.html OUT.html
    python3 -I standalone_html.py unwrap INDEX.html SOURCE.html

`wrap` turns an artifact source (a fragment: <title>, <meta>, <link>, <style>, then <main>)
into a full document with doctype, charset, viewport, <head> and <body>, which is what a
Notion file embed needs. `unwrap` strips the skeleton the artifact service adds when you
download a published page (Artifact read with path index.html), so you can edit and
republish the newer version instead of an older local copy.
"""

import sys


def wrap(source):
    if source.lstrip().lower().startswith("<!doctype"):
        raise SystemExit("SOURCE is already a full document. Use it as is, or unwrap it first.")
    cut = source.find("<main")
    if cut < 0:
        raise SystemExit("SOURCE has no <main> element. Put the page body inside <main> and retry.")
    head, body = source[:cut].rstrip("\n"), source[cut:].rstrip("\n")
    return ("<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n"
            "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
            f"{head}\n</head>\n<body>\n{body}\n</body>\n</html>\n")


def unwrap(page):
    start = page.find("<title>")
    if start < 0:
        raise SystemExit("INDEX has no <title>. Check that it is the page file from an Artifact read.")
    inner = page[start:].rstrip()
    for tail in ("</html>", "</body>"):
        if inner.endswith(tail):
            inner = inner[: -len(tail)].rstrip()
    return inner + "\n"


def main():
    if len(sys.argv) != 4 or sys.argv[1] not in ("wrap", "unwrap"):
        raise SystemExit(__doc__)
    with open(sys.argv[2]) as handle:
        text = handle.read()
    result = wrap(text) if sys.argv[1] == "wrap" else unwrap(text)
    with open(sys.argv[3], "w") as handle:
        handle.write(result)
    print(f"Wrote {sys.argv[3]} ({len(result)} bytes).")


if __name__ == "__main__":
    main()
