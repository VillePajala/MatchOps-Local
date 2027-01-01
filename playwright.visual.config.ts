import { defineConfig, devices } from '@playwright/test';

/**
 * Visual regression + layout checks (UNIFIED-ROADMAP "Professional AI
 * development pipeline", step 1). How to run, update the reference images and
 * add a screen: docs/06-testing/e2e-guide.md, "Visual regression and
 * layout checks".
 *
 * - Runs against a PRODUCTION build (`next start`) built WITHOUT Supabase env,
 *   so the app is in local mode and cannot call any backend.
 * - Data: the fictional fixture tests/visual/fixtures/visual-backup.json,
 *   restored through the app's own restore path by the `setup` project.
 * - Reference images are rendered in the official Playwright Docker image (the
 *   same one the CI job runs in, via scripts/visual-docker.sh), so fonts and
 *   anti-aliasing match. The image tag follows the installed @playwright/test
 *   version automatically.
 * - No retries (CLAUDE.md: fix flaky tests at the source): a screenshot that
 *   only passes on a second try is a real problem to fix, not to hide.
 */
const port = Number(process.env.VISUAL_PORT || 3100);

/** A phone: touch, mobile viewport behaviour, an Android Chrome user agent; 1x pixels keep the images small. */
const phone = (width: number, height: number) => ({
  userAgent: devices['Pixel 7'].userAgent,
  viewport: { width, height },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
});

export default defineConfig({
  testDir: './tests/visual',
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
  outputDir: './test-results/visual',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  reporter: process.env.CI
    ? [['github'], ['list'], ['html', { outputFolder: 'playwright-report-visual', open: 'never' }]]
    : [['list'], ['html', { outputFolder: 'playwright-report-visual', open: 'never' }]],
  expect: {
    timeout: 15_000,
    toHaveScreenshot: {
      // Same image + same build should render identically; this absorbs
      // sub-pixel anti-aliasing only. A moved or re-wrapped element is far more.
      threshold: 0.2,
      maxDiffPixelRatio: 0.002,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  use: {
    baseURL: `http://localhost:${port}`,
    locale: 'fi-FI',
    timezoneId: 'Europe/Helsinki',
    colorScheme: 'dark',
    // The update banner test turns workers back on for itself.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /seed\.setup\.ts$/, use: phone(412, 915) },
    { name: 'phone-360', testMatch: /\.visual\.ts$/, dependencies: ['setup'], use: phone(360, 740) },
    { name: 'phone-412', testMatch: /\.visual\.ts$/, dependencies: ['setup'], use: phone(412, 915) },
    // Enlarged text, layout checks only (no reference images). Phones do it in two ways: 150 % text
    // on the same page, or the whole page zoomed, which leaves it about 300 px wide.
    {
      name: 'large-text',
      testMatch: /\.enlarged\.ts$/,
      dependencies: ['setup'],
      use: { ...phone(360, 740), launchOptions: { args: ['--blink-settings=defaultFontSize=24'] } },
    },
    { name: 'zoomed', testMatch: /\.enlarged\.ts$/, dependencies: ['setup'], use: phone(300, 617) },
  ],
  webServer: {
    command: `npx next start -p ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
