'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useHardwareBackReserve, useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { Z_LAYER } from '@/styles/modalStyles';
import DrillDiagramEditor from '@/training/DrillDiagramEditor';
import type { ConceptDoneProblem, ConceptEditorMode } from '@/training/ConceptModeParts';
import type { DrillDiagram } from '@/training/types';
import { conceptSaveCheck, conceptToEditor, editorToConcept, hasKeptMarks, stepTeaching, type ConceptFields, type ConceptSaveProblem, type ConceptSaveWarning } from './conceptEditorModel';
import { conceptFormatKey } from './library';
import { NameSheet, QuestionSheet } from './ConceptSheets';
import { OWN_CONCEPT_BODY_MAX_BYTES, OWN_CONCEPT_TITLE_MAX, OWN_STEP_TITLE_MAX, OWN_TEXT_MAX, ownConceptBodyBytes } from './ownConcepts';
import { lintConceptMotion } from './lintMotion';
import { lintConcept } from './validateConcept';
import type { Concept } from './types';

const fieldsOf = (c: Concept): ConceptFields => ({ title: c.title, phase: c.phase, ...(c.question ? { question: c.question } : {}) });

/** A blocking problem in words, and where the editor shows it. */
export function saveProblemMessage(p: ConceptSaveProblem, t: TFunction): string {
  switch (p.code) {
    case 'name':
      return t('playbook.own.nameRequired', 'Give the game concept a name.');
    case 'noPlayers':
      return t('playbook.steps.problemNoPlayers', 'Add at least one of your own players to the pitch.');
    case 'stepTitle':
      return t('playbook.steps.problemStepTitle', 'Step {{n}} has no title.', { n: p.step + 1 });
    case 'stepTitleLong':
      return t('playbook.steps.problemStepTitleLong', 'The title of step {{n}} is too long ({{count}}/{{max}}).', { n: p.step + 1, count: p.count, max: OWN_STEP_TITLE_MAX });
    case 'stepTextLong':
      return t('playbook.steps.problemStepTextLong', 'The text of step {{n}} is too long.', { n: p.step + 1 });
    case 'picture':
      return p.step !== undefined
        ? t('playbook.steps.problemPictureStep', 'Something in the picture of step {{n}} cannot be saved. Check its players and marks.', { n: p.step + 1 })
        : t('playbook.steps.problemPicture', 'Something in the picture cannot be saved. Check the players and marks.');
    case 'tooBig':
      return t('playbook.steps.problemTooBig', 'There are too many steps or marks. Remove some, then save.');
  }
}

/** A warning in words. */
export function saveWarningMessage(w: ConceptSaveWarning, t: TFunction): string {
  return w.code === 'overlap'
    ? t('playbook.steps.warnOverlap', 'In step {{n}} two players are on top of each other.', { n: w.step + 1 })
    : t('playbook.steps.warnRunThrough', 'From step {{n}} to step {{m}} two players run through each other.', { n: w.step + 1, m: w.step + 2 });
}

interface Props {
  /** The concept to edit: an own concept, or a new one's draft (newConceptDraft). */
  base: Concept;
  isNew: boolean;
  /** Saves the concept; false when it failed (the caller tells why; the editor stays open). */
  onSave: (concept: Concept) => Promise<boolean>;
  /** Saved, or the changes were thrown away. */
  onClose: () => void;
}

/**
 * The steps editor of an own concept (Issue #1270, PR 3-4): the Treenit drill editor in concept mode -
 * each phase a step with its title and text, the players dragged, the ball with its holder, every
 * Pelikirja arrow (pass, long ball, shot, dribble, run, press), the highlight rings and the areas (a
 * step's own or shared by every step, with a word). Valmis checks the concept (validateConcept and the limits must pass;
 * players on top of each other or running through each other are only asked about) and saves it;
 * the way out without saving asks first when something changed.
 */
