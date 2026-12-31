'use client';

import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import * as Sentry from '@sentry/nextjs';
import { focusTrapManager } from '@/hooks/useFocusTrap';
import { useHardwareBackReserve } from '@/hooks/useModalHardwareBack';
import {
  CollapsibleModalHeader,
  MODAL_BACKDROP,
  modalContainerStyle,
  type CollapsingHeaderController,
} from '@/styles/modalStyles';

/** How many Treenit surfaces are mounted now (nested ones count once each). */
let trainingAreaDepth = 0;
const setAreaTag = (value: string | undefined) => {
  // Guarded like launchTiming: a Sentry build (or test double) without setTag is a no-op.
  if (typeof Sentry.setTag === 'function') Sentry.setTag('area', value);
};

/**
 * Tags Sentry events with `area: training` while any Treenit surface is shown
 * (the tab's panel, a Treenit modal), so issues from the newly released
 * planner can be filtered without stack frames (release review, monitoring).
 * Counted, so a closing nested surface does not clear the tag under another.
 */
export function useTrainingSentryArea(): void {
  // Every Treenit surface (the tab's panel, a Treenit modal, the drill view)
  // calls this, so the back stack keeps its spare entries while Treenit is
  // shown: a back can never run out of entries and leave the app from inside
  // Treenit (back guard, see useModalHardwareBack's reserve).
  useHardwareBackReserve();
  useEffect(() => {
    trainingAreaDepth += 1;
    if (trainingAreaDepth === 1) setAreaTag('training');
    return () => {
      trainingAreaDepth = Math.max(0, trainingAreaDepth - 1);
      if (trainingAreaDepth === 0) setAreaTag(undefined);
    };
  }, []);
}

/**
 * The Treenit full-screen surfaces in the app's own modal shell (design review
 * 2026-12-06, X2): the carbon modal container, CollapsibleModalHeader (centred
 * title; the X only where there is no back gesture, owner decision
 * 2026-07-17), a scrolling body and an optional pinned footer - in the house
 * modals that is ModalStickyPrimary, the ONE commit action (Cancel is the X /
 * the phone's back). Escape and back stay with each surface's own hooks.
 *
 * While open, the app behind (#app-root) is `inert` (U17): Tab no longer
 * walks into the calendar under a Practice Card, and screen readers do not
 * read it. Only the background is made inert - no Tab trap of its own, since
 * Treenit dialogs open inline inside these surfaces (confirmations, the share
 * sheet) and keep their own focus handling. The house modals are unchanged;
 * the same reference count (focusTrapManager) is shared with them.
 */
export interface TrainingModalProps {
  title: React.ReactNode;
  onClose: () => void;
  closeLabel: string;
  closeTestId?: string;
  /** The stacking rung (Z_LAYER value: z-[60] a Home surface, z-[70] one opened from it). */
  zClass: string;
  testId?: string;
  /** Another surface is on top: hidden from assistive tech. */
  covered?: boolean;
  /** Small pinned cluster beside the title. */
  actions?: React.ReactNode;
  /** The collapsing region under the title (add buttons, tabs, filters). */
  header?: React.ReactNode;
  collapse?: CollapsingHeaderController;
  /** Pinned under the body (ModalStickyPrimary, a timer bar). */
  footer?: React.ReactNode;
  scrollRef?: React.Ref<HTMLDivElement>;
  /** Test anchor on the scrolling body. */
  bodyTestId?: string;
  onScroll?: React.UIEventHandler<HTMLDivElement>;
  /** The body column's width (default 640 px). */
  maxWidthClass?: string;
  /** The surface puts its own X in `actions` (a lightbox: top right); no X on the left. */
  hideClose?: boolean;
  /** A tap on the body's empty space (beside or under the content) - a lightbox closes on it. */
  onBackdropClick?: () => void;
  /** A page-like surface: a "<" back arrow on the left (always shown) and a left-aligned title. */
  back?: boolean;
  children: React.ReactNode;
}

export default function TrainingModal({
  title,
  onClose,
  closeLabel,
  closeTestId,
  zClass,
  testId,
  covered,
  actions,
  header,
  collapse,
  footer,
  scrollRef,
  bodyTestId,
  onScroll,
  maxWidthClass = 'max-w-[640px]',
  onBackdropClick,
  hideClose,
  back,
  children,
}: TrainingModalProps) {
  const titleId = useId();
  useTrainingSentryArea();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const modal = ref.current;
    const appRoot = focusTrapManager.getAppRoot();
    // Only a surface outside the app root (BodyLayer portals them to <body>): an inert
    // root that contained the modal would make the modal itself unusable.
    if (!modal || !appRoot || appRoot === modal || appRoot.contains(modal) || modal.contains(appRoot)) return;
    focusTrapManager.increment();
    return () => focusTrapManager.decrement();
  }, []);
  return (
    <div
      ref={ref}
      className={`${MODAL_BACKDROP} ${zClass} font-ui text-ink antialiased`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-hidden={covered ? true : undefined}
      data-testid={testId}
    >
      <div className={`${modalContainerStyle} relative h-full w-full`}>
        <CollapsibleModalHeader
          titleId={titleId}
          title={title}
          onClose={onClose}
          closeLabel={closeLabel}
          closeTestId={closeTestId}
          actions={actions}
          collapse={collapse}
          hideClose={hideClose}
          back={back}
        >
          {header}
        </CollapsibleModalHeader>
        <div
          ref={scrollRef}
          data-testid={bodyTestId}
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={(e) => {
            collapse?.onScroll(e);
            onScroll?.(e);
          }}
          onClick={onBackdropClick ? (e) => e.target === e.currentTarget && onBackdropClick() : undefined}
        >
          <div
            className={`mx-auto flex w-full ${maxWidthClass} flex-col gap-4 px-4 pt-3 pb-6 ${onBackdropClick ? 'min-h-full' : ''}`}
            onClick={onBackdropClick ? (e) => e.target === e.currentTarget && onBackdropClick() : undefined}
            data-testid={onBackdropClick && testId ? `${testId}-backdrop` : undefined}
          >
            {children}
          </div>
        </div>
        {footer && <div className={`mx-auto w-full ${maxWidthClass}`}>{footer}</div>}
      </div>
    </div>
  );
}
