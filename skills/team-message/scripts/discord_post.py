#!/usr/bin/env python3
"""Check a Discord message and, with --send, post it through a webhook.

    python3 -I discord_post.py --file MESSAGE.md [--send] [--embeds] [--allow-mass-mention]

Dry run by default: prints the character count and any problem, and posts nothing.
The webhook URL comes from the environment variable named by `discord.webhook_url_env`
in ~/.config/agent-harness/<project>.json (default DISCORD_WEBHOOK_URL). It is never printed.
Standard library only.
"""

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

LIMIT = 2000
SUPPRESS_EMBEDS = 1 << 2


def project_name():
    out = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True).stdout.strip()
    if out.endswith("/.git"):
        return os.path.basename(os.path.dirname(out))
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
    return os.path.basename(top or os.getcwd())


def webhook_env_name():
    folder = os.environ.get("AGENT_HARNESS_CONFIG_DIR") or os.path.expanduser("~/.config/agent-harness")
    try:
        with open(os.path.join(folder, f"{project_name()}.json")) as handle:
            return (json.load(handle).get("discord") or {}).get("webhook_url_env") or "DISCORD_WEBHOOK_URL"
    except (OSError, ValueError):
        return "DISCORD_WEBHOOK_URL"


def problems(text, allow_mass):
    found = []
    if not text.strip():
        found.append("the message is empty")
    if len(text) > LIMIT:
        found.append(f"{len(text)} characters, over Discord's {LIMIT} limit. Shorten it or split it")
    if not allow_mass and ("@everyone" in text or "@here" in text):
        found.append("it pings @everyone or @here; pass --allow-mass-mention only if the user asked")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--file", required=True)
    parser.add_argument("--send", action="store_true")
    parser.add_argument("--embeds", action="store_true", help="keep link preview embeds")
    parser.add_argument("--allow-mass-mention", action="store_true")
    args = parser.parse_args()

    with open(args.file) as handle:
        text = handle.read().rstrip("\n")
    issues = problems(text, args.allow_mass_mention)
    print(f"{len(text)} characters (limit {LIMIT}).")
    if issues:
        for issue in issues:
            print(f"problem: {issue}")
        sys.exit(1)
    if not args.send:
        print("Dry run: nothing posted. Add --send after the user approves this exact text.")
        return

    env_name = webhook_env_name()
    url = os.environ.get(env_name)
    if not url or not url.startswith("https://discord.com/api/webhooks/"):
        sys.exit(f"Set {env_name} to the channel's webhook URL (it is never printed), then retry.")
    body = {"content": text, "allowed_mentions": {"parse": ["users", "roles"] + (["everyone"] if args.allow_mass_mention else [])}}
    if not args.embeds:
        body["flags"] = SUPPRESS_EMBEDS
    request = urllib.request.Request(url + "?wait=true", data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json", "User-Agent": "agent-harness"}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            posted = json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        sys.exit(f"Discord refused the post: HTTP {error.code}. Check the webhook and the message, then retry.")
    except urllib.error.URLError as error:
        sys.exit(f"Could not reach Discord: {error.reason}. Nothing was posted.")
    print(f"Posted message {posted.get('id', '(id not returned)')} to channel {posted.get('channel_id', '?')}.")


if __name__ == "__main__":
    main()
