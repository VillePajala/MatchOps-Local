"use client";

import React, { useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { isCloudInvitationSnoozed, snoozeCloudInvitation } from "@/config/backendConfig";
import { primaryButtonStyle, secondaryButtonStyle } from "@/styles/modalStyles";
import NoticeCard from "./NoticeCard";
import { useNoticeTurn } from "./noticeStore";

/**
 * "Move your data to the cloud" - for EXISTING local-mode users once cloud
 * sign-in is required for new users (owner decision 2026-12-01).
 *
 * Non-blocking: one of Home's notices (HomeNotices), never in the match view.
 * "Not now" snoozes it for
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

  const myTurn = useNoticeTurn('invitation', visible);
  if (!myTurn) return null;

  return (
    <NoticeCard
      role="region"
      label={t("cloudInvite.title", "Move your data to the cloud")}
      testId="cloud-invitation"
      title={t("cloudInvite.title", "Move your data to the cloud")}
      actions={
        <>
          <button type="button" onClick={handleNotNow} className={secondaryButtonStyle}>
            {t("cloudInvite.notNow", "Not now")}
          </button>
          <button type="button" onClick={onMoveToCloud} className={primaryButtonStyle}>
            {t("cloudInvite.move", "Move to the cloud")}
          </button>
        </>
      }
    >
      <span className="text-sm leading-snug text-ink-2">
        {t(
          "cloudInvite.body",
          "Sign in or create a free account. Your data stays safe and is on all your devices. Data kept only in this browser can be lost - an iPhone browser, for example, can delete it."
        )}
      </span>
    </NoticeCard>
  );
};

export default CloudInvitationBanner;
