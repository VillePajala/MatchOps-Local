# End-to-End Testing Guide

## Overview

MatchOps-Local uses Playwright for comprehensive end-to-end testing across multiple browsers and devices. This guide covers setup, execution, and maintenance of E2E tests.

## Quick Start

### Prerequisites

```bash
# Install dependencies and browsers
npm install
npm run e2e:install
```

**Note**: `npm run e2e:install` requires sudo access to install system dependencies. If running in a restricted environment, you may need to:
- Run `sudo npx playwright install-deps` manually
- Or install required system packages via your package manager

### Running Tests

```bash
# Run all E2E tests
npm run e2e

# Run with UI (interactive mode)
npm run e2e:ui

# Run in headed mode (see browser)
npm run e2e:headed

# Debug mode (step through tests)
npm run e2e:debug

# View test report
npm run e2e:report
```

## The match day and the other staging scenarios

`tests/e2e/scenarios/` drives the real app against the **staging** Supabase project, with throwaway accounts made for the run and deleted after it. Config: `playwright.staging.config.ts`; the match day has its own, `tests/e2e/matchday.config.ts`. They run on demand only, not in CI, and refuse to start if anything points elsewhere than staging. They need `~/.supabase/access-token` (or `SUPABASE_ACCESS_TOKEN`) and Playwright's Chromium.

```bash
bash tests/e2e/matchday.sh               # build, then the match day (about 3 min; about 1 min of it is the tests)
E2E_SKIP_BUILD=1 bash tests/e2e/matchday.sh  # run against the build already in .next
bash tests/e2e/matchday.sh -g "M4"       # one test; extra Playwright args pass through
npm run e2e:scenarios:staging             # club and training scenarios, dev server, one worker
npm run e2e:scenarios:cleanup             # only after an interrupted run: remove leftover e2e- accounts
npx playwright show-report playwright-report-scenarios   # screenshots and traces of a failure
```

**The match day** (`matchday.e2e.ts`) replaces the owner's hand check before a release. Phone screen 360×694, touch, Finnish. Each test has its own account, so they run two at a time and a failure names the part that broke:

| Test | Checks |
|---|---|
| M1 plan | line-up and two changes made in the planner stand in the match made from it; an absent starter is replaced in his spot; the clock does not start by itself |
| M2 play | goals with scorer and assist, opponent goal, both planned changes, half-time, second half, full time; result, events and statistics; the same on a second phone |
| M3 mid-match | tap a player, then the pitch; the phone's back button closes the goal question, the clock view and the menu, then goes Home; a reload keeps score, running clock, players and events |
| M4 no network | goals logged offline survive an offline reload and reach the cloud when the network is back |
| M5 backup | a goal added in the Goals card after the final whistle moves the result, deleting it puts it back; download a backup, delete the match, restore it: result, events, line-up and statistics are back, also in the cloud |
| M6 undo | a sub made by dragging can be taken back; a deleted match comes back with its plan and planned changes, before and after the cloud has deleted it |

