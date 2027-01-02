/**
 * Seeds the visual suite's data ONCE per run: each variant of the fictional
 * fixture is restored through the app's own restore path (the welcome screen's
 * "Onko sinulla varmuuskopio?"), then the device state (IndexedDB +
 * localStorage) is saved for the tests to start from.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test as setup, expect } from '@playwright/test';
import { blockExternal, FIXED_NOW, FIXTURE_PATH, STATE_DIR, VARIANTS, statePath, type Variant, type VariantSpec } from './support/app';

for (const variant of Object.keys(VARIANTS) as Variant[]) {
  setup(`seed ${variant}`, async ({ page, context }) => {
    await blockExternal(context);
    await page.clock.setFixedTime(FIXED_NOW);
    mkdirSync(STATE_DIR, { recursive: true });

    const backup = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
    const spec: VariantSpec = VARIANTS[variant];
    Object.assign(backup.localStorage.soccerAppSettings, spec.settings ?? {});
    for (const [id, changes] of Object.entries(spec.games ?? {})) Object.assign(backup.localStorage.savedSoccerGames[id], changes);
    const games = backup.localStorage.savedSoccerGames;
    for (const [id, game] of Object.entries<{ gameStatus?: string; gameEvents?: { id: string }[] }>({ ...games })) {
      if (game.gameStatus !== 'gameEnd') continue;
      for (let n = 1; n <= (spec.copies ?? 0); n += 1) {
        games[`${id}_${n}`] = { ...game, gameEvents: game.gameEvents?.map((event) => ({ ...event, id: `${event.id}_${n}` })) };
      }
    }
    if (!spec.planning) {
      delete backup.localStorage.trainingSessions;
      backup.localStorage.soccerPlaytimePlans = {};
      delete backup.localStorage.soccerAppSettings.training;
    }
    const file = path.join(STATE_DIR, `backup-${variant}.json`);
    writeFileSync(file, JSON.stringify(backup));

    await page.goto('/');
    const restore = page.getByText(/^(Onko sinulla varmuuskopio\?|Have a backup file\?)$/);
    await expect(restore).toBeVisible({ timeout: 30_000 });
    // A local-only build offers no sign-in here. If it does, the build saw
    // Supabase settings: stop rather than run against a backend.
    await expect(page.getByRole('button', { name: /Kirjaudu|Sign in|pilvi|cloud/i }), 'The visual suite needs a build WITHOUT Supabase env (local mode)').toHaveCount(0);
    const chooser = page.waitForEvent('filechooser');
    await restore.click();
    await (await chooser).setFiles(file);

    // The app reloads into the restored current match.
    await expect(page.getByTestId('match-control-strip')).toBeVisible({ timeout: 30_000 });
    if (spec.localStorage) {
      await page.evaluate((items) => {
        for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
      }, spec.localStorage);
    }
    await context.storageState({ path: statePath(variant), indexedDB: true });
  });
}
