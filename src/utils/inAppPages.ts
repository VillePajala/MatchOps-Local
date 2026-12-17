/**
 * The app's own text pages (Tietosuojakäytäntö, Käyttöehdot, the families' voice
 * notes page) open in the SAME view and come back with "← Takaisin" (r28 O1).
 *
 * WHY NOT A NEW TAB. In the installed app (PWA / the Play Store TWA) a
 * `target="_blank"` link opens a separate window with no history: the page had
 * no way back, and the phone's back button closed that window - it looked like
 * the app closing. A same-view link keeps one history, so the phone's back
 * returns to the app and the page's own back bar can do the same.
 *
 * WHY A FULL PAGE LOAD, NOT A CLIENT-SIDE ROUTE. The links sit in modals that
 * own a hardware-back history entry (useModalHardwareBack). A client-side route
 * would unmount the modal, whose cleanup retires that entry with a deferred
 * `history.back()` - stepping straight back off the page just opened. A plain
 * link leaves the entry where it is: back lands on it, and a browser that kept
 * the app in its back/forward cache shows it exactly as it was (the modal open,
 * its entry under it); otherwise the app starts again on Home.
 *
 * External links (YouTube, maps, Google Play) keep opening outside the app.
 */

/** sessionStorage: when an in-app page link was last followed (ms). */
export const IN_APP_PAGE_KEY = 'matchops.inAppPage';
/** A mark this old no longer counts (a page left open, the app reopened later). */
export const IN_APP_PAGE_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/** Called by an in-app page link as it is followed: the page's back may then step back. */
export function noteInAppPageOpen(): void {
  try {
    sessionStorage.setItem(IN_APP_PAGE_KEY, String(Date.now()));
  } catch {
    // Storage unavailable: the same-origin referrer still tells the page.
  }
}

function sameOriginReferrer(): boolean {
  try {
    return document.referrer !== '' && new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}

function recentMark(): boolean {
  try {
    const at = Number(sessionStorage.getItem(IN_APP_PAGE_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at <= IN_APP_PAGE_MAX_AGE_MS;
  } catch {
    return false;
  }
}

/**
 * Whether this page was opened from inside the app (so `history.back()` returns
 * to it) rather than straight from a link elsewhere (the Play Store listing,
 * the website) - then there is nothing of ours to go back to.
 */
export function cameFromApp(): boolean {
  if (typeof window === 'undefined' || window.history.length < 2) return false;
  return sameOriginReferrer() || recentMark();
}

/** The two ways out (an object so tests can watch them; jsdom cannot navigate). */
export const inAppPageNav = {
  back: (): void => window.history.back(),
  home: (): void => window.location.assign('/'),
};

/** "← Takaisin": back into the app when we came from it, else to the app's start. */
export function leaveInAppPage(): void {
  if (cameFromApp()) inAppPageNav.back();
  else inAppPageNav.home();
}
