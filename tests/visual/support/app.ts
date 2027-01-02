/**
 * The app side of the visual suite: a fixed clock, the seeded data set, and
 * the few navigation steps every screen needs.
 *
 * Local mode only. The build the suite runs against has no Supabase env, so
 * the app cannot reach any backend (see playwright.visual.config.ts).
 */
import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

/** Every test (and the seeding) runs at this moment: dates and "next match" are stable. */
export const FIXED_NOW = new Date('2026-12-14T10:00:00+02:00');

/** What a variant changes in the fixture: app settings, fields of single games, this device's localStorage. */
export interface VariantSpec {
  settings?: Record<string, unknown>;
  games?: Record<string, Record<string, unknown>>;
  /**
   * Keep the fixture's practices, practice times and match plan. Off elsewhere:
   * they add their own cards to Home, and those pictures are of the matches.
   */
  planning?: boolean;
  localStorage?: Record<string, string>;
  /** Add this many copies of every finished match: a club with years of games, for the widest figures. */
  copies?: number;
}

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
  /** FI, yesterday's match was never run with the clock: its result can be recorded afterwards. */
  unrecorded: { games: { game_vis_04: { gameDate: '2026-12-13' } } },
  /** FI, with practices (one today) and a match plan; the one-time drag hint is already seen. */
  planning: { planning: true, localStorage: { 'matchops.training.dragHintSeen': '1' } },
  /** FI, years of matches: three-digit totals and two-digit wins, draws and losses. */
  career: { copies: 79 },
} satisfies Record<string, VariantSpec>;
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

/** Home -> Treenit tab. */
export async function openTreenit(page: Page): Promise<void> {
  await openHome(page);
  await page.getByTestId('home-tab-training').click();
  await expect(page.getByTestId('home-training-panel')).toBeVisible();
  await settle(page);
}

/** Scrolls only the view's own scroll box; scrollIntoView also moves the page around it. */
export async function scrollToTop(target: Locator): Promise<void> {
  await target.evaluate((el) => {
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
  });
}

/** Treenit -> Harjoitteet (the drill library). */
export async function openDrills(page: Page): Promise<void> {
  await openTreenit(page);
  await page.getByTestId('training-segment-drills').click();
  await expect(page.getByTestId('drill-card').first()).toBeVisible();
  await settle(page);
}

/** The buttons and tabs whose labels must never wrap or be cut. */
export const labelledControls = (scope: Page | Locator) => scope.locator('button, [role="tab"], a[role="button"]');
