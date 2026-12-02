"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import { HiOutlineXMark } from "react-icons/hi2";
import { primaryButtonStyle } from "@/styles/modalStyles";

interface UpdateBannerProps {
  /** Acknowledge (the button or the close X): the banner is not shown again for this update. */
  onAcknowledge: () => void;
  /** What changed since the coach's previous version (already merged and capped). */
  notes?: string[];
}

/**
 * Shown once AFTER the app has updated itself (see ServiceWorkerRegistration):
 * information only, nothing to install. Height is capped to the screen and the
 * list scrolls inside the card, so a long translation can never push the button
 * off a small phone.
 */
const UpdateBanner: React.FC<UpdateBannerProps> = ({ onAcknowledge, notes }) => {
  const { t } = useTranslation();
  const hasNotes = !!notes && notes.length > 0;

  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        top: 'calc(12px + env(safe-area-inset-top, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9999,
        width: 'min(860px, calc(100vw - 24px))',
        maxHeight: 'calc(100dvh - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))',
        display: 'flex',
        pointerEvents: 'auto',
        animation: 'fadeSlideIn 0.3s ease-out',
      }}
    >
      <div className="relative flex min-h-0 w-full flex-col overflow-hidden rounded-2xl bg-surface-2 font-ui shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(10_5_8/0.9)]">
        <button
          onClick={onAcknowledge}
          className="absolute top-1.5 right-1.5 z-10 flex h-11 w-11 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-white/[0.06] hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
          aria-label={t("updateBanner.dismissButton", "Sulje")}
        >
          <HiOutlineXMark className="h-5 w-5" />
        </button>

        <div className="flex min-h-0 flex-col items-center gap-3 px-12 py-4 text-center">
          <div className="flex min-h-0 min-w-0 flex-col gap-1">
            <p className="text-base font-semibold tracking-tight text-ink">
              {t("updateBanner.updatedTitle", "Päivitetty")}
            </p>
            {hasNotes ? (
              <ul className="mt-1 min-h-0 overflow-y-auto space-y-0.5 self-center text-left text-[13px] font-medium text-ink-2">
                {notes.map((note, i) => (
                  <li key={i} className="flex gap-1.5">
                    <span aria-hidden="true" className="text-ink-3">•</span>
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm leading-relaxed text-ink-2">
                {t("updateBanner.message", "Uusia ominaisuuksia ja parannuksia.")}
              </p>
            )}
          </div>

          <div className="mt-1 flex shrink-0 items-center justify-center">
            <button onClick={onAcknowledge} className={primaryButtonStyle}>
              {t("updateBanner.okButton", "Selvä")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UpdateBanner;
