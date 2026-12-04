'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineClipboardDocumentList, HiOutlineDocumentDuplicate, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import { categoryLabel, focusTagLabel } from './DrillEditor';
import { playerRangeText } from './drillLibrary';
import type { Drill } from './types';

type T = ReturnType<typeof useTranslation>['t'];

/** "6–8 v." / "6–8 yrs" for a starter age group id ("6-8"). */
export const ageGroupLabel = (t: T, age: string): string =>
  t('training.starter.ageGroup', '{{range}} yrs', { range: age.replace('-', '–') });

/**
 * One MatchOps starter drill, read-only (plan A6c): the field picture, what is
 * done, the coaching points and the equipment. "Kopioi omaksi" saves an
 * editable own copy; the starter drill itself never changes.
 */
export default function StarterDrillView({
  drill,
  onCopy,
  onClose,
  copying = false,
}: {
  drill: Drill;
  onCopy: () => void;
  onClose: () => void;
  copying?: boolean;
}) {
  const { t } = useTranslation();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, onClose);
  const range = playerRangeText(drill);
  const meta = [
    categoryLabel(t, drill.category),
    drill.durationMinutes > 0 ? t('training.drills.minutesShort', '{{n}} min', { n: drill.durationMinutes }) : null,
    range ? t('training.drills.playersShort', '{{range}} pl.', { range }) : null,
    (drill.ageGroups ?? []).map((a) => ageGroupLabel(t, a)).join(', ') || null,
  ].filter(Boolean);

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="starter-drill-title"
        data-testid="starter-drill-view"
        className="s1-canvas fixed inset-0 z-[70] overflow-y-auto font-ui text-ink antialiased"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pb-28 sm:px-7">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">{t('training.starter.title', 'MatchOps starter drills')}</p>
              <h2 id="starter-drill-title" className="font-display text-[clamp(28px,7vw,36px)] font-extrabold leading-tight">
                {drill.name}
              </h2>
              <p className="mt-1 text-[15px] font-semibold text-ink-2" data-testid="starter-drill-meta">
                {meta.join(' · ')}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Close')}
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="starter-drill-close"
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {drill.diagram ? (
            <div className="overflow-hidden rounded-[16px]">
              <DrillDiagramThumb diagram={drill.diagram} gameType={drill.gameType} fallbackWidth={320} />
            </div>
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center rounded-[16px] bg-surface-2" aria-hidden="true">
              <HiOutlineClipboardDocumentList className="h-10 w-10 text-ink-3" />
            </div>
          )}

          {(drill.focusTags ?? []).length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('training.drills.focus', 'Focus')}>
              {(drill.focusTags ?? []).map((tag) => (
                <li key={tag} className="rounded-full bg-action/15 px-3 py-1 text-[14px] font-semibold text-action">
                  {focusTagLabel(t, tag)}
                </li>
              ))}
            </ul>
          )}

          <p className="whitespace-pre-line text-[16px] leading-relaxed text-ink" data-testid="starter-drill-description">
            {drill.description}
          </p>

          {drill.coachingPoints.length > 0 && (
            <section aria-labelledby="starter-drill-points" className="flex flex-col gap-2">
              <h3 id="starter-drill-points" className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                {t('training.starter.coachingPoints', 'Coaching points')}
              </h3>
              <ul className="flex flex-col gap-1.5">
                {drill.coachingPoints.map((point) => (
                  <li key={point} className="flex gap-2 text-[16px] leading-snug text-ink">
                    <span className="mt-[9px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-action" aria-hidden="true" />
                    {point}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {drill.equipment.length > 0 && (
            <section aria-labelledby="starter-drill-equipment" className="flex flex-col gap-2">
              <h3 id="starter-drill-equipment" className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                {t('training.starter.equipment', 'Equipment')}
              </h3>
              <p className="text-[15px] leading-snug text-ink-2">{drill.equipment.map((e) => `${e.quantity} ${e.type}`).join(' · ')}</p>
            </section>
          )}
        </div>
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-[70] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] font-ui text-ink backdrop-blur-sm"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-1 px-4 pt-3 sm:px-7">
          <button
            type="button"
            onClick={onCopy}
            disabled={copying}
            className="s1-primary flex h-12 w-full items-center justify-center gap-2 rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="starter-drill-copy"
          >
            <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
            {t('training.starter.copy', 'Copy to my drills')}
          </button>
          <p className="text-center text-[13px] text-ink-3">{t('training.starter.readOnlyHint', 'Read-only. Copy it to change it.')}</p>
        </div>
      </div>
    </>
  );
}
