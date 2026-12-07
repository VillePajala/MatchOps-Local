/**
 * The app side of the scenario suite: one browser context per actor and
 * device (its own IndexedDB and localStorage = its own device), signed in
 * through the real sign-in screen of the cloud build.
 */
import { expect, type Browser, type BrowserContext, type Page, devices } from '@playwright/test';
import type { Account } from './staging';

export type DeviceKind = 'phone' | 'iphone' | 'iphoneSE' | 'desktop';

const DEVICE = {
  phone: devices['Pixel 5'],
  iphone: devices['iPhone 12'],
  iphoneSE: devices['iPhone SE'],
  desktop: devices['Desktop Chrome'],
} as const;

export interface Device {
  context: BrowserContext;
  page: Page;
  account: Account;
}

/** A new device for the account, opened on Home and signed in through the UI. */
export async function openDevice(browser: Browser, account: Account, kind: DeviceKind = 'phone'): Promise<Device> {
  // Chromium only: the phone profiles keep their viewport, touch and user agent.
  const { defaultBrowserType: _ignored, ...profile } = DEVICE[kind] as typeof DEVICE[DeviceKind] & { defaultBrowserType?: string };
  const context = await browser.newContext({ ...profile, locale: 'fi-FI', timezoneId: 'Europe/Helsinki' });
  // The cloud build (as on the Play Store); local dev otherwise starts in local mode.
  // The device has seen the first-sign-in setup wizard (an existing coach)...
  await context.addInitScript((userId: string) => {
    try {
      localStorage.setItem('matchops_backend_mode', 'cloud');
      localStorage.setItem(`matchops_setup_wizard_done_${userId}`, '1');
      // ...and has answered the marketing-consent prompt, which can otherwise pop up over a
      // long scenario (it is not under test here).
      localStorage.setItem(`matchops_marketing_prompt_seen_${userId}`, 'true');
    } catch {
      /* storage blocked: the test fails visibly later */
    }
  }, account.id);
  const page = await context.newPage();
  // The one-time "you start in the simplified view" notice (basic layout) is
  // closed whenever it shows up, as a coach would; it is not under test here.
  await page.addLocatorHandler(page.getByTestId('layout-notice'), async () => {
    await page.getByTestId('layout-notice-ok').click();
  });
  await page.goto('/');
  await signInUi(page, account);
  return { context, page, account };
}

export async function signInUi(page: Page, account: Account): Promise<void> {
  await page.getByRole('button', { name: /^Kirjaudu$|^Sign in$/i }).first().click();
  await page.getByPlaceholder(/Sähköposti|Email/i).fill(account.email);
  await page.getByPlaceholder(/Salasana|Password/i).fill(account.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByPlaceholder(/Sähköposti|Email/i)).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId('home-tab-content')).toBeVisible({ timeout: 60_000 });
}

export async function closeDevice(d: Device | undefined): Promise<void> {
  await d?.context.close().catch(() => undefined);
}

/** The visible text of the page (for "sees / does not see" checks). */
export const bodyText = (page: Page) => page.locator('body').innerText();

/** Home -> the Seura (club) tab. */
export async function openClubTab(page: Page): Promise<void> {
  await page.getByTestId('tour-tab-club').click();
}

/** Seura -> Seuran hallinta (the club user's management view). */
export async function openClubAdmin(page: Page): Promise<void> {
  await openClubTab(page);
  await page.getByTestId('club-admin-row').first().click();
  await expect(page.getByTestId('club-admin-view')).toBeVisible();
}

/** The club admin view's card of one team. */
export const adminTeamCard = (page: Page, teamName: string) =>
  page.getByTestId('club-admin-team').filter({ hasText: teamName });

/** Reload the app (same device: IndexedDB and session kept) and wait for Home. */
export async function reloadHome(page: Page): Promise<void> {
  // The app may itself be navigating (e.g. after hydration) and abort this
  // reload; load it again then.
  await page.reload().catch(async () => {
    await page.goto('/');
  });
  await expect(page.getByTestId('home-tab-content')).toBeVisible({ timeout: 60_000 });
}

/**
 * Wait until this device's last complete launch pull has recorded `id` among the
 * cloud ids it saw (reverseMigrationService, `matchops_cloud_ids_seen`). The
 * deletion pass removes only what the device has seen in the cloud before, and
 * `reloadHome` returns once Home shows - before that launch's background pull ends,
 * so a reload right after it would cut the pull off (a real phone stays open longer).
 */
export async function waitForCloudIdSeen(page: Page, userId: string, kind: string, id: string): Promise<void> {
  await expect.poll(() => page.evaluate(async ({ db, kind, id }) => {
    const open = indexedDB.open(db);
    const conn = await new Promise<IDBDatabase>((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
    try {
      if (!conn.objectStoreNames.contains('keyValueStore')) return false;
      const req = conn.transaction('keyValueStore').objectStore('keyValueStore').get('matchops_cloud_ids_seen');
      const row = await new Promise<{ value?: string } | undefined>((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const seen = row?.value ? (JSON.parse(row.value) as Record<string, string[]>) : {};
      return (seen[kind] ?? []).includes(id);
    } finally {
      conn.close();
    }
  }, { db: `matchops_user_${userId}`, kind, id }), { timeout: 60_000 }).toBe(true);
}
