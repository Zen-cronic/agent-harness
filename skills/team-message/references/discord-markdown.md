# Discord markdown and webhooks

Sources (checked 2026-11-29): message object and flags, https://docs.discord.com/developers/resources/message; webhooks, https://docs.discord.com/developers/resources/webhook; markdown, https://support.discord.com/hc/en-us/articles/210298617; embed suppression, https://support.discord.com/hc/en-us/articles/206342858.

| Want | Write | Notes |
|---|---|---|
| Bold | `**bold**` | |
| Italic | `*italic*` or `_italic_` | |
| Underline | `__underline__` | |
| Strikethrough | `~~strike~~` | |
| Heading | `# Big`, `## Medium`, `### Small` | A space after the hashes is required. |
| Subtext | `-# small grey line` | |
| Masked link | `[text](https://example.com)` | |
| No preview embed | `<https://example.com>` | Angle brackets stop the embed for that link. |
| Quote | `> line`, `>>> rest of message` | |
| Spoiler | `\|\|hidden\|\|` | |
| Lists | `- item`, `1. item` | |
| Code | `` `code` ``, fenced blocks with a language | |
| Mentions | `<@user_id>`, `<#channel_id>`, `<@&role_id>` | Never invent an id. |

Limit: message `content` is at most 2,000 characters through the API and webhooks.

## Webhook

```
POST https://discord.com/api/webhooks/{webhook.id}/{webhook.token}?wait=true
Content-Type: application/json

{"content": "...", "flags": 4, "allowed_mentions": {"parse": ["users"]}}
```

- `flags: 4` is `SUPPRESS_EMBEDS` (`1 << 2`). Webhooks accept only `SUPPRESS_EMBEDS`, `SUPPRESS_NOTIFICATIONS` and `IS_COMPONENTS_V2`.
- `allowed_mentions` controls who gets pinged. Leave out `everyone` unless the user asks.
- `?wait=true` returns the created message, so the post can be confirmed. `thread_id` posts into a thread.
- The webhook URL contains its token. Keep it in an environment variable and never print it.
