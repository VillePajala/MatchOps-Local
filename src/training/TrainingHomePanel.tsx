'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineClipboardDocumentList } from 'react-icons/hi2';
import { HOME_CARD } from '@/components/HomeDashboard';

/**
 * The Harjoitukset (Training) Home tab's panel. Shown only to accounts with
 * the `training` flag (src/training/feature.ts). This first slice is the
 * empty state; the session list, "Uusi harjoitus" and the drill library come
 * in the next training PRs (training-planner-plan.md, section 3).
 */
export default function TrainingHomePanel({ t }: { t: TFunction }) {
  return (
    <section
      className={`${HOME_CARD} flex flex-col items-center gap-3 px-6 py-8 text-center`}
      data-testid="home-training-panel"
      aria-labelledby="home-training-empty-title"
    >
      <HiOutlineClipboardDocumentList className="h-10 w-10 text-ink-2" aria-hidden="true" />
      <h2 id="home-training-empty-title" className="text-lg font-semibold leading-snug text-ink">
        {t('training.emptyTitle', 'Training is coming')}
      </h2>
      <p className="text-sm leading-relaxed text-ink-3">
        {t(
          'training.emptyBody',
          "This is where you will plan your team's training sessions: drills, stations, the warm-up and attendance. The first tools arrive soon.",
        )}
      </p>
    </section>
  );
}
