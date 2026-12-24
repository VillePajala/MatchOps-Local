import { AUTH_SESSION_REFRESHED_EVENT } from '@/sync/syncEvents';

/**
 * Keeps a per-account background fetch (account feature flags, playbooks)
 * trying until it gets an answer, without a tight loop.
 *
 * Why: right after a fresh sign-in the Supabase client may not hold the new
 * user's session yet, so the first fetch gets "no answer". Before this, nothing
 * tried again until the app went to the background and came back.
 *
 * - `kick(userId)` fetches now; a "no answer" is retried after
 *   REFRESH_RETRY_DELAYS_MS (1 s, 3 s, 10 s), then it stops until the next
 *   trigger.
 * - While at least one hook watches the user, the app returning from the
 *   background ('app-resume') fetches again, and so does a new or refreshed
 *   auth session (AUTH_SESSION_REFRESHED_EVENT, which SupabaseAuthService
 *   sends on SIGNED_IN / INITIAL_SESSION / TOKEN_REFRESHED) while the user
 *   still lacks an answer this page session. That event helps on a cold start
 *   (the cached user is watched before INITIAL_SESSION) and on a token
 *   refresh; on a brand-new sign-in it fires before the hook watches the new
 *   user, so there the 1/3/10 s retries do the work.
 * - When the last watcher for the user lets go (unmount, user change), the
 *   listeners and any pending retry timer are removed.
 */

export const REFRESH_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 10_000];

export interface RefreshWatcherOptions {
  /**
   * Fetch for the user: resolves true on an answer, false on "no answer".
   * `fresh`: do not reuse a fetch already running (it may have started before
   * the session arrived).
   */
  refresh: (userId: string, opts: { fresh: boolean }) => Promise<boolean>;
  /** True while the user has no answer from the server in this page session. */
  needsAnswer: (userId: string) => boolean;
}

export interface RefreshWatcher {
  /** Start watching the user; returns the release function (call once). */
  watch: (userId: string) => () => void;
  /** Fetch now (with retries) if the user is watched; otherwise nothing. */
  kick: (userId: string) => void;
  /** Tests only: drop every watch, listener and timer. */
  reset: () => void;
}

interface Watch {
  count: number;
  timer: ReturnType<typeof setTimeout> | null;
  detach: () => void;
}

export function createRefreshWatcher({ refresh, needsAnswer }: RefreshWatcherOptions): RefreshWatcher {
  const watches = new Map<string, Watch>();

  const clearTimer = (w: Watch): void => {
    if (w.timer !== null) {
      clearTimeout(w.timer);
      w.timer = null;
    }
  };

  const run = (userId: string, fresh: boolean, attempt: number): void => {
    const w = watches.get(userId);
    if (!w) return;
    // A new trigger replaces a pending retry (it fetches now instead).
    clearTimer(w);
    void refresh(userId, { fresh })
      .catch(() => false)
      .then((ok) => {
        // Let go, or watched again by a newer watch: that one owns the retries.
        if (watches.get(userId) !== w) return;
        if (ok) {
          clearTimer(w);
          return;
        }
        // Another trigger already scheduled the next try, or the tries are used up.
        if (w.timer !== null || attempt >= REFRESH_RETRY_DELAYS_MS.length) return;
        w.timer = setTimeout(() => {
          w.timer = null;
          run(userId, false, attempt + 1);
        }, REFRESH_RETRY_DELAYS_MS[attempt]);
      });
  };

  const watch = (userId: string): (() => void) => {
    let w = watches.get(userId);
    if (!w) {
      const onResume = () => run(userId, false, 0);
      const onSession = () => {
        if (needsAnswer(userId)) run(userId, true, 0);
      };
      window.addEventListener('app-resume', onResume);
      window.addEventListener(AUTH_SESSION_REFRESHED_EVENT, onSession);
      w = {
        count: 0,
        timer: null,
        detach: () => {
          window.removeEventListener('app-resume', onResume);
          window.removeEventListener(AUTH_SESSION_REFRESHED_EVENT, onSession);
        },
      };
      watches.set(userId, w);
    }
    const mine = w;
    mine.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      mine.count -= 1;
      if (mine.count > 0) return;
      clearTimer(mine);
      mine.detach();
      if (watches.get(userId) === mine) watches.delete(userId);
    };
  };

  const kick = (userId: string): void => run(userId, false, 0);

  const reset = (): void => {
    watches.forEach((w) => {
      clearTimer(w);
      w.detach();
    });
    watches.clear();
  };

  return { watch, kick, reset };
}