export default function ConceptStepsEditor({ base: opened, isNew, onSave, onClose }: Props) {
  const { t } = useTranslation();
  // The concept as it was opened: a newer copy arriving from sync while editing never re-bases the
  // drawing on screen (the save is the coach's version, newer-edit-wins like every own concept save).
  const [base] = useState(opened);
  useHardwareBackReserve();
  const initialDoc = useMemo(() => conceptToEditor(base), [base]);
  const [fields, setFields] = useState<ConceptFields>(() => fieldsOf(base));
  const fieldsRef = useRef(fields);
  useLayoutEffect(() => {
    fieldsRef.current = fields;
  });
  const docRef = useRef<DrillDiagram>(initialDoc);
  const initialJson = useMemo(() => JSON.stringify(editorToConcept(base, initialDoc, fieldsOf(base))), [base, initialDoc]);
  const [docDirty, setDocDirty] = useState(false);
  const [sheet, setSheet] = useState<{ kind: 'name'; nameError: boolean } | { kind: 'question' } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** One of the editor's own layers (its sheets, menus) is open: the back closes that first. */
  const [editorLayers, setEditorLayers] = useState(false);

  const isChanged = useCallback((doc: DrillDiagram, f: ConceptFields) => JSON.stringify(editorToConcept(base, doc, f)) !== initialJson, [base, initialJson]);
  const dirty = isNew || docDirty;

  const onChange = useCallback(
    (doc: DrillDiagram | null) => {
      if (!doc) return;
      docRef.current = doc;
      setDocDirty(isChanged(doc, fieldsRef.current));
    },
    [isChanged],
  );
  useEffect(() => {
    setDocDirty(isChanged(docRef.current, fields));
  }, [fields, isChanged]);

  const exit = useCallback(() => {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  }, [dirty, onClose]);
  // A back with unsaved changes asks first (its own entry over the editor's; the open sheets above it).
  // Registered only while nothing is open over the editor, so it never sits above an open layer.
  useHardwareBackSubLevel(dirty && !confirmDiscard && !sheet && !editorLayers, () => setConfirmDiscard(true));

  const onDone = useCallback(
    async (doc: DrillDiagram, { force }: { force: boolean }): Promise<ConceptDoneProblem | null> => {
      const concept = editorToConcept(base, doc, fieldsRef.current);
      // Nothing changed: Valmis just closes (no save, so an older copy never overwrites a newer one).
      if (!isNew && JSON.stringify(concept) === initialJson) {
        onClose();
        return null;
      }
      const { problems, warnings } = conceptSaveCheck(
        concept,
        { titleMax: OWN_CONCEPT_TITLE_MAX, stepTitleMax: OWN_STEP_TITLE_MAX, textMax: OWN_TEXT_MAX, bodyMaxBytes: OWN_CONCEPT_BODY_MAX_BYTES, bodyBytes: ownConceptBodyBytes },
        { lint: lintConcept, motion: lintConceptMotion },
      );
      const first = problems[0];
      if (first) {
        const message = saveProblemMessage(first, t);
        if (first.code === 'name') {
          setSheet({ kind: 'name', nameError: true });
          return { message, handled: true };
        }
        if (first.code === 'stepTitle' || first.code === 'stepTitleLong') return { message, frame: first.step, field: 'title' };
        if (first.code === 'stepTextLong') return { message, frame: first.step, field: 'text' };
        return { message, ...(first.code === 'picture' && first.step !== undefined ? { frame: first.step } : {}) };
      }
      // A run-through is shown on the step the players run to.
      const warn = warnings[0];
      if (!force && warn) return { message: saveWarningMessage(warn, t), frame: warn.code === 'runThrough' ? warn.step + 1 : warn.step, warning: true };
      const ok = await onSave(concept);
      if (!ok) return { message: t('playbook.own.saveFailed', 'Saving failed. Try again.'), handled: true };
      onClose();
      return null;
    },
    [base, isNew, initialJson, onSave, onClose, t],
  );

  const format = conceptFormatKey(base);
  const mode = useMemo<ConceptEditorMode>(
    () => ({
      onDone,
      onExit: exit,
      menuItems: [
        { id: 'name', label: t('playbook.steps.nameAndPhase', 'Name and phase of play'), sub: `${fields.title || '—'} · ${fields.phase || '—'}`, onSelect: () => setSheet({ kind: 'name', nameError: false }) },
        { id: 'question', label: t('playbook.steps.question', 'Think about it'), sub: fields.question || t('playbook.steps.noQuestion', 'No question'), onSelect: () => setSheet({ kind: 'question' }) },
      ],
      teaching: stepTeaching,
      hasKeptMarks,
      covered: !!sheet || confirmDiscard,
      onLayersChange: setEditorLayers,
      changed: dirty,
      stepTitleMax: OWN_STEP_TITLE_MAX,
      textMax: OWN_TEXT_MAX,
    }),
    [onDone, exit, fields, sheet, confirmDiscard, dirty, t],
  );

  return (
    <>
      <DrillDiagramEditor value={initialDoc} gameType={base.sport === 'futsal' ? 'futsal' : 'soccer'} onChange={onChange} concept={mode} />
      {sheet?.kind === 'name' && (
        <NameSheet
          fields={fields}
          format={format}
          nameError={sheet.nameError}
          onOk={(title, phase) => {
            setFields((f) => ({ ...f, title, phase }));
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'question' && (
        <QuestionSheet
          value={fields.question ?? ''}
          onOk={(q) => {
            setFields((f) => {
              const { question: _q, ...rest } = f;
              return q ? { ...rest, question: q } : rest;
            });
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      <ConfirmationModal
        isOpen={confirmDiscard}
        hardwareBack
        zClass={Z_LAYER.confirm}
        title={isNew ? t('playbook.steps.discardNewTitle', 'Discard the new game concept?') : t('training.drills.discardTitle', 'Discard changes?')}
        message={isNew ? t('playbook.steps.discardNewBody', 'It has not been saved yet.') : t('playbook.own.discardBody', 'The changes are not saved.')}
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
