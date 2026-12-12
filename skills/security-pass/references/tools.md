# Security tools: install and run

Checked 2026-11-29. Updated 2026-12-05: scanner pinning, API fuzzing, replays and outside services. Prefer a project's pinned versions or CI images when they exist.

| Tool | Install | Run | Docs |
|---|---|---|---|
| gitleaks | `brew install gitleaks`, or a release binary | `gitleaks git --redact -v .` (history), `gitleaks dir --redact -v <path>` (files). `detect` and `protect` are deprecated since v8.19.0 | https://github.com/gitleaks/gitleaks |
| semgrep | `brew install semgrep`, or `pipx install semgrep` | `semgrep scan --config auto` (fetches Registry rules and sends the project URL), or `--config p/default --metrics off`. `semgrep ci` needs `semgrep login` | https://semgrep.dev/docs/cli-reference |
| npm audit | ships with npm | `npm audit --audit-level=high`, `npm audit --omit=dev` for production only | https://docs.npmjs.com/cli/commands/npm-audit |
| pip-audit | `pipx install pip-audit`, or as a Poetry dev dependency | `pip-audit` (active environment), `pip-audit -r requirements.txt`, `pip-audit .` (pyproject) | https://github.com/pypa/pip-audit |
| trivy | `brew install trivy` | `trivy image <image>`, `trivy fs --scanners vuln,secret,misconfig <dir>` | https://github.com/aquasecurity/trivy |

## Without installing: the official Docker images

When a scanner is not on the machine (or installing it would cost time), run its image. Pull them ahead of a timed build, by a version tag you chose, then run them by digest. Never pull a scanner as `latest` on the day: scanner releases and images have themselves been compromised, and a moving tag runs whatever was published last. Pin once, record the digest, and reuse it:

```sh
docker pull aquasec/trivy:<version>
docker image inspect --format '{{index .RepoDigests 0}}' aquasec/trivy:<version>   # aquasec/trivy@sha256:...
```

The commands below show `latest` for brevity; replace it with the pinned digest. Run from the repo root.

```sh
# Secrets in the history, and in the files as they are now
docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest git --redact --no-banner /repo
docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest dir --redact --no-banner /repo

# Vulnerable dependencies, secrets and misconfiguration in the files
docker run --rm -v "$PWD:/repo" aquasec/trivy:latest fs --scanners vuln,secret,misconfig --severity HIGH,CRITICAL /repo

# The image you ship (build it first); the socket lets trivy read the local image
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:latest image --severity HIGH,CRITICAL --ignore-unfixed <image>

# Every image the compose file names, the database and cache images included (reviewers may scan them all)
docker compose config --images | while read -r image; do
  echo "== $image"
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:latest image --severity HIGH,CRITICAL --ignore-unfixed --quiet "$image"
done
```

Record the image tag or digest you ran next to each result, since `latest` moves.

## API fuzzing and cross-tenant checks

Use a well-known fuzzer for input handling and contract drift, and a small script of the project's own for object-level authorization across tenants, which no general tool covers well.

- **Fuzzer driven by an OpenAPI description:** Schemathesis (https://schemathesis.readthedocs.io). Write or generate the OpenAPI file from the spec first, then run it once per tenant, each with its own token, so it explores both as peers: `schemathesis run docs/openapi.yaml --url http://localhost:8080 -H "Authorization: Bearer $TOKEN_A" --checks all`. Every 5xx, schema mismatch or stack trace it reports is a finding to replay.
- **Two-tenant matrix:** a script that creates two tenants, each with every role, creates one object of each kind in each tenant, then calls every write and read route as each role of tenant A against tenant B's objects, and as no one. Every cell must match the spec's answer (usually 404 across tenants), and a read-back afterwards shows nothing in tenant B changed. Keep it in the repo (`load/` or `tests/security/`) so it runs again after every fix.

## Before reporting a finding

Replay each finding twice from a clean start (a fresh tenant, a fresh token) and report it only when both replays show it. Report the exact request sequence, not the tool's summary. A finding that shows once in several runs is reported as intermittent, with the count.

## Outside services

A tool that sends source code, requests or responses to a paid or hosted outside service (a hosted scanner, an LLM-based security tool, a registry that receives the project URL) runs only after the owner says yes for that run. Ask each time, name what would leave the machine, and default to the local tools above.

## Python environments

Install Python tools with `pipx`, or into the project's environment as a dev dependency (for Poetry: `poetry add --group dev pip-audit`). Do not `pip install` into the system Python.

## In CI

- gitleaks: run on every push with `fetch-depth: 0` so history is scanned.
- Dependency audits: fail on high and critical. Allow a documented ignore list with a reason and an expiry date.
- trivy: scan the image you ship, after the build step.
