'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HiOutlineDevicePhoneMobile, HiOutlineXMark } from 'react-icons/hi2';
import { iosSafariMajorVersion, shouldOfferIosHomeScreenGuide } from '@/utils/platform';
import { Z_LAYER } from '@/styles/modalStyles';

/**
 * "Add to Home Screen" for iPhone Safari (iOS readiness audit D2).
 *
 * iOS never fires beforeinstallprompt, so InstallPrompt cannot help there: the
 * coach has to find Safari's own menu. This file has the step-by-step sheet
 * (both menus: iOS 26 "⋯ → Jaa" and iOS 18 "Jaa"), a quiet card on Home that
 * opens it, and the helpers that decide when to show them.
 *
 * Shown only in Safari on iOS in a browser tab (shouldOfferIosHomeScreenGuide):
 * never on Android, in the Play app (TWA), in a native shell or once opened
 * from the home screen. Closing the Home card is remembered on this device;
 * the sheet stays available from Settings → About.
 *
 * The first screen a signed-out visitor sees (LoginScreen) has its own card,
 * IosInstallStartCard: a home-screen app on iOS keeps its storage apart from
 * Safari, so a coach who signs in in Safari has to sign in again from the icon.
 * Adding first and signing in only in the home-screen app means one sign-in.
 * Its "continue in Safari" is remembered apart from the Home card, which stays
 * as the backup for a coach who skipped it.
 */

const DISMISSED_KEY = 'matchops.iosInstallGuide.dismissed';
const START_DISMISSED_KEY = 'matchops.iosInstallGuide.startDismissed';

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // Storage unavailable: the card is hidden for this visit only.
  }
}

export function isIosInstallCardDismissed(): boolean {
  return readFlag(DISMISSED_KEY);
}

export function dismissIosInstallCard(): void {
  writeFlag(DISMISSED_KEY);
}

export function isIosInstallStartCardDismissed(): boolean {
  return readFlag(START_DISMISSED_KEY);
}

export function dismissIosInstallStartCard(): void {
  writeFlag(START_DISMISSED_KEY);
}

/** Nothing to subscribe to: the device and the stored choice only change through this file. */
const noSubscribe = () => () => {};

/**
 * Whether this device should see the guide at all. The server render (no
 * navigator) and hydration say no, so the first paint never flashes it.
 */
export function useIosInstallGuideAvailable(): boolean {
  return useSyncExternalStore(noSubscribe, shouldOfferIosHomeScreenGuide, () => false);
}

type Steps = { title: string; steps: string[] };

/**
 * The step-by-step sheet. `signedOut` is for the sign-in screen: the coach has
 * no session yet, so the last step tells them to create the account or sign in
 * in the home-screen app, not to sign in "again".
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

  // Portalled to <body>: the Home card sits inside a transformed, z-indexed
  // list, which would otherwise trap the sheet under the tab bar.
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

/**
 * The quiet Home card. Renders nothing off iPhone Safari, in the home-screen
 * app or after the coach has closed it once.
 */
export function IosInstallCard() {
  const { t } = useTranslation();
  const available = useIosInstallGuideAvailable();
  const dismissedEarlier = useSyncExternalStore(noSubscribe, isIosInstallCardDismissed, () => true);
  const [dismissedNow, setDismissedNow] = useState(false);
  const dismissed = dismissedEarlier || dismissedNow;
  const [open, setOpen] = useState(false);

  if (!available || (dismissed && !open)) return null;

  return (
    <>
      {!dismissed && (
        <div className="s1-list flex items-start gap-3 rounded-2xl px-4 py-3" data-testid="ios-install-card">
          <HiOutlineDevicePhoneMobile className="mt-0.5 h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold leading-snug text-ink">
              {t('iosInstall.cardTitle', 'Add MatchOps to the Home Screen')}
            </p>
            <p className="mt-0.5 text-sm leading-snug text-ink-2">
              {t('iosInstall.cardBody', 'Then MatchOps opens from its icon full screen, without the Safari bars.')}
            </p>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="mt-2 -ml-1 rounded-full px-1 py-1 text-sm font-semibold text-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="ios-install-card-open"
            >
              {t('iosInstall.showGuide', 'Show how')}
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              dismissIosInstallCard();
              setDismissedNow(true);
            }}
            aria-label={t('iosInstall.dismissCard', "Don't show again")}
            className="-mr-2 -mt-1 grid h-11 w-11 flex-shrink-0 place-items-center rounded-full text-ink-3 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="ios-install-card-dismiss"
          >
            <HiOutlineXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      )}
      {open && <IosInstallGuideSheet onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The card on the first screen a signed-out visitor sees. Same device rule as
 * the Home card; "Continue in Safari" hides it on this device. Sign-in and
 * sign-up stay right below it: the card asks, it never blocks.
 */
export function IosInstallStartCard() {
  const { t } = useTranslation();
  const available = useIosInstallGuideAvailable();
  const dismissedEarlier = useSyncExternalStore(noSubscribe, isIosInstallStartCardDismissed, () => true);
  const [dismissedNow, setDismissedNow] = useState(false);
  const [open, setOpen] = useState(false);

  if (!available || dismissedEarlier || dismissedNow) return null;

  return (
    <>
      <div className="s1-raised flex items-start gap-3 rounded-2xl px-4 py-3 text-left" data-testid="ios-install-start-card">
        <HiOutlineDevicePhoneMobile className="mt-0.5 h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-snug text-ink">
            {t('iosInstall.startTitle', 'Add MatchOps to the Home Screen first')}
          </p>
          <p className="mt-0.5 text-sm leading-snug text-ink-2">
            {t('iosInstall.startBody', 'Create your account or sign in only in MatchOps opened from the icon. Otherwise you sign in twice.')}
          </p>
          <div className="mt-2 -ml-1 flex flex-wrap gap-x-4">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="min-h-11 rounded-full px-1 text-sm font-semibold text-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="ios-install-start-open"
            >
              {t('iosInstall.showGuide', 'Show how')}
            </button>
            <button
              type="button"
              onClick={() => {
                dismissIosInstallStartCard();
                setDismissedNow(true);
              }}
              className="min-h-11 rounded-full px-1 text-sm font-semibold text-ink-3 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="ios-install-start-dismiss"
            >
              {t('iosInstall.continueInSafari', 'Continue in Safari')}
            </button>
          </div>
        </div>
      </div>
      {open && <IosInstallGuideSheet signedOut onClose={() => setOpen(false)} />}
    </>
  );
}
