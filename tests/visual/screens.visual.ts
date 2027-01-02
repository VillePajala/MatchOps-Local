/**
 * Key screens at phone sizes: a pixel diff against the approved reference
 * image, plus hard layout checks that fail whatever the reference says.
 *
 * Runs in both phone projects (360×740 and 412×915). See
 * docs/06-testing/e2e-guide.md, "Visual regression and layout checks".
 */
import type { Locator, Page } from '@playwright/test';
import {
  test,
  expect,
  openMatch,
  openHome,
  openMenu,
  openSettings,
  openGameSettings,
  openTreenit,
  openDrills,
  scrollToTop,
  labelledControls,
  settle,
} from './support/app';
import {
  GRASS_GREEN,
  colorFraction,
  expectNoColor,
  expectNoCutText,
  expectNoHorizontalOverflow,
  expectNoTextOverflow,
  expectNoVerticalScroll,
} from './support/layout';

/**
 * KNOWN issues this suite found on master when it was added (2026-12-17), each
 * exempt from the text check ONLY on the screen size where it happens (exact
 * label match). Delete the entry in the PR that fixes it.
 */
const KNOWN_TEXT_OVERFLOW: ReadonlyArray<{ text: string; project: string; what: string }> = [
  { text: 'Kevennetty näkymä', project: 'phone-360', what: 'Asetukset -> Näkymä: wraps to 2 lines' },
  { text: 'Competitions', project: 'phone-360', what: 'Home tab bar (EN): cut to "Competit..."' },
];

/** Match planner: the row of matches cuts a long opponent name with "…" on purpose (the row scrolls sideways). */
const PLANNER_CUT_TEXTS = ['Kuvitelman Haukat'];

/** Drill filters: a long type name takes two lines in its half-width button on purpose (LibraryFilterSheet). */
const FILTER_TWO_LINE_TEXTS = ['Lämmittely ja pallorutiinit'];
/** Home card of a started match (behind the finish page): both team names, two lines when they are long; the card grows. */
const HOME_CARD_TWO_LINE_TEXTS = ['Esimerkki FC – Testikylän Tarmo'];

/**
 * The checks every screen gets. `allowed`: exact texts that may wrap or be cut on this
 * screen. `within`: a sheet, when only its own controls count and not the page behind it.
 */
async function expectCleanLayout(page: Page, allowed: readonly string[] = [], within?: Locator): Promise<void> {
  const project = test.info().project.name;
  const allow = KNOWN_TEXT_OVERFLOW.filter((k) => k.project === project).map((k) => k.text).concat(allowed);
  await expectNoHorizontalOverflow(page);
  await expectNoTextOverflow(labelledControls(within ?? page), { allow });
}

test.describe('first launch', () => {
  test.use({ variant: null });

  test('welcome screen', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/^(Onko sinulla varmuuskopio\?|Have a backup file\?)$/)).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await expectCleanLayout(page);
    await expectNoVerticalScroll(page);
    await expect(page).toHaveScreenshot('welcome.png');
  });
});

