'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { HiOutlineSparkles } from 'react-icons/hi2';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { MODAL_BACKDROP_BLOCKING, Z_LAYER, dialogBodyStyle, secondaryButtonStyle } from '@/styles/modalStyles';

/**
 * An AI request in progress (owner round 2, 2026-12-10): a centred card over
 * the whole screen, never below the fold - the sparkle animation, what is
 * happening, the counter (seconds so far, or "2 / 3" in the funnel), an
 * optional progress bar and Cancel. The screen under it waits (the request
 * owns it), so the backdrop does not close it; Cancel, Escape and the phone's
 * back cancel the request. Rendered into <body>, above the Treenit sheets.
 */
export default function AiProgressOverlay({
  title,
  detail,
  progress,
  cancelLabel,
  onCancel,
  testId,
  textTestId,
  cancelTestId,
}: {
  /** What the AI does ("Tekoäly piirtää harjoitetta…"). */
  title: string;
  /** The counter line under it (seconds so far, "can take up to …"). */
  detail?: string;
  /** 0..1 for a bar (the funnel's rows), absent for none. */
  progress?: number;
  cancelLabel: string;
  onCancel: () => void;
  testId: string;
  /** The test anchor of the counter line (kept from the inline progress rows). */
  textTestId?: string;
  cancelTestId: string;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });
  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onCancelRef.current();
    };
    // Capture: Escape cancels the request before the sheet under it would close.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useModalHardwareBack(true, () => {
    onCancelRef.current();
    return false;
  });
  if (typeof document === 'undefined') return null;
  const pct = progress === undefined ? null : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return createPortal(
    <div className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.confirm} px-6 font-ui text-ink antialiased`} data-testid={`${testId}-overlay`}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${testId}-title`}
        aria-describedby={detail ? `${testId}-detail` : undefined}
        className="s1-list flex w-full max-w-[340px] flex-col items-center gap-4 px-6 pb-6 pt-7 text-center"
        data-testid={testId}
      >
        <span className="relative flex h-16 w-16 items-center justify-center" aria-hidden="true">
          <span className="absolute inset-0 animate-ping rounded-full bg-action/20 motion-reduce:animate-none" />
          <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-action/15 shadow-[inset_0_0_0_1px_rgb(255_178_36/0.35)]">
            <HiOutlineSparkles className="h-8 w-8 animate-pulse text-action motion-reduce:animate-none" />
          </span>
        </span>
        <div className="flex flex-col gap-1.5" role="status" aria-live="polite">
          <h2 id={`${testId}-title`} className="font-display text-[22px] font-bold leading-tight text-ink">
            {title}
          </h2>
          {detail && (
            <p id={`${testId}-detail`} className={`${dialogBodyStyle} tabular-nums`} data-testid={textTestId}>
              {detail}
            </p>
          )}
        </div>
        {pct !== null && (
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            data-testid={`${testId}-bar`}
          >
            <div className="h-full rounded-full bg-action transition-[width] duration-500" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        )}
        <button ref={cancelRef} type="button" onClick={onCancel} className={`${secondaryButtonStyle} w-full`} data-testid={cancelTestId}>
          {cancelLabel}
        </button>
      </div>
    </div>,
    document.body,
  );
}
