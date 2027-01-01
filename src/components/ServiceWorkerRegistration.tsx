'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import UpdateBanner, { type UpdatePromptPhase } from './UpdateBanner';
import { noteLaunchForTreenitIntro } from '@/training/treenitIntro';
import logger from '@/utils/logger';
import i18n from '@/i18n';
import { runBeforeReload } from '@/utils/beforeReload';
import { navigateToAppRoot } from '@/utils/reloadApp';
import { isHomeShowing, useHomeShowing } from './setupWizardActive';
import { useNoticeTurn, useUpdateSlot } from './noticeStore';
import { isMatchLive } from '@/utils/matchTimerSignal';
import { isRecordingSessionActive } from '@/utils/recordingSessionSignal';
import { isReloadPending } from '@/utils/reloadPendingSignal';
import { liftedSurfaceCount } from '@/hooks/useModalHardwareBack';
import {
  buildUpdateNotes,
  currentReleaseSeq,
  notesLanguage,
  type ChangelogRelease,
} from '@/utils/updateNotes';

/**
 * App updates (owner, 2026-12-17 - the 2026-12-02 self-applying reload is gone:
 * it reloaded while a coach was browsing a list).
 *
 * 1. A new version downloads in the background (the browser installs the new
 *    service worker; it waits). Checks: launch, hourly, back from the
 *    background, back online. A failed or stalled check is retried a couple of
 *    times, so the new version is still found in this session.
 * 2. The coach is ASKED: the "Päivitys saatavilla" card with what changed
 *    (buildUpdateNotes: every non-internal release newer than the running one,
 *    merged and capped) and "Päivitä nyt" / "Myöhemmin". It appears only at a
 *    calm moment (isSafeToApplyUpdate: Home in front, no live match or timer, no
 *    recording, no dialog, nothing typed) and hides when the coach leaves Home
 *    or a match goes live. Internal-only updates ask nothing: the browser
 *    applies them at the next cold launch. EXCEPT on Vercel preview builds
 *    (owner, 2026-12-29): there every new version asks, so a tester always knows
 *    when a new test version is in.
 * 3. ONE prompt per update, always to the newest version. "Päivitä nyt" checks
 *    the server once more and waits for a newer worker that is still installing,
 *    then activates the NEWEST waiting worker and reloads once. This keeps the
 *    2026-12-02 fix for "three prompts in a row": a worker installed during an
 *    earlier session (the app left open in the background on Android) used to
 *    be offered as-is, and after it was applied the next check found the newer
 *    deploy and asked again - one prompt per deploy. A newer deploy arriving
 *    while the card is up only refreshes its notes.
 *    The takeover can stall: the browser keeps the OLD worker until every request
 *    it handles has ended, and one hung request on a weak connection (sw.js keeps
 *    a slow page load alive on purpose) can hold it for minutes; a newer worker
 *    can also replace the one that was asked. After CONTROLLER_CHANGE_TIMEOUT_MS
 *    the page therefore reloads anyway (owner, 2026-12-31): the old worker fetches
 *    pages from the network first, so the reload opens the new version, and the
 *    new worker takes over later. Such a page is not asked about the version it
 *    already runs (RELOADED_FOR_UPDATE_KEY). There is no reload loop: only a tap
 *    on "Päivitä nyt" starts a reload.
 *    Without a connection (serverAnswers) that reload would only open the old
 *    version again from the cache, so the page stays as it is and the card says to
 *    try again in a moment. The takeover may still come later and then reloads.
 * 4. "Myöhemmin" hides the card for the rest of this session; it asks again
 *    at the next launch or when the app returns after at least LATER_REARM_MS
 *    in the background (a quick app switch keeps it hidden).
 * 5. Nothing here reloads by itself. Not even when another tab activated the new
 *    version: the card then offers the reload. Elsewhere one thing does: a return
 *    after an hour in the background (useAppResume), and that opens the new version.
 *    No card comes up in the moment before it (isReloadPending).
 * 6. "Päivitetty" (owner, 2026-12-29): the card only comes up while the OLD
 *    version is open. An online launch loads the newest pages straight away
 *    (sw.js is network-first), so many coaches never got it. Then the running release's notes the coach has NOT seen show once on
 *    Home, at the same calm moment, with "Selvä". Notes count as seen when the
 *    coach ANSWERS the card or this note (NOTES_SEEN_KEY; owner, 2027-01-01).
 *    Being on screen is not enough: a card could be up for a second before the
 *    reload after a long time in the background, and its news was then lost. The note goes
 *    before a waiting card and before the Treenit intro; never two at once.
 */

