'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { iosSafariMajorVersion, shouldOfferIosHomeScreenGuide, shouldSuggestOpenInSafari } from '@/utils/platform';
import { Z_LAYER } from '@/styles/modalStyles';

/**
 * "Add to Home Screen" for iPhone Safari (iOS readiness audit D2).
 *
 * iOS never fires beforeinstallprompt, so there is no install dialog to call:
 * the coach has to find Safari's own menu. This file has the step-by-step
 * sheet (both menus: iOS 26 "⋯ → Jaa" and iOS 18 "Jaa") and the device check.
 *
 * Opened from the install overlay's "Install" button (InstallPrompt, the same
 * overlay Android shows, on every screen including sign-in) and from
 * Settings → About. Offered only in Safari on iOS in a browser tab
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

type Steps = { title: string; steps: string[] };

/**
 * The step-by-step sheet. `signedOut`: the coach has no session yet, so the
 * last step tells them to create the account or sign in in the home-screen
 * app (it does not share Safari's storage), not to sign in "again".
 */
export function IosInstallGuideSheet({ onClose, signedOut = false }: { onClose: () => void; signedOut?: boolean }) {
  const { t } = useTranslation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ios26: Steps = {
    title: t('iosInstall.ios26Title', 'iOS 26'),
    steps: [
      t('iosInstall.ios26Step1', 'Press the three-dot button (⋯) next to the address bar.'),
      t('iosInstall.ios26Step2', 'Choose Share.'),
      t('iosInstall.ios26Step3', 'Scroll down and choose Add to Home Screen.'),
      t('iosInstall.ios26Step4', 'Leave the Open as Web App option on and press Add.'),
    ],
  };
  const ios18: Steps = {
    title: t('iosInstall.ios18Title', 'iOS 18 and earlier'),
    steps: [
      t('iosInstall.ios18Step1', 'Press the Share icon (a square with an arrow pointing up).'),
      t('iosInstall.ios18Step2', 'Scroll down and choose Add to Home Screen.'),
      t('iosInstall.ios18Step3', 'Press Add.'),
    ],
  };
  // The menu this Safari has comes first; the other stays for a second phone.
  const version = iosSafariMajorVersion();
  const sections = version !== null && version < 26 ? [ios18, ios26] : [ios26, ios18];

  // Portalled to <body>, so no transformed or z-indexed parent can trap the
  // sheet under the tab bar.
  return createPortal(
    <div
      className={`fixed inset-0 ${Z_LAYER.modalNested} flex items-end justify-center bg-black/70`}
      onClick={onClose}
      data-testid="ios-install-guide-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ios-install-guide-title"
        className="s1-sheet w-full max-w-md max-h-[85vh] overflow-y-auto rounded-t-[28px] px-5 pt-3 pb-[max(24px,env(safe-area-inset-bottom))] font-ui text-ink antialiased"
        onClick={(e) => e.stopPropagation()}
        data-testid="ios-install-guide"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
        <h2 id="ios-install-guide-title" className="font-display text-2xl font-bold leading-tight text-ink">
          {t('iosInstall.title', 'Add MatchOps to the Home Screen')}
        </h2>
        <p className="mt-2 text-[15px] leading-snug text-ink-2">
          {t('iosInstall.intro', 'Then MatchOps opens from its icon full screen, like your other apps.')}
        </p>
        {sections.map((section) => (
          <section key={section.title} className="mt-4 rounded-2xl s1-raised px-4 py-3">
            <h3 className="text-[13px] font-bold tracking-[0.04em] text-ink-3">{section.title}</h3>
            <ol className="mt-2 space-y-1.5">
              {section.steps.map((step, i) => (
                <li key={step} className="flex gap-3 text-[15px] leading-snug text-ink">
                  <span className="grid h-6 w-6 flex-shrink-0 place-items-center rounded-full bg-action text-[13px] font-bold text-carbon" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="pt-0.5">{step}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
        <p className="mt-4 text-[15px] leading-snug text-ink-2">
          {signedOut
            ? t('iosInstall.afterSignedOut', 'Then open MatchOps from its Home Screen icon and create your account or sign in only there.')
            : t('iosInstall.after', 'Then open MatchOps from its Home Screen icon and sign in again with the same email. Your games and players load from your account.')}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 h-12 w-full rounded-full s1-raised text-base font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="ios-install-guide-close"
        >
          {t('iosInstall.close', 'Close')}
        </button>
      </div>
    </div>,
    document.body,
  );
}
