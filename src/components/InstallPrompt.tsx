"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonStyle, secondaryButtonStyle, Z_LAYER } from "@/styles/modalStyles";
import logger from "@/utils/logger";
import { getInstallPromptDismissedTime, setInstallPromptDismissed } from "@/utils/appSettings";
import { useOptionalAuth } from "@/contexts/AuthProvider";
import { isUpdateCardOnScreen, updateBlockers } from "./ServiceWorkerRegistration";
import { IosInstallGuideSheet, useIosInstallGuideAvailable, useOpenInSafariSuggested } from "./IosInstallGuide";

// Define proper interfaces for better type safety
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

// Define an interface for iOS navigator with standalone property
interface IosNavigator extends Navigator {
  standalone?: boolean;
}

/**
 * The install prompt.
 *
 * - Android / desktop Chrome: a bottom sheet shown when the browser fires
 *   beforeinstallprompt; "Install" opens the browser's own install dialog,
 *   "Not now" hides it for 24 h.
 * - iPhone / iPad Safari in a browser tab (shouldOfferIosHomeScreenGuide): iOS
 *   has no beforeinstallprompt, so the Add to Home Screen bottom sheet (C20)
 *   shows by itself with this Safari's steps. Signed out it says "add to the
 *   Home Screen first, sign in only then" (the home-screen app does not share
 *   Safari's storage, so a Safari sign-up means a second sign-in there).
 *   "Continue in Safari" (or the backdrop / Escape) hides it for the rest of
 *   the tab session; the next session shows it again.
 * - iPhone / iPad in another browser or an in-app browser (Chrome, Firefox,
 *   Instagram, Facebook...; shouldSuggestOpenInSafari): Add to Home Screen is
 *   possible only in Safari, so the sheet says "open this in Safari" and its
 *   button copies the address to paste there. "Not now" works the same.
 * - Never once installed (standalone: home-screen app, installed PWA, the Play
 *   app TWA) or in a native shell.
 *
 * One prompt at a time: what is already open stays, and this one waits for it to
 * close (isCalmForInstallPrompt). Once this is up, the update card and the Treenit
 * intro wait for it (dialogOpen()).
 *
 * Mounted once in the root layout, inside AuthProvider, so it shows on every
 * screen, the sign-in screen included.
 */

/** How often a waiting install prompt looks for a calm moment (ms). */
export const INSTALL_PROMPT_CHECK_MS = 1000;

/**
 * Nothing else is in front: no dialog or sheet (the Treenit intro too), no update
 * card or "Päivitetty" note, no live match or recording, nothing being typed. Any
 * screen will do, not only Home: the sign-in screen shows the prompt as well.
 */
function isCalmForInstallPrompt(): boolean {
  return !isUpdateCardOnScreen() && updateBlockers().every((blocker) => blocker === "not-home");
}

/** Tab-session flag: the iPhone sheet was put away with "Continue in Safari". */
const IOS_SHEET_DISMISSED_KEY = "matchops.iosInstallSheetDismissed";

