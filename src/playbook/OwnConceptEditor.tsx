'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  ModalStickyPrimary,
  Z_LAYER,
  fieldErrorStyle,
  inputBaseStyle,
  inputErrorStyle,
  labelStyle,
  textareaStyle,
} from '@/styles/modalStyles';
import TrainingModal from '@/training/TrainingModal';
import { formatLabel } from './library';
import {
  OWN_CONCEPT_TITLE_MAX,
  OWN_STEP_TITLE_MAX,
  OWN_TEXT_MAX,
  charCount,
  conceptTexts,
  ownConceptTextsProblem,
  type OwnConcept,
  type OwnConceptTexts,
} from './ownConcepts';

interface Props {
  record: OwnConcept;
  /** Resolves false when the save failed (the editor stays open with the texts). */
  onSave: (texts: OwnConceptTexts) => Promise<boolean>;
  onClose: () => void;
}

/** A text field's "12/36" counter, only near the limit (from 80 %). */
function Counter({ value, max, id }: { value: string; max: number; id: string }) {
  const n = charCount(value);
  if (n < Math.floor(max * 0.8)) return null;
  return (
    <span id={id} className={`text-[12px] tabular-nums ${n > max ? 'text-loss' : 'text-ink-3'}`} aria-live="polite">
      {n}/{max}
    </span>
  );
}

/**
 * "Muokkaa" of an own concept (Issue #1270, PR 2): its texts - the name (≤36), each step's title
 * (≤36) and text, and the "Pohdittavaksi" question (optional). The picture, the steps and the format
 * stay as they are (the steps editor is PR 3). Changes are asked about before they are thrown away
 * (back, Escape, Peruuta), as in the drill editor.
 */
