'use client';

/**
 * Samsung Internet force-dark notice (owner 2026-12-16).
 *
 * Samsung Internet's default dark mode repaints pages that are already dark:
 * orange buttons turn maroon, navy turns black, green turns dark green. No
 * page-side switch stops it (`color-scheme: dark` and `only dark` were tested
 * on the owner's phone; Samsung DevRel: "no way for developers to bypass").
 * The only mitigation is to tell the coach: open the app in Chrome, or turn
 * the browser setting off.
 *
 * Detection: force dark is paint-only, so computed styles keep the original
 * colours and `prefers-color-scheme` reports LIGHT while the page is being
 * darkened. The signal is therefore the `SamsungBrowser` user-agent token AND
 * not prefers-dark. Prefers-dark = true means the coach already let sites use
 * their own theme, so the colours are right and the notice stays hidden.
 *
 * The dismissal is device-local, like the other `matchops_*` view keys: it
 * never syncs and never lands in a backup.
 */

import logger from '@/utils/logger';

export const SAMSUNG_DARK_NOTICE_DISMISSED_KEY = 'matchops_samsung_dark_notice_dismissed';

const SAMSUNG_BROWSER_UA = /SamsungBrowser/i;

export interface SamsungDarkNoticeEnv {
  userAgent: string;
  prefersDark: boolean;
  dismissed: boolean;
}

/** Pure decision: Samsung Internet, reporting light, not dismissed. */
export function shouldShowSamsungDarkNotice(env: SamsungDarkNoticeEnv): boolean {
  return SAMSUNG_BROWSER_UA.test(env.userAgent) && !env.prefersDark && !env.dismissed;
}

export function isSamsungDarkNoticeDismissed(): boolean {
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local view flag, never synced
    return localStorage.getItem(SAMSUNG_DARK_NOTICE_DISMISSED_KEY) === '1';
  } catch {
    // Unreadable storage: treat as not dismissed; the card is closable anyway.
    return false;
  }
}

export function dismissSamsungDarkNotice(): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local view flag, never synced
    localStorage.setItem(SAMSUNG_DARK_NOTICE_DISMISSED_KEY, '1');
  } catch (error) {
    logger.warn('[samsungDarkNotice] could not remember the dismissal', {
      name: error instanceof Error ? error.name : 'unknown',
    });
  }
}

/** Reads the live browser state. Server render / no window → never show. */
export function readSamsungDarkNoticeEnv(): SamsungDarkNoticeEnv | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  let prefersDark = false;
  try {
    prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    prefersDark = false;
  }
  return {
    userAgent: navigator.userAgent ?? '',
    prefersDark,
    dismissed: isSamsungDarkNoticeDismissed(),
  };
}

/**
 * Android intent link that opens the current page in Chrome. If Chrome is not
 * installed, Samsung Internet follows `browser_fallback_url` back to the same
 * page. Returns null when the location cannot be turned into a link (the
 * caller then hides the button).
 */
export function buildOpenInChromeUrl(
  loc: Pick<Location, 'protocol' | 'host' | 'pathname' | 'search' | 'href'>,
): string | null {
  try {
    if (!loc.host || !loc.href) return null;
    // The page's own scheme (https in production; http on a LAN dev server).
    const scheme = loc.protocol === 'https:' ? 'https' : loc.protocol === 'http:' ? 'http' : null;
    if (!scheme) return null;
    const fallback = encodeURIComponent(loc.href);
    // The hash is left out: '#' starts the intent's parameters. The app uses no
    // hash routes, so Chrome opening the plain page is the same page.
    return `intent://${loc.host}${loc.pathname}${loc.search}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
  } catch {
    return null;
  }
}
