'use client';

import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  MODAL_BACKDROP_BLOCKING,
  Z_LAYER,
  dialogTitleStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  sectionLabelStyle,
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import { PhasedDiagram } from './DrillDiagramBoard';
import { DrillAdaptations, TextParagraphs, categoryLabel, drillAgeLabel, pointsHeadingLabel } from './DrillEditor';
import { playerRangeText } from './drillLibrary';
import type { Drill } from './types';

/** How long a press on a list row opens the preview (ms), and how far the finger may move meanwhile (px). */
export const LONG_PRESS_MS = 450;
const LONG_PRESS_SLOP = 10;

/**
 * A long press on a list row (phase 1 P): `onLongPress(row)` after
 * LONG_PRESS_MS held still; the click that follows the release is swallowed,
 * so the row's own tap (pick / tick) does not also happen. Touch, pen and
 * mouse alike; a scroll (the finger moves) cancels it. One set of handlers for
 * a whole list: spread it on every row (the row is `currentTarget`).
 */
export function useLongPress(onLongPress: (row: HTMLElement) => void) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  useEffect(() => clear, []);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button > 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      const row = e.currentTarget as HTMLElement;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        fired.current = true;
        onLongPress(row);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!start.current) return;
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > LONG_PRESS_SLOP) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    // The phone's own long-press menu (copy / select) would cover the sheet.
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture: (e: React.MouseEvent) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

/**
 * A drill before it goes into the practice session (phase 1 P), from the drill
 * picker and "Valitse teemaan sopivat" (the ⓘ button or a long press on a row):
 * the picture big (playing its phases), the minutes, players and ages, the
 * instructions, Painopisteet and Helpota / Vaikeuta. "Lisää
 * harjoitustapahtumaan" does what the row's tap does; "Sulje" goes back to the
 * list. A sheet over the list: Escape and back close only it.
 */
export default function DrillPreviewSheet({
  drill,
  gameType,
  onAdd,
  addDisabledText,
  onClose,
}: {
  drill: Drill;
  gameType?: GameType;
  onAdd: () => void;
  /** Set when the drill cannot be added (already in the practice session): shown on the disabled button. */
  addDisabledText?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, onClose);
  useFocusTrap(ref, true);
  // Focus moves into the sheet (the close button), so a screen reader starts here.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-testid="drill-preview-close"]')?.focus();
  }, []);
  const range = playerRangeText(drill);
  const meta = [
    categoryLabel(t, drill.category),
    drill.durationMinutes > 0 ? t('training.drills.minutesShort', '{{n}} min', { n: drill.durationMinutes }) : null,
    range ? t('training.drills.playersShort', '{{range}} pl.', { range }) : null,
    drillAgeLabel(t, drill) || null,
  ].filter(Boolean);

  return (
    <div
      className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.takeover} items-end! font-ui text-ink sm:items-center!`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="drill-preview"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drill-preview-title"
        className="s1-sheet flex max-h-[92dvh] w-full max-w-[560px] flex-col rounded-t-[24px] sm:rounded-[24px]"
      >
        <div className="flex items-start gap-3 px-4 pt-4 pb-2">
          <div className="min-w-0 flex-1">
            <h2 id="drill-preview-title" className={`${dialogTitleStyle} break-words`}>
              {drill.name}
            </h2>
            <p className="mt-1 text-[14px] font-medium text-ink-2" data-testid="drill-preview-meta">
              {meta.join(' · ')}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle} data-testid="drill-preview-close">
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4" data-testid="drill-preview-body">
          {drill.diagram && <PhasedDiagram diagram={drill.diagram} gameType={gameType ?? drill.gameType} fallbackWidth={320} ariaLabel={drill.name} />}
          <TextParagraphs text={drill.description} className="text-[16px] leading-relaxed text-ink" testId="drill-preview-description" />
          {drill.coachingPoints.length > 0 && (
            <section aria-labelledby="drill-preview-points" className="flex flex-col gap-2" data-testid="drill-preview-points">
              <h3 id="drill-preview-points" className={sectionLabelStyle}>
                {pointsHeadingLabel(t, drill.pointsHeading)}
              </h3>
              <ul className="flex flex-col gap-1.5">
                {drill.coachingPoints.map((point, i) => (
                  <li key={i} className="flex gap-2 text-[16px] leading-snug text-ink">
                    <span className="mt-[9px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-ink-3" aria-hidden="true" />
                    {point}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <DrillAdaptations t={t} easier={drill.easier} harder={drill.harder} testId="drill-preview-adaptations" />
        </div>

        <div
          className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-t border-hairline px-4 pt-3"
          style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        >
          <button type="button" onClick={onClose} className={`${secondaryButtonStyle} min-h-12 px-5!`} data-testid="drill-preview-dismiss">
            {t('common.close', 'Close')}
          </button>
          <button
            type="button"
            onClick={onAdd}
            disabled={!!addDisabledText}
            className={`${primaryButtonStyle} min-h-12`}
            data-testid="drill-preview-add"
          >
            {addDisabledText ?? t('training.suggest.apply', 'Add to the practice session')}
          </button>
        </div>
      </div>
    </div>
  );
}
