'use client';

import React, { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts/ToastProvider';
import BodyLayer from '@/training/BodyLayer';
import ConceptStepsEditor from './ConceptStepsEditor';
import { useOwnConceptActions } from './useOwnConcepts';
import type { OwnConcept } from './ownConcepts';
import type { Concept } from './types';

/**
 * "Uusi konsepti"'s steps editor on the draft (the library's): Valmis saves it as a new own concept;
 * `onClose` gets the saved record (the library opens it in Omat) or null (thrown away).
 */
export default function NewOwnConcept({ draft, onClose }: { draft: Concept; onClose: (made: OwnConcept | null) => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const actions = useOwnConceptActions();
  const made = useRef<OwnConcept | null>(null);
  const save = useCallback(
    async (concept: Concept): Promise<boolean> => {
      const record = await actions.saveConcept(null, concept);
      if (!record) {
        showToast(t('playbook.own.saveFailed', 'Could not save the concept. Try again.'), 'error');
        return false;
      }
      made.current = record;
      showToast(t('playbook.own.saved', 'Concept saved'), 'success');
      return true;
    },
    [actions, showToast, t],
  );
  return (
    <BodyLayer>
      <ConceptStepsEditor base={draft} isNew onSave={save} onClose={() => onClose(made.current)} />
    </BodyLayer>
  );
}
