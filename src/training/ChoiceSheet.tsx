'use client';

import React from 'react';
import BottomSheet from '@/components/BottomSheet';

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
  title,
  options,
  onClose,
  testId,
}: {
  title: string;
  options: readonly ChoiceSheetOption[];
  onClose: () => void;
  testId?: string;
}) {
  const row =
    's1-raised flex min-h-[64px] w-full items-center gap-3 rounded-[16px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
  return (
    <BottomSheet title={title} onClose={onClose} layer="modal" phoneBack="modal" testId={testId}>
      {options.map(({ id, icon: Icon, label, hint, onSelect }) => (
        <button key={id} type="button" onClick={onSelect} className={row} data-testid={id}>
          <Icon className="h-7 w-7 flex-shrink-0 text-ink" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-bold leading-snug text-ink">{label}</span>
            {hint && <span className="block text-[13px] leading-snug text-ink-3">{hint}</span>}
          </span>
        </button>
      ))}
    </BottomSheet>
  );
}
