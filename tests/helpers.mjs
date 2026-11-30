// Shared fixtures for the hook tests: a temp git repo with a settings folder, and a way to run a hook.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const hookPath = name => path.join(ROOT, 'hooks', name);

export function sh(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

// A temp repo named "demo-app" with one commit, plus a settings folder and a state folder.
// files: { relative path: content } committed in the first commit. settings: written to the settings folder.
export function fixture({ settings = null, files = {} } = {}) {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'harness-test-')));
  const repo = path.join(base, 'demo-app');
  const config = path.join(base, 'config');
  const state = path.join(base, 'state');
  mkdirSync(repo);
  mkdirSync(config);
  mkdirSync(state);
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.email', 'test@example.com');
  sh(repo, 'config', 'user.name', 'Test');
  sh(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 'README.md'), 'hello\n');
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), content);
  }
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'init');
  if (settings) writeFileSync(path.join(config, 'demo-app.json'), JSON.stringify(settings));
  return { base, repo, config, state, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

export function runHook(name, input, f, args = [], extraEnv = {}) {
  const env = { ...process.env, AGENT_HARNESS_CONFIG_DIR: f.config, AGENT_HARNESS_STATE_DIR: f.state };
  delete env.AGENT_HARNESS_SHIP_GATE;
  delete env.AGENT_HARNESS_DONE_CHECK;
  Object.assign(env, extraEnv);
  return spawnSync(process.execPath, [hookPath(name), ...args], { input: JSON.stringify(input), encoding: 'utf8', env });
}

export const pass = 'node -e "process.exit(0)"';
export const fail = 'node -e "console.error(\'1 test failed: adds numbers\'); process.exit(1)"';
