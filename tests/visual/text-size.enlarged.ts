import type { Page } from '@playwright/test';
import { openHome, openMatch, openSettings, settle, test, type Variant } from './support/app';
import { expectNoCutText, expectNoHorizontalOverflow } from './support/layout';

/**
 * A coach with larger text, or a zoomed page, can still read everything. Two projects run these
 * (playwright.visual.config.ts): `large-text` (150 %) and `zoomed` (300 px wide). No pictures.
 */
const TABS = ['games', 'training', 'club', 'competitions', 'stats'] as const;
const tab = (name: (typeof TABS)[number]) => async (page: Page) => {
  await openHome(page);
  await page.getByRole('tab').nth(TABS.indexOf(name)).click();
  await settle(page);
};
const tabThen = (name: (typeof TABS)[number], button: RegExp) => async (page: Page) => {
  await tab(name)(page);
  await page.getByRole('button', { name: button }).first().click();
  await page.getByRole('dialog').first().waitFor();
  await settle(page);
};

const VIEWS: [name: string, variant: Variant, open: (page: Page) => Promise<void>][] = [
  ['Ottelut', 'fi', tab('games')],
  ['Ottelut with a practice and a plan', 'planning', tab('games')],
  ['Treenit', 'planning', tab('training')],
  ['Seura', 'fi', tab('club')],
  ['Kilpailut', 'fi', tab('competitions')],
  ['Tilastot', 'fi', tab('stats')],
  ['players', 'fi', tabThen('club', /Pelaajat$/)],
  ['teams', 'fi', tabThen('club', /Jouk\u00AD?ku\u00AD?eet$/)],
  ['saved games', 'fi', tabThen('games', /^Tal\u00AD?len\u00AD?ne\u00AD?tut ot\u00AD?te\u00AD?lut/)],
  ['statistics', 'fi', tabThen('stats', /^Ko\u00AD?ko\u00AD?nais/)],
  ['player list in statistics', 'fi', async (page) => {
    await tabThen('stats', /^Ko\u00AD?ko\u00AD?nais/)(page);
    await page.getByRole('tab', { name: 'Pelaaja' }).click();
    await settle(page);
  }],
  ['player statistics', 'fi', async (page) => {
    await tabThen('stats', /^Ko\u00AD?ko\u00AD?nais/)(page);
    await page.getByRole('cell', { name: 'Iivari Syöttönen' }).first().click();
    await settle(page);
  }],
  ['settings', 'fi', openSettings],
  ['match', 'fi', openMatch],
  ['match clock', 'fi', async (page) => { await openMatch(page); await page.getByTestId('control-timer-pill').click(); await settle(page); }],
];

for (const [name, variant, open] of VIEWS) {
  test.describe(name, () => {
    test.use({ variant });
    test(`every text fits: ${name}`, async ({ page }) => {
      await open(page);
      await expectNoCutText(page);
      await expectNoHorizontalOverflow(page);
    });
  });
}
