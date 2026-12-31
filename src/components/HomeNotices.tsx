"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonStyle } from "@/styles/modalStyles";
import OfflineGraceBanner from "./OfflineGraceBanner";
import CloudInvitationBanner from "./CloudInvitationBanner";
import SamsungDarkNotice from "./SamsungDarkNotice";
import BackupReminderBanner from "./BackupReminderBanner";
import NoticeCard from "./NoticeCard";
import { setUpdateSlot } from "./noticeStore";

interface HomeNoticesProps {
  offline: boolean;
  /** The account's data is not known yet (review 7.3): still trying, or failed for now. */
  cloudCheck: { failed: boolean; onRetry: () => void } | null;
  /** Set only for a coach invited to move to the cloud. */
  onMoveToCloud?: () => void;
  hasSavedGames: boolean;
}

/**
 * Home's notices, in the page flow between the header and the scrolling
 * content: on every tab and scroll position, never over anything. Status lines
 * first (offline, cloud check), then one card at a time (noticeStore.ts).
 */
const HomeNotices: React.FC<HomeNoticesProps> = ({ offline, cloudCheck, onMoveToCloud, hasSavedGames }) => {
  const { t } = useTranslation();
  return (
    <div className="relative z-10 flex-shrink-0 px-4" data-testid="home-notices">
      <div className="mx-auto flex w-full max-w-md flex-col gap-2">
        {offline && <OfflineGraceBanner place="home" />}
        {/* Review 7.3: an empty Home is "still coming", not "new coach". After a
            few failed tries the line says so and offers a manual retry. */}
        {cloudCheck && (
          <NoticeCard
            role="status"
            testId="cloud-data-pending"
            actions={
              cloudCheck.failed ? (
                <button
                  type="button"
                  data-testid="cloud-data-retry"
                  onClick={cloudCheck.onRetry}
                  className={primaryButtonStyle}
                >
                  {t('errors.tryAgain', 'Try Again')}
                </button>
              ) : undefined
            }
          >
            <span className="text-sm leading-snug text-ink">
              {cloudCheck.failed
                ? t('page.couldNotCheckCloudData', 'Could not check cloud data. Your data will load automatically.')
                : t('page.loadingYourData', 'Loading your data...')}
            </span>
          </NoticeCard>
        )}
        {/* The update card, from ServiceWorkerRegistration. */}
        <div ref={setUpdateSlot} className="empty:hidden" data-testid="update-slot" />
        {onMoveToCloud && <CloudInvitationBanner onMoveToCloud={onMoveToCloud} />}
        {/* Waits while the account's data is still being checked. */}
        {!cloudCheck && <SamsungDarkNotice />}
        <BackupReminderBanner hasSavedGames={hasSavedGames} />
      </div>
    </div>
  );
};

export default HomeNotices;
