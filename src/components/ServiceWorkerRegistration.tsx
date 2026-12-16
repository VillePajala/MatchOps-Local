'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import UpdateBanner from './UpdateBanner';
import { noteLaunchForTreenitIntro } from '@/training/treenitIntro';
import logger from '@/utils/logger';
import i18n from '@/i18n';
import { runBeforeReload } from '@/utils/beforeReload';
import { navigateToAppRoot } from '@/utils/reloadApp';
import { isHomeShowing, useHomeShowing } from './setupWizardActive';
import { isMatchLive } from '@/utils/matchTimerSignal';
import { isRecordingSessionActive } from '@/utils/recordingSessionSignal';
import { liftedSurfaceCount } from '@/hooks/useModalHardwareBack';
import {
  buildUpdateNotes,
  currentReleaseSeq,
  notesLanguage,
  type ChangelogRelease,
} from '@/utils/updateNotes';

/**
 * App updates (owner, 2026-12-02): no "install update?" prompt.
 *
 * 1. A new version downloads in the background (the browser installs the new
 *    service worker; it waits).
 * 2. At a SAFE moment the app applies it by itself with one quick reload:
 *    Home in front, no match open or live, no recording, no dialog open,
 *    nothing typed (isSafeToApplyUpdate). Never during a match. Checked at launch
 *    (also for a version downloaded in an earlier session), when the worker
 *    finishes installing, when Home comes to the front, when the app returns
 *    from the background, and every PENDING_CHECK_MS while an update waits
 *    (slower after repeated failures, never stopped). Only dialogs actually on
 *    screen count: a closed sheet left in the page must not hold an update back.
 *    updateBlockers() names what holds it back (logged at debug level).
 *    A failed or stalled update check (no network yet when the phone wakes the
 *    app) is retried a couple of times, so the new version is still found in
 *    this session. A cold launch needs none of this: the browser activates a
 *    waiting worker itself when the previous one has no pages left.
 * 3. Before applying, the registration is checked once more so the worker
 *    activated is the NEWEST deploy. This is the old "three prompts in a row"
 *    bug: a worker installed during an earlier session (the app left open in
 *    the background on Android) was offered as-is, and only after it was
 *    applied did the next check find the newer one - one prompt per deploy,
 *    each showing the newest changelog.
 * 4. After the reload the "Updated" banner shows, once, what changed since the
 *    release the coach had before (SEEN_RELEASE_KEY), merged and capped by
 *    buildUpdateNotes. Internal-only updates show nothing.
 * 5. Anything that fails just leaves the worker waiting; the next launch
 *    applies it.
 */

/** The last release whose notes the coach has seen (or that was installed fresh). */
export const SEEN_RELEASE_KEY = 'matchops_update_seen_release';

/** While an update waits, how often to look for a safe moment (a dialog closing has no event). */
export const PENDING_CHECK_MS = 10_000;

/** How long to wait for the new worker to take over before giving up for now. */
export const CONTROLLER_CHANGE_TIMEOUT_MS = 10_000;

/** How long to wait for a newer worker that is still installing. */
const INSTALL_WAIT_MS = 30_000;

/** Poll-driven attempts that may fail before the poll slows down (no tight loop). */
export const MAX_POLL_ATTEMPTS = 3;

/** After MAX_POLL_ATTEMPTS failed attempts the poll still tries, this often. */
export const SLOW_RETRY_MS = 2 * 60_000;

/**
 * Longest wait for an update check (registration.update()). A check that never
 * answers (a stalled connection right after the phone wakes the app) must not
 * hold every later attempt back for the rest of the session.
 */
export const UPDATE_CHECK_TIMEOUT_MS = 20_000;

/**
 * A failed update check (no network yet when the app comes back from the
 * background) is tried again after these delays, so a new version is still found
 * in this session instead of only at the next hourly check.
 */
export const CHECK_RETRY_DELAYS_MS = [15_000, 60_000] as const;

const CHECK_TIMED_OUT = Symbol('update check timed out');

/** registration.update() with a time limit; rejects on failure or timeout. */
function updateWithTimeout(reg: ServiceWorkerRegistration): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<typeof CHECK_TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(CHECK_TIMED_OUT), UPDATE_CHECK_TIMEOUT_MS);
  });
  return Promise.race([reg.update(), timeout]).then(
    (result) => {
      if (timer) clearTimeout(timer);
      if (result === CHECK_TIMED_OUT) throw new Error('Update check timed out');
    },
    (error: unknown) => {
      if (timer) clearTimeout(timer);
      throw error;
    },
  );
}