export default function OwnConceptEditor({ record, onSave, onClose }: Props) {
  const { t } = useTranslation();
  const initial = useMemo(() => conceptTexts(record.concept), [record.concept]);
  const [texts, setTexts] = useState<OwnConceptTexts>(initial);
  const [problem, setProblem] = useState<ReturnType<typeof ownConceptTextsProblem>>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = JSON.stringify(texts) !== JSON.stringify(initial);

  const requestClose = useCallback(() => {
    if (confirmDiscard) setConfirmDiscard(false);
    else if (dirty) setConfirmDiscard(true);
    else onClose();
  }, [dirty, confirmDiscard, onClose]);
  useEscapeToClose(!confirmDiscard, requestClose);
  useModalHardwareBack(true, () => {
    if (dirty) {
      setConfirmDiscard(true);
      return true;
    }
    onClose();
  });
  useHardwareBackSubLevel(dirty && !confirmDiscard && !saving, () => setConfirmDiscard(true));

  const setStep = (i: number, key: 'title' | 'text', value: string) =>
    setTexts((s) => ({ ...s, steps: s.steps.map((st, k) => (k === i ? { ...st, [key]: value } : st)) }));

  const save = async () => {
    const bad = ownConceptTextsProblem(texts);
    setProblem(bad);
    if (bad) {
      document.getElementById(bad.field === 'title' ? 'own-concept-title' : `own-step-title-${bad.step}`)?.focus();
      return;
    }
    setSaving(true);
    const ok = await onSave(texts);
    setSaving(false);
    if (ok) onClose();
  };

  const titleBad = problem?.field === 'title';
  const c = record.concept;
  return (
    <>
      <TrainingModal
        title={t('playbook.own.editTitle', 'Edit the concept')}
        onClose={requestClose}
        closeLabel={t('common.cancel', 'Cancel')}
        closeTestId="own-concept-editor-cancel"
        zClass={Z_LAYER.modalNested}
        testId="own-concept-editor"
        covered={confirmDiscard}
        footer={
          <ModalStickyPrimary onClick={() => void save()} disabled={saving} dataTestId="own-concept-save">
            {t('common.save', 'Save')}
          </ModalStickyPrimary>
        }
      >
        <div className="flex flex-col gap-5 pb-4">
          <div className="flex flex-col">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor="own-concept-title" className={labelStyle}>
                {t('playbook.own.name', 'Name')}
              </label>
              <Counter value={texts.title} max={OWN_CONCEPT_TITLE_MAX} id="own-concept-title-count" />
            </div>
            <input
              id="own-concept-title"
              type="text"
              value={texts.title}
              maxLength={OWN_CONCEPT_TITLE_MAX}
              onChange={(e) => setTexts((s) => ({ ...s, title: e.target.value }))}
              aria-invalid={titleBad || undefined}
              aria-describedby={titleBad ? 'own-concept-title-error' : undefined}
              className={`${inputBaseStyle} font-display! text-[22px]! font-extrabold! ${titleBad ? inputErrorStyle : ''}`}
              data-testid="own-concept-title"
            />
            {titleBad && (
              <p id="own-concept-title-error" role="alert" className={fieldErrorStyle}>
                {t('playbook.own.nameRequired', 'Give the concept a name.')}
              </p>
            )}
            {/* The format is the picture's: fixed. */}
            <p className="mt-2 text-[13px] text-ink-3" data-testid="own-concept-format">
              {t('playbook.own.formatFixed', '{{phase}} · {{format}}. The picture and the format cannot be changed on this page.', { phase: c.phase, format: formatLabel(c) })}
            </p>
          </div>

          <ol className="flex flex-col gap-4">
            {texts.steps.map((s, i) => {
              const bad = problem?.field === 'stepTitle' && problem.step === i;
              return (
                <li key={i} className="drill-card s1-raised flex flex-col gap-2 p-3" data-testid="own-concept-step">
                  <p className="text-[12px] font-bold uppercase tracking-[0.16em] text-action">
                    {t('playbook.stepN', 'Step {{n}}', { n: i + 1 })}
                  </p>
                  <div className="flex flex-col">
                    <div className="flex items-baseline justify-between gap-2">
                      <label htmlFor={`own-step-title-${i}`} className={labelStyle}>
                        {t('playbook.own.stepTitle', 'Title')}
                      </label>
                      <Counter value={s.title} max={OWN_STEP_TITLE_MAX} id={`own-step-title-count-${i}`} />
                    </div>
                    <input
                      id={`own-step-title-${i}`}
                      type="text"
                      value={s.title}
                      maxLength={OWN_STEP_TITLE_MAX}
                      onChange={(e) => setStep(i, 'title', e.target.value)}
                      aria-invalid={bad || undefined}
                      aria-describedby={bad ? `own-step-title-error-${i}` : undefined}
                      className={`${inputBaseStyle} ${bad ? inputErrorStyle : ''}`}
                      data-testid="own-step-title"
                    />
                    {bad && (
                      <p id={`own-step-title-error-${i}`} role="alert" className={fieldErrorStyle}>
                        {t('playbook.own.stepTitleRequired', 'Give the step a title.')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col">
                    <label htmlFor={`own-step-text-${i}`} className={labelStyle}>
                      {t('playbook.own.stepText', 'Text for the players')}
                    </label>
                    <textarea
                      id={`own-step-text-${i}`}
                      value={s.text}
                      rows={3}
                      maxLength={OWN_TEXT_MAX}
                      onChange={(e) => setStep(i, 'text', e.target.value)}
                      className={textareaStyle}
                      data-testid="own-step-text"
                    />
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="flex flex-col">
            <label htmlFor="own-concept-question" className={labelStyle}>
              {t('playbook.own.question', 'A question for the players')}
            </label>
            <textarea
              id="own-concept-question"
              value={texts.question}
              rows={2}
              maxLength={OWN_TEXT_MAX}
              onChange={(e) => setTexts((s) => ({ ...s, question: e.target.value }))}
              className={textareaStyle}
              data-testid="own-concept-question"
            />
          </div>
        </div>
      </TrainingModal>

      <ConfirmationModal
        isOpen={confirmDiscard}
        hardwareBack
        title={t('training.drills.discardTitle', 'Discard changes?')}
        message={t('playbook.own.discardBody', 'Your changes to this concept are not saved.')}
        confirmLabel={t('training.drills.discard', 'Discard')}
        cancelLabel={t('training.drills.keepEditing', 'Keep editing')}
        variant="danger"
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
}
