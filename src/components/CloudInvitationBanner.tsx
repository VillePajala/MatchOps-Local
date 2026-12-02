"use client";

import React, { useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { isCloudInvitationSnoozed, snoozeCloudInvitation } from "@/config/backendConfig";
import { primaryButtonStyle, secondaryButtonStyle } from "@/styles/modalStyles";

/**
 * "Move your data to the cloud" - for EXISTING local-mode users once cloud
 * sign-in is required for new users (owner decision 2026-12-01).
 *
 * Non-blocking: a floating card on Home only (page.tsx never renders it in the
 * match view), below every modal and overlay. "Not now" snoozes it for
 * CLOUD_INVITE_SNOOZE_MS, after which it comes back. "Move to the cloud" starts
 * the existing local → cloud path: cloud mode → sign in / create an account →
 * the migration wizard offers this device's data. The sign-in screen keeps a
 * way back to local mode until they sign in (review 7.4), and once they are in
 * cloud mode page.tsx stops rendering this card.
 */
interface CloudInvitationBannerProps {
  /** Starts the existing local → cloud flow (page.tsx handleEnableCloudSync). */
  onMoveToCloud: () => void;
}

const CloudInvitationBanner: React.FC<CloudInvitationBannerProps> = ({ onMoveToCloud }) => {
  const { t } = useTranslation();
  // Read once on mount: the snooze only changes through this card.
  const [visible, setVisible] = useState(() => !isCloudInvitationSnoozed());

  const handleNotNow = useCallback(() => {
    snoozeCloudInvitation();
    setVisible(false);
  }, []);

  if (!visible) return null;

  // Same placement and layering as BackupReminderBanner: z-[25] keeps it below
  // the sheets and modals (z-[60]), and the bottom offset clears the tab bar.
  return (
    <div className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] z-[25] flex justify-center px-4 pointer-events-none">
      <div
        role="region"
        aria-label={t("cloudInvite.title", "Move your data to the cloud")}
        data-testid="cloud-invitation"
        className="pointer-events-auto w-full max-w-md rounded-2xl bg-surface-2 font-ui p-4 flex flex-col gap-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(10_5_8/0.9)]"
      >
        <span className="text-[15px] font-semibold leading-snug text-ink">
          {t("cloudInvite.title", "Move your data to the cloud")}
        </span>
        <span className="text-sm leading-snug text-ink-2">
          {t(
            "cloudInvite.body",
            "Sign in or create a free account. Your data stays safe and is on all your devices. Data kept only in this browser can be lost - an iPhone browser, for example, can delete it."
          )}
        </span>
        <div className="mt-1 flex items-center justify-end gap-2">
          <button type="button" onClick={handleNotNow} className={secondaryButtonStyle}>
            {t("cloudInvite.notNow", "Not now")}
          </button>
          <button type="button" onClick={onMoveToCloud} className={primaryButtonStyle}>
            {t("cloudInvite.move", "Move to the cloud")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CloudInvitationBanner;