test.describe('Home', () => {
  const tabs = [
    { name: 'games', label: /^(Ottelut|Games)$/ },
    { name: 'club', label: /^(Seura|Club)$/ },
    { name: 'competitions', label: /^(Kilpailut|Competitions)$/ },
    { name: 'stats', label: /^(Tilastot|Stats)$/ },
  ];
  for (const tab of tabs) {
    test(`tab: ${tab.name}`, async ({ page }) => {
      await openHome(page);
      await page.getByRole('tab', { name: tab.label }).click();
      await expect(page.getByRole('tab', { name: tab.label })).toHaveAttribute('aria-selected', 'true');
      await settle(page);
      await expectCleanLayout(page);
      // Home is one screen: the tab content scrolls inside, the page never does.
      await expectNoVerticalScroll(page);
      await expect(page).toHaveScreenshot(`home-${tab.name}.png`);
    });
  }

  test.describe('EN', () => {
    test.use({ variant: 'en' });
    test('tab: games (EN)', async ({ page }) => {
      await openHome(page);
      await expect(page.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');
      await expectCleanLayout(page);
      await expectNoVerticalScroll(page);
      await expect(page).toHaveScreenshot('home-games-en.png');
    });
  });
});

test.describe('Statistics', () => {
  test('player statistics: the list and a player', async ({ page }) => {
    await openHome(page);
    await page.getByRole('tab', { name: /^Tilastot$/ }).click();
    await page.getByRole('button', { name: /^Ko\u00AD?ko\u00AD?nais/ }).click();
    await page.getByRole('tab', { name: 'Pelaaja' }).click();
    await expect(page.getByTestId('player-stats-list')).toBeVisible();
    await settle(page);
    // A long name goes on a second line, it is never cut.
    await expectCleanLayout(page, ['Maximilian Hämäläinen-Kuvitelma']);
    await expect(page).toHaveScreenshot('player-stats-list.png');
    await page.getByRole('button', { name: /^Iivari Syöttönen/ }).click();
    await expect(page.getByTestId('player-totals')).toBeVisible();
    await settle(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('player-stats-player.png');
  });

  /** The owner's own numbers ran together (165 games beside 69 goals, 2027-01-02). */
  test.describe('a club with years of games', () => {
    test.use({ variant: 'career' });

    test('big figures keep apart and inside their cards', async ({ page }) => {
      await openHome(page);
      await page.getByRole('tab', { name: /^Tilastot$/ }).click();
      await page.getByRole('button', { name: /^Ko\u00AD?ko\u00AD?nais/ }).click();
      await expect(page.getByTestId('head-to-head-card')).toBeVisible();
      await settle(page);
      await expectNoCutText(page);
      await expect(page).toHaveScreenshot('stats-big-figures.png');
      await page.getByRole('tab', { name: 'Pelaaja' }).click();
      await page.getByRole('button', { name: /^Iivari Syöttönen/ }).click();
      await expect(page.getByTestId('player-totals')).toBeVisible();
      await settle(page);
      await expectNoCutText(page);
      await expect(page).toHaveScreenshot('player-big-figures.png');
    });
  });
});

test.describe('Settings', () => {
  test('settings', async ({ page }) => {
    await openSettings(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('settings.png');
  });
});

test.describe('match view', () => {
  test('running match', async ({ page }) => {
    await openMatch(page);
    await expectCleanLayout(page);
    // The match view is one screen: nothing in it scrolls vertically.
    await expectNoVerticalScroll(page);
    await expectNoVerticalScroll(page.getByTestId('home-page'));
    // Positive control for the futsal check below: the soccer pitch IS grass.
    expect(await colorFraction(page.getByTestId('soccer-field'), GRASS_GREEN)).toBeGreaterThan(0.3);
    await expect(page).toHaveScreenshot('match.png');
  });

  test('menu open', async ({ page }) => {
    await openMatch(page);
    await openMenu(page);
    await settle(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('match-menu.png');
  });

  test('game settings', async ({ page }) => {
    await openGameSettings(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('game-settings.png');
  });

  test.describe('futsal', () => {
    test.use({ variant: 'futsal' });
    test('running futsal match: no grass', async ({ page }) => {
      await openMatch(page);
      await expectCleanLayout(page);
      await expectNoVerticalScroll(page);
      await expectNoColor(page, GRASS_GREEN);
      await expect(page).toHaveScreenshot('match-futsal.png');
    });
  });
});

test.describe('match views with shared controls', () => {
  test('match clock', async ({ page }) => {
    await openMatch(page);
    await page.getByTestId('control-timer-pill').click();
    await expect(page.getByTestId('tour-timer-startpause')).toBeVisible();
    await page.getByTestId('timer-sub-interval').click();
    await expect(page.getByTestId('timer-interval-menu')).toBeVisible();
    await settle(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('match-clock.png');
  });

  test.describe('unrecorded match', () => {
    test.use({ variant: 'unrecorded' });
    test('record result afterwards', async ({ page }) => {
      await openHome(page);
      await page.getByRole('button', { name: 'Tallennetut ottelut' }).click();
      await page.getByTestId('game-item-game_vis_04').getByLabel('Ottelun toiminnot').click();
      await page.getByText('Kirjaa tulos', { exact: true }).click();
      await expect(page.getByTestId('after-record-opponent')).toBeVisible();
      await settle(page);
      await expectCleanLayout(page, HOME_CARD_TWO_LINE_TEXTS);
      await expect(page).toHaveScreenshot('after-record.png');
    });
  });

  test.describe('with a plan', () => {
    test.use({ variant: 'planning' });
    test('match planner', async ({ page }) => {
      await openHome(page);
      await page.getByTestId('home-planner-row').click();
      await page.getByRole('button', { name: /^Esimerkkiturnaus/ }).click();
      await expect(page.locator('#planner-tab-minutes')).toBeVisible();
      await settle(page);
      await expectCleanLayout(page, PLANNER_CUT_TEXTS);
      await expect(page).toHaveScreenshot('planner.png');
    });
  });
});

test.describe('Treenit', () => {
  test.use({ variant: 'planning' });

  test('Treenit tab', async ({ page }) => {
    await openTreenit(page);
    await expectCleanLayout(page);
    await expectNoVerticalScroll(page);
    await expect(page).toHaveScreenshot('treenit-home.png');
  });

  test('practice editor', async ({ page }) => {
    await openTreenit(page);
    await page.getByTestId('practice-hero-edit').click();
    await expect(page.getByTestId('session-list')).toBeVisible();
    await settle(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('treenit-practice-editor.png');
  });

  test('practice clock', async ({ page }) => {
    await openTreenit(page);
    await page.getByTestId('practice-hero-primary').click();
    await page.getByTestId('timer-start').click();
    await expect(page.getByTestId('practice-run')).toBeVisible();
    await settle(page);
    await expectCleanLayout(page);
    // Used on the field: everything on one screen.
    await expectNoVerticalScroll(page.getByTestId('practice-run'));
    await expect(page).toHaveScreenshot('treenit-practice-clock.png');
  });

  test('drill page and the delete question', async ({ page }) => {
    await openDrills(page);
    await page.getByTestId('drill-card').filter({ hasText: 'Parisyötöt' }).click();
    await expect(page.getByTestId('drill-detail-edit')).toBeVisible();
    await settle(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('treenit-drill.png');

    await page.getByTestId('drill-detail-delete').click();
    await expect(page.getByRole('button', { name: 'Peruuta' })).toBeVisible();
    await settle(page);
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('treenit-question.png');
  });

  test('drill form', async ({ page }) => {
    await openDrills(page);
    await page.getByTestId('drill-card').filter({ hasText: 'Parisyötöt' }).click();
    await page.getByTestId('drill-detail-edit').click();
    // The part with the shared controls: sport, minutes, players.
    await expect(page.getByTestId('drill-meta')).toBeVisible();
    await scrollToTop(page.getByTestId('drill-meta'));
    await settle(page);
    // The last + of the row once ran off the right edge in the built CSS only (12/2026).
    await expect(page.getByTestId('drill-players-max-more')).toBeInViewport({ ratio: 1 });
    await expectCleanLayout(page);
    await expect(page).toHaveScreenshot('treenit-drill-form.png');
  });

  test('drill filters', async ({ page }) => {
    await openDrills(page);
    await page.getByTestId('drill-filter-open').click();
    await expect(page.getByTestId('filter-players')).toBeVisible();
    await settle(page);
    await expectCleanLayout(page, FILTER_TWO_LINE_TEXTS, page.getByTestId('library-filter-sheet'));
    await expect(page).toHaveScreenshot('treenit-filters.png');
  });
});

test.describe('update banner', () => {
  // A real service-worker update: the installed worker is replaced by the same
  // script under a new URL, and changelog.json gains one coach-visible release.
  test.use({ serviceWorkers: 'allow' });

  test('update available on Home', async ({ page, context }) => {
    await context.route('**/changelog.json*', async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.releases.unshift({
        seq: 999_999,
        date: '2026-12-14',
        internal: false,
        notes: { fi: ['Testi: uusi ominaisuus näkyy tässä.'], en: ['Test: a new feature shows here.'] },
      });
      await route.fulfill({ response, json: data });
    });
    await openHome(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      await navigator.serviceWorker.register('/sw.js?visual-update=1', { updateViaCache: 'none' });
    });
    const banner = page.getByRole('status').filter({ hasText: /Päivitys saatavilla|Update available/ });
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await expectCleanLayout(page);
    await expectNoTextOverflow(banner.getByRole('button'));
    await expect(page).toHaveScreenshot('home-update-banner.png');
  });
});

test.describe('legal pages', () => {
  test.use({ variant: null });
  for (const route of ['privacy-policy', 'terms']) {
    test(route, async ({ page }) => {
      await page.goto(`/${route}`);
      await expect(page.locator('h1').first()).toBeVisible();
      await settle(page);
      await expectNoHorizontalOverflow(page);
      await expect(page).toHaveScreenshot(`legal-${route}.png`);
    });
  }
});
