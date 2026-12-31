"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import { noticeCardStyle } from "@/styles/modalStyles";

/**
 * - `home`: a line in Home's notices, in the page flow.
 * - `field`: over the empty grass between the match view's tool row and the
 *   attackers, left of the subs' column. - `clock`: right above the control capsule, over the big clock
 *   view. Both lie OVER the match and let taps through: as the connection comes
 *   and goes nothing in the match moves, and no button is blocked. Capped text
 *   size, so the line stays two or three rows with large text.
 * - `bar` (default): the fixed top bar, on screens without a header of their own
 *   (loading, moving data, first setup); page.tsx makes room for it.
 */
const PLACE = {
  home: `${noticeCardStyle} px-4 py-2.5 text-sm leading-snug`,
  field:
    'pointer-events-none absolute left-[14px] right-[58px] top-[57px] z-[19] rounded-xl bg-[rgb(15_23_42/0.82)] px-2.5 py-[3px] text-center font-ui text-[min(0.75rem,14px)] font-medium leading-[1.25] text-ink',
  clock:
    'pointer-events-none fixed inset-x-0 bottom-[calc(81px+env(safe-area-inset-bottom,0px))] z-[31] border-t border-hairline bg-surface px-3 py-[3px] text-center font-ui text-[min(0.75rem,14px)] font-medium leading-[1.25] text-ink-2',
  bar: 'fixed top-0 left-0 right-0 z-40 bg-surface-2 border-b border-hairline text-ink-2 font-ui px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-sm text-center font-medium',
} as const;

/**
 * Shown while the app runs offline on a cached session (auth grace period).
 *
 * The bar was once a direct child of <body>, where a global `body > div` rule
 * (height: 100%; display: flex) made it full-screen and swallow every tap - the
 * app was unusable offline at the pitch. That rule is now scoped to #app-root
 * (review 10.9); the inline override is kept as a guard. It must be inline: the
 * unlayered global rule beats any Tailwind class. z-40 matches the ControlBar:
 * below modals (z-[60]) and the sidebar (z-50).
 */
export default function OfflineGraceBanner({ place = 'bar' }: { place?: keyof typeof PLACE }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      data-testid="offline-grace-banner"
      data-place={place}
      className={PLACE[place]}
      style={{ height: 'auto', display: 'block' }}
    >
      {t('page.offlineGracePeriod', 'Offline — changes saved locally, will sync when connected')}
    </div>
  );
}
