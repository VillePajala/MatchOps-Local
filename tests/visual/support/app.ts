/**
 * The app side of the visual suite: a fixed clock, the seeded data set, and
 * the few navigation steps every screen needs.
 *
 * Local mode only. The build the suite runs against has no Supabase env, so
 * the app cannot reach any backend (see playwright.visual.config.ts).
 */
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';

/** Every test (and the seeding) runs at this moment: dates and "next match" are stable. */
export const FIXED_NOW = new Date('2026-12-14T10:00:00+02:00');

/**
 * Seeded variants: the fixture restored with small changes. Each one is restored
 * once by seed.setup.ts, and every test starts from a copy (IndexedDB included).
 */
export const VARIANTS = {
  /** FI, the running soccer match is the current game. */
  fi: {},
  /** EN UI (the UI language lives in localStorage, the settings copy follows it). */
  en: { settings: { language: 'en' }, localStorage: { matchops_language: 'en' } },
  /** FI, the running FUTSAL match is the current game. */
  futsal: { settings: { currentGameId: 'game_vis_05' } },
} satisfies Record<string, { settings?: Record<string, unknown>; localStorage?: Record<string, string> }>;
export type Variant = keyof typeof VARIANTS;

export const FIXTURE_PATH = path.join(__dirname, '..', 'fixtures', 'visual-backup.json');
export const STATE_DIR = path.join(__dirname, '..', '.state');
export const statePath = (variant: Variant) => path.join(STATE_DIR, `${variant}.json`);

type Fixtures = {
  /** Which seeded data set the test starts from; `null` = a brand-new device. */
  variant: Variant | null;
};

export const test = base.extend<Fixtures>({
  variant: ['fi', { option: true }],
  storageState: async ({ variant }, provide) => {
    await provide(variant ? statePath(variant) : undefined);
  },
  context: async ({ context }, provide) => {
    await blockExternal(context);
    await provide(context);
  },
  page: async ({ page }, provide) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await provide(page);
  },
});

/**
 * Belt and braces next to the env-free build: no request may leave for a
 * backend or an error reporter, whatever the build was given.
 */
export async function blockExternal(context: BrowserContext): Promise<void> {
  await context.route(/supabase\.co|sentry\.io|ingest\.sentry/, (route) => route.abort());
}
export { expect };

const MENU = /^(Valikko|Menu)$/;

/**
 * Fonts loaded, every finite animation and transition finished (a drawer that
 * is still sliding in would read as "cut off at the edge"), two frames painted.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const running = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
      .map((a) => a.finished.catch(() => undefined));
    await Promise.all(running);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

/** Launch the app: with seeded data it opens on the current match. */
export async function openMatch(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('match-control-strip')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('soccer-field')).toBeVisible();
  await settle(page);
}

export async function openMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: MENU, exact: true }).click();
  await expect(page.getByTestId('settings-side-panel')).toBeInViewport();
  await settle(page);
}

async function menuItem(page: Page, name: RegExp): Promise<void> {
  await openMenu(page);
  await page.getByTestId('settings-side-panel').getByRole('button', { name }).click();
}

/** Launch, then Menu -> Koti. */
export async function openHome(page: Page): Promise<void> {
  await openMatch(page);
  await menuItem(page, /^(Koti|Home)$/);
  await expect(page.getByTestId('home-tab-content')).toBeVisible();
  await settle(page);
}

/** Launch, then Menu -> Asetukset. */
export async function openSettings(page: Page): Promise<void> {
  await openMatch(page);
  await menuItem(page, /^(Asetukset|Settings)$/);
  await expect(page.getByRole('dialog')).toBeVisible();
  await settle(page);
}

/** Launch, then Menu -> Ottelun tiedot. */
export async function openGameSettings(page: Page): Promise<void> {
  await openMatch(page);
  await menuItem(page, /^(Ottelun tiedot|Game details)$/);
  await expect(page.getByRole('dialog', { name: /Ottelun tiedot|Game details/ })).toBeVisible();
  await settle(page);
}

/** The buttons and tabs whose labels must never wrap or be cut. */
export const labelledControls = (page: Page) => page.locator('button, [role="tab"], a[role="button"]');
