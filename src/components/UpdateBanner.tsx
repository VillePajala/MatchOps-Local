"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonStyle, secondaryButtonStyle } from "@/styles/modalStyles";

/** `available`: asking. `updating`: "Päivitä nyt" was tapped; the reload follows. */
export type UpdatePromptPhase = 'available' | 'updating';

interface UpdateBannerProps {
  /** `updated`: the update is already in; a note with what changed and only "Selvä". */
  phase: UpdatePromptPhase | 'updated';
  /** What changed since the running version (already merged and capped). */
  notes?: string[];
  /** "Päivitä nyt": activate the newest version and reload once. */
  onUpdate: () => void;
  /** "Myöhemmin": hide for the rest of this session. With `updated`: "Selvä". */
  onLater: () => void;
  /** The last "Päivitä nyt" could not open the new version (no connection): a short note to try again. */
  notReady?: boolean;
  /** A preview build: without notes, say that it is a new test version. */
  testVersion?: boolean;
}

/**
 * The "update available" prompt (see ServiceWorkerRegistration): what changed,
 * then "Päivitä nyt" or "Myöhemmin". Nothing reloads unless the coach taps
 * "Päivitä nyt". Also the one-time "Päivitetty" note after an update whose
 * prompt was never on screen (phase `updated`). Height is capped to the screen and the list scrolls inside the
 * card, so a long translation can never push the buttons off a small phone.
 *
 * role="status", not a dialog: the card is not modal, and a dialog role would
 * count as "a dialog is open" for the calm-moment check (dialogOpen()).
 */
const UpdateBanner: React.FC<UpdateBannerProps> = ({ phase, notes, onUpdate, onLater, notReady, testVersion }) => {
  const { t } = useTranslation();
  const hasNotes = !!notes && notes.length > 0;
  const updating = phase === 'updating';
  const updated = phase === 'updated';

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
      <div className="relative flex min-h-0 w-full flex-col overflow-hidden rounded-2xl bg-surface-2 font-ui shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(2_6_23/0.9)]">
        <div className="flex min-h-0 flex-col items-center gap-3 px-5 py-4 text-center">
          <div className="flex min-h-0 min-w-0 flex-col gap-1">
            <p className="text-base font-semibold tracking-tight text-ink">
              {updated ? t("updateBanner.updatedTitle", "Updated") : t("updateBanner.title", "Päivitys saatavilla")}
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
                {testVersion
                  ? t("updateBanner.testVersionMessage", "A new test version has been downloaded.")
                  : t("updateBanner.message", "Uusia ominaisuuksia ja parannuksia.")}
              </p>
            )}
          </div>

          {notReady && !updating ? (
            <p className="shrink-0 text-[13px] font-medium text-ink-2">
              {t("updateBanner.notReadyHint", "Päivitys ei ole vielä valmis. Yritä hetken päästä uudelleen.")}
            </p>
          ) : null}

          <div className="mt-1 flex shrink-0 flex-wrap items-center justify-center gap-2">
            {updated ? (
              <button onClick={onLater} className={primaryButtonStyle}>
                {t("updateBanner.okButton", "OK")}
              </button>
            ) : (
              <>
                <button onClick={onLater} disabled={updating} className={secondaryButtonStyle}>
                  {t("updateBanner.laterButton", "Myöhemmin")}
                </button>
                <button onClick={onUpdate} disabled={updating} className={primaryButtonStyle}>
                  {updating
                    ? t("updateBanner.updatingButton", "Päivitetään…")
                    : t("updateBanner.updateNowButton", "Päivitä nyt")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default UpdateBanner;
