// Playwright config for sandbox end-to-end runs. Template from the e2e-browser skill.
// Copy it to the project root as playwright.config.ts, and copy scripts/sandbox-guard.mjs and
// scripts/reconcile.mjs from the skill into e2e/. Playwright is a dev dependency of the project:
//   npm i -D @playwright/test && npx playwright install chromium
// Sandbox specs (*.sandbox.spec.ts) run only with E2E_SANDBOX=1, and only after the guard passes.
import { defineConfig, devices } from '@playwright/test';
// @ts-ignore: a plain JavaScript module copied from the e2e-browser skill
import { assertSandbox } from './e2e/sandbox-guard.mjs';

const optedIn = process.env.E2E_SANDBOX === '1';

// Throws before any browser starts when a key looks live, the app is not local or allowed, the
// settings hold a key value, or the artifacts folder is not git-ignored. Prints names, never values.
const sandbox = optedIn ? assertSandbox() : null;
const artifacts: string = sandbox?.artifactsDir ?? 'e2e-artifacts';

export default defineConfig({
  testDir: './e2e',
  // Without the opt-in, the sandbox specs are skipped and the rest of the suite runs as usual
  testIgnore: optedIn ? [] : ['**/*.sandbox.spec.ts'],
  outputDir: `${artifacts}/test-results`,
  reporter: [['list'], ['html', { outputFolder: `${artifacts}/html-report`, open: 'never' }]],
  // The payment paths share one sandbox customer and run in order
  fullyParallel: false,
  workers: 1,
  // A payment path that passes only on a retry needs a look, not a quiet pass
  retries: 0,
  use: {
    baseURL: sandbox?.baseUrl || 'http://localhost:3000',
    // Traces hold page snapshots and network traffic. Keep them only for failures, and never commit them.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
