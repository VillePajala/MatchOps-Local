"use client";

import React, { useCallback, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonStyle, secondaryButtonStyle } from "@/styles/modalStyles";
import NoticeCard from "./NoticeCard";
import { useNoticeTurn } from "./noticeStore";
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
 * Non-blocking: one of Home's notices (HomeNotices), never in the match view.
 *
 * "Close" remembers the dismissal on this device. "Open in Chrome" does NOT:
 * if Chrome is missing, the intent falls back to this same page and the coach
 * still needs the settings path.
 */
const subscribeNever = () => () => {};
const readHidden = () => false;
const readNoUrl = (): string | null => null;
const readShouldShow = () => {
  const env = readSamsungDarkNoticeEnv();
  return !!env && shouldShowSamsungDarkNotice(env);
};
// Cached: useSyncExternalStore needs a stable snapshot, and the location does
// not change under this card in a way that matters (the intent opens the app).
let cachedChromeUrl: string | null | undefined;
const readChromeUrl = (): string | null => {
  if (cachedChromeUrl === undefined) cachedChromeUrl = buildOpenInChromeUrl(window.location);
  return cachedChromeUrl;
};

const SamsungDarkNotice: React.FC = () => {
  const { t } = useTranslation();
  // Browser-only facts (UA, matchMedia, localStorage, location) read through
  // useSyncExternalStore: the server snapshot is "hidden", so a prerendered
  // Home and the first client render agree, and the card appears right after
  // hydration on Samsung only. The facts do not change while the page is open,
  // so there is nothing to subscribe to.
  const shouldShow = useSyncExternalStore(subscribeNever, readShouldShow, readHidden);
  const chromeUrl = useSyncExternalStore(subscribeNever, readChromeUrl, readNoUrl);
  const [closed, setClosed] = useState(false);
  const visible = shouldShow && !closed;

  const handleClose = useCallback(() => {
    dismissSamsungDarkNotice();
    setClosed(true);
  }, []);

  const handleOpenInChrome = useCallback(() => {
    if (chromeUrl) window.location.href = chromeUrl;
  }, [chromeUrl]);

  const myTurn = useNoticeTurn('samsung', visible);
  if (!myTurn) return null;

  return (
    <NoticeCard
      role="region"
      label={t("samsungDarkNotice.title", "Colours look wrong?")}
      testId="samsung-dark-notice"
      title={t("samsungDarkNotice.title", "Colours look wrong?")}
      actions={
        <>
          <button type="button" onClick={handleClose} className={secondaryButtonStyle}>
            {t("samsungDarkNotice.close", "Close")}
          </button>
          {chromeUrl && (
            <button type="button" onClick={handleOpenInChrome} className={primaryButtonStyle}>
              {t("samsungDarkNotice.openInChrome", "Open in Chrome")}
            </button>
          )}
        </>
      }
    >
      <span className="text-sm leading-snug text-ink-2">
        {t(
          "samsungDarkNotice.body",
          "Samsung Internet's dark mode changes the app's colours. Open the app in Chrome, or tap the browser's ⋮ menu and turn off dark mode for sites."
        )}
      </span>
    </NoticeCard>
  );
};

export default SamsungDarkNotice;
