'use client';

import React, { useId } from 'react';
import {
  CollapsibleModalHeader,
  MODAL_BACKDROP,
  modalContainerStyle,
  type CollapsingHeaderController,
} from '@/styles/modalStyles';

/**
 * The Treenit full-screen surfaces in the app's own modal shell (design review
 * 2026-12-06, X2): the carbon modal container, CollapsibleModalHeader (centred
 * title; the X only where there is no back gesture, owner decision
 * 2026-07-17), a scrolling body and an optional pinned footer - in the house
 * modals that is ModalStickyPrimary, the ONE commit action (Cancel is the X /
 * the phone's back). Escape and back stay with each surface's own hooks.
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
  children,
}: TrainingModalProps) {
  const titleId = useId();
  return (
    <div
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
        >
          <div className={`mx-auto flex w-full ${maxWidthClass} flex-col gap-4 px-4 pt-3 pb-6`}>{children}</div>
        </div>
        {footer && <div className={`mx-auto w-full ${maxWidthClass}`}>{footer}</div>}
      </div>
    </div>
  );
}