/** The last release this device has run; advances at every launch (the Treenit intro reads it). */
export const SEEN_RELEASE_KEY = 'matchops_update_seen_release';

/**
 * The newest release whose notes the coach has answered on this device. Missing (a
 * fresh install, or the first launch of the version that added it): starts from
 * the running release without a note. The versions before it did not record
 * whether the card was seen, so a note there could repeat what the card said.
 */
export const NOTES_SEEN_KEY = 'matchops_update_notes_seen';

/** While an update waits, how often to look for a calm moment to ask (a dialog closing has no event). */
export const PENDING_CHECK_MS = 10_000;

/** How long to wait for the new worker to take over after "Päivitä nyt". */
export const CONTROLLER_CHANGE_TIMEOUT_MS = 10_000;

/**
 * How long the server has to answer before the reload that does not wait for the
 * takeover. As long as sw.js waits for a page before it opens the cached one
 * (NAVIGATION_NETWORK_TIMEOUT_MS): slower than that, the reload would open the old version.
 */
export const SERVER_ANSWER_TIMEOUT_MS = 3_000;

/**
 * Set for this tab when "Päivitä nyt" reloaded without the new worker in control:
 * the page is new, its worker still waits and takes over at some later moment.
 * Neither is news to the coach. Cleared when a newer version is downloaded.
 */
export const RELOADED_FOR_UPDATE_KEY = 'matchops.reloadedForUpdate';

/** How long to wait for a newer worker that is still installing. */
const INSTALL_WAIT_MS = 30_000;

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

/**
 * "Myöhemmin" lasts for the session: it asks again at the next launch, or when
 * the app comes back after being in the background at least this long. A quick
 * switch to another app (a message, the camera) does not count as a new session.
 */
export const LATER_REARM_MS = 30 * 60_000;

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
  return liftedSurfaceCount() > 0 || visibleDialogOpen();
}

function visibleDialogOpen(): boolean {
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

export type UpdateBlocker = 'not-home' | 'match-live' | 'recording' | 'dialog-open' | 'typing' | 'reloading';

/** Why an update cannot apply right now (empty = safe). Also the debug aid. */
export function updateBlockers(): UpdateBlocker[] {
  const blockers: UpdateBlocker[] = [];
  if (!isHomeShowing()) blockers.push('not-home');
  if (isMatchLive()) blockers.push('match-live');
  if (isRecordingSessionActive()) blockers.push('recording');
  if (dialogOpen()) blockers.push('dialog-open');
  if (typing()) blockers.push('typing');
  if (isReloadPending()) blockers.push('reloading');
  return blockers;
}

/**
 * A calm moment: Home in front (no match view), no live match or recording, no
 * dialog open, nothing being typed. The update prompt appears only then; other
 * prompts (the Treenit intro) use it too. Nothing reloads on it.
 */
export function isSafeToApplyUpdate(): boolean {
  return updateBlockers().length === 0;
}

function readSeq(key: string): number | null {
  try {
    // eslint-disable-next-line no-restricted-globals -- per-device UI marker, not app data
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const seq = Number(raw);
    return Number.isInteger(seq) && seq >= 0 ? seq : null;
  } catch {
    return null;
  }
}

function writeSeq(key: string, seq: number): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- per-device UI marker, not app data
    localStorage.setItem(key, String(seq));
  } catch {
    // Unwritable storage: read as missing at the next launch, so no note repeats.
  }
}

/** The coach has answered the notes up to release `seq`. Never moves backwards. */
function markNotesSeen(seq: number): void {
  if (seq > (readSeq(NOTES_SEEN_KEY) ?? 0)) writeSeq(NOTES_SEEN_KEY, seq);
}

