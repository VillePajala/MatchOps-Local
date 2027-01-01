import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { assertStaging, baseUrl } from './scenarios/support/staging';

/**
 * The match day (scenarios/matchday.e2e.ts) on STAGING, against the production
 * build in .next. Start it with `bash tests/e2e/matchday.sh`, which makes the
 * build and refuses one that talks to anything but staging.
 *
 * Its own config, and a file name the staging scenarios' config does not match:
 * the match day opens the app offline, which only a built app can do.
 */
assertStaging();
if (process.env.E2E_SERVER !== 'build' || process.env.E2E_BASE_URL) {
  throw new Error('Run the match day with: bash tests/e2e/matchday.sh');
}

const root = path.resolve(__dirname, '../..');
const port = process.env.E2E_PORT || '3008';
/** A browser of your own instead of Playwright's, e.g. E2E_CHROME=/usr/bin/google-chrome. */
const chrome = process.env.E2E_CHROME;

export default defineConfig({
  testDir: './scenarios',
  testMatch: /matchday\.e2e\.ts$/,
  outputDir: path.join(root, 'test-results'),
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS || 2),
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { outputFolder: path.join(root, 'playwright-report-scenarios'), open: 'never' }]],
  globalSetup: './scenarios/support/globalSetup.ts',
  globalTeardown: './scenarios/support/globalTeardown.ts',
  use: {
    baseURL: baseUrl(),
    locale: 'fi-FI',
    timezoneId: 'Europe/Helsinki',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    ...(chrome ? { launchOptions: { executablePath: chrome } } : {}),
  },
  projects: [{ name: 'matchday' }],
  webServer: {
    command: `npx next start -p ${port}`,
    cwd: root,
    url: `http://localhost:${port}`,
    // A server already on the port may be another build.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
