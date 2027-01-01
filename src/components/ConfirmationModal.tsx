'use client';

import React, { useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  primaryButtonStyle,
  secondaryButtonStyle,
  dangerConfirmButtonStyle,
  dialogContainerStyle,
  dialogTitleStyle,
  dialogBodyStyle,
  dialogActionsStyle,
} from '@/styles/modalStyles';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { MODAL_BACKDROP_BLOCKING, Z_LAYER } from '@/styles/modalStyles';

export interface ConfirmationModalProps {
  isOpen: boolean;
  title: string;
  message: string | React.ReactNode;
  warningMessage?: string | React.ReactNode;
  /**
   * 'loss' (default): the red box, for something the coach really loses.
   * 'note': plain text, for a warning that can be undone or only names the item.
   */
  warningTone?: 'loss' | 'note';
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * Escape and the device back button, when they must not mean the cancel
   * button's answer (a question whose both buttons do something).
   */
  onDismiss?: () => void;
  isConfirming?: boolean;
  confirmDisabled?: boolean;
  variant?: 'danger' | 'primary';
  /**
   * Opt in: the device back button cancels the dialog (its own pre-pushed
   * history entry). Off by default because many hosts already register their
   * confirm themselves - two registrations would make one back press vanish.
   */
  hardwareBack?: boolean;
}

/**
 * Shared confirmation modal component
 *
 * Provides consistent UX for all confirmation dialogs across the app.
 * Replaces browser-native confirm() and alert() with beautiful custom modal.
 *
 * Features:
 * - Consistent styling with design system
 * - Optional warning messages
 * - Loading states
 * - Disabled states
 * - Danger/primary variants
 * - Full WCAG 2.1 AA accessibility (ARIA, focus management, keyboard navigation)
 */
const ConfirmationModal: React.FC<ConfirmationModalProps> = ({
  isOpen,
  title,
  message,
  warningMessage,
  warningTone = 'loss',
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  onDismiss,
  isConfirming = false,
  confirmDisabled = false,
  variant = 'primary',
  hardwareBack = false,
}) => {
  const { t } = useTranslation();
  const modalRef = useRef<HTMLDivElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);

  // Ref to avoid effect churn when parent re-renders with new callback references
  const dismiss = onDismiss ?? onCancel;
  const dismissRef = useRef(dismiss);
  useEffect(() => { dismissRef.current = dismiss; }, [dismiss]);

  useHardwareBackSubLevel(isOpen && hardwareBack, () => dismissRef.current());

  // Focus trap: keeps Tab cycling within modal
  useFocusTrap(modalRef, isOpen);

  // Focus management and keyboard handler
  useEffect(() => {
    if (isOpen) {
      // Store the element that had focus before modal opened
      previousActiveElementRef.current = document.activeElement as HTMLElement;

      // For danger dialogs, focus the cancel button to prevent accidental destructive actions.
      // For primary dialogs, focus the confirm button for quick confirmation.
      if (variant === 'danger') {
        cancelButtonRef.current?.focus();
      } else {
        confirmButtonRef.current?.focus();
      }

      // ESC key handler to close modal.
      // stopImmediatePropagation prevents parent modals (which also listen on document)
      // from receiving the same Escape event and closing simultaneously.
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.stopImmediatePropagation();
          dismissRef.current();
        }
      };

      document.addEventListener('keydown', handleEscape);

      return () => {
        document.removeEventListener('keydown', handleEscape);

        // Return focus to the element that triggered the modal
        if (previousActiveElementRef.current) {
          previousActiveElementRef.current.focus();
        }
      };
    }
  }, [isOpen, variant]);

  if (!isOpen) return null;

  const finalConfirmLabel = confirmLabel || t('common.confirm', 'Confirm');
  const finalCancelLabel = cancelLabel || t('common.cancel', 'Cancel');
  const titleId = 'confirmation-modal-title';

  return (
    <div
      ref={modalRef}
      className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.modalNested}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className={dialogContainerStyle}>
        {/* Title */}
        {/* With large text the title stops growing at 8.5 % of the screen width (24 px as normal), so a
            long Finnish word ("harjoitustapahtuma?") stays whole inside the card. */}
        <h3 id={titleId} className={`${dialogTitleStyle} mb-3 break-words`} style={{ fontSize: 'min(1.5rem, 8.5vw)' }}>
          {title}
        </h3>

        {/* Main Message */}
        <div className={`${dialogBodyStyle} mb-6 space-y-3`}>
          {typeof message === 'string' ? (
            <p>{message}</p>
          ) : (
            message
          )}

          {/* Warning Message */}
          {warningMessage && warningTone === 'note' && (
            <div>{warningMessage}</div>
          )}
          {warningMessage && warningTone === 'loss' && (
            <div className="p-3 rounded-[14px] bg-loss/[0.08] shadow-[inset_0_0_0_1px_rgb(255_107_107/0.3)]">
              {typeof warningMessage === 'string' ? (
                <p className="text-ink text-sm">{warningMessage}</p>
              ) : (
                warningMessage
              )}
            </div>
          )}
        </div>

        <div className={dialogActionsStyle}>
          <button
            ref={cancelButtonRef}
            onClick={onCancel}
            disabled={isConfirming}
            className={secondaryButtonStyle}
          >
            {finalCancelLabel}
          </button>
          <button
            ref={confirmButtonRef}
            onClick={onConfirm}
            disabled={isConfirming || confirmDisabled}
            className={variant === 'danger' ? dangerConfirmButtonStyle : primaryButtonStyle}
          >
            {isConfirming
              ? t('common.processing', 'Processing...')
              : finalConfirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfirmationModal;
