import React, { useState } from 'react';
import type { TFunction } from 'i18next';
import ConfirmationModal from '@/components/ConfirmationModal';
import { dialogActionsStyle, noticeCardStyle, secondaryButtonStyle } from '@/styles/modalStyles';
import { drillCount } from './practiceHub';
import { discardQuestion } from './practiceDraft';
import type { TrainingSession } from './types';

/**
 * A practice left half-made when the app closed: the Treenit tab offers it back. Not amber: the
 * view's own main button stays the one that stands out.
 */
export default function UnfinishedPracticeCard({
  t,
  when,
  session,
  isNew,
  onContinue,
  onDiscard,
}: {
  t: TFunction;
  /** "Ti 5.1. 17.30" */
  when: string;
  session: TrainingSession;
  /** Never saved: discarding loses all of it, not only changes. */
  isNew: boolean;
  onContinue: () => void;
  onDiscard: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const count = drillCount(session.blocks);
  const details = [when, session.theme?.trim(), count > 0 ? t('training.sessions.drillCount', '{{count}} drills', { count }) : ''].filter(Boolean);
  return (
    <section className={`${noticeCardStyle} flex flex-col gap-1.5 px-5 py-4`} aria-labelledby="unfinished-practice-title" data-testid="unfinished-practice">
      <h3 id="unfinished-practice-title" className="text-[0.9375rem] font-semibold leading-snug text-ink">
        {t('training.suggest.unfinished', 'Unfinished practice session')}
      </h3>
      <p className="text-sm leading-snug text-ink-2 break-words">{details.join(' · ')}</p>
      <div className={`${dialogActionsStyle} mt-2.5`}>
        <button type="button" className={secondaryButtonStyle} onClick={() => setAsking(true)} data-testid="unfinished-practice-discard">
          {t('training.drills.discard', 'Discard')}
        </button>
        <button type="button" className={secondaryButtonStyle} onClick={onContinue} data-testid="unfinished-practice-continue">
          {t('common.continue', 'Continue')}
        </button>
      </div>
      <ConfirmationModal
        isOpen={asking}
        hardwareBack
        {...discardQuestion(t, isNew)}
        confirmLabel={t('training.drills.discard', 'Discard')}
        cancelLabel={t('common.cancel', 'Cancel')}
        variant="danger"
        onConfirm={() => {
          setAsking(false);
          onDiscard();
        }}
        onCancel={() => setAsking(false)}
      />
    </section>
  );
}
