"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonStyle, secondaryButtonStyle } from "@/styles/modalStyles";
import NoticeCard from "./NoticeCard";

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
  /** In Home's notices, in the page flow. Otherwise it lies on top (a window is open over Home). */
  docked?: boolean;
}

/** On Home the card leaves room for the main action; a long list scrolls inside it. */
const DOCKED: React.CSSProperties = { maxHeight: '55dvh' };

const FLOATING: React.CSSProperties = {
  position: 'fixed',
  top: 'calc(12px + env(safe-area-inset-top, 0px))',
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 9999,
  width: 'min(28rem, calc(100vw - 24px))',
  // Leaves the window under it usable: a longer list scrolls inside.
  maxHeight: 'min(calc(100dvh - 24px), max(30dvh, 200px))',
  boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.10), 0 16px 32px -8px rgb(2 6 23 / 0.9)',
  animation: 'fadeSlideIn 0.3s ease-out',
};

/** "Maalivahti: voit vaihtaa..." with the label in bold. */
const Note: React.FC<{ text: string }> = ({ text }) => {
  const label = /^[^:]{1,40}:(?= )/.exec(text)?.[0];
  return label ? <><span className="font-semibold text-ink">{label}</span>{text.slice(label.length)}</> : <>{text}</>;
};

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
const UpdateBanner: React.FC<UpdateBannerProps> = ({ phase, notes, onUpdate, onLater, notReady, testVersion, docked }) => {
  const { t } = useTranslation();
  const hasNotes = !!notes && notes.length > 0;
  const updating = phase === 'updating';
  const updated = phase === 'updated';

  return (
    <NoticeCard
      role="status"
      style={docked ? DOCKED : FLOATING}
      title={updated ? t("updateBanner.updatedTitle", "Updated") : t("updateBanner.title", "Päivitys saatavilla")}
      actions={
        updated ? (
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
        )
      }
    >
      {hasNotes ? (
        // No bullets: every line starts at the title's left edge, and the bold
        // first word ("Maalivahti:") tells the changes apart.
        <ul className="min-h-0 space-y-1.5 overflow-y-auto text-sm leading-snug text-ink-2">
          {notes.map((note, i) => (
            <li key={i}><Note text={note} /></li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-snug text-ink-2">
          {testVersion
            ? t("updateBanner.testVersionMessage", "A new test version has been downloaded.")
            : t("updateBanner.message", "Uusia ominaisuuksia ja parannuksia.")}
        </p>
      )}
      {notReady && !updating ? (
        <p className="shrink-0 text-sm font-medium leading-snug text-ink">
          {t("updateBanner.notReadyHint", "Päivitys ei ole vielä valmis. Yritä hetken päästä uudelleen.")}
        </p>
      ) : null}
    </NoticeCard>
  );
};

export default UpdateBanner;
