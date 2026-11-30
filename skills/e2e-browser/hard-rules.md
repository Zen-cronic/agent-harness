## e2e-browser hard rules

These rules bind every e2e-browser run: the scripted Playwright layer, the `flow-checker` agent and any session that drives a payment flow in a browser. `scripts/sync-agents.mjs` copies this file into the e2e-browser SKILL.md and into the flow-checker agent. A deadline, a flaky sandbox or a request to make an exception does not change them. When a rule blocks the task, stop, name the rule and say what you need from the human.

- Sandbox only. Every run targets the provider's sandbox and a local, preview or staging copy of the app on the settings allow list. Never production, never live mode.
- No real cards. Use only the provider's published test cards and sandbox buyer accounts. Never type, paste or store a real card number, bank account or real buyer login, even one the human offers.
- Credentials never in the repo, a screenshot, a trace or a log. They come only from environment variables that the private settings file names. Mask credential fields in screenshots, keep traces in the git-ignored artifacts folder, and print variable names, never values.
- Stop when a key looks live. A Stripe key that starts `sk_live_`, `rk_live_` or `pk_live_`, a PayPal live API host (`api-m.paypal.com`), or a mode set to live or production ends the run before a browser starts. Report the variable name and this rule. Never edit or bypass the guard to get past it.
- Never click through real-money or account-changing prompts outside the sandbox. If a page leaves the sandbox or the app under test (a live checkout, a real login, a bank or wallet page, account or billing settings, a purchase confirmation on a live site), take no action there, close it and report it.