It runs against a **production build**: opening the app offline relies on the service worker's copy of the built files. `tests/e2e/matchday.sh` makes the build and refuses one that names any other Supabase project. `npm run e2e:scenarios:staging` leaves the match day out for the same reason. That check is the real guard; as a second net, the page's own requests to other Supabase projects, OpenAI, Sentry, Taso and Komoot are blocked in the browser (the service worker's are not seen there).

No waiting for real minutes: "Päätä jakso" and "Päätä ottelu" move the clock to the end of the period. The pitch is a canvas, so who stands where is read from staging as the coach.

Options: `E2E_PORT` (3008 for the match day, 3007 for the others; stay within 3000-3009, the Edge Functions' allowed addresses), `E2E_WORKERS`, `E2E_KEEP=1` (keep the accounts for a look), `E2E_CHROME=/usr/bin/google-chrome` (your own Chrome instead of Playwright's Chromium).

**Known: the training scenarios are out of date.** Most of `training.scenario.ts` fails at its first step: `openTraining()` taps the list view (`sessions-mode-list`), which the app no longer has (month and week only).

**Not covered by the match day:** iPhone/Safari, the Android app's own shell, the lighter layout, futsal, extra time and penalties, dictation, Taso.

## Visual regression and layout checks (CI)

The `visual` CI job (`.github/workflows/ci.yml`) shoots the key screens at **360×740 and 412×915** (FI, plus Home in EN), diffs them against the approved reference images in `tests/visual/__screenshots__/`, and runs hard layout checks that fail regardless of the images. It replaces the older `tests/e2e/visual-regression.spec.ts`, which never had reference images and does not run in CI.

**What it catches.** The bug classes the owner kept finding by hand on the phone. The helpers are in `tests/visual/support/layout.ts`:

| Helper | Fails when |
|---|---|
| `expectNoHorizontalOverflow(page)` | the page scrolls sideways, or a visible element is cut by the screen edge (closed drawers and elements inside a clipping or scrolling box are ignored) |
| `expectNoVerticalScroll(page \| locator)` | a view declared one-screen scrolls: the document, or the element and any scroll box inside it |
| `expectNoTextOverflow(locator)` | a button or tab label wraps to a second line, or its text is cut (`…`) |
| `expectNoColor(page \| locator, GRASS_GREEN)` | more than 0.5 % of the pixels are pitch grass (used on futsal screens; the soccer match test is the positive control) |

**Enlarged text** (`tests/visual/text-size.enlarged.ts`, no images): 14 main views in two more projects, `large-text` (150 % text at 360 px) and `zoomed` (the page 300 px wide). `expectNoCutText(page)` fails when a text is clipped, broken inside a word or runs over the next one.

**Big figures.** The `career` variant copies every finished match 79 times, so the statistics show three-digit totals. Add a new row of large numerals to that test (`a club with years of games`).

**How it runs.** Production build (`next build` + `next start`) with no Supabase or Sentry env, so the app is in local mode and cannot reach a backend; requests to Supabase/Sentry are also blocked in the browser. The `setup` project restores the fictional fixture `tests/visual/fixtures/visual-backup.json` through the app's own restore path (welcome screen, "Onko sinulla varmuuskopio?") once per variant (`VARIANTS` in `support/app.ts`) and every test starts from that saved device state. The clock is fixed (`FIXED_NOW` in `tests/visual/support/app.ts`), so dates and "next match" never drift.

**Run it.** It needs Docker: the suite runs in the official Playwright image, the same one CI uses, so fonts and anti-aliasing match the reference images. A run without Docker renders differently and the pixel diffs fail.

```bash
npm run test:visual                       # build + check (about 1-2 min)
npm run test:visual -- -g "match view"    # extra Playwright args pass through
npm run test:visual:layout                # layout checks only, no pixel diff, no Docker
                                          #   (builds first, with the Supabase/Sentry env blanked)
npx playwright show-report playwright-report-visual   # the diff viewer after a failure
```

On a CI failure, download the `visual-report` artifact and open `playwright-report-visual/index.html`: each failed screenshot shows expected / actual / diff.

What a catch looks like (the proof run in PR #1226: futsal drawn on grass, a Home tab bar wider than the phone). The grass check failed with "64.8 % of the pixels are grass green"; the overflow check named `div.s1-tabbar` "(left 0, right 460, viewport 360)":

![Reference vs deliberately broken screens](../assets/visual-failure-sample.png)

**Update the reference images (on purpose only).** When a PR changes how a screen looks:

```bash
npm run test:visual:update
git add tests/visual/__screenshots__
```

Look at every changed image before committing it (the PR diff shows them side by side). A reference image is an approval: never update images to make a red run green without checking what changed.

**A Playwright upgrade re-renders everything.** The Docker image tag follows the installed `@playwright/test`, so a Playwright bump (Dependabot included) changes the browser build and can fail every image with no app change. Re-render the images in the same PR as the bump (`npm run test:visual:update`) and check that the differences are rendering noise only.

**Add a screen.** In `tests/visual/screens.visual.ts`: navigate there (helpers in `support/app.ts`), call `expectCleanLayout(page)` plus `expectNoVerticalScroll` for one-screen views (and `expectNoColor(…, GRASS_GREEN)` for futsal), then `await expect(page).toHaveScreenshot('<name>.png')`, and run `npm run test:visual:update` to create its reference images. If the screen needs data the fixture lacks, add it to `tests/visual/fixtures/build-fixture.mjs` and regenerate (`node tests/visual/fixtures/build-fixture.mjs`). Names in the fixture are invented; never use real players. The fixture's practices and match plan are kept only in the `planning` variant: they add their own cards to Home.

**Not covered.** Sign-in: a build without Supabase env has no sign-in screen.

**Known issues.** Real findings the suite made on master are exempted in `KNOWN_TEXT_OVERFLOW` (`screens.visual.ts`) until fixed, each for one exact label on one screen size. Remove the entry in the PR that fixes the layout.

**Limits.** Screens render at 1x pixel density (small images); layout is in CSS pixels, so this catches layout bugs, not 2x/3x rendering detail. No retries: a screenshot that differs between runs is fixed at the source. On a Linux host the script mounts the host's `node_modules`; on macOS/Windows it installs a Linux copy in a Docker volume (the first run is slower).

**Status.** Report-only: the job is not in `all-checks`' needs, so it shows red but does not block a merge. Making it binding = adding `visual` to that list.

## Test Categories

### 1. Game Workflows (`game-workflows.spec.ts`)

Tests core user journeys and application functionality:

- **Homepage Loading**: Verifies app initialization and key elements
- **Soccer Field Interactions**: Canvas rendering, pointer interactions on the field, tactical mode
- **Modal Operations**: Settings, roster, stats dialogs
- **Timer Functionality**: Game clock operations
- **Responsive Design**: Multi-device viewport testing
- **Error Handling**: Console error monitoring and graceful failures
- **Browser Compatibility**: Cross-browser functionality testing

**Key Features Tested**:
- Canvas-based soccer field rendering
- Player positioning and interactions
- Modal dialog workflows
- Timer and game state management
- Local storage persistence
- Browser refresh handling

### 2. Visual Regression (`visual-regression.spec.ts`)

Ensures UI consistency across updates:

- **Screenshot Comparison**: Pixel-perfect UI verification
- **Responsive Breakpoints**: Visual testing across device sizes
- **Component Isolation**: Individual component visual validation
- **Theme Variations**: Dark mode and high contrast testing
- **Modal States**: Dialog appearance verification

**Breakpoints Tested**:
- Small Mobile: 320×568
- Large Mobile: 414×896
- Small Tablet: 768×1024
- Desktop: 1280×800
- Large Desktop: 1920×1080

### 3. PWA & Offline (`pwa-offline.spec.ts`)

Validates Progressive Web App features:

- **Manifest Validation**: PWA manifest structure and content
- **Service Worker**: Registration and caching functionality
- **Offline Operation**: App functionality without network
- **Cache Management**: Resource caching and retrieval
- **Install Prompts**: PWA installability criteria
- **State Persistence**: Local storage during offline sessions

**Offline Scenarios**:
- Initial app load and caching
- Offline navigation and functionality
- Data persistence across offline sessions
- Network reconnection handling

## Configuration

### Playwright Config (`playwright.config.ts`)

```typescript
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  
  // Reporting
  reporter: [
    ['html'],
    ['json', { outputFile: 'test-results/playwright-results.json' }],
    ['junit', { outputFile: 'test-results/playwright-results.xml' }]
  ],
  
  // Global settings
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  
  // Browser projects
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'Mobile Chrome', use: { ...devices['Pixel 5'] } },
    { name: 'Mobile Safari', use: { ...devices['iPhone 12'] } },
  ],
  
  // Local dev server
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
  },
});
```

## Best Practices

### 1. Test Structure

```typescript
test.describe('Feature Name', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=MatchOps')).toBeVisible();
  });

  test('should perform specific action', async ({ page }) => {
    // Test implementation
  });
});
```

### 2. Waiting Strategies

```typescript
// Wait for network idle
await page.waitForLoadState('networkidle');

// Wait for specific elements
await expect(page.locator('text=MatchOps')).toBeVisible({ timeout: 10000 });

// Wait for animations
await page.waitForTimeout(500);
```

### 3. Visual Testing

```typescript
// Hide dynamic content
await page.addStyleTag({
  content: `
    [data-testid="current-time"],
    .timer-display {
      visibility: hidden !important;
    }
  `
});

// Take screenshot
await expect(page).toHaveScreenshot('component-name.png', {
  fullPage: true,
  animations: 'disabled',
});
```

### 4. Offline Testing

```typescript
// Simulate offline
await context.setOffline(true);

// Test offline functionality
await page.reload();
await expect(page.locator('text=MatchOps')).toBeVisible();

// Re-enable network
await context.setOffline(false);
```

## CI/CD Integration

### GitHub Actions

```yaml
name: E2E Tests
on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install dependencies
        run: npm ci

      - name: Install Playwright Browsers
        run: npx playwright install --with-deps

      - name: Run Playwright tests
        run: npm run e2e

      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: playwright-report
          path: playwright-report/
          retention-days: 30
```

## Troubleshooting

### Common Issues

#### 1. Browser Installation

**Error**: Host system is missing dependencies
```bash
# Install system dependencies
sudo npx playwright install-deps

# Or manually install required packages
sudo apt-get install libnss3 libasound2 libgbm1 libxss1 libgtk-3-0
```

#### 2. Test Timeouts

**Issue**: Tests timing out waiting for elements
```typescript
// Increase timeout for slow-loading elements
await expect(page.locator('text=MatchOps')).toBeVisible({ timeout: 15000 });

// Or use more specific selectors
await page.waitForSelector('[data-testid="app-loaded"]');
```

#### 3. Canvas Testing

**Issue**: Canvas elements not rendering in tests
```typescript
// Wait for canvas to be ready
const canvas = page.locator('canvas').first();
await expect(canvas).toBeVisible();
await page.waitForTimeout(1000); // Allow rendering time

// Check canvas dimensions
const boundingBox = await canvas.boundingBox();
expect(boundingBox?.width).toBeGreaterThan(0);
```

#### 4. Visual Test Flakiness

**Issue**: Screenshots failing due to dynamic content
```typescript
// Hide dynamic elements
await page.addStyleTag({
  content: `
    .loading-spinner,
    [data-testid="timestamp"],
    .timer-display {
      visibility: hidden !important;
    }
  `
});

// Disable animations
await page.emulateMedia({ reducedMotion: 'reduce' });
```

### Debugging Tests

```bash
# Run specific test with debug
npx playwright test --debug --grep "should load homepage"

# Run with headed browser
npx playwright test --headed

# Generate trace for failed tests
npx playwright test --trace on
npx playwright show-trace trace.zip
```

## Maintenance

### Updating Screenshots

When UI changes, update visual baselines:

```bash
# Update all screenshots
npx playwright test --update-snapshots

# Update specific test screenshots
npx playwright test visual-regression.spec.ts --update-snapshots

# Update for specific browser
npx playwright test --project=chromium --update-snapshots
```

### Performance Monitoring

Monitor test execution times and identify slow tests:

```bash
# Run with detailed timing
npx playwright test --reporter=line --reporter=json

# Analyze results
cat test-results/results.json | jq '.suites[].tests[] | {title: .title, duration: .duration}'
```

### Test Data Management

```typescript
// Clean up after tests
test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
});
```

## Advanced Scenarios

### 1. Multi-Tab Testing

```typescript
test('should handle multiple tabs', async ({ browser }) => {
  const context = await browser.newContext();
  const page1 = await context.newPage();
  const page2 = await context.newPage();
  
  await page1.goto('/');
  await page2.goto('/');
  
  // Test cross-tab functionality
});
```

### 2. Authentication Flows

```typescript
test('should maintain session', async ({ page }) => {
  // Set up authenticated state
  await page.evaluate(() => {
    localStorage.setItem('userToken', 'test-token');
  });
  
  await page.goto('/');
  // Test authenticated features
});
```

### 3. Network Conditions

```typescript
test('should handle slow networks', async ({ page, context }) => {
  // Simulate slow network
  await context.route('**/*', route => {
    setTimeout(() => route.continue(), 1000);
  });
  
  await page.goto('/');
  // Test with network delays
});
```

## Report Analysis

### Test Results Structure

```
test-results/
├── playwright-results.json    # Detailed JSON results
├── playwright-results.xml     # JUnit XML for CI
└── playwright-report/         # HTML report
    ├── index.html             # Main report
    └── data/                  # Screenshots, traces
```

### Key Metrics

- **Pass Rate**: Overall test success percentage
- **Duration**: Total execution time per browser
- **Flaky Tests**: Tests with inconsistent results
- **Coverage**: Feature areas tested

The HTML report provides interactive analysis including:
- Test timeline and duration
- Screenshot comparisons for visual tests
- Error details and stack traces
- Network activity and performance metrics

This comprehensive E2E testing setup ensures MatchOps-Local maintains high quality across updates while catching regressions early in the development cycle.