'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts/ToastProvider';
import { useDataStore } from '@/hooks/useDataStore';
import { useDrills } from '@/training/useDrills';
import { equipmentForSave, syncEquipment } from '@/training/equipment';
import { TRAINING_LIMITS, type Drill } from '@/training/types';
import logger from '@/utils/logger';
import { conceptToDrill } from './conceptToDrill';
import type { Concept } from './types';

export interface CopyConceptToDrill {
  /** A copy is being saved (the button waits). */
  busy: boolean;
  /** The copy open in the drill editor, or null. */
  editing: Drill | null;
  /** "Kopioi omaksi harjoitteeksi": save the new own drill, then open it in the editor. */
  copy: () => Promise<void>;
  /** The editor's save (an own drill, local-first). Resolves false when it failed (the editor stays). */
  save: (drill: Drill) => Promise<boolean>;
  /** The editor closed (saved or not: the copy is already among the coach's drills). */
  close: () => void;
}

/**
 * "Kopioi omaksi harjoitteeksi" (Issue #1270, PR 1), as the Treenit "Kopioi omaksi" of a starter drill
 * does it: the new own drill is SAVED first (so it is in Treenit > Omat even when the coach backs out
 * of the editor), a toast says "Harjoite luotu", and the drill editor opens on it. Saved through the
 * DataStore like every own drill (IndexedDB at once; in cloud mode the push is queued, so it works
 * offline). Copying the same concept again names the new one "<title> (2)".
 */
export function useCopyConceptToDrill(concept: Concept): CopyConceptToDrill {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { getStore } = useDataStore();
  const { save: saveDrill } = useDrills();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Drill | null>(null);
  // A second tap while the first copy is saving makes no second drill.
  const running = useRef(false);
  // Left mid-save (back, X, Pelaajille): the drill is still saved, but no editor or toast for a view
  // that is gone.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const failed = useCallback(
    () => showToast(t('playbook.copyToDrillFailed', 'Copying failed. Try again.'), 'error'),
    [showToast, t],
  );

  const copy = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      let names: string[] = [];
      try {
        names = (await (await getStore()).getDrills()).map((d) => d.name);
      } catch (error) {
        // The name check only: the copy is still made (at worst under a name another drill has).
        logger.warn('[Playbook] Could not read the drills for the copy name', error);
      }
      const made = conceptToDrill(concept, { questionLabel: t('playbook.toQuestion', 'Think about it') }, names);
      // The drawing's things as equipment rows (the ball), as the editor would store them: a copy the
      // coach never saves from the editor still lists them (a practice's "Mukaan kentälle" reads them).
      const drill = { ...made, equipment: equipmentForSave(t, syncEquipment([], made.diagram), TRAINING_LIMITS.LIST_MAX) };
      const saved = await saveDrill(drill);
      if (!saved) {
        if (mounted.current) failed();
        return;
      }
      if (!mounted.current) return;
      showToast(t('playbook.drillCreated', 'Copied to your Treenit drills'), 'success');
      setEditing(saved);
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [concept, getStore, saveDrill, showToast, failed, t]);

  const save = useCallback(
    async (drill: Drill) => {
      const saved = await saveDrill(drill);
      if (!saved) {
        showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
        return false;
      }
      return true;
    },
    [saveDrill, showToast, t],
  );

  const close = useCallback(() => setEditing(null), []);

  return { busy, editing, copy, save, close };
}
