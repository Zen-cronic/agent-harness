# Security tools: install and run

Checked 2026-11-29. Prefer a project's pinned versions or CI images when they exist.

| Tool | Install | Run | Docs |
|---|---|---|---|
| gitleaks | `brew install gitleaks`, or a release binary | `gitleaks git --redact -v .` (history), `gitleaks dir --redact -v <path>` (files). `detect` and `protect` are deprecated since v8.19.0 | https://github.com/gitleaks/gitleaks |
| semgrep | `brew install semgrep`, or `pipx install semgrep` | `semgrep scan --config auto` (fetches Registry rules and sends the project URL), or `--config p/default --metrics off`. `semgrep ci` needs `semgrep login` | https://semgrep.dev/docs/cli-reference |
| npm audit | ships with npm | `npm audit --audit-level=high`, `npm audit --omit=dev` for production only | https://docs.npmjs.com/cli/commands/npm-audit |
| pip-audit | `pipx install pip-audit`, or as a Poetry dev dependency | `pip-audit` (active environment), `pip-audit -r requirements.txt`, `pip-audit .` (pyproject) | https://github.com/pypa/pip-audit |
| trivy | `brew install trivy` | `trivy image <image>`, `trivy fs --scanners vuln,secret,misconfig <dir>` | https://github.com/aquasecurity/trivy |

## Python environments

Install Python tools with `pipx`, or into the project's environment as a dev dependency (for Poetry: `poetry add --group dev pip-audit`). Do not `pip install` into the system Python.

## In CI

- gitleaks: run on every push with `fetch-depth: 0` so history is scanned.
- Dependency audits: fail on high and critical; allow a documented ignore list with a reason and an expiry date.
- trivy: scan the image you ship, after the build step.
