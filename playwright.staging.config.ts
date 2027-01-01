import { defineConfig, devices } from '@playwright/test';
import { assertStaging, baseUrl } from './tests/e2e/scenarios/support/staging';

/**
 * Multi-user SCENARIO suite on STAGING (club-layer-plan.md section 13,
 * training-planner-plan.md section 12). Run on demand only:
 *
 *   npm run e2e:scenarios:staging
 *
 * Not part of normal CI: it needs the Supabase Management API token
 * (~/.supabase/access-token or SUPABASE_ACCESS_TOKEN) and writes throwaway
 * accounts and clubs to staging. It refuses to start unless the app and every
 * override point at the staging project (support/staging.ts assertStaging).
 *
 * The app: `npm run dev` (which reads .env.development = staging) on port
 * 3007 (inside the Edge Functions' CORS allowlist, localhost:3000-3009), started here unless one is already running; or a Vercel preview of
 * the branch with E2E_BASE_URL (previews use staging too).
 *
 * One worker, serial: the scenarios share the staging project and its rate
 * limits. Each actor / device is its own browser context (its own IndexedDB).
 *
 * The match day alone (matchday.scenario.ts): `npm run e2e:matchday`. It runs
 * against a production build with two workers (E2E_SERVER=build, E2E_WORKERS=2).
 */
assertStaging();

const port = process.env.E2E_PORT || '3007';
const external = !!process.env.E2E_BASE_URL;
/** Run against the production build in .next (scripts/e2e-matchday.sh makes and checks it) instead of the dev server. */
const built = process.env.E2E_SERVER === 'build';
/** A browser of your own instead of Playwright's, e.g. E2E_CHROME=/usr/bin/google-chrome. */
const chrome = process.env.E2E_CHROME;

export default defineConfig({
  testDir: './tests/e2e/scenarios',
  testMatch: /.*\.scenario\.ts$/,
  // The match day opens the app offline, which only a built app can do.
  testIgnore: built || external ? undefined : /matchday\.scenario\.ts$/,
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS || 1),
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report-scenarios', open: 'never' }]],
  globalSetup: './tests/e2e/scenarios/support/globalSetup.ts',
  globalTeardown: './tests/e2e/scenarios/support/globalTeardown.ts',
  use: {
    baseURL: baseUrl(),
    locale: 'fi-FI',
    timezoneId: 'Europe/Helsinki',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    ...(chrome ? { launchOptions: { executablePath: chrome } } : {}),
  },
  projects: [{ name: 'staging-scenarios' }],
  webServer: external
    ? undefined
    : {
        command: `npx next ${built ? 'start' : 'dev'} -p ${port}`,
        url: `http://localhost:${port}`,
        // A server already on the port may be another build: only the dev server is reused.
        reuseExistingServer: !built,
        timeout: 180_000,
      },
});
