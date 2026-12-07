'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineDocumentDuplicate } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { ModalStickyPrimary, Z_LAYER, neutralBadgeStyle, sectionLabelStyle, subtextStyle } from '@/styles/modalStyles';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import TrainingModal from './TrainingModal';
import { DrillAdaptations, TextParagraphs, categoryLabel, drillAgeLabel, focusTagLabel, pointsHeadingLabel } from './DrillEditor';
import { playerRangeText } from './drillLibrary';
import type { Drill } from './types';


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
    drillAgeLabel(t, drill) || null,
  ].filter(Boolean);

  return (
    <TrainingModal
      title={drill.name}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="starter-drill-close"
      zClass={Z_LAYER.modalNested}
      testId="starter-drill-view"
      footer={
        <ModalStickyPrimary onClick={onCopy} disabled={copying} dataTestId="starter-drill-copy">
          <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
          {t('training.starter.copy', 'Copy to my drills')}
        </ModalStickyPrimary>
      }
    >
      <p className="text-center text-[15px] font-medium text-ink-2" data-testid="starter-drill-meta">
        {meta.join(' · ')}
      </p>

      {drill.diagram && (
        <div className="overflow-hidden rounded-[16px]">
          <DrillDiagramThumb diagram={drill.diagram} gameType={drill.gameType} fallbackWidth={320} />
        </div>
      )}

      {(drill.focusTags ?? []).length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('training.drills.focus', 'Focus')}>
          {(drill.focusTags ?? []).map((tag) => (
            <li key={tag} className={neutralBadgeStyle}>
              {focusTagLabel(t, tag)}
            </li>
          ))}
        </ul>
      )}

      <TextParagraphs text={drill.description} className="text-[16px] leading-relaxed text-ink" testId="starter-drill-description" />

      {drill.coachingPoints.length > 0 && (
        <section aria-labelledby="starter-drill-points" className="flex flex-col gap-2">
          <h3 id="starter-drill-points" className={sectionLabelStyle}>
            {pointsHeadingLabel(t, drill.pointsHeading)}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {drill.coachingPoints.map((point) => (
              <li key={point} className="flex gap-2 text-[16px] leading-snug text-ink">
                <span className="mt-[9px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-ink-3" aria-hidden="true" />
                {point}
              </li>
            ))}
          </ul>
        </section>
      )}

      <DrillAdaptations t={t} easier={drill.easier} harder={drill.harder} testId="starter-drill-adaptations" />

      {drill.equipment.length > 0 && (
        <section aria-labelledby="starter-drill-equipment" className="flex flex-col gap-2">
          <h3 id="starter-drill-equipment" className={sectionLabelStyle}>
            {t('training.starter.equipment', 'Equipment')}
          </h3>
          <p className="text-[15px] leading-snug text-ink-2">{drill.equipment.map((e) => `${e.quantity} ${e.type}`).join(' · ')}</p>
        </section>
      )}

      <p className={`${subtextStyle} text-center`}>{t('training.starter.readOnlyHint', 'Read-only. Copy it to change it.')}</p>
    </TrainingModal>
  );
}