const DIALOG_SELECTOR = '[aria-modal="true"], [role="dialog"], [role="alertdialog"]';

/** The element takes up space on screen and is not hidden from the coach. */
function isVisible(el: Element): boolean {
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  const html = el as HTMLElement & {
    checkVisibility?: (options?: { visibilityProperty?: boolean; checkVisibilityCSS?: boolean }) => boolean;
  };
  if (typeof html.checkVisibility === 'function') {
    // display:none on it or an ancestor, content-visibility, visibility:hidden.
    return html.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
  }
  // Older engines: walk up for display:none, then visibility on the element.
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (window.getComputedStyle(node).display === 'none') return false;
  }
  const visibility = window.getComputedStyle(el).visibility;
  return visibility !== 'hidden' && visibility !== 'collapse';
}

/**
 * A dialog, sheet or modal is open on screen (most register neither a store
 * nor the back stack). Only VISIBLE ones count: a closed sheet that stays
 * mounted (hidden, display:none, behind `inert`) must not hold an update back
 * forever.
 */
export function dialogOpen(): boolean {
  if (liftedSurfaceCount() > 0) return true;
  return Array.from(document.querySelectorAll(DIALOG_SELECTOR)).some(isVisible);
}

/** The coach is typing somewhere (a search box on Home, say). */
function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const editable =
    el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
  // Focus left on a field that is no longer shown is not typing.
  return editable && isVisible(el);
}

export type UpdateBlocker = 'not-home' | 'match-live' | 'recording' | 'dialog-open' | 'typing';

/** Why an update cannot apply right now (empty = safe). Also the debug aid. */
export function updateBlockers(): UpdateBlocker[] {
  const blockers: UpdateBlocker[] = [];
  if (!isHomeShowing()) blockers.push('not-home');
  if (isMatchLive()) blockers.push('match-live');
  if (isRecordingSessionActive()) blockers.push('recording');
  if (dialogOpen()) blockers.push('dialog-open');
  if (typing()) blockers.push('typing');
  return blockers;
}

/**
 * True when reloading the app cannot interrupt anything the coach is doing:
 * Home in front (no match view), no live match or recording, no dialog open,
 * nothing being typed.
 */
export function isSafeToApplyUpdate(): boolean {
  return updateBlockers().length === 0;
}

/** Safe check that logs (debug only - suppressed in production) what holds the update back. */
function safeNow(reason: string): boolean {
  const blockers = updateBlockers();
  if (blockers.length === 0) return true;
  logger.debug(`[PWA] Update waits (${reason}): ${blockers.join(', ')}`);
  return false;
}

function readSeenRelease(): number | null {
  try {
    // eslint-disable-next-line no-restricted-globals -- per-device UI marker, not app data
    const raw = localStorage.getItem(SEEN_RELEASE_KEY);
    if (raw === null) return null;
    const seq = Number(raw);
    return Number.isInteger(seq) && seq >= 0 ? seq : null;
  } catch {
    return null;
  }
}

function writeSeenRelease(seq: number): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- per-device UI marker, not app data
    localStorage.setItem(SEEN_RELEASE_KEY, String(seq));
  } catch {
    // Unwritable storage: the banner may show again next launch - harmless.
  }
}

/** Resolves when `worker` leaves 'installing' (or after `timeoutMs`). */
function waitForInstall(worker: ServiceWorker, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (worker.state !== 'installing') {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (worker.state !== 'installing') done();
    };
    const timer = setTimeout(done, timeoutMs);
    worker.addEventListener('statechange', onChange);
  });
}

/**
 * The notes to show after this launch, or null for no banner. `undefined` notes
 * mean the changelog could not be read: the banner still shows, with the generic
 * message, so a broken changelog never hides an update.
 */
async function loadUpdateNotes(
  sinceSeq: number,
  currentSeq: number,
): Promise<{ notes?: string[] } | null> {
  try {
    const res = await fetch('/changelog.json?t=' + Date.now());
    if (res.ok) {
      const data = (await res.json()) as { releases?: ChangelogRelease[] };
      if (Array.isArray(data.releases)) {
        // Language from i18n directly (already loaded from localStorage); avoids
        // DataStore initialization conflicts (MATCHOPS-LOCAL-2N).
        const notes = buildUpdateNotes(data.releases, sinceSeq, currentSeq, notesLanguage(i18n.language));
        return notes ? { notes } : null;
      }
    }
  } catch {
    logger.debug('[PWA] Could not fetch changelog');
  }
  return { notes: undefined };
}