function wasReloadedForUpdate(): boolean {
  try {
    return sessionStorage.getItem(RELOADED_FOR_UPDATE_KEY) === '1';
  } catch {
    return false;
  }
}

function setReloadedForUpdate(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(RELOADED_FOR_UPDATE_KEY, '1');
    else sessionStorage.removeItem(RELOADED_FOR_UPDATE_KEY);
  } catch {
    // Unwritable storage: at worst the card asks once more after the reload.
  }
}

/** The server answers now, quickly enough for a reload to open the newest version. */
async function serverAnswers(): Promise<boolean> {
  if (!navigator.onLine) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), SERVER_ANSWER_TIMEOUT_MS);
  });
  // Not handled by the service worker (network only), so it cannot hold the old one back.
  const answer = fetch('/changelog.json?t=' + Date.now(), { cache: 'no-store' }).then(
    (res) => res.ok,
    () => false,
  );
  const answered = await Promise.race([answer, timeout]);
  clearTimeout(timer);
  return answered;
}

/** A Vercel preview build (a test version). Inlined at build time by next.config.ts. */
function isTestVersion(): boolean {
  return process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview';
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

type Offer = {
  /** What changed; undefined = the generic message. */
  notes?: string[];
  /** The newest release the notes cover: seen once the coach has answered the card. */
  upTo?: number;
  /** A preview build with nothing listed: say it is a new test version. */
  testVersion?: boolean;
};

/** The newest deploy's releases (changelog.json, never cached); null when unreadable. */
async function fetchReleases(): Promise<ChangelogRelease[] | null> {
  try {
    const res = await fetch('/changelog.json?t=' + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { releases?: ChangelogRelease[] };
      if (Array.isArray(data.releases)) return data.releases;
    }
  } catch {
    logger.debug('[PWA] Could not fetch changelog');
  }
  return null;
}

/**
 * The prompt's notes: what changed after the running release, up to the newest
 * deploy.
 * - `null`: nothing a coach would see (every newer release is internal, or no
 *   newer release at all): no prompt. Never on a preview build.
 * - no `notes`: the changelog could not be read: the prompt still shows, with
 *   the generic message, so a broken changelog never hides an update.
 */
function buildOffer(releases: ChangelogRelease[] | null): Offer | null {
  const running = currentReleaseSeq();
  const testVersion = isTestVersion();
  if (!running || !releases) return { testVersion };
  // Language from i18n directly (already loaded from localStorage); avoids
  // DataStore initialization conflicts (MATCHOPS-LOCAL-2N).
  const notes = buildUpdateNotes(releases, running, Number.POSITIVE_INFINITY, notesLanguage(i18n.language));
  if (notes) return { notes, upTo: Math.max(...releases.map((r) => r.seq)) };
  return testVersion ? { testVersion } : null;
}

/**
 * An update is on offer and not answered yet (r30): the prompt is up, or waits for its
 * calm moment, or "Päivitä nyt" is reloading - or a "Päivitetty" note is not
 * acknowledged yet. Other prompts that use the calm moment
 * (the Treenit intro) wait for it to be answered - otherwise they open on top of it,
 * the card being role="status" and not a dialog. "Myöhemmin" ends it for the session.
 */
let updateOffered = false;
export function isUpdatePromptActive(): boolean {
  return updateOffered;
}

/**
 * The update card or the "Päivitetty" note is on screen right now. Narrower than
 * isUpdatePromptActive: an offer that still waits for Home does not count, so the
 * install prompt can show on the sign-in screen.
 */
let updateCardOnScreen = false;
export function isUpdateCardOnScreen(): boolean {
  return updateCardOnScreen;
}

/** Once shown, the prompt stays up while the coach is on Home and no match or recording runs. */
function promptMayStay(): boolean {
  return isHomeShowing() && !isMatchLive() && !isRecordingSessionActive();
}

/**
 * Another tab activated the new version while this page was open: the Home card
 * offers the reload (handleControllerChange), so the manual check says the same.
 * Reset when the component unmounts.
 */
let versionTakenOver = false;

/** How long the manual check waits for a worker that is still installing. */
export const MANUAL_INSTALL_WAIT_MS = 30_000;

/**
 * What Settings' "Tarkista päivitykset" found (T19, r35 rule 30). Settings shows
 * one toast per outcome; the classification is the Home card's (buildOffer),
 * so the toast and the card never disagree.
 */
export type UpdateCheckOutcome =
  /** The browser has no service worker support. */
  | 'unsupported'
  /** No registration (the app has not registered its worker in this browser). */
  | 'no-registration'
  /** registration.update() failed or timed out (offline, the preview login wall). */
  | 'check-failed'
  /** Nothing installing or waiting (also a byte-identical sw.js). */
  | 'up-to-date'
  /** A visible update waits (now or from before), or already took over: the Home card offers it. */
  | 'update-ready'
  /** Only internal releases are newer: no Home card, applies at the next launch. */
  | 'internal-update'
  /** The new worker's install failed (it ended redundant). */
  | 'install-failed'
  /** Still installing after MANUAL_INSTALL_WAIT_MS: the Home card follows when it is done. */
  | 'still-installing';

/** One manual update check, for Settings: check the server, wait for an install, classify. */
export async function checkForUpdateNow(): Promise<UpdateCheckOutcome> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  let reg: ServiceWorkerRegistration | undefined;
  try {
    reg = await navigator.serviceWorker.getRegistration();
  } catch (error) {
    logger.error('[PWA] Manual check - could not read the registration', error);
    return 'no-registration';
  }
  if (!reg) return 'no-registration';
  try {
    await updateWithTimeout(reg);
  } catch (error) {
    logger.warn('[PWA] Manual check - update() failed', error);
    return 'check-failed';
  }
  const installing = reg.installing;
  if (installing) {
    await waitForInstall(installing, MANUAL_INSTALL_WAIT_MS);
    if (installing.state === 'installing') return 'still-installing';
    // A failed install with no older download waiting: a newer version exists
    // but did not install - never "up to date" (Q6).
    if (installing.state === 'redundant' && !reg.waiting && !versionTakenOver) return 'install-failed';
  }
  if (versionTakenOver) return 'update-ready';
  if (!reg.waiting) return 'up-to-date';
  const releases = await fetchReleases();
  const offer = buildOffer(releases);
  // The waiting worker is the version this page already runs: reloaded for it, or
  // (the page reloaded by itself after a long pause) no release newer than this one.
  const running = currentReleaseSeq();
  const noneNewer = !!running && !!releases && releases.length > 0 && releases.every((r) => r.seq <= running);
  if (!offer?.notes && (wasReloadedForUpdate() || (!offer && noneNewer))) return 'up-to-date';
  return offer ? 'update-ready' : 'internal-update';
}

