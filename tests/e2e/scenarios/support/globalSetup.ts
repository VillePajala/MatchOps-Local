import { assertStaging, cleanup, newRunPrefix } from './staging';

/**
 * Before the run: refuse anything but staging, sweep leftovers of earlier runs
 * (e2e- accounts and clubs older than a day), and fix this run's prefix.
 */
export default async function globalSetup(): Promise<void> {
  assertStaging();
  const swept = await cleanup({ sweepOlderThanHours: 24 });
  if (swept.users || swept.clubs) {
    console.log(`[scenarios] swept ${swept.users} old e2e accounts and ${swept.clubs} old e2e clubs`);
  }
  process.env.E2E_RUN_PREFIX = process.env.E2E_RUN_PREFIX || newRunPrefix();
  console.log(`[scenarios] run prefix ${process.env.E2E_RUN_PREFIX}`);
}
