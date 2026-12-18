# Workflow: team update

From a dirty working tree to a team that knows what changed, without anyone retyping it.

```mermaid
flowchart LR
  tree[Uncommitted work] --> cs[commit-split]
  cs --> pr[pr-brief<br/>PR description, write-up]
  pr --> tm[team-message<br/>Slack draft or Discord text]
  tm --> post{Human posts}
  post --> tb[team-brief<br/>weekly team recap]
  post --> ws[weekly-standup<br/>personal weekly brief]
```

## 1. Commits

Skill `commit-split`: atomic conventional commits in plain product language. Run `scripts/check-clean.sh` or the project's secret scan first. Push only when asked.

## 2. Pull request and write-up

Skill `pr-brief`: open or update the PR with proof on its current head, the review-bot and CI state as they are, and (when configured) a Notion write-up with a short explainer embedded.

## 3. Team message

Skill `team-message`: a short message for Slack (plain text, bullets for several items, every PR and resource linked by full URL, drafted through the Slack MCP into the draft channel) or Discord (Markdown, under 2,000 characters, returned as text or posted by webhook after approval). Brief, warm, direct. No AI-sounding openers. No decorative arrow glyphs. The human sends it.

## 4. Recaps

- **Team brief** (skill `team-brief`): everyone's updates, agreement and disagreement, changes in direction and next steps, from the team channel and meeting transcripts, with GitHub and Notion as supporting evidence. Saved to the team-briefs archive.
- **Weekly standup** (skill `weekly-standup`): your own week from agent transcripts, commits, PRs, meetings and chat, with each feature prepared from decision to release. Saved to the standups archive.

Both read their channels, folders and archives from `~/.config/agent-harness/<project>.json`. Neither posts anything: a chat version goes back through `team-message` when asked.