/** While `active`: a window lies over Home (most say so nowhere but in the page itself). */
function useWindowOverHome(active: boolean): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!active) return;
    const read = () => setOver(visibleDialogOpen());
    const observer = new MutationObserver(read);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden'],
    });
    const first = setTimeout(read, 0);
    return () => {
      clearTimeout(first);
      observer.disconnect();
    };
  }, [active]);
  return active && over;
}

export default function ServiceWorkerRegistration() {
  const homeShowing = useHomeShowing();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [phase, setPhase] = useState<UpdatePromptPhase>('available');
  const [dismissed, setDismissed] = useState(false);
  const [shown, setShown] = useState(false);
  // "Päivitä nyt" could not open the new version (no connection): say so on the card.
  const [notReady, setNotReady] = useState(false);
  const applyRef = useRef<() => void>(() => {});
  // "Päivitetty": notes of the running release the coach has not seen yet.
  const [updatedNote, setUpdatedNote] = useState<string[] | null>(null);
  // Unseen notes may exist and the changelog has not been read yet.
  const noteUndecidedRef = useRef(false);

  const decideUpdatedNote = useCallback((releases: ChangelogRelease[] | null) => {
    // Unreadable: undecided and unseen, so a later launch tries again.
    if (!releases || !noteUndecidedRef.current) return;
    noteUndecidedRef.current = false;
    const current = currentReleaseSeq();
    const notes = buildUpdateNotes(releases, readSeq(NOTES_SEEN_KEY) ?? current, current, notesLanguage(i18n.language));
    if (notes) setUpdatedNote(notes);
    else markNotesSeen(current); // Internal releases only.
  }, []);

  // Launch bookkeeping, and the "Päivitetty" note when notes were missed.
  useEffect(() => {
    const current = currentReleaseSeq();
    if (!current) return;
    const seen = readSeq(SEEN_RELEASE_KEY);
    // r25 "Uutta: Treenit": decide (once per device, before the release marker below is
    // written) whether an existing coach gets the intro on Home. The release that brings
    // the intro is also the first with NOTES_SEEN_KEY, so it never gets a "Päivitetty"
    // note as well.
    noteLaunchForTreenitIntro(seen);
    if (seen === null || current > seen) writeSeq(SEEN_RELEASE_KEY, current);

    const notesSeen = readSeq(NOTES_SEEN_KEY);
    if (notesSeen === null) {
      writeSeq(NOTES_SEEN_KEY, current);
      return;
    }
    if (notesSeen >= current) return;
    let disposed = false;
    noteUndecidedRef.current = true;
    void fetchReleases().then((releases) => {
      if (!disposed) decideUpdatedNote(releases);
    });
    return () => {
      disposed = true;
    };
  }, [decideUpdatedNote]);

  // --- Service worker: download in the background, ask before applying ---
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      logger.log('[PWA] Service Worker is not supported or not in browser.');
      return;
    }

    let disposed = false;
    let registration: ServiceWorkerRegistration | null = null;
    // A first install claims the page too (clients.claim) - that controllerchange
    // is not an update.
    let hadController = !!navigator.serviceWorker.controller;
    // The new version already controls this page (another tab activated it):
    // "Päivitä nyt" only has to reload.
    let takenOver = false;
    let applying = false;
    // The worker "Päivitä nyt" asked to take over. If it does so only after the
    // timeout gave up, it is still the coach's request: reload, do not ask again.
    let requestedWorker: ServiceWorker | null = null;
    let reloading = false;
    let offerToken = 0;
    let applyTimer: ReturnType<typeof setTimeout> | null = null;
    let updateInterval: ReturnType<typeof setInterval> | null = null;
    const retryTimers = new Set<ReturnType<typeof setTimeout>>();

    const reload = () => {
      if (reloading) return;
      reloading = true;
      logger.log('[PWA] Applying the update - reloading');
      // Save what is still in the autosave delay first (review 9.3) - capped.
      void runBeforeReload().finally(() => navigateToAppRoot());
    };

    /**
     * A new version waits (or already controls the page): put up the prompt, or
     * refresh the notes of the one already up. There is only ever one prompt.
     */
    const refreshOffer = async (reason: string) => {
      if (disposed || reloading) return;
      if (!takenOver && !registration?.waiting) return;
      const token = ++offerToken;
      const releases = await fetchReleases();
      if (disposed || token !== offerToken) return;
      // Missed notes first: the card's answer marks everything up to its newest seen.
      decideUpdatedNote(releases);
      const result = buildOffer(releases);
      if (wasReloadedForUpdate() && !result?.notes) {
        logger.log(`[PWA] The waiting version (${reason}) is the one this page already runs - no prompt`);
        return;
      }
      if (!result && !takenOver) {
        logger.log(`[PWA] Update waiting (${reason}) is internal-only - no prompt; applies at the next launch`);
        // A newer, visible update may have come and gone (Later, then an internal
        // deploy on top): keep an offer already made.
        return;
      }
      logger.log(`[PWA] Update waiting (${reason}) - asking`);
      if (takenOver) versionTakenOver = true;
      setOffer(result ?? {});
    };

    /** "Päivitä nyt": straight to the newest version, one reload. */
    const applyNow = async () => {
      if (disposed || applying || reloading) return;
      if (takenOver) {
        reload();
        return;
      }
      const reg = registration;
      if (!reg) return;
      applying = true;
      setNotReady(false);
      setPhase('updating');
      const giveUp = (message: string, error?: unknown, hint = true) => {
        applying = false;
        if (disposed) return;
        // Back to "Päivitä nyt", with a short note to try again in a moment.
        setPhase('available');
        if (hint) setNotReady(true);
        logger.warn(message, error);
      };
      try {
        // A worker that has waited since an earlier session may be outdated: look
        // for the newest deploy first. Time-limited: a stalled check must not
        // keep the button spinning.
        if (navigator.onLine) {
          await updateWithTimeout(reg).catch(() => undefined);
        }
        if (reg.installing) await waitForInstall(reg.installing, INSTALL_WAIT_MS);
        if (disposed) return;
        if (takenOver) {
          reload();
          return;
        }
        const worker = reg.waiting;
        if (!worker) {
          giveUp('[PWA] No waiting version any more - nothing to apply', undefined, false);
          setOffer(null);
          return;
        }
        logger.log('[PWA] Activating the newest version');
        requestedWorker = worker;
        worker.postMessage({ type: 'SKIP_WAITING' });
        applyTimer = setTimeout(() => {
          applyTimer = null;
          if (disposed) return;
          // It did take over, but the controllerchange event was missed: reload anyway.
          if (navigator.serviceWorker.controller === worker) {
            reload();
            return;
          }
          // Did not take over (the old worker may still be finishing a request):
          // open the new version by reloading. Offline that would only open the old
          // one again: the prompt stays, and the next launch applies the update.
          void serverAnswers().then((answers) => {
            if (disposed || reloading) return;
            if (!answers) {
              giveUp('[PWA] New version did not take over in time, and the server does not answer');
              return;
            }
            logger.warn('[PWA] New version did not take over in time - reloading anyway');
            setReloadedForUpdate(true);
            reload();
          });
        }, CONTROLLER_CHANGE_TIMEOUT_MS);
      } catch (error) {
        giveUp('[PWA] Applying the update failed', error);
      }
    };
    applyRef.current = () => {
      void applyNow();
    };

    /**
     * Look for a new version. A failed or stalled check (no network yet when the
     * phone wakes the app) is tried again after CHECK_RETRY_DELAYS_MS when
     * `retry` is set, so the update is still found in this session.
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
          () => refreshOffer('retry'),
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
      if (applying || (requestedWorker && navigator.serviceWorker.controller === requestedWorker)) {
        // Ours: the coach tapped "Päivitä nyt" (also when it took over late).
        if (applyTimer) clearTimeout(applyTimer);
        applyTimer = null;
        reload();
        return;
      }
      // Another tab activated the new version. Never reload by itself: offer it.
      // (After a reload that did not wait for the takeover this is that takeover:
      // refreshOffer then stays silent, and so does the manual check.)
      takenOver = true;
      if (!wasReloadedForUpdate()) versionTakenOver = true;
      void refreshOffer('taken-over');
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    let hiddenAt: number | null = null;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        hiddenAt = Date.now();
        return;
      }
      // Back after a long time in the background: a new session, so "Myöhemmin"
      // has run out. A quick app switch keeps it.
      if (hiddenAt !== null && Date.now() - hiddenAt >= LATER_REARM_MS) setDismissed(false);
      hiddenAt = null;
      if (!registration) return;
      const reg = registration;
      void checkForUpdates(reg, 'visibility-change', true).then(() => refreshOffer('resume'));
    };
    const handleOnline = () => {
      if (!registration) return;
      const reg = registration;
      void checkForUpdates(reg, 'online-event').then(() => refreshOffer('online'));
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
              logger.log('[PWA] New version downloaded');
              setReloadedForUpdate(false); // Newer than the page: news again.
              void refreshOffer('installed');
            }
          };
        };

        // Hourly in prod (battery), every minute in dev.
        const isDev = process.env.NODE_ENV === 'development';
        updateInterval = setInterval(() => {
          void checkForUpdates(reg, 'periodic');
        }, isDev ? 60_000 : 60 * 60_000);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('online', handleOnline);

        // Launch: a version downloaded in an earlier session may already wait -
        // ask about it (the notes already cover the newest deploy, and "Päivitä
        // nyt" looks for it first). Then look for a newer version.
        if (reg.waiting) void refreshOffer('launch');
        void checkForUpdates(reg, 'initial', true).then(() => refreshOffer('launch'));
      })
      .catch((error) => {
        logger.error('[PWA] Service Worker registration failed: ', error);
      });

    return () => {
      disposed = true;
      versionTakenOver = false;
      applyRef.current = () => {};
      if (applyTimer) clearTimeout(applyTimer);
      retryTimers.forEach((timer) => clearTimeout(timer));
      retryTimers.clear();
      if (updateInterval) clearInterval(updateInterval);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [decideUpdatedNote]);

  // The offer for the other prompts (isUpdatePromptActive).
  useEffect(() => {
    updateOffered = !!updatedNote || (!!offer && !dismissed);
    return () => {
      updateOffered = false;
    };
  }, [offer, dismissed, updatedNote]);

  // --- When the prompt may show: a calm moment first; then it stays on Home ---
  const waiting = !!updatedNote || (!!offer && !dismissed && phase === 'available');
  useEffect(() => {
    if (!waiting) return;
    const evaluate = () => {
      setShown((prev) => {
        const next = prev ? promptMayStay() : isSafeToApplyUpdate();
        if (!next && !prev) logger.debug(`[PWA] Update prompt waits: ${updateBlockers().join(', ')}`);
        return next;
      });
    };
    // Deferred a tick so the effect body sets no state; then re-checked while
    // waiting (a dialog closing or a match ending has no event here).
    const first = setTimeout(evaluate, 0);
    const poll = setInterval(evaluate, PENDING_CHECK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
    };
  }, [waiting, homeShowing, updatedNote]);

  const onScreen = waiting && shown && homeShowing;

  // The card on screen, for the install prompt (isUpdateCardOnScreen).
  const cardOnScreen = onScreen || (phase === 'updating' && !!offer && !dismissed);
  useEffect(() => {
    updateCardOnScreen = cardOnScreen;
    return () => {
      updateCardOnScreen = false;
    };
  }, [cardOnScreen]);

  // The card's place: in Home's notices under the header, before every other
  // card there. With a window open over Home, or Home gone while "Päivitetään…",
  // it lies on top instead, so it is never hidden.
  useNoticeTurn('update', cardOnScreen);
  const slot = useUpdateSlot();
  const windowOver = useWindowOverHome(cardOnScreen && slot !== null);
  const docked = slot !== null && homeShowing && !windowOver;
  const place = (card: ReactElement) => (docked ? createPortal(card, slot) : card);

  // Every answer also marks the notes seen; without one they come back as "Päivitetty".
  const offerUpTo = offer?.upTo;
  const later = useCallback(() => {
    logger.log('[PWA] Update postponed for this session');
    if (offerUpTo) markNotesSeen(offerUpTo);
    setDismissed(true);
    setShown(false);
  }, [offerUpTo]);
  const updateNow = useCallback(() => {
    if (offerUpTo) markNotesSeen(offerUpTo);
    applyRef.current();
  }, [offerUpTo]);
  const acknowledge = useCallback(() => {
    markNotesSeen(currentReleaseSeq());
    setUpdatedNote(null);
    setShown(false); // A waiting card finds its own calm moment.
  }, []);

  if (updatedNote && phase !== 'updating') {
    return onScreen
      ? place(<UpdateBanner phase="updated" notes={updatedNote} onUpdate={updateNow} onLater={acknowledge} docked={docked} />)
      : null;
  }
  if (!offer || dismissed) return null;
  // While updating the card stays (the reload follows); otherwise only on Home.
  if (phase !== 'updating' && !(shown && homeShowing)) return null;
  return place(
    <UpdateBanner
      phase={phase}
      notes={offer.notes}
      testVersion={offer.testVersion}
      notReady={notReady && phase === 'available'}
      onUpdate={updateNow}
      onLater={later}
      docked={docked}
    />,
  );
}
