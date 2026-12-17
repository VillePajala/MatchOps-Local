import { useEffect, useRef } from 'react';
import logger from '@/utils/logger';

/**
 * Data Safety - Layer 1: once the app has started for an account, ask for persistent
 * storage (so the browser is less likely to evict IndexedDB) and take the day's
 * automatic restore point (maybeCreateAutoSnapshot keeps it to one a day).
 *
 * At app level (r32), not in the match view: it used to run only when a match view
 * opened, so a coach who only used Treenit never got an automatic restore point.
 *
 * Once per account per app run; the snapshot module also shares one run between
 * overlapping calls. Best-effort: a failure is logged and never reaches the app.
 * Dynamic import keeps the backup code out of the initial bundle.
 *
 * @param ready - the app has started for this account: auth settled, this tab owns
 *   the app, the start state was read, and no loading screen or migration is showing.
 * @param userId - the signed-in account, or undefined in local mode.
 */
export function useDailyRestorePoint(ready: boolean, userId: string | undefined): void {
  const startedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const key = userId ?? 'local';
    if (startedForRef.current === key) return;
    startedForRef.current = key;
    void (async () => {
      try {
        const { requestPersistentStorage, maybeCreateAutoSnapshot } = await import('@/utils/backupSnapshots');
        await requestPersistentStorage();
        await maybeCreateAutoSnapshot(userId);
      } catch (error) {
        logger.warn('[useDailyRestorePoint] Automatic restore point failed (non-fatal):', error);
      }
    })();
  }, [ready, userId]);
}
