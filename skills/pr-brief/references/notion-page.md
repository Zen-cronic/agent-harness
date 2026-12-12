# Notion page and explainer embed

Values in angle brackets come from the `notion` block of the private settings file.

## Create the page (new PR)

If the user names an existing page to extend, do not create one. Add a dated section for this PR to that page, the PR link, and the explainer embed (see "Embed the explainer"), and keep everyone else's text.

Use the Notion create-pages tool with parent `{"data_source_id": "<notion.resources_data_source>"}`. Fetch the data source first if you are unsure of the property names.

- `Name`: a plain title that says what was learned or built, not the PR number.
- `Category`: `<notion.category>` as a JSON array, for example `["Doc"]`.
- `<notion.summary_property>` (when set, for example `Memo`): one sentence: what it is, where it lives, PR number.
- `<notion.pr_link_property>`: the PR URL (leave empty when there is no PR).

Page body, modelled on `<notion.reference_page>` when set (fetch it once for structure, not content):

1. A blue callout: `<b>In short:</b>` two or three sentences with the headline result and the boundary (what it is not).
2. One line linking related earlier pages with `<mention url="..."/>`.
3. `## At a glance`: one sentence describing the explainer, then the embed.
4. `## How it works` (numbered steps), and `## Results` (a small table) when there are results.
5. Dated update sections as the PR moves: `## Nov 26 update: <topic>` then `Updated <date start="YYYY-MM-DD" />.` Mark superseded statements as history ("at that point", "that head") rather than deleting them.
6. `## Still open before merge` bullets.
7. A `<toggle>` named Details with code paths, data handling and the artifact link.
8. Last line, when relevant: `Numbers are aggregates. No real <data> appears on this page.`

Write only to the page the user asked about. Read `notion://docs/notion-flavored-markdown-spec` before the first write in a session. Notion turns bare file names that look like domains (`SKILL.md`, `README.md`) into links. Wrap them in `<code>` and check the fetched page.

## Embed the explainer

1. Build the standalone file from the artifact source: `python3 -I <skill>/scripts/standalone_html.py wrap SOURCE.html STANDALONE.html`.
2. Create a file upload with the Notion file-upload tool (`notion-create-file-upload`) for the standalone filename.
3. Send exactly one multipart POST with the returned headers. Never repeat the token in chat or files:
   `curl -s -o /dev/null -w "%{http_code}\n" -X POST "<upload_url>" -H "authorization: <value>" -F "file=@STANDALONE.html;type=text/html"`. Expect `200`. The URL expires after a few minutes, so upload right after creating it.
4. Put `<embed source="file-upload://<file_upload_id>" />` in the page.
   - New page: include it in the content you create.
   - Existing page: a partial update (`update_content`) cannot match embed blocks. Fetch the page immediately before writing, copy its full current text, change only the embed line and the lines you mean to update, and send it as a full replace (`replace_content`). Other agents and people edit these pages, and anything you leave out is deleted.
5. Fetch again and confirm the new `notion-file-block://` embed and your text are present.

## Codex

Codex has no Artifact tool. Write the explainer source from the template, wrap it, and embed the standalone file in Notion only. Say in the page's Details toggle that no hosted artifact exists for it.
