'use client';

/**
 * DepartureSheet - "Lähtöaika": the two things that move the next match's
 * departure time, opened from the departure line on Home's next-match card.
 *
 *  - how long before kick-off the team must be AT the ground (30/45/60 min),
 *    this match only;
 *  - how long the drive really takes, which replaces the straight-line
 *    estimate for every match at the same venue.
 *
 * A BOTTOM SHEET, NOT A PANEL UNDER THE CARD (owner, 2026-12-11). The old
 * panel hung off the bottom of the whole card: it opened far from the tap,
 * covered what was below, was cut by the tab bar and hidden by the keyboard,
 * and had no way to close it. A sheet opens where the thumb is, over a scrim,
 * and leaves the card exactly where it was.
 *
 * THE SHEET RIDES ABOVE THE KEYBOARD. Android Chrome and the TWA shrink only
 * the VISUAL viewport when the keyboard opens, so a `bottom: 0` sheet would sit
 * behind it with the drive-time field out of sight. The gap between the layout
 * and visual viewports is the keyboard; it is added under the sheet.
 *
 * SAVE SEMANTICS ARE THE OLD PANEL'S. A buffer chip saves on tap. The drive
 * time saves when the field is left or the sheet is closed, only if the coach
 * actually edited it (opening and closing must not turn the estimate into a
 * "measured" time), and a blank field changes nothing - Number('') is 0, and a
 * zero-minute drive would stand for every later match at that venue.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TFunction } from 'i18next';
import type { TravelPlan } from '@/utils/travelPlan';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  Z_LAYER,
  dialogTitleStyle,
  subtextStyle,
  labelStyle,
  chipStyle,
  chipSelectedStyle,
  primaryButtonStyle,
  inputBaseStyle,
} from '@/styles/modalStyles';

/** The arrival buffers offered for one match, in minutes. */
export const ARRIVAL_BUFFER_CHOICES = [30, 45, 60] as const;

/** The longest drive the field accepts, in minutes. */
const MAX_DRIVE_MINUTES = 600;

export interface DepartureSheetProps {
  travel: TravelPlan;
  onAdjust?: (next: { arrivalBufferMinutes?: number; travelMinutes?: number }) => void;
  onClose: () => void;
  t: TFunction;
}

/**
 * Height of the on-screen keyboard (or anything else eating the bottom of the
 * layout viewport), in CSS pixels; 0 where visualViewport is missing.
 */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}

const DepartureSheet: React.FC<DepartureSheetProps> = ({ travel, onAdjust, onClose, t }) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Edited since the last save; see the module comment on save semantics.
  const driveDirtyRef = useRef(false);
  const keyboardInset = useKeyboardInset();

  const commitDrive = useCallback(() => {
    if (!driveDirtyRef.current) return;
    driveDirtyRef.current = false;
    const raw = inputRef.current?.value.trim() ?? '';
    if (!raw) return;
    const minutes = Number(raw);
    // Ten hours is the field's ceiling; anything past it is a typo, and a typo
    // here would stand for every later match at the venue.
    if (Number.isFinite(minutes) && minutes > 0 && minutes <= MAX_DRIVE_MINUTES) {
      onAdjust?.({ travelMinutes: Math.round(minutes) });
    }
  }, [onAdjust]);

  const close = useCallback(() => {
    commitDrive();
    onClose();
  }, [commitDrive, onClose]);

  useFocusTrap(dialogRef, true);
  useEscapeToClose(true, close);
  useModalHardwareBack(true, close);

  // Focus goes into the sheet, and back to the departure line afterwards.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  const title = t('startScreen.departureSheetTitle', 'Departure');
  const driveLabel = t('startScreen.actualDrive', 'Drive time');

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 ${Z_LAYER.modal} flex items-end justify-center bg-black/60`}
      style={{ paddingBottom: keyboardInset }}
      onClick={close}
      data-testid="departure-sheet-backdrop"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid="departure-sheet"
        onClick={(e) => e.stopPropagation()}
        // With the keyboard up, 85% of what is still visible, not of the screen.
        style={keyboardInset > 0 ? { maxHeight: `calc((100vh - ${keyboardInset}px) * 0.85)` } : undefined}
        className={`w-full max-w-md s1-sheet rounded-t-[26px] px-4 pt-3 ${
          // With the keyboard up the safe area is under the keyboard, not the sheet.
          keyboardInset > 0 ? 'pb-4' : 'pb-[max(24px,env(safe-area-inset-bottom))]'
        } max-h-[85vh] overflow-y-auto font-ui text-ink focus:outline-none`}
      >
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4" aria-hidden="true" />
        <h2 className={`${dialogTitleStyle} px-1`}>{title}</h2>

        <div className="mt-5 px-1">
          <div className={labelStyle} id="departure-sheet-buffer">
            {t('startScreen.arriveBefore', 'At the ground before kick-off')}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="departure-sheet-buffer">
            {ARRIVAL_BUFFER_CHOICES.map((minutes) => {
              const chosen = travel.arrivalBufferMinutes === minutes;
              return (
                <button
                  key={minutes}
                  type="button"
                  onClick={() => onAdjust?.({ arrivalBufferMinutes: minutes })}
                  aria-pressed={chosen}
                  className={`${chosen ? chipSelectedStyle : chipStyle} min-h-11 px-4 text-[15px]`}
                >
                  {minutes} min
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 px-1">
          <label htmlFor="departure-sheet-drive" className={labelStyle}>
            {driveLabel}
          </label>
          <div className="flex items-center gap-2">
            {/* Sized by its wrapper: the shared input style is full width. */}
            <div className="w-28">
              <input
                ref={inputRef}
                id="departure-sheet-drive"
                type="number"
                min={0}
                max={MAX_DRIVE_MINUTES}
                inputMode="numeric"
                defaultValue={travel.travelMinutes}
                onChange={() => {
                  driveDirtyRef.current = true;
                }}
                onBlur={commitDrive}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') close();
                }}
                data-testid="departure-sheet-drive"
                className={inputBaseStyle}
              />
            </div>
            <span className="text-[15px] text-ink-3">min</span>
          </div>
          {travel.isEstimate && (
            <p className={`${subtextStyle} mt-2`} data-testid="departure-sheet-estimate-hint">
              {t('startScreen.driveEstimateHint', 'An estimate. Check the route and correct it if needed.')}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={close}
          data-testid="departure-sheet-done"
          className={`${primaryButtonStyle} mt-6 w-full min-h-12`}
        >
          {t('common.done', 'Done')}
        </button>
      </div>
    </div>,
    document.body,
  );
};

export default DepartureSheet;
