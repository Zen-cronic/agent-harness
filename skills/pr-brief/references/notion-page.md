# Notion page and explainer embed

Values in angle brackets come from the `notion` block of the private settings file.

## Create the page (new PR)

If the user names an existing page, do not create one. Add a dated section for this PR, the PR link and the explainer embed, and keep everyone else's text.

Use the Notion create-pages tool with parent `{"data_source_id": "<notion.resources_data_source>"}`. Fetch the data source first if you are unsure of the property names.

- `Name`: a plain title that says what was learned or built, not the PR number.
- `Category`: `<notion.category>` as a JSON array.
- A one-sentence summary property, if the data source has one: what it is, where it lives, PR number.
- `<notion.pr_link_property>`: the PR URL.

Page body, modelled on `<notion.reference_page>` when set (fetch it once for structure, not content):

1. A callout: **In short:** two or three sentences with the headline result and the boundary (what it is not).
2. One line linking related earlier pages.
3. `## At a glance`: one sentence describing the explainer, then the embed.
4. `## How it works` (numbered steps), and `## Results` (a small table) when there are results.
5. Dated update sections as the PR moves (`## Nov 26 update: <topic>`). Mark superseded statements as history rather than deleting them.
6. `## Still open before merge` bullets.
7. A toggle named Details with code paths, data handling and the artifact link.

Write only to the page the user asked about. Notion turns bare file names that look like domains (`SKILL.md`, `README.md`) into links. Wrap them in code and check the fetched page.

## Embed the explainer

1. Build the standalone file: `python3 -I <skill>/scripts/standalone_html.py wrap SOURCE.html STANDALONE.html`.
2. Create a file upload with the Notion file-upload tool for the standalone filename.
3. Send exactly one multipart POST with the returned headers. Never repeat the token in chat or files:
   `curl -s -o /dev/null -w "%{http_code}\n" -X POST "<upload_url>" -H "authorization: <value>" -F "file=@STANDALONE.html;type=text/html"`. Expect `200`. The URL expires in minutes.
4. Put `<embed source="file-upload://<file_upload_id>" />` in the page. For an existing page, fetch it right before writing, copy its full current text, change only the embed line and the lines you mean to update, and replace the content. Anything you leave out is deleted.
5. Fetch again and confirm the embed and your text are present.

## Codex

Codex has no Artifact tool. Write the explainer from the template, wrap it, and embed the standalone file in Notion only. Say in the Details toggle that no hosted artifact exists.
