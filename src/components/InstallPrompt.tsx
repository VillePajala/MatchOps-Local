"use client";

import React, { useState, useEffect, useCallback } from "react";
import Image from "next/image";
import { useTranslation } from "react-i18next";
import styles from "./InstallPrompt.module.css";
import logger from "@/utils/logger";
import { getInstallPromptDismissedTime, setInstallPromptDismissed } from "@/utils/appSettings";
import { useOptionalAuth } from "@/contexts/AuthProvider";
import { IosInstallGuideSheet, useIosInstallGuideAvailable } from "./IosInstallGuide";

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
 * The install overlay: the message, "Install" and "Not now" (hidden for 24 h).
 *
 * - Android / desktop Chrome: shown when the browser fires beforeinstallprompt;
 *   "Install" opens the browser's own install dialog.
 * - iPhone / iPad Safari in a browser tab (shouldOfferIosHomeScreenGuide): iOS
 *   has no beforeinstallprompt, so the overlay shows on its own and "Install"
 *   opens the Add to Home Screen steps. Signed out, the steps end with "create
 *   the account or sign in only in the home-screen app" (it does not share
 *   Safari's storage); signed in, with "sign in again with the same email".
 *   Closing the steps hides the overlay for 24 h, like Android's own dialog.
 * - Never once installed (standalone: home-screen app, installed PWA, the Play
 *   app TWA) or in a native shell.
 *
 * Mounted once in the root layout, inside AuthProvider, so it shows on every
 * screen, the sign-in screen included.
 */
const InstallPrompt: React.FC = () => {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const iosGuide = useIosInstallGuideAvailable();
  const [showIosSteps, setShowIosSteps] = useState(false);
  const auth = useOptionalAuth();
  const signedOut = !auth?.isAuthenticated;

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

    // Check storage to see if the user dismissed the prompt recently
    const lastPromptTime = await getInstallPromptDismissedTime();
    if (lastPromptTime && Date.now() - lastPromptTime < 24 * 60 * 60 * 1000) {
      return false; // Don't show prompt if dismissed in the last 24 hours
    }

    // If not installed and not recently dismissed, show prompt
    return true;
  }, []);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as BeforeInstallPromptEvent;
      setInstallPrompt(promptEvent);
      setIsVisible(true); // Show immediately when event is caught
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
        } else if (installPrompt || iosGuide) {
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
  }, [checkInstallationStatus, installPrompt, iosGuide]); // Rerun effect if installPrompt changes

  // Initial check - run once on mount
  React.useEffect(() => {
    checkInstallationStatus().then(shouldShow => {
      if (!shouldShow) {
        setIsVisible(false);
      } else if (installPrompt || iosGuide) {
        setIsVisible(true);
      }
    }).catch(() => {
      // Silent fail - initial check is not critical
    });
  }, [checkInstallationStatus, installPrompt, iosGuide]);

  const handleInstall = async () => {
    if (iosGuide && !installPrompt) {
      // iOS: no install dialog to call, so show the Safari menu steps.
      setIsVisible(false);
      setShowIosSteps(true);
      return;
    }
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

  const handleCloseIosSteps = useCallback(async () => {
    setShowIosSteps(false);
    try {
      await setInstallPromptDismissed();
    } catch (error) {
      logger.warn('Failed to persist install prompt dismissal:', error);
    }
  }, []);

  const { t } = useTranslation();

  if (showIosSteps) {
    return <IosInstallGuideSheet signedOut={signedOut} onClose={handleCloseIosSteps} />;
  }

  if (!isVisible) return null;

  // iPhone can't install from a button (no beforeinstallprompt): say "add to the
  // Home Screen" and "show how" there, so the button never promises an install.
  const iosOnly = iosGuide && !installPrompt;
  const messageText = iosOnly
    ? t("installPrompt.iosMessage", "Add MatchOps to your Home Screen so it opens from its icon like your other apps.")
    : t("installPrompt.message");
  const actionText = iosOnly
    ? t("installPrompt.iosButton", "Show how")
    : t("installPrompt.installButton");

  return (
    <div className={styles.installPrompt} role="alertdialog" aria-modal="true" aria-label={messageText}>
      <div className={styles.logoContainer}>
        <Image
          src="/logos/app-logo-yellow.png"
          alt="MatchOps"
          width={200}
          height={200}
          priority={true}
          className={styles.logo}
        />
      </div>
      <p className={styles.installPromptText}>{messageText}</p>
      <div className={styles.installPromptButtons}>
        <button className={styles.installButton} onClick={handleInstall}>
          {actionText}
        </button>
        <button className={styles.dismissButton} onClick={handleDismiss}>
          {t("installPrompt.dismissButton")}
        </button>
      </div>
    </div>
  );
};

export default InstallPrompt;
