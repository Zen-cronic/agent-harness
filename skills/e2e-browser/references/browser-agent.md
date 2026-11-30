# Running the browser-agent check

Checked 2026-11-29. The `flow-checker` agent needs a browser it can drive. Two ways are current in Claude Code. Both work with the same agent and the same report.

| | Playwright MCP | Claude Code with Chrome |
|---|---|---|
| Browser | a fresh Playwright browser | your own Chrome or Edge |
| Logins | none, unless you load a sandbox storage state | shares your browser's login state |
| Best for | the default check: clean, repeatable, no real accounts in reach | a flow that needs a human to pass a login or CAPTCHA |
| Read-only outside the sandbox | by construction, with `--isolated` | only if you use a separate browser profile |

Pick Playwright MCP with `--isolated` unless the flow needs you at the keyboard. A browser with no real logins cannot click through a real-money or account-changing prompt, which is the hard rule this check must keep.

## Playwright MCP

Source: https://github.com/microsoft/playwright-mcp

Add it to Claude Code:

```bash
claude mcp add playwright npx @playwright/mcp@latest
```

Useful flags (pass them after the package name):

- `--isolated`: keeps the browser profile in memory and never saves it to disk.
- `--storage-state <file>`: loads a saved state into an isolated session. Use it only for a sandbox test user, from the git-ignored `playwright/.auth/` folder.
- `--output-dir <dir>`: where automatically named files go, such as a screenshot taken without a file name. Point it at `e2e-artifacts/agent`.
- `--allowed-origins` and `--blocked-origins`: semicolon-separated lists of origins the browser may or may not request. The README warns that these do not serve as a security boundary and do not affect redirects, so treat them as a seatbelt, not the guard.
- `--headless`: no visible window (headed is the default).
- `--save-session`: saves the session into the output folder.
- Tracing and video recording are tools the agent can call (`browser_start_tracing`, `browser_start_video`). Their files are secret-bearing like any trace.

A project-scoped setup in `.mcp.json`, so the check starts the same way each time:

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest", "--isolated", "--output-dir", "e2e-artifacts/agent"]
    }
  }
}
```

The README also notes that coding agents may prefer the Playwright CLI with skills (https://github.com/microsoft/playwright-cli), which costs fewer tokens, and that MCP suits exploratory loops that reason over page structure. This check is exploratory by design, so MCP fits. For scripted repeat runs, use the Playwright test runner (layer 1).

## Claude Code with Chrome

Source: https://code.claude.com/docs/en/chrome

- Start Claude Code with `claude --chrome`, or run `/chrome` in a session.
- Needs Google Chrome, Microsoft Edge or another Chromium-based browser, the Claude in Chrome extension 1.0.36 or later, and a direct Anthropic plan (Pro, Max, Ultra, Team or Enterprise), signed in with `/login`.
- It shares your browser's login state, so it can reach any site you are signed in to. For this check, use a separate browser profile signed in to nothing but the app under test (and the provider's sandbox, if the flow needs it). Never run it in a profile signed in to a bank, a live payment dashboard or a real shop account.
- It pauses on a login page or a CAPTCHA and asks you to handle it. Use sandbox buyer accounts only.
- Approve sites when it asks ("Claude in Chrome wants to ..."). Approve the app's local or preview origin and the provider's sandbox pages. Do not choose "allow all actions" for a site outside the sandbox.
- A recording captures everything visible in the browser, including account details on signed-in pages. Review it before sharing.

## What the agent does

1. Runs `node e2e/sandbox-guard.mjs` (or the copy in the skill). On a refusal it stops and returns `BLOCKED` with the guard's lines.
2. Walks each path in the browser like a user. It types only published sandbox cards and sandbox buyer logins from the environment.
3. For each path, writes down what the screen showed (amount, currency, status word and label, refund state) and the payment reference the app shows, into `e2e-artifacts/agent/observed.json`. Takes a screenshot per path into `e2e-artifacts/agent/`, after any field that shows an account email or key is masked or off screen.
4. Runs `node e2e/reconcile.mjs --observed e2e-artifacts/agent/observed.json --fetch <provider> --out e2e-artifacts/agent`. That script reads the sandbox API with GET requests only (or the app's records with `--fetch app`) and writes the report.
5. Returns the report verbatim in a fenced block, plus anything it saw that the report has no field for (a wrong item name, a missing receipt email, a confusing error). Those go under `notes:` and do not change PASS or FAIL.

It stops, takes no action and reports when a page leaves the app and the provider's sandbox, when a prompt would spend real money or change a real account, or when it would need a credential that is not in the environment.
