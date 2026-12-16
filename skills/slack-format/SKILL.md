---
name: slack-format
description: Format text for Slack. Covers mrkdwn (Slack's own syntax, not Markdown), code-block tables, and Block Kit table blocks. Use when writing or drafting a Slack message, converting Markdown to mrkdwn, making a Slack-friendly version of a table, stats or result, writing a stand-up or report summary for a channel, preparing anything to post or paste into Slack, or editing code that builds Slack message payloads (chat.postMessage, Block Kit).
---

# Slack-friendly formatting

**Brief by default.** Lead with the finding and the formatted message; keep prose to a line or
two. Skip the rationale, the alternatives you rejected, and formatting-choice explanations unless
the user explicitly asks (e.g. "explain", "walk me through it", "verbose"). Deliver the message,
not an essay about it.

Slack does not render Markdown. It renders **mrkdwn**, a different and smaller syntax with
**no table support at all**. A Markdown table pasted into Slack collapses into a wall of pipes.

Two destinations, and they behave differently. Establish which one before formatting:

| Destination | How it gets there | What to produce |
|---|---|---|
| **Human pastes it** | User copies your output into the composer | mrkdwn text + a fenced code block for tabular data |
| **Code posts it** | `chat.postMessage` from a bot, script or Slack app | Block Kit `blocks=[...]`, with `text=` as fallback |

When the user asks for "a Slack version" of something in chat, they mean the first. Default to it
unless they are editing posting code.

## mrkdwn — only the parts that differ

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
| Link | a bare URL, on its own line — Slack auto-links it | `<url\|label>` |
| Labelled link | paste, select the text, Cmd/Ctrl+Shift+U | — |
| Mention | type `@name`, pick from autocomplete | `<@U123ABC>` |
| @here / @channel | type `@here` | `<!here>` |

A bare URL also unfurls. Behind auth (an `/admin/…` page) the preview is empty or
generic, so say to remove it before posting.

If a labelled link genuinely matters — a pinned message, a runbook — that is a reason to
switch destinations and post it through the API (`chat.postMessage`) rather than hand it over
to be pasted.

There are no headings — a bold line followed by bullets is the house substitute.

## Tables

### Pasted by a human — fenced code block

The only reliable option. Monospace renders identically on desktop, mobile and email digests.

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

Narrow alternative when it is mostly read on mobile — one bullet per row, metric bolded:

```
*Campaign conversion by channel* — sent Nov 24, 4pm EST

• *Email, new users* — 39 / 8,462 = *0.46%*
• *Email, returning* — 86 / 642 = *13.40%*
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

Slack is chat, not email. Rules from how the owner edits drafts before posting, each with the
edit that showed it:

- **Open plain; no name in their own thread.** They started it, so they are notified anyway.
  `hey <name>, sorry for the slow follow-up on this.` → `hey, forgot to post an update on this.`
- **Open on what it is, not why they're getting it.** Name the feature by what it does and drop
  the "since you own it" justification (tentative, one edit): `hey, a heads-up on the installer,
  since you own it.` → `hey, a heads-up on this new feature in the installer`.
- **Short headers; no process promises the reader already controls** (tentative, one edit).
  `What's coming in a PR (your review before merge):` → `PR being prepared:`.
- **Link every PR you mention** (tentative, one edit). `like PR 12 today` →
  `like PR <https://github.com/…/pull/12|12> today` (paste destination: label + Cmd/Ctrl+Shift+U).
- **Own a delay in plain words, not an apology formula.** `sorry for the slow follow-up` →
  `forgot to post an update`.
- **Don't restate what the thread already says.** `The fix for your "page is slow" report
  shipped` → `the fix shipped`.
- **One ask.** Cut a "could you send back" list (screenshot, timing, version...) when the main
  ask ("would you mind trying it again?") and a success line already cover it; people reply
  with what they saw.
- **No sign-off.** Drop `thanks!` and `Best, <name>`; the message ends on its last useful line.
  Email sign-offs stay in email.
- **Label long URLs.** A 150-character download link becomes `host/…/file.zip` as the label
  (paste destination: hand over the label text and say Cmd/Ctrl+Shift+U).
- **Keep what does the work.** Numbered steps with a bold lead, exact UI labels with `›`, the
  time estimate and a "what fixed looks like" line all survived the edit unchanged. So did a
  four-item numbered list with exact paths, subcommands in code and a scoped follow-up
  (`no caching yet; that's a follow-up`), and the meta line above the draft.
- **Lists of links are bullets, not `·`-joined lines.** A run of PR or doc links goes one per
  bullet, each with its short description (tentative, one edit):
  `PRs: 12 parser · 14 retries · 15 docs` → a bold `PRs` line, then
  `• PR 12: parser`, `• PR 14: retries`, ... The `·` separator stays for numbers inside
  one value (see "Numbers and separators"), not for lists of items.

### Sharing a demo or preview for review

- **Say what it is in the first line, caveat included.** `hey, the preview is up for review.`
  plus a paragraph on how it works → `hey, the preview is up for review, running on sample
  data`. The links and the video show how it works.
- **Access details as a short list right under the opener.** `• Username \`demo\`` /
  `• Password: \`…\``. A shared demo password may go in a message inside the team's own
  workspace; don't strip it or write "I'll DM you the password" for a team-internal share. It
  never goes in git, a public channel, a public repo or logs, and real account passwords or
  tokens never go in Slack.
- **Write for people and their agents.** `Worth trying` → `Steps to try yourself (& your
  agents)`: teammates hand these links to browser agents.
- **One line per step.** Label, then the link straight after it on the same line.
- **Cut connective sentences.** `Once you've signed in, every link below opens straight to that
  page.` adds nothing the links don't already do.
- **No to-do list and no closing question in a review invite.** Drop a "known, not yet done"
  list and `Mainly curious how this reads next to X.`; reviewers bring their own notes.
- **End low-key.** `Short walkthrough video attached. Mainly curious…` → `short walkthrough video
  attached`.
- **Lighter labels.** Section and step labels in `_italic_` rather than `*bold*`.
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
- Start a new top-level message only when the user asks for one in those words.
- If a post landed outside its thread, say so, point to the copy in the thread, and let the
  user delete the stray one. Don't post a third copy.

## Before handing it over

- **Grep your own output for `<` before sending it.** If it is going to be pasted, every
  `<https://…|…>`, `<@U…>` and `<!here>` is a bug — see the † section. This is the last
  check that catches it, because the rest of the message renders fine.
- State which destination it is for if the user might paste code output into the composer.
- Lead with the finding, not the table. A table answers "what are the numbers"; one line above it
  should answer "so what".
- Carry the caveat that changes the reading (stale data, no control group, a still-open round) into
  the message itself — it will be forwarded without you.