function isIosSheetDismissedThisSession(): boolean {
  try {
    return sessionStorage.getItem(IOS_SHEET_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function setIosSheetDismissedThisSession(): void {
  try {
    sessionStorage.setItem(IOS_SHEET_DISMISSED_KEY, "1");
  } catch {
    // Storage unavailable: hidden for this page load only.
  }
}

/**
 * Copies text: the Clipboard API, else a hidden textarea and execCommand (older
 * iOS WebKit and some in-app browsers without clipboard permission).
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea fallback.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/**
 * The bottom sheet of the Android install and "open in Safari" prompts, in the
 * look of the iPhone guide (IosInstallGuideSheet). Only its buttons answer it: a
 * tap on the backdrop does nothing, so a stray tap never counts as "Not now".
 */
function PromptSheet({ label, title, testId, children }: { label: string; title: string; testId?: string; children: React.ReactNode }) {
  return (
    <div className={`fixed inset-0 ${Z_LAYER.modalNested} flex items-end justify-center bg-black/60`}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={label}
        className="s1-sheet w-full max-w-md max-h-[92svh] overflow-y-auto rounded-t-[28px] px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))] font-ui text-ink antialiased"
        data-testid={testId}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
        <h2 className="font-display text-[1.625rem] font-bold leading-[1.1] tracking-[0.005em] text-ink">{title}</h2>
        {children}
      </div>
    </div>
  );
}

const InstallPrompt: React.FC = () => {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  /** The prompt is due; it shows (`onScreen`) at the next calm moment. */
  const [isVisible, setIsVisible] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const iosGuide = useIosInstallGuideAvailable();
  const openInSafari = useOpenInSafariSuggested();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const auth = useOptionalAuth();
  const signedOut = !auth?.isAuthenticated;
  // iPhone Safari: no install dialog to call, so the steps sheet is the prompt.
  const iosSheet = iosGuide && !installPrompt;

  const checkInstallationStatus = useCallback(async () => {
    // Only run this in the browser
    if (typeof window === "undefined") return false;

    // Check if app is already installed (PWA or iOS)
    const isAppInstalled =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      (window.navigator as IosNavigator).standalone === true;

    if (isAppInstalled) {
      return false; // Hide prompt if installed
    }

    // iPhone sheet: once per tab session, not the 24 h rule.
    if (iosSheet) {
      return !isIosSheetDismissedThisSession();
    }

    // Check storage to see if the user dismissed the prompt recently
    const lastPromptTime = await getInstallPromptDismissedTime();
    if (lastPromptTime && Date.now() - lastPromptTime < 24 * 60 * 60 * 1000) {
      return false; // Don't show prompt if dismissed in the last 24 hours
    }

    // If not installed and not recently dismissed, show prompt
    return true;
  }, [iosSheet]);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as BeforeInstallPromptEvent;
      setInstallPrompt(promptEvent);
      setIsVisible(true); // Due now; shown at the next calm moment
    };

    const handleAppInstalled = () => {
      logger.log("PWA was successfully installed");
      setInstallPrompt(null);
      setIsVisible(false);
    };

    const handleFocus = async () => {
      try {
        const shouldShow = await checkInstallationStatus();
        if (!shouldShow) {
          setIsVisible(false);
        } else if (installPrompt || iosGuide || openInSafari) {
          setIsVisible(true);
        }
      } catch {
        // Silent fail - focus check is not critical
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    window.addEventListener("focus", handleFocus); // Re-check on focus

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener("focus", handleFocus);
    };
  }, [checkInstallationStatus, installPrompt, iosGuide, openInSafari]); // Rerun effect if installPrompt changes

  // Initial check - run once on mount
  React.useEffect(() => {
    checkInstallationStatus().then(shouldShow => {
      if (!shouldShow) {
        setIsVisible(false);
      } else if (installPrompt || iosGuide || openInSafari) {
        setIsVisible(true);
      }
    }).catch(() => {
      // Silent fail - initial check is not critical
    });
  }, [checkInstallationStatus, installPrompt, iosGuide, openInSafari]);

  // Due: show at the first calm moment, then stay until answered. Polled, because
  // a dialog closing has no event here.
  useEffect(() => {
    if (!isVisible || onScreen) return;
    const evaluate = () => {
      if (isCalmForInstallPrompt()) setOnScreen(true);
    };
    const first = setTimeout(evaluate, 0);
    const poll = setInterval(evaluate, INSTALL_PROMPT_CHECK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
    };
  }, [isVisible, onScreen]);
  // Put away: the next time it is due, it looks for a calm moment again.
  if (!isVisible && onScreen) setOnScreen(false);

  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const handleCopyLink = useCallback(async () => {
    const ok = await copyText(`${window.location.origin}/`);
    setCopyState(ok ? "copied" : "failed");
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    if (ok) {
      copiedTimer.current = setTimeout(() => setCopyState("idle"), 2500);
    }
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;

    try {
      await installPrompt.prompt();
      const choiceResult = await installPrompt.userChoice;

      if (choiceResult.outcome === "accepted") {
        logger.log("User accepted the install prompt");
        // Don't hide immediately - wait for appinstalled event or timeout
        // The prompt will auto-hide when the app is actually installed
      } else {
        logger.log("User dismissed the install prompt");
        // Store the time when dismissed to avoid showing it again too soon
        await setInstallPromptDismissed();
        // Only hide if user dismissed
        setInstallPrompt(null);
        setIsVisible(false);
      }
    } catch (error) {
      logger.error("Error showing install prompt:", error);
      // Hide on error
      setInstallPrompt(null);
      setIsVisible(false);
    }
  };

  const handleDismiss = async () => {
    try {
      await setInstallPromptDismissed();
    } catch (error) {
      logger.warn('Failed to persist install prompt dismissal:', error);
    }
    setIsVisible(false);
  };

  // "Continue in Safari": just continue; the sheet's note is the honest
  // warning about signing in again later.
  const handleContinueInSafari = useCallback(() => {
    setIosSheetDismissedThisSession();
    setIsVisible(false);
  }, []);

  const { t } = useTranslation();

  if (!isVisible || !onScreen) return null;

  // iPhone in another browser or an in-app browser: Add to Home Screen works
  // only in Safari, so ask to open the page there and copy its address.
  if (openInSafari && !installPrompt) {
    const safariText = t(
      "installPrompt.openInSafariMessage",
      "You can add MatchOps to the Home Screen only in Safari. Copy the link and paste it into Safari's address bar.",
    );
    return (
      <PromptSheet label={safariText} title={t("iosInstall.title", "Add MatchOps to the Home Screen")} testId="open-in-safari">
        <p className="mt-2 text-[0.9375rem] leading-snug text-ink-2">{safariText}</p>
        {copyState === "failed" && (
          <p className="mt-3 text-[0.9375rem] leading-snug text-ink-2" data-testid="open-in-safari-url">
            {t("installPrompt.copyFailed", "Copying the link did not work. Copy it from here:")}{" "}
            <span className="mt-1 block select-all break-all font-semibold text-ink">{`${window.location.origin}/`}</span>
          </p>
        )}
        <div className="mt-6 flex gap-2.5">
          <button type="button" className={`${secondaryButtonStyle} min-h-12 flex-1`} onClick={handleDismiss}>
            {t("installPrompt.dismissButton")}
          </button>
          <button type="button" className={`${primaryButtonStyle} min-h-12 flex-1`} onClick={handleCopyLink} aria-live="polite">
            {copyState === "copied"
              ? t("installPrompt.copied", "Copied")
              : t("installPrompt.copyLink", "Copy link")}
          </button>
        </div>
      </PromptSheet>
    );
  }

  if (iosSheet) {
    return <IosInstallGuideSheet fromPrompt signedOut={signedOut} onClose={handleContinueInSafari} />;
  }

  const messageText = t("installPrompt.message");

  return (
    <PromptSheet label={messageText} title={messageText}>
      <div className="mt-6 flex gap-2.5">
        <button type="button" className={`${secondaryButtonStyle} min-h-12 flex-1`} onClick={handleDismiss}>
          {t("installPrompt.dismissButton")}
        </button>
        <button type="button" className={`${primaryButtonStyle} min-h-12 flex-1`} onClick={handleInstall}>
          {t("installPrompt.installButton")}
        </button>
      </div>
    </PromptSheet>
  );
};

export default InstallPrompt;
