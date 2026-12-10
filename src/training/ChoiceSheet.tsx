'use client';

import React, { useId } from 'react';
import type { TFunction } from 'i18next';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { MODAL_BACKDROP_BLOCKING, Z_LAYER, dialogTitleStyle, wizardCloseButtonStyle } from '@/styles/modalStyles';

export interface ChoiceSheetOption {
  /** Stable key, also the row's test id. */
  id: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  label: string;
  /** One short line under the label. */
  hint?: string;
  onSelect: () => void;
}

/**
 * The Treenit "how do you start?" bottom sheet (phase 1 S, owner 2026-12-10):
 * one primary button ("+ Uusi harjoitustapahtuma", "+ Uusi harjoite") opens
 * it, and each row is one way to start. Bottom sheet on a phone, a centred
 * dialog on a wide screen; Escape, the phone's back and a tap outside close
 * it. The caller portals it (BodyLayer) and closes it before acting, so the
 * surface a row opens is never stacked under the sheet.
 */
export default function ChoiceSheet({
  t,
  title,
  options,
  onClose,
  testId,
}: {
  t: TFunction;
  title: string;
  options: readonly ChoiceSheetOption[];
  onClose: () => void;
  testId?: string;
}) {
  const titleId = useId();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  const row =
    's1-raised flex min-h-[64px] w-full items-center gap-3 rounded-[16px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
  return (
    <div
      className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.modal} items-end! font-ui text-ink sm:items-center!`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid={testId}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="s1-sheet flex w-full max-w-[480px] flex-col gap-3 rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-3">
          <h2 id={titleId} className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle}>
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {options.map(({ id, icon: Icon, label, hint, onSelect }) => (
          <button key={id} type="button" onClick={onSelect} className={row} data-testid={id}>
            <Icon className="h-7 w-7 flex-shrink-0 text-ink" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-bold leading-snug text-ink">{label}</span>
              {hint && <span className="block text-[13px] leading-snug text-ink-3">{hint}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
