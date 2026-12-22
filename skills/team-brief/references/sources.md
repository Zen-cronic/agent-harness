# Source collection details

Meetings and Slack are co-primary sources. Collect relevant meetings independently of
Slack links. GitHub and Notion corroborate and expand the workstreams found in either primary source.
None of these sources should be filtered down to only the user's work.

## Local meetings

Discover with `rg --files --hidden --no-ignore <meeting-folder>`, scoped to known folders
so git-ignored local notes remain visible. Start with a user-supplied folder, then
`meetings.dirs` from settings, then `local-notes/meetings`, `meetings`, or `notes/meetings`
in the main checkout. Read `.txt`,
`.md`, `.vtt`, or `.srt` files. Use the meeting date in the filename/header rather than
file modification time when available. Flag uncertain dates.

Common formats include meeting-recorder exports with `Meeting started`, `Participants`,
`Highlights` and `Transcript` headers, and plain-text exports with `Date`, `Source`, and `OVERVIEW`. Search relevant
terms and read the surrounding dialogue. Include relevant contributions by all speakers,
not just the user. Automated highlights are navigation aids, not confirmed attribution.

An informal lunch, speculative discussion, or unreliable speaker label cannot establish
an organization-wide decision. State participants only when supported by reliable metadata.
Attribute uncertain comments to the discussion rather than guessing a speaker. Meeting
actions without delivery evidence remain unconfirmed, not automatically unstarted.

From a worktree, the main checkout's meeting folder is still the default. Avoid copying full transcripts or sensitive personal details into the archive.

## GitHub

Use available GitHub tools or authenticated `gh`. Resolve the repository from git remotes.
Include other repositories explicitly linked in Slack when relevant, such as a backend.
Fetch linked PRs, then discover all authors' activity updated during the window. Do not
reuse weekly-standup's `involves:@me` filter. Example, substituting actual dates/repository:

```bash
gh pr list --repo OWNER/REPO --state all --search 'updated:2026-10-21..2026-10-26' --limit 100 --json number,title,url,author,state,isDraft,updatedAt,mergedAt
gh pr view 159 --repo OWNER/REPO --json number,title,url,body,state,isDraft,mergedAt,reviews,comments,statusCheckRollup
```

These commands are examples, not a complete pagination strategy. If the list reaches its
limit or the connector returns a cursor, paginate the API or split date ranges and
deduplicate. Filter event timestamps to the exact window. Current state alone cannot
reconstruct historical state. A PR updated after the window can still contain in-window
events, so use linked PR histories and event-time searches when reconstructing the past.

Read substantive human feedback and unresolved review threads when reporting agreement.
Bot approval or CI success establishes checks/review evidence, not team consensus or
production reliability. Verify release/tag inclusion before saying a merged change shipped.
If no GitHub access is available, preserve the Slack report as reported, with the gap noted.

## Attachments

Files posted in chat (screenshots, videos, audio, documents) are read on every run, not only
when a conclusion depends on them. The method for each kind is in
[attachments.md](attachments.md).

## Notion and linked documents

Use the native connector to fetch linked decision pages, specifications, design questions,
or benchmark write-ups. Follow relevant child blocks and pagination so an initial preview
is not mistaken for the full document. If a needed page is not linked, search its title or
a narrow project/topic query. Avoid whole-workspace crawls.

Record the page's status and dates. A prototype assumption or experiment threshold is not
an accepted product rule. A recent Slack request may revise an older page. Describe the
conflict and whether anyone resolved it. Do not silently pick a winner when authority is
unclear. Fetch failures belong in source gaps. A title/link alone is not evidence of contents.

## Prior briefs

Match project and channel scope and read the latest relevant brief by its metadata, not
just filesystem mtime. Briefs are named `team-brief-YYYY-MM-DD-HHMM.md`, so the newest sorts
last; an older archive may still hold other names, so check `generated_at` too. Recheck carried blockers, proposals, and promised actions against
current evidence. Keep absent follow-ups labeled unconfirmed. Preserve prior snapshots so
the reader can distinguish changed decisions from retrospective corrections. If the previous
brief was partial, retry its named gaps and explain any remaining holes in continuity.
