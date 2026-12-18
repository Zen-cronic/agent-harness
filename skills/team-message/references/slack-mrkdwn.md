# Slack mrkdwn

Reference for code that posts. A message for teammates uses only links, mentions and bullets from this table; the rest stays plain text (skill `slack-format`).

Source: Slack's formatting guide, https://docs.slack.dev/messaging/formatting-message-text (checked 2026-11-29), and `chat.postMessage`, https://docs.slack.dev/reference/methods/chat.postMessage.

| Want | Write | Notes |
|---|---|---|
| Bold | `*bold*` | Single asterisks. `**double**` shows the asterisks. |
| Italic | `_italic_` | |
| Strikethrough | `~strike~` | |
| Inline code | `` `code` `` | |
| Code block | three backticks on their own lines | No language highlighting. |
| Quote | `> quoted line` | |
| Link with text | `<https://example.com\|text>` | A bare URL also links. `[text](url)` does not work in mrkdwn. |
| Mention a person | `<@U012AB3CD>` | Needs the user id. Look it up. Never invent it. |
| Mention a channel | `<#C123ABC456>` | Needs the channel id. |
| Notify the channel | `<!here>`, `<!channel>` | Only when the user asks. |
| Date in reader's time zone | `<!date^1700000000^{date_short} {time}\|fallback>` | |
| Heading | none | mrkdwn has no heading syntax. Use a `*bold*` or `_italic_` label line. |
| Bullets | start lines with `•` or `-` | No automatic list formatting. |
| Escape | `&amp;` `&lt;` `&gt;` | Only these three characters need escaping. |

Length: keep a message's `text` to about 4,000 characters for the best result. Slack truncates text longer than 40,000 characters and returns a `message_truncated` warning.

Drafts: the Slack MCP's `slack_send_message_draft` creates a draft the user reviews and sends. One attached draft fits per channel.