export default function ServiceWorkerRegistration() {
  const homeShowing = useHomeShowing();
  const [banner, setBanner] = useState<{ seq: number; notes?: string[] } | null>(null);
  const tryApplyRef = useRef<(reason: string) => void>(() => {});

  // --- Post-update notes: once per release, newest first, since the last seen ---
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const current = currentReleaseSeq();
    if (!current) return;
    const seen = readSeenRelease();
    // r25 "Uutta: Treenit": an existing coach's first launch of this release gets the
    // intro on Home INSTEAD of the "Päivitetty" note (they never stack). Decided here,
    // before the release marker below is written.
    if (noteLaunchForTreenitIntro(seen)) {
      writeSeenRelease(current);
      return;
    }
    if (seen === null) {
      // Fresh install, or the first launch of a version that tracks this: start
      // counting from here (the previous version already showed its own notes).
      writeSeenRelease(current);
      return;
    }
    if (current <= seen) return;
    let cancelled = false;
    void loadUpdateNotes(seen, current).then((result) => {
      if (cancelled) return;
      if (!result) {
        logger.log('[PWA] Updated to internal-only releases - no banner');
        writeSeenRelease(current);
        return;
      }
      setBanner({ seq: current, notes: result.notes });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const acknowledge = useCallback(() => {
    if (banner) writeSeenRelease(banner.seq);
    setBanner(null);
  }, [banner]);

  // --- Service worker: download in the background, apply at a safe moment ---
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      logger.log('[PWA] Service Worker is not supported or not in browser.');
      return;
    }

    let disposed = false;
    let registration: ServiceWorkerRegistration | null = null;
    // A first install claims the page too (clients.claim) - that controllerchange
    // is not an update and must not reload.
    let hadController = !!navigator.serviceWorker.controller;
    let applying = false;
    let reloading = false;
    let reloadPending = false;
    let failedAttempts = 0;
    let lastAttemptAt = 0;
    let applyTimer: ReturnType<typeof setTimeout> | null = null;
    let updateInterval: ReturnType<typeof setInterval> | null = null;
    let pendingInterval: ReturnType<typeof setInterval> | null = null;
    const retryTimers = new Set<ReturnType<typeof setTimeout>>();

    const reload = () => {
      if (reloading) return;
      reloading = true;
      logger.log('[PWA] Applying the update - reloading on Home');
      // Save what is still in the autosave delay first (review 9.3) - capped.
      void runBeforeReload().finally(() => navigateToAppRoot());
    };

    /** The new version controls this page now: reload at the first safe moment. */
    const onTakenOver = () => {
      if (applyTimer) clearTimeout(applyTimer);
      applyTimer = null;
      applying = false;
      reloadPending = true;
      if (safeNow('taken-over')) reload();
      else logger.log('[PWA] New version active - reloading at the next safe moment');
    };

    const tryApply = async (reason: string) => {
      if (disposed || applying || reloading) return;
      if (reloadPending) {
        if (safeNow(reason)) reload();
        return;
      }
      const reg = registration;
      if (!reg || (!reg.waiting && !reg.installing)) return;
      // After repeated failures the poll slows down instead of stopping: an update
      // must never be stranded for the rest of the session.
      if (
        reason === 'pending' &&
        failedAttempts >= MAX_POLL_ATTEMPTS &&
        Date.now() - lastAttemptAt < SLOW_RETRY_MS
      ) {
        return;
      }
      if (!safeNow(reason)) return;

      applying = true;
      lastAttemptAt = Date.now();
      try {
        // Jump straight to the newest deploy: a worker that has been waiting since
        // an earlier session may already be outdated. Time-limited: a stalled
        // check must not keep `applying` set forever.
        if (navigator.onLine) {
          await updateWithTimeout(reg).catch(() => undefined);
        }
        if (reg.installing) await waitForInstall(reg.installing, INSTALL_WAIT_MS);
        const worker = reg.waiting;
        if (disposed || !worker || !safeNow(reason)) {
          applying = false;
          return;
        }
        logger.log(`[PWA] Safe moment (${reason}) - activating the new version`);
        worker.postMessage({ type: 'SKIP_WAITING' });
        applyTimer = setTimeout(() => {
          applyTimer = null;
          if (disposed) return;
          // It did take over, but the controllerchange event was missed: reload anyway.
          if (navigator.serviceWorker.controller === worker) {
            onTakenOver();
            return;
          }
          // Did not take over (the old version may still be finishing a request):
          // leave it waiting. A later safe moment or the next launch applies it.
          applying = false;
          failedAttempts += 1;
          logger.warn('[PWA] New version did not take over in time - will retry later');
        }, CONTROLLER_CHANGE_TIMEOUT_MS);
      } catch (error) {
        applying = false;
        failedAttempts += 1;
        logger.warn('[PWA] Applying the update failed - will retry later', error);
      }
    };
    tryApplyRef.current = (reason) => {
      void tryApply(reason);
    };

    /**
     * Look for a new version. A failed or stalled check (no network yet when the
     * phone wakes the app) is tried again after CHECK_RETRY_DELAYS_MS when
     * `retry` is set, so the update is still found and applied in this session.
     */
    const checkForUpdates = (reg: ServiceWorkerRegistration, reason: string, retry = false): Promise<void> => {
      if (!navigator.onLine) {
        logger.debug(`[PWA] Skipping update check (${reason}) - offline`);
        return Promise.resolve();
      }
      return updateWithTimeout(reg).then(
        () => undefined,
        (error) => {
          // Offline/network failures are expected in an offline-first app.
          logger.warn('[PWA] Update check failed (expected when offline):', error);
          if (retry) scheduleRetry(reg, 0);
        },
      );
    };

    const scheduleRetry = (reg: ServiceWorkerRegistration, attempt: number) => {
      const delay = CHECK_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || disposed) return;
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        if (disposed) return;
        void (navigator.onLine ? updateWithTimeout(reg) : Promise.reject(new Error('offline'))).then(
          () => tryApply('retry'),
          () => scheduleRetry(reg, attempt + 1),
        );
      }, delay);
      retryTimers.add(timer);
    };

    const handleControllerChange = () => {
      if (!hadController) {
        // A first install claims the page too (clients.claim) - not an update.
        hadController = true;
        return;
      }
      // The new version controls this page now (ours, or another tab applied it).
      // Reload when safe; until then the old page keeps working.
      onTakenOver();
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !registration) return;
      const reg = registration;
      void checkForUpdates(reg, 'visibility-change', true).then(() => tryApply('resume'));
    };
    const handleOnline = () => {
      if (!registration) return;
      const reg = registration;
      void checkForUpdates(reg, 'online-event').then(() => tryApply('online'));
    };

    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        if (disposed) return;
        registration = reg;
        logger.log('[PWA] Service Worker registered');

        // The app has booted under the worker that serves this page. Telling it
        // lets that worker drop the PREVIOUS version's cache - but only once its
        // own cache holds the app shell (sw.js cleanupOldCaches).
        navigator.serviceWorker.controller?.postMessage({ type: 'APP_READY' });

        reg.onupdatefound = () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.onstatechange = () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              logger.log('[PWA] New version downloaded - waiting for a safe moment');
              failedAttempts = 0;
              void tryApply('installed');
            }
          };
        };

        // Hourly in prod (battery), every minute in dev.
        const isDev = process.env.NODE_ENV === 'development';
        updateInterval = setInterval(() => {
          void checkForUpdates(reg, 'periodic');
        }, isDev ? 60_000 : 60 * 60_000);
        pendingInterval = setInterval(() => {
          void tryApply('pending');
        }, PENDING_CHECK_MS);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('online', handleOnline);

        // Launch: a version already waiting (downloaded in an earlier session)
        // applies at once when the moment is safe - tryApply first looks for an
        // even newer one. Then always look for a newer version and apply it.
        if (reg.waiting) void tryApply('launch');
        void checkForUpdates(reg, 'initial', true).then(() => tryApply('launch'));
      })
      .catch((error) => {
        logger.error('[PWA] Service Worker registration failed: ', error);
      });

    return () => {
      disposed = true;
      tryApplyRef.current = () => {};
      if (applyTimer) clearTimeout(applyTimer);
      retryTimers.forEach((timer) => clearTimeout(timer));
      retryTimers.clear();
      if (updateInterval) clearInterval(updateInterval);
      if (pendingInterval) clearInterval(pendingInterval);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // Home came to the front: a waiting update can apply now.
  useEffect(() => {
    if (homeShowing) tryApplyRef.current('home');
  }, [homeShowing]);

  // The notes wait for Home too: never over a match.
  return banner && homeShowing ? <UpdateBanner notes={banner.notes} onAcknowledge={acknowledge} /> : null;
}
