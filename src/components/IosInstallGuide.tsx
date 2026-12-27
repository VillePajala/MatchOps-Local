'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Trans, useTranslation } from 'react-i18next';
import { iosSafariMajorVersion, shouldOfferIosHomeScreenGuide, shouldSuggestOpenInSafari } from '@/utils/platform';
import { Z_LAYER } from '@/styles/modalStyles';

/**
 * "Add to Home Screen" for iPhone Safari (iOS readiness audit D2).
 *
 * iOS never fires beforeinstallprompt, so there is no install dialog to call:
 * the coach has to find Safari's own menu. This file has the step-by-step
 * bottom sheet (only this Safari's menu: iOS 26 "⋯ → Jaa" or iOS 18 "Jaa") and
 * the device check.
 *
 * Shown by itself by the install overlay (InstallPrompt, on every screen
 * including sign-in; once per tab session after "Continue in Safari") and
 * opened from Settings → About. Offered only in Safari on iOS in a browser tab
 * (shouldOfferIosHomeScreenGuide): never on Android, in the Play app (TWA), in
 * a native shell or once opened from the home screen.
 */

/** Nothing to subscribe to: the device does not change during a visit. */
const noSubscribe = () => () => {};

/**
 * Whether this device should see the guide at all. The server render (no
 * navigator) and hydration say no, so the first paint never flashes it.
 */
export function useIosInstallGuideAvailable(): boolean {
  return useSyncExternalStore(noSubscribe, shouldOfferIosHomeScreenGuide, () => false);
}

/**
 * Whether this is an iPhone or iPad in another browser or an in-app browser,
 * where the coach first has to open the page in Safari. Same hydration rule as
 * above: the server render says no.
 */
export function useOpenInSafariSuggested(): boolean {
  return useSyncExternalStore(noSubscribe, shouldSuggestOpenInSafari, () => false);
}

/** Safari's own Share glyph (a square with an arrow up), inline in step 1. */
function ShareGlyph() {
  return (
    <span
      className="mx-0.5 inline-grid h-7 w-7 place-items-center rounded-lg bg-white/10 align-middle text-sky-300"
      aria-hidden="true"
      data-testid="ios-install-share-glyph"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v12" />
        <path d="M8 7l4-4 4 4" />
        <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
      </svg>
    </span>
  );
}

interface IosInstallGuideSheetProps {
  onClose: () => void;
  /**
   * The coach has no session yet: the sheet says to add the app FIRST and sign
   * in only in the home-screen app (it does not share Safari's storage), and
   * the last step is "sign in or create an account". Signed in, the last step
   * is "sign in again with the same email".
   */
  signedOut?: boolean;
  /**
   * Opened by itself (the install overlay, C20) rather than from Settings: the
   * button is "Continue in Safari" instead of "Close", and signed out a small
   * note says what continuing in Safari costs (a second sign-in later).
   */
  fromPrompt?: boolean;
}

/**
 * The Add to Home Screen bottom sheet (C20): a title, one line of why, the
 * three steps for THIS Safari only (iOS 26 has the "⋯" menu; 18 and earlier
 * the Share button in the bottom bar), and one button. Used by the install
 * overlay on every screen (sign-in included) and by Settings → About.
 */
export function IosInstallGuideSheet({ onClose, signedOut = false, fromPrompt = false }: IosInstallGuideSheetProps) {
  const { t } = useTranslation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Only the menu this Safari has. An unknown version (no "Version/" token)
  // gets the current menu, iOS 26.
  const version = iosSafariMajorVersion();
  const legacyMenu = version !== null && version < 26;
  const bold = { b: <strong className="font-semibold text-ink" /> };

  const steps: React.ReactNode[] = [
    legacyMenu ? (
      <Trans
        key="share"
        i18nKey="iosInstall.ios18ShareStep"
        t={t}
        defaults="Press the Share button <icon/> in the bottom bar."
        components={{ icon: <ShareGlyph /> }}
      />
    ) : (
      t('iosInstall.ios26ShareStep', 'Press the three-dot button (⋯) next to the address bar and choose Share.')
    ),
    legacyMenu ? (
      <Trans key="add" i18nKey="iosInstall.ios18AddStep" t={t} defaults="Choose <b>Add to Home Screen</b>." components={bold} />
    ) : (
      <Trans
        key="add"
        i18nKey="iosInstall.ios26AddStep"
        t={t}
        defaults="Choose <b>Add to Home Screen</b>, leave the Open as Web App option on and press Add."
        components={bold}
      />
    ),
    signedOut
      ? t('iosInstall.openSignedOut', 'Open MatchOps from its Home Screen icon and sign in or create an account.')
      : t(
          'iosInstall.openSignedIn',
          'Open MatchOps from its Home Screen icon and sign in again with the same email address. Your games and players load from your account.',
        ),
  ];

  const title = signedOut
    ? t('iosInstall.promptTitle', 'Add MatchOps to your Home Screen first, then sign in')
    : t('iosInstall.title', 'Add MatchOps to the Home Screen');
  const intro = signedOut
    ? t('iosInstall.promptIntro', 'Then MatchOps opens from its icon, and you stay signed in.')
    : t('iosInstall.intro', 'Then MatchOps opens from its icon full screen, like your other apps.');

  // Portalled to <body>, so no transformed or z-indexed parent can trap the
  // sheet under the tab bar. Anchored to the bottom and capped in height, so at
  // normal text size the wordmark above stays visible.
  return createPortal(
    <div
      className={`fixed inset-0 ${Z_LAYER.modalNested} flex items-end justify-center bg-black/60`}
      onClick={onClose}
      data-testid="ios-install-guide-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ios-install-guide-title"
        className="s1-sheet w-full max-w-md max-h-[92svh] overflow-y-auto rounded-t-[28px] px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))] font-ui text-ink antialiased"
        onClick={(e) => e.stopPropagation()}
        data-testid="ios-install-guide"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
        <h2
          id="ios-install-guide-title"
          className="font-display text-[1.625rem] font-bold leading-[1.1] tracking-[0.005em] text-ink"
        >
          {title}
        </h2>
        <p className="mt-2 text-[0.9375rem] leading-snug text-ink-2">{intro}</p>
        <ol className="mt-4 space-y-2.5" data-testid="ios-install-steps">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-3 text-base leading-snug text-ink">
              <span
                className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-full bg-white/10 text-sm font-bold text-action"
                aria-hidden="true"
              >
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 min-h-12 w-full rounded-full border border-white/20 px-4 text-base font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="ios-install-guide-close"
        >
          {fromPrompt ? t('iosInstall.continueInSafari', 'Continue in Safari') : t('iosInstall.close', 'Close')}
        </button>
        {fromPrompt && signedOut && (
          <p className="mt-2 text-center text-[0.8125rem] leading-snug text-ink-3" data-testid="ios-install-safari-note">
            {t(
              'iosInstall.safariNote',
              'If you create your account in Safari, sign in again when you open MatchOps from the Home Screen.',
            )}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
