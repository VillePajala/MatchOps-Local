"use client";

import React, { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonStyle, secondaryButtonStyle } from "@/styles/modalStyles";
import {
  buildOpenInChromeUrl,
  dismissSamsungDarkNotice,
  readSamsungDarkNoticeEnv,
  shouldShowSamsungDarkNotice,
} from "@/utils/samsungDarkNotice";

/**
 * "Colours look wrong?" - shown ONLY in Samsung Internet while its default
 * force dark is repainting the app (see utils/samsungDarkNotice for why no
 * page-side fix exists and how it is detected).
 *
 * Non-blocking card on Home only (page.tsx never renders it in the match
 * view), below every modal and overlay. It sits at the TOP so it never stacks
 * on the bottom cards (backup reminder, cloud invitation).
 *
 * "Close" remembers the dismissal on this device. "Open in Chrome" does NOT:
 * if Chrome is missing, the intent falls back to this same page and the coach
 * still needs the settings path.
 */
const SamsungDarkNotice: React.FC = () => {
  const { t } = useTranslation();
  // Read once on mount, like CloudInvitationBanner: Home renders only on the
  // client, and the dismissal changes only through this card.
  const [visible, setVisible] = useState(() => {
    const env = readSamsungDarkNoticeEnv();
    return !!env && shouldShowSamsungDarkNotice(env);
  });
  const [chromeUrl] = useState<string | null>(() =>
    typeof window === "undefined" ? null : buildOpenInChromeUrl(window.location)
  );

  const handleClose = useCallback(() => {
    dismissSamsungDarkNotice();
    setVisible(false);
  }, []);

  const handleOpenInChrome = useCallback(() => {
    if (chromeUrl) window.location.href = chromeUrl;
  }, [chromeUrl]);

  if (!visible) return null;

  // z-[25] like the other Home cards: below the sheets and modals (z-[60]).
  return (
    <div className="fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top,0px))] z-[25] flex justify-center px-4 pointer-events-none">
      <div
        role="region"
        aria-label={t("samsungDarkNotice.title", "Colours look wrong?")}
        data-testid="samsung-dark-notice"
        className="pointer-events-auto w-full max-w-md rounded-2xl bg-surface-2 font-ui p-4 flex flex-col gap-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(2_6_23/0.9)]"
      >
        <span className="text-[15px] font-semibold leading-snug text-ink">
          {t("samsungDarkNotice.title", "Colours look wrong?")}
        </span>
        <span className="text-sm leading-snug text-ink-2">
          {t(
            "samsungDarkNotice.body",
            "Samsung Internet's dark mode changes the app's colours. Open the app in Chrome, or turn the setting off: Settings → Webpage view → Dark mode."
          )}
        </span>
        <div className="mt-1 flex items-center justify-end gap-2">
          <button type="button" onClick={handleClose} className={secondaryButtonStyle}>
            {t("samsungDarkNotice.close", "Close")}
          </button>
          {chromeUrl && (
            <button type="button" onClick={handleOpenInChrome} className={primaryButtonStyle}>
              {t("samsungDarkNotice.openInChrome", "Open in Chrome")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default SamsungDarkNotice;
