import { cleanup } from './staging';

/** After the run: delete this run's accounts and clubs (E2E_KEEP=1 keeps them for a look). */
export default async function globalTeardown(): Promise<void> {
  const prefix = process.env.E2E_RUN_PREFIX;
  if (!prefix || process.env.E2E_KEEP === '1') return;
  const removed = await cleanup({ prefix });
  console.log(`[scenarios] removed ${removed.users} accounts and ${removed.clubs} clubs of ${prefix}`);
}
