# Third-party notices

This repo is MIT licensed (see `LICENSE`). Some mechanisms here were adapted from other open-source projects. No file was copied whole. What was taken is the design of a mechanism and, in places, short lists of names (file names, folder names, command shapes), re-written in our own code and words. Each source is listed with the exact commit read, what was adapted, where it lives here, and its licence notice.

## Adapted from MIT-licensed projects

### gstack

- Source: https://github.com/garrytan/gstack at commit `da0c5166ab044c78037c0b86939c558ba7d5cf18`
- Adapted:
  - A Stop hook that blocks at most once, fails open on any error, and respects `stop_hook_active` (`hosts/claude/hooks/skill-contract-stop-hook.ts`). Here: `hooks/done-check.mjs`.
  - A destructive-command check that asks on force-push, hard reset, forced clean and recursive delete, treats temp, cache and build folders as safe, and denies a recursive delete of the root or home folder (`careful/bin/check-careful.sh`, `hosts/claude/hooks/destructive-guard-hook.ts`). Here: the destructive guard in `hooks/guards.mjs`.
  - Splitting evals into a free tier that runs everywhere and a paid tier run on purpose (`package.json` test and eval scripts). Here: `evals/run.mjs` `--check` and `--dry-run` against `EVALS_LIVE=1`.
- Licence: MIT, Copyright (c) 2026 Garry Tan. Full text below.

### ECC

- Source: https://github.com/affaan-m/ECC at commit `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`
- Adapted: protecting lint config files from edits so an agent fixes the code instead of the rule, including their ignore files, while allowing a config file to be created for the first time. The list of lint config file names (`scripts/hooks/config-protection.js`). Also the pairing of a pre-compact save with a session-start load (`hooks/hooks.metadata.json`). Here: config protection in `hooks/guards.mjs`. `hooks/pre-compact.mjs` and `hooks/session-start.mjs`.
- Licence: MIT, Copyright (c) 2026 Affaan Mustafa. Full text below.

### superpowers

- Source: https://github.com/obra/superpowers at commit `22f0b463e7a5e579904dd6211a520321035526f7`
- Adapted: re-injecting context from a SessionStart hook whose matcher includes `compact` (`hooks/hooks.json`, `hooks/session-start`). Testing a rule by tempting an agent with and without it, and counting it as earned only when the agent fails without it (`skills/writing-skills/SKILL.md`). Here: `hooks/session-start.mjs` and `evals/`. Its prompt text and tone were not used.
- Licence: MIT, Copyright (c) 2025 Jesse Vincent. Full text below.

### compound-engineering-plugin

- Source: https://github.com/EveryInc/compound-engineering-plugin at commit `bea80fcea450cae35de947d0e35494c80a62d81d`
- Adapted: keeping each solved problem's lesson in its cheapest durable form (a test or lint rule before a standard before a note), writing nothing when the code already says it, and a refresh mode that checks old lessons against the current code (`skills/ce-compound/SKILL.md`). Here: `skills/attempts-log/SKILL.md`, `skills/prompt-scars/SKILL.md` and the matching hard rule in `AGENTS.md`, written in our own words.
- Licence: MIT, Copyright (c) 2025 Every. Full text below.

### MIT licence text (applies to each MIT entry above, with its own copyright line)

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Adapted from Apache-2.0-licensed projects

### HumanLayer

- Source: https://github.com/humanlayer/humanlayer at commit `fb899cd8cba767f0392708efc20d00938dec6a87`
- Adapted: the idea of skipping end-of-turn checks while a merge is in progress (`.claude/hooks/stop-checks.sh`). Here: `hooks/done-check.mjs` lets the turn end during a merge, rebase or cherry-pick. No code or text was copied, so no Apache-licensed file is included.
- Licence: Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0). Its NOTICE file reads, in part: "HumanLayer. Copyright 2025-2026 QueryTale, Inc. d/b/a HumanLayer. This product is licensed under the Apache License, Version 2.0."

## Read for ideas only, nothing copied

- 12-factor-agents (prose under CC BY-SA 4.0): not copied, so no share-alike terms apply.
- The HumanLayer advanced context engineering essay (no licence, all rights reserved): not copied.
