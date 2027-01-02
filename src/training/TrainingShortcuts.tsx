'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import type { IconType } from 'react-icons';
import { HiOutlineAdjustmentsHorizontal, HiOutlineClock, HiOutlineFire } from 'react-icons/hi2';
import { HOME_CARD } from '@/components/HomeDashboard';
import ActiveClockRow from './ActiveClockRow';
import { ACTIVE_CLOCK_SLOT, useLiveActiveTime } from './liveActiveTime';

function Shortcut({ icon: Icon, label, name, onClick, testId }: {
  icon: IconType;
  label: string;
  /** The full name for a screen reader, when the label is a shorter form of it. */
  name?: string;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name}
      data-testid={testId}
      className="flex min-h-[4.5rem] min-w-0 flex-1 flex-col items-center justify-center gap-1.5 px-1.5 py-2.5 text-center transition-colors tight:min-h-14 tight:flex-none tight:flex-row tight:justify-start tight:gap-3.5 tight:px-4 tight:text-left hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
    >
      <Icon className="h-[22px] w-[22px] flex-shrink-0 text-action" aria-hidden="true" />
      <span className="block max-w-full break-words text-sm font-semibold leading-tight text-ink">{label}</span>
    </button>
  );
}

/**
 * Treenit > Tapahtumat: the active-time clock, the warm-up plan and the training settings side by side.
 * With large text they stack into rows, so no word breaks in the middle.
 * While a measurement runs, the clock has its own full-width row above, so its time and state have room.
 */
export default function TrainingShortcuts({ t, onOpenClock, onOpenWarmup, onOpenSettings }: {
  t: TFunction;
  onOpenClock: () => void;
  onOpenWarmup?: () => void;
  onOpenSettings: () => void;
}) {
  const [live] = useLiveActiveTime(ACTIVE_CLOCK_SLOT);
  return (
    <>
      {live && (
        <div className={`${HOME_CARD} flex flex-col`}>
          <ActiveClockRow t={t} onOpen={onOpenClock} />
        </div>
      )}
      <div className={`${HOME_CARD} flex items-stretch divide-x divide-hairline overflow-hidden tight:flex-col tight:divide-x-0 tight:divide-y`} data-testid="training-shortcuts">
        {!live && (
          <Shortcut
            icon={HiOutlineClock}
            label={t('training.shortcut.clock', 'Active time')}
            onClick={onOpenClock}
            testId="active-clock-row"
          />
        )}
        {onOpenWarmup && (
          <Shortcut icon={HiOutlineFire} label={t('training.warmupRow', 'Warm-up')} onClick={onOpenWarmup} testId="training-warmup-row" />
        )}
        <Shortcut
          icon={HiOutlineAdjustmentsHorizontal}
          label={t('training.shortcut.settings', 'Settings')}
          name={t('training.settings.title', 'Training settings')}
          onClick={onOpenSettings}
          testId="training-settings-row"
        />
      </div>
    </>
  );
}
