'use client';

import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import BottomSheet from '@/components/BottomSheet';
import { primaryButtonStyle, sectionLabelStyle } from '@/styles/modalStyles';
import { PhasedDiagram } from './DrillDiagramBoard';
import { DrillAdaptations, TextParagraphs, categoryLabel, drillAgeLabel } from './DrillEditor';
import { pointListLabel } from './pointLists';
import { playerRangeText } from './drillLibraryLogic';
import { pointListsOf, type Drill } from './types';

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
 * harjoitustapahtumaan" does what the row's tap does; the X (or a tap beside
 * the sheet) goes back to the list. A sheet over the list: Escape and back close only it.
 */
export default function DrillPreviewSheet({
  drill,
  onAdd,
  addDisabledText,
  onClose,
}: {
  drill: Drill;
  onAdd: () => void;
  /** Set when the drill cannot be added (already in the practice session): shown on the disabled button. */
  addDisabledText?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const range = playerRangeText(drill);
  const meta = [
    categoryLabel(t, drill.category),
    drill.durationMinutes > 0 ? t('training.drills.minutesShort', '{{n}} min', { n: drill.durationMinutes }) : null,
    range ? t('training.drills.playersShort', '{{range}} pl.', { range }) : null,
    drillAgeLabel(t, drill) || null,
  ].filter(Boolean);

  return (
    <BottomSheet
      title={drill.name}
      subtitle={
        <p className="mt-1 text-[14px] font-medium text-ink-2" data-testid="drill-preview-meta">
          {meta.join(' · ')}
        </p>
      }
      onClose={onClose}
      layer="takeover"
      phoneBack="modal"
      // Focus moves into the sheet (the close button), so a screen reader starts here.
      initialFocus="close"
      trapFocus
      wide
      testId="drill-preview"
      closeTestId="drill-preview-close"
      bodyTestId="drill-preview-body"
      bodyClassName="gap-4 px-4"
      // Polish #3: one way out (the X at the top, the backdrop, back); the footer is the one action.
      footer={
        <button
          type="button"
          onClick={onAdd}
          disabled={!!addDisabledText}
          className={`${primaryButtonStyle} min-h-12 w-full`}
          data-testid="drill-preview-add"
        >
          {addDisabledText ?? t('training.suggest.apply', 'Add to the practice session')}
        </button>
      }
    >
      {drill.diagram && <PhasedDiagram diagram={drill.diagram} fallbackWidth={320} ariaLabel={drill.name} />}
      <TextParagraphs text={drill.description} className="text-[16px] leading-relaxed text-ink" testId="drill-preview-description" />
      {pointListsOf(drill).map(({ kind, points }) => (
        <section
          key={kind}
          aria-labelledby={`drill-preview-points-${kind}`}
          className="flex flex-col gap-2"
          data-testid={kind === 'goals' ? 'drill-preview-points' : `drill-preview-points-${kind}`}
        >
          <h3 id={`drill-preview-points-${kind}`} className={sectionLabelStyle}>
            {pointListLabel(t, kind)}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {points.map((point, i) => (
              <li key={i} className="flex gap-2 text-[16px] leading-snug text-ink">
                <span className="mt-[9px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-ink-3" aria-hidden="true" />
                {point}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <DrillAdaptations t={t} easier={drill.easier} harder={drill.harder} testId="drill-preview-adaptations" />
    </BottomSheet>
  );
}
