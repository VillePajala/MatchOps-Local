'use client';

import React, { useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineChevronRight, HiOutlineClipboardDocumentList, HiOutlineSquares2X2 } from 'react-icons/hi2';
import { HOME_CARD } from '@/components/HomeDashboard';
import { lazyModal } from '@/components/lazyModal';

/** Only accounts with the training flag open it: nobody else downloads it. */
const DrillLibrary = lazyModal(() => import('./DrillLibrary'), { warm: false });

/**
 * The Harjoitukset (Training) Home tab's panel. Shown only to accounts with
 * the `training` flag (src/training/feature.ts). So far: the drill library
 * ("Harjoitteet"); the session list and "Uusi harjoitus" come in the next
 * training PRs (training-planner-plan.md, section 3).
 */
export default function TrainingHomePanel({ t }: { t: TFunction }) {
  const [drillsOpen, setDrillsOpen] = useState(false);
  return (
    <>
      <section
        className={`${HOME_CARD} flex flex-col items-center gap-3 px-6 py-7 text-center`}
        data-testid="home-training-panel"
        aria-labelledby="home-training-title"
      >
        <HiOutlineClipboardDocumentList className="h-10 w-10 text-ink-2" aria-hidden="true" />
        <h2 id="home-training-title" className="text-lg font-semibold leading-snug text-ink">
          {t('training.panelTitle', 'Plan your training')}
        </h2>
        <p className="text-sm leading-relaxed text-ink-3">
          {t(
            'training.panelBody',
            'Start with your drills: save the ones you use, with a quick picture of the field. Planning whole sessions comes next.',
          )}
        </p>
      </section>

      <div className={`${HOME_CARD} flex flex-col`}>
        <button
          type="button"
          onClick={() => setDrillsOpen(true)}
          data-testid="training-drills-row"
          className="group/row relative flex w-full items-stretch gap-3.5 rounded-[22px] pl-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        >
          <HiOutlineSquares2X2 className="h-[22px] w-[22px] flex-shrink-0 self-center text-ink-2" aria-hidden="true" />
          <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 pr-4">
            <span className="min-w-0 flex-1">
              <span className="block break-words text-base font-semibold leading-snug text-ink">{t('training.drills.title', 'Drills')}</span>
              <span className="block break-words text-[13px] leading-tight text-ink-3">
                {t('training.drillsRowSub', 'Your own drills with field pictures')}
              </span>
            </span>
            <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
          </span>
        </button>
      </div>

      {drillsOpen && <DrillLibrary isOpen onClose={() => setDrillsOpen(false)} />}
    </>
  );
}
