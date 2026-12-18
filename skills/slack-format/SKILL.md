---
name: slack-format
description: Format text for Slack. Messages a teammate reads are plain text, with several items as bullets and every PR, issue and other external resource linked by its full URL. Also covers mrkdwn (Slack's own syntax, not Markdown) for code that posts, code-block tables when a table is asked for, and Block Kit table blocks. Use when writing or drafting a Slack message, converting Markdown to mrkdwn, making a Slack-friendly version of a table, stats or result, writing a stand-up or report summary for a channel, preparing anything to post or paste into Slack, or editing code that builds Slack message payloads (chat.postMessage, Block Kit).
---

# Slack-friendly formatting

**Plain text, bullets, and every resource linked, by default** (owner rules, 2026-12-18). A
message a teammate will read:

1. Is plain text: no bold, italic, strikethrough, bold-line headings, code blocks, inline code,
   and no blockquote around the message. Links are the one exception.
2. Puts several items (PRs, steps, options, changes) in bullets, one item per line: `• ` for
   unordered items, `1.` `2.` for ordered steps. A short plain lead-in line ending in a colon
   introduces them. A single item stays a sentence.
3. Links every PR, issue, commit, doc, dashboard, Notion page, release, file or other external
   resource it mentions, by its full URL. Never `PR 12` without its link. Each bullet is what
   the item is, then its link; a short caveat may follow the link in parentheses.

Why: teammates and their agents read these messages without your context; the links are that
context, and one item per line keeps it scannable.

Not this (a whole message in a code block, bold label, items run together, no links):

```
*Status*
PR 12 merged, PR 14 in review, issue 15 still open
```

This (example written for this guide):

```
the parser fix is merged: https://github.com/OWNER/REPO/pull/12

two other things moved too:
• PR 14, retries on a flaky upload test: https://github.com/OWNER/REPO/pull/14 (in review)
• issue 15, slow import on large files: https://github.com/OWNER/REPO/issues/15
```

Slack shows each bare URL as a link reading `github.com/OWNER/REPO/pull/14`. Posted through the
API, the same shape is `<https://github.com/OWNER/REPO/pull/14|github.com/OWNER/REPO/pull/14>`.
The code fences above are this document's, not the message's: hand over the lines inside.

**Brief by default.** Lead with the finding and the message; keep prose to a line or
two. Skip the rationale, the alternatives you rejected, and formatting-choice explanations unless
the user explicitly asks (e.g. "explain", "walk me through it", "verbose"). Deliver the message,
not an essay about it.

Slack does not render Markdown. It renders **mrkdwn**, a different and smaller syntax with
**no table support at all**. A Markdown table pasted into Slack collapses into a wall of pipes.

Two destinations, and they behave differently. Establish which one before formatting:

| Destination | How it gets there | What to produce |
|---|---|---|
| **Human pastes it** | User copies your output into the composer | Plain text, each link as a bare URL after its label; a code-block table only when the user asks for a table |
| **Code posts it** | `chat.postMessage` from a bot, script or Slack app | Block Kit `blocks=[...]`, with `text=` as fallback; links may be labelled `<url\|label>` |

When the user asks for "a Slack version" of something in chat, they mean the first. Default to it
unless they are editing posting code. Either way, a message for teammates stays plain text plus
links.

## mrkdwn — only the parts that differ

This is reference for code that posts and for converting Markdown you were handed. A message for
teammates uses none of it except links.

| Want | mrkdwn | Not |
|---|---|---|
| Bold | `*bold*` | `**bold**` (renders literal asterisks) |
| Italic | `_italic_` | `*italic*` |
| Strike | `~struck~` | `~~struck~~` |
| Link **†** | `<https://url\|label>` | `[label](url)` |
| Bullet | literal `• ` | `- ` or `* ` |
| Heading | `*Bold line*` | `## Heading` |
| Mention **†** | `<@U123ABC>`, `<!here>` | `@name` |

Inline code, fenced code blocks and `>` blockquotes work as expected. Emoji use shortcodes:
`:white_check_mark:`, `:chart_with_upwards_trend:`.

### † The angle-bracket forms are API-only

**The two marked rows break when a human pastes them.** They are `chat.postMessage`
syntax. Slack's composer converts `*bold*`, `_italic_`, `~strike~`, backticks, `>` quotes
and `:emoji:` on paste, but has no equivalent for the angle-bracket forms and renders them
as literal text — `<https://example.com|Docs>` appears on screen exactly like that,
brackets and pipe included.

This is the easiest mistake in this skill to make and the hardest to notice, because
**the bold still works**. The message looks almost right, and only the links are visibly
broken — after it has been pinned.

For the paste destination:

| Want | Paste this | Not |
|---|---|---|
| Link | a bare URL, on its own line or after its label (`PR 12, parser fix: https://…`) — Slack auto-links it | `<url\|label>` |
| Labelled link | paste, select the text, Cmd/Ctrl+Shift+U | — |
| Mention | type `@name`, pick from autocomplete | `<@U123ABC>` |
| @here / @channel | type `@here` | `<!here>` |

A bare URL also unfurls. Behind auth (an `/admin/…` page) the preview is empty or
generic, so say to remove it before posting.

If a labelled link genuinely matters — a pinned message, a runbook — that is a reason to
switch destinations and post it through the API (`chat.postMessage`) rather than hand it over
to be pasted.

There are no headings. In a teammate message a label is a plain line ending in a colon,
followed by `• ` bullets (or `1.` for ordered steps).

## Tables

Only when the user asks for a table. Otherwise give the numbers as plain lines, one per row.

### Pasted by a human — fenced code block

The only reliable option for a table the user asked for. Monospace renders identically on desktop, mobile and email digests.

```
Channel                 Sent   Conv    Rate
-------------------------------------------
1. Email, new users    8,462     39   0.46%
2. Email, returning      642     86  13.40%
3. Push                2,039     56   2.75%
-------------------------------------------
All channels          11,143    181   1.62%
```

Rules that make it survive contact:

- **Keep total width at or under ~60 characters.** Slack code blocks scroll horizontally on mobile
  rather than wrap, so anything wider gets clipped mid-number on a phone.
- Left-align labels, right-align every number. Pad with spaces, never tabs — tab width is not stable
  across clients.
- Plain `-` for rules. Box-drawing characters (`─ ┼ │`) are a font-fallback risk on mobile.
- Abbreviate headers to fit (`Conv`, `Δ`) before you widen the table.
- Six or so rows is the comfortable ceiling. Past that, offer a bullet list or a CSV file upload
  (the Slack SDK's `files_upload_v2`).

Narrow alternative, and the default when no table was asked for — one plain line per row:

```
campaign conversion by channel, sent Nov 24, 4pm EST:

• email, new users: 39 / 8,462 = 0.46%
• email, returning: 86 / 642 = 13.40%
```

### Posted by code — Block Kit `table` block

Slack has a real table block. Its shape:

```python
{
    "type": "table",
    "column_settings": [{"is_wrapped": True}] + [{"align": "right"}] * 3,
    "rows": rows,   # rows[0] is the header
}
```

Four things that cost time if rediscovered:

- **Slack does not auto-style the first row as a header.** Bold it yourself.
- **A cell is `raw_text` unless it needs styling**, in which case it must be `rich_text` with a
  nested `rich_text_section` — `raw_text` accepts no style:

  ```python
  plain = {"type": "raw_text", "text": "8,462"}
  bold = {
      "type": "rich_text",
      "elements": [{
          "type": "rich_text_section",
          "elements": [{"type": "text", "text": "Sent", "style": {"bold": True}}],
      }],
  }
  ```

- **Avoid `raw_number`.** Its formatting behaviour is undocumented; format the string yourself and
  set `align: right`.
- Limits: 100 rows, 20 cells per row, 10k characters. A `section` block's text caps at 3000.

Always pass `text=` alongside `blocks=` — it is the notification preview and the fallback for
clients that cannot render blocks. `chat.postMessage` takes both.

## Numbers and separators

Thousands separators collide with comma-delimited prose: `(+120, 110 verified` reads as the single
number `120,110`. Nest distinct separators instead:

- `|` splits a value from its breakdown
- `·` splits a count from its rate
- `/` splits two paths within the breakdown

Giving: `(+120 | 110 verified · 91.7%: 80 path A / 30 path B)`.

Signed deltas use an explicit sign (`{delta:+,}`) so `+0` and `-12` are visually distinct from
absolute values.

## Writing a message a teammate will read

Slack is chat, not email. First the two firm rules (owner, 2026-12-18), then rules from how the
owner edits drafts before posting, each with the edit that showed it:

- **Plain text.** No bold, italic, strikethrough, code blocks, inline code or blockquotes;
  labels are plain lines ending in a colon. The edit that set it: a reply drafted as one
  fenced code block became plain lines.
- **Bullets for several items.** PRs, steps, options or changes go one per line: `• ` for
  unordered items, `1.` for ordered steps, after a short lead-in line ending in a colon. Each
  bullet is what the item is, then its link. A single item stays a sentence. The edit that set
  it: a run of three PRs in one sentence became a lead-in line and three `• ` bullets.
- **Link every PR, issue and external resource you mention.** PRs, issues, commits, docs,
  dashboards, Notion pages, releases, files: each one gets its full URL, right after its label.
  `like PR 12 today` → `like PR 12 today (https://github.com/OWNER/REPO/pull/12)`. Posted
  through the API, `<https://github.com/OWNER/REPO/pull/12|PR 12>` is fine; pasted, a bare URL
  after the label (or label + Cmd/Ctrl+Shift+U). The edit that set it: `PR 12, PR 14 and
  issue 15` became one line each with its URL.

- **Open plain; no name in their own thread.** They started it, so they are notified anyway.
  `hey <name>, sorry for the slow follow-up on this.` → `hey, forgot to post an update on this.`
- **Open on what it is, not why they're getting it.** Name the feature by what it does and drop
  the "since you own it" justification (tentative, one edit): `hey, a heads-up on the installer,
  since you own it.` → `hey, a heads-up on this new feature in the installer`.
- **Short headers; no process promises the reader already controls** (tentative, one edit).
  `What's coming in a PR (your review before merge):` → `PR being prepared:`.
- **Own a delay in plain words, not an apology formula.** `sorry for the slow follow-up` →
  `forgot to post an update`.
- **Don't restate what the thread already says.** `The fix for your "page is slow" report
  shipped` → `the fix shipped`.
- **One ask.** Cut a "could you send back" list (screenshot, timing, version...) when the main
  ask ("would you mind trying it again?") and a success line already cover it; people reply
  with what they saw.
- **No sign-off.** Drop `thanks!` and `Best, <name>`; the message ends on its last useful line.
  Email sign-offs stay in email.
- **Label long URLs.** Put a short label before a 150-character download link
  (`installer download: https://…`), or for the paste destination hand over the label text and
  say Cmd/Ctrl+Shift+U. Never drop the URL itself.
- **Pass the cold-reader test: say what changes for the reader, not what the code does.** A
  release or PR line names the effect in the reader's terms (the prompt it answers, the step it
  saves, what keeps working) and why they'd care. Drop script and module names, internal terms
  ("the gate", "verified"), and flags in parentheses; describe a safety default in plain words.
  The edit that set it: `v2.1, sync_mirrors.py marks the team's mirrors as verified (dry run
  unless --apply): <PR link>` → `v2.1, a new script answers the "is this mirror safe?" check for
  every team mirror at once, so you don't have to approve each one by hand. it only shows what
  it would change until you tell it to apply: <PR link>`.
- **Keep what does the work.** Numbered steps with a short lead, exact UI labels with `›`, the
  time estimate and a "what fixed looks like" line all survived the edit unchanged. So did a
  four-item numbered list with exact paths, subcommands written out plainly and a scoped
  follow-up (`no caching yet; that's a follow-up`), and the meta line above the draft.
- **Lists of links are bullets, not `·`-joined lines.** A run of PR or doc links goes one per
  bullet, each with its short description and URL:
  `PRs: 12 parser · 14 retries · 15 docs` → a plain `PRs:` line, then
  `• PR 12, parser: https://github.com/OWNER/REPO/pull/12`,
  `• PR 14, retries: https://github.com/OWNER/REPO/pull/14`, ... The `·` separator stays for
  numbers inside one value (see "Numbers and separators"), not for lists of items.

### Sharing a demo or preview for review

- **Say what it is in the first line, caveat included.** `hey, the preview is up for review.`
  plus a paragraph on how it works → `hey, the preview is up for review, running on sample
  data`. The links and the video show how it works.
- **Access details as a short list right under the opener.** `• username: demo` /
  `• password: …`. A shared demo password may go in a message inside the team's own
  workspace; don't strip it or write "I'll DM you the password" for a team-internal share. It
  never goes in git, a public channel, a public repo or logs, and real account passwords or
  tokens never go in Slack.
- **Write for people and their agents.** `Worth trying` → `Steps to try yourself (& your
  agents)`: teammates hand these links to browser agents.
- **One line per step.** Label, then the full link straight after it on the same line.
- **Cut connective sentences.** `Once you've signed in, every link below opens straight to that
  page.` adds nothing the links don't already do.
- **No to-do list and no closing question in a review invite.** Drop a "known, not yet done"
  list and `Mainly curious how this reads next to X.`; reviewers bring their own notes.
- **End low-key.** `Short walkthrough video attached. Mainly curious…` → `short walkthrough video
  attached`.
- **Plain labels.** Section and step labels are plain lines ending in a colon, not `*bold*` or
  `_italic_` (an earlier rule preferred italic; plain text replaced it on 2026-12-18).
- **Keep:** a "new since last time" line, a "start here" link, each step's one-line
  description, and a note on anything the demo only simulates.

## Drafts stay in their thread

When a draft is being worked on in a Slack thread (a self-DM draft thread, a review thread),
everything for it goes in that thread as a reply: each revision, each attached file, and the
final "ready to post" version. Never start a new top-level message for it.

- "Post it to my DM" (or "send it here") while the draft lives in a thread means a reply in
  that thread, not a fresh message in the DM. A new top-level message spreads one piece of
  work across two places and pushes unrelated context around it.
- Files go there too: pass the thread's parent `ts` (`thread_ts`) on every upload, not just on
  the text.
- A revision of a draft that is already posted (trim, shorten, fix, redo) is a reply in that
  draft's thread (`thread_ts` = the original's ts), even when the original was a top-level
  message with no replies yet. Open it with one short label such as `Shorter version:`. If the
  original can't be edited or deleted, say so once.
- Start a new top-level message only when the user asks for one in those words.
- If a post landed outside its thread, say so, point to the copy in the thread, and let the
  user delete the stray one. Don't post a third copy.

## Before handing it over

- **Every PR, issue and resource has its URL.** Search the draft for `PR `, `#`, `issue`,
  `commit`, `release`, `doc`, `page` and file names; each mention needs its full URL next to it.
  If you can't find the URL, look it up (`gh pr view <n> --json url`), don't drop it.
- **No formatting markup left** in a message for teammates: no `*…*`, `_…_`, `~…~`, backticks,
  code fences or leading `>`. Only `•`/`1.` bullets, line breaks and links.
- **Several items are bullets**, one per line with its link; none run together in a sentence.
- **Grep your own output for `<` before sending it.** If it is going to be pasted, every
  `<https://…|…>`, `<@U…>` and `<!here>` is a bug — see the † section. This is the last
  check that catches it, because the rest of the message renders fine.
- State which destination it is for if the user might paste code output into the composer.
- Lead with the finding, not the table. A table answers "what are the numbers"; one line above it
  should answer "so what".
- Carry the caveat that changes the reading (stale data, no control group, a still-open round) into
  the message itself — it will be forwarded without you.
