'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineDocumentDuplicate, HiOutlinePencilSquare, HiOutlineTrash, HiOutlineClipboardDocumentList, HiOutlineBookOpen, HiOutlinePlayCircle, HiOutlineDocumentText } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import BodyLayer from '@/training/BodyLayer';
import { TRAINING_LIMITS } from '@/training/types';
import { CopiedDrillEditor } from './CopyConceptToDrill';
import OwnConceptEditor from './OwnConceptEditor';
import ConceptStepsEditor from './ConceptStepsEditor';
import { useCopyConceptToDrill } from './useCopyConceptToDrill';
import { useOwnConceptActions, useOwnConceptsData } from './useOwnConcepts';
import { OWN_PLAYBOOK_ID, type OwnConcept, type OwnConceptTexts } from './ownConcepts';
import type { Concept } from './types';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

/** The coach view's actions for the coach's own concepts (Issue #1270, PR 2), given by its host (the library). */
export interface OwnConceptHost {
  /** The collection the concept is read from ('own' for the coach's own). */
  playbookId: string;
  /** A copy was made: the host shows it (the library switches to Omat and opens the copy). */
  onCopiedAsOwn?: (record: OwnConcept) => void;
  /** The shown own concept was deleted: the host closes the view. */
  onDeleted?: () => void;
}

interface Props extends OwnConceptHost {
  concept: Concept;
  /** A sheet, dialog or editor is open (true) or closed: the presentation stands down its keys and Escape. */
  onEditingChange: (editing: boolean) => void;
}

/** "la 17.1." in the app language (falls back to the ISO date). */
function shortDate(iso: string, lang: string | undefined): string {
  const d = new Date(`${iso}T00:00:00`);
  if (!iso || Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleDateString(lang || 'fi', { weekday: 'short', day: 'numeric', month: 'numeric' }).replace(/\.$/, '.');
  } catch {
    return iso;
  }
}

/**
 * "Kopioi omaksi" (a sheet: "Omaksi pelikonseptiksi" / "Omaksi harjoitteeksi") under the coach view's
 * step text; for the coach's own concept "Muokkaa · Kopioi · Poista" in its place. Everything is
 * labelled and in view (no icon-only button, nothing behind a menu).
 *
 * - Omaksi pelikonseptiksi: a new own concept (useOwnConcepts, local-first), any collection's concept,
 *   club ones too (the copy is the coach's own and keeps nothing of the collection but the source note).
 * - Omaksi harjoitteeksi: PR 1's copy as a Treenit drill (useCopyConceptToDrill, the drill editor opens).
 * - Muokkaa: a choice - "Kuva ja vaiheet" (the steps editor, PR 3: the drill editor in concept mode)
 *   or "Tekstit" (OwnConceptEditor: the name, the steps' titles and texts, the question). The format stays.
 * - Poista: a confirm naming the upcoming matches that have it as a theme (it leaves their themes;
 *   played matches show it as deleted), then a toast with Kumoa.
 */
export default function OwnConceptActions({ concept, playbookId, onCopiedAsOwn, onDeleted, onEditingChange }: Props) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const drill = useCopyConceptToDrill(concept);
  const own = playbookId === OWN_PLAYBOOK_ID;
  const { records } = useOwnConceptsData(own);
  const record = own ? (records.find((r) => r.id === concept.id) ?? null) : null;
  const actions = useOwnConceptActions();

  const [sheet, setSheet] = useState<'copy' | 'editChoice' | 'edit' | 'steps' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteGames, setDeleteGames] = useState<{ upcoming: Array<{ id: string; date: string; opponent: string }>; played: number } | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A choice or delete sheet whose concept went away (deleted on another device) closes,
  // so nothing stays "covered" with no sheet on screen (Escape and the arrows work again).
  useEffect(() => {
    if (!record && (sheet === 'editChoice' || sheet === 'delete')) setSheet(null);
  }, [record, sheet]);

  const covered = !!sheet || !!drill.editing;
  useEffect(() => {
    onEditingChange(covered);
  }, [covered, onEditingChange]);
  useEffect(() => () => onEditingChange(false), [onEditingChange]);

  const closeSheet = useCallback(() => setSheet(null), []);

  /** One action at a time (a double tap makes no second copy). */
  const once = useCallback(async (job: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await job();
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  const copyAsConcept = useCallback(
    () =>
      once(async () => {
        // A copy of an own concept is named apart from it ("<title> (kopio)").
        const made = await actions.copyAsOwn(concept, playbookId, own ? t('playbook.own.copySuffix', '(copy)') : undefined);
        if (!made) {
          showToast(t('playbook.own.copyFailed', 'Copying failed. Try again.'), 'error');
          return;
        }
        if (mounted.current) setSheet(null);
        showToast(t('playbook.own.copied', 'Copied to Own'), 'success');
        onCopiedAsOwn?.(made);
      }),
    [once, actions, concept, playbookId, own, showToast, t, onCopiedAsOwn],
  );

  const copyAsDrill = useCallback(() => {
    setSheet(null);
    void drill.copy();
  }, [drill]);

  // The text editor, like the steps editor below, works on the record as it was opened:
  // one deleted on another device meanwhile never closes it under the coach's typing
  // (Tallenna keeps the work; the sync keeps it as a new concept). Final review 2026-12-25.
  const [textsRecord, setTextsRecord] = useState<OwnConcept | null>(null);
  const saveTexts = useCallback(
    async (texts: OwnConceptTexts): Promise<boolean> => {
      if (!textsRecord) return false;
      const saved = await actions.saveTexts(textsRecord, texts);
      if (!saved) {
        showToast(t('playbook.own.saveFailed', 'Saving failed. Try again.'), 'error');
        return false;
      }
      showToast(t('playbook.own.saved', 'Game concept saved'), 'success');
      return true;
    },
    [textsRecord, actions, showToast, t],
  );
  const closeTexts = useCallback(() => {
    setSheet(null);
    setTextsRecord(null);
  }, []);

  // The steps editor works on the record as it was opened: one deleted or refreshed by sync meanwhile
  // never closes the editor or re-bases the drawing under the coach (Valmis saves it back).
  const [stepsRecord, setStepsRecord] = useState<OwnConcept | null>(null);
  const saveSteps = useCallback(
    async (edited: Concept): Promise<boolean> => {
      if (!stepsRecord) return false;
      const saved = await actions.saveConcept(stepsRecord, edited);
      if (!saved) {
        showToast(t('playbook.own.saveFailed', 'Saving failed. Try again.'), 'error');
        return false;
      }
      showToast(t('playbook.own.saved', 'Game concept saved'), 'success');
      return true;
    },
    [stepsRecord, actions, showToast, t],
  );
  const closeSteps = useCallback(() => {
    setSheet(null);
    setStepsRecord(null);
  }, []);

  const askDelete = useCallback(() => {
    if (!record) return;
    setDeleteGames(null);
    setSheet('delete');
    void actions.themeGames(record.id).then((games) => {
      if (mounted.current) setDeleteGames(games);
    });
  }, [record, actions]);

  const confirmDelete = useCallback(
    () =>
      once(async () => {
        if (!record) return;
        const deletion = await actions.remove(record);
        if (!deletion) {
          showToast(t('playbook.own.deleteFailed', 'Deleting failed. Try again.'), 'error');
          return;
        }
        if (mounted.current) setSheet(null);
        showToast(t('playbook.own.deleted', 'Game concept deleted'), 'success', {
          durationMs: 8000,
          action: {
            label: t('controlBar.undo', 'Undo'),
            onClick: () =>
              void actions.undoRemove(deletion).then((ok) => {
                if (!ok) showToast(t('playbook.own.undoFailed', 'The game concept could not be brought back. Try again.'), 'error');
              }),
          },
        });
        onDeleted?.();
      }),
    [once, record, actions, showToast, t, onDeleted],
  );

  const title = concept.title;
  const games = deleteGames?.upcoming ?? [];
  // "la 17.1. vs FC X"; a match without a date by its opponent, one with neither by "ottelu".
  const gameList = games
    .map((g) => {
      const date = g.date ? shortDate(g.date, i18n?.language) : '';
      if (date && g.opponent) return `${date} vs ${g.opponent}`;
      return date || g.opponent || t('playbook.own.aMatch', 'a match');
    })
    .join(', ');
  const deleteText =
    games.length > 0
      ? t('playbook.own.deleteInGames', {
          count: games.length,
          title,
          games: gameList,
          defaultValue_one: '"{{title}}" is a theme of an upcoming match ({{games}}). It is removed from that match.',
          defaultValue_other: '"{{title}}" is a theme of {{count}} upcoming matches ({{games}}). It is removed from them.',
          defaultValue: '"{{title}}" is a theme of {{count}} upcoming matches ({{games}}). It is removed from them.',
        })
      : t('playbook.own.deleteBody', '"{{title}}" is removed from Own.', { title });
  // Only when a played match has it: there it stays, named as deleted.
  const deleteMessage = deleteGames?.played
    ? `${deleteText} ${t('playbook.own.deletePlayedNote', 'Played matches show it as deleted.')}`
    : deleteText;

  // As wide as its label at least (never cut, never over the edge): on a narrow screen or with large
  // text the three wrap onto two rows instead.
  const rowButton = `s1-ghost flex min-h-12 flex-[1_1_auto] items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-4 py-2 text-[15px] font-semibold text-ink disabled:opacity-60 ${FOCUS_RING}`;

  return (
    <>
      {own && !record ? null : own && record ? (
        <div className="mt-2 flex flex-wrap gap-2" data-testid="playbook-own-actions">
          <button type="button" onClick={() => setSheet('editChoice')} disabled={busy} className={rowButton} data-testid="playbook-own-edit">
            <HiOutlinePencilSquare className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
            {t('common.edit', 'Edit')}
          </button>
          <button type="button" onClick={() => setSheet('copy')} disabled={busy} className={rowButton} data-testid="playbook-own-copy">
            <HiOutlineDocumentDuplicate className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
            {t('playbook.own.copyShort', 'Copy')}
          </button>
          <button type="button" onClick={askDelete} disabled={busy} className={rowButton} data-testid="playbook-own-delete">
            <HiOutlineTrash className="h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
            {t('common.delete', 'Delete')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setSheet('copy')}
          disabled={busy || drill.busy}
          aria-busy={busy || drill.busy || undefined}
          data-testid="playbook-copy-own"
          className={`s1-ghost mt-2 flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 py-2 text-left text-ink disabled:opacity-60 ${FOCUS_RING}`}
        >
          <HiOutlineDocumentDuplicate className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{t('playbook.own.copyAsOwn', 'Copy as your own')}</span>
            <span className="block text-[13px] text-ink-3">{t('playbook.own.copyAsOwnHint', 'As a game concept in the Playbook or a drill in Treenit')}</span>
          </span>
        </button>
      )}

      {sheet === 'copy' && (
        <BodyLayer>
          <CopyChoiceSheet busy={busy || drill.busy} onConcept={() => void copyAsConcept()} onDrill={copyAsDrill} onClose={closeSheet} />
        </BodyLayer>
      )}
      {sheet === 'editChoice' && record && (
        <BodyLayer>
          <EditChoiceSheet
            tooManySteps={record.concept.steps.length > TRAINING_LIMITS.DIAGRAM_FRAMES_MAX}
            onSteps={() => {
              setStepsRecord(record);
              setSheet('steps');
            }}
            onTexts={() => {
              setTextsRecord(record);
              setSheet('edit');
            }}
            onClose={closeSheet}
          />
        </BodyLayer>
      )}
      {sheet === 'steps' && stepsRecord && (
        <BodyLayer>
          <ConceptStepsEditor base={stepsRecord.concept} isNew={false} onSave={saveSteps} onClose={closeSteps} />
        </BodyLayer>
      )}
      {sheet === 'edit' && textsRecord && (
        <BodyLayer>
          <OwnConceptEditor record={textsRecord} onSave={saveTexts} onClose={closeTexts} />
        </BodyLayer>
      )}
      {sheet === 'delete' && record && (
        <BodyLayer>
          <ConfirmationModal
            isOpen
            hardwareBack
            title={t('playbook.own.deleteTitle', 'Delete the game concept?')}
            message={deleteGames === null ? t('playbook.own.deleteChecking', 'Checking the matches…') : deleteMessage}
            confirmLabel={t('common.delete', 'Delete')}
            cancelLabel={t('common.cancel', 'Cancel')}
            variant="danger"
            isConfirming={busy}
            confirmDisabled={deleteGames === null}
            onConfirm={() => void confirmDelete()}
            onCancel={closeSheet}
          />
        </BodyLayer>
      )}
      <CopiedDrillEditor copy={drill} />
    </>
  );
}

/** "Kopioi omaksi": as a concept (Pelikirja > Omat) or as a drill (Treenit > Omat). */
function CopyChoiceSheet({ busy, onConcept, onDrill, onClose }: { busy: boolean; onConcept: () => void; onDrill: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  useEscapeToClose(true, onClose);
  useHardwareBackSubLevel(true, onClose);
  const option = `s1-ghost flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-ink disabled:opacity-60 ${FOCUS_RING}`;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[rgb(2_6_23/0.6)] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playbook-copy-title"
        data-testid="playbook-copy-sheet"
        className="s1-sheet flex w-full max-w-md flex-col gap-2.5 rounded-t-[28px] px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))] font-ui text-ink sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="playbook-copy-title" className="mb-1 font-display text-[24px] font-extrabold leading-tight">
          {t('playbook.own.copyAsOwn', 'Copy as your own')}
        </h3>
        <button type="button" onClick={onConcept} disabled={busy} className={option} data-testid="playbook-copy-as-concept">
          <HiOutlineBookOpen className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{t('playbook.own.asConcept', 'As your own game concept')}</span>
            <span className="block text-[13px] text-ink-3">{t('playbook.own.asConceptHint', "To the Playbook's Own. You can edit the picture and the texts.")}</span>
          </span>
        </button>
        <button type="button" onClick={onDrill} disabled={busy} className={option} data-testid="playbook-copy-to-drill">
          <HiOutlineClipboardDocumentList className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{t('playbook.own.asDrill', 'As your own drill')}</span>
            <span className="block text-[13px] text-ink-3">{t('playbook.copyToDrillHint', 'To your Treenit drills. The picture and the steps come along.')}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className={`mt-1 h-12 w-full rounded-full text-[16px] font-semibold text-ink-2 hover:text-ink ${FOCUS_RING}`}
          data-testid="playbook-copy-cancel"
        >
          {t('common.cancel', 'Cancel')}
        </button>
      </div>
    </div>
  );
}

/** "Muokkaa": the picture and the steps (the steps editor) or the texts. */
function EditChoiceSheet({ tooManySteps, onSteps, onTexts, onClose }: { tooManySteps: boolean; onSteps: () => void; onTexts: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  useEscapeToClose(true, onClose);
  useHardwareBackSubLevel(true, onClose);
  const option = `s1-ghost flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-ink ${FOCUS_RING}`;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[rgb(2_6_23/0.6)] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playbook-edit-title"
        data-testid="playbook-edit-sheet"
        className="s1-sheet flex w-full max-w-md flex-col gap-2.5 rounded-t-[28px] px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))] font-ui text-ink sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="playbook-edit-title" className="mb-1 font-display text-[24px] font-extrabold leading-tight">
          {t('playbook.own.editTitle', 'Edit the game concept')}
        </h3>
        <button type="button" onClick={onSteps} disabled={tooManySteps} className={`${option} disabled:opacity-60`} data-testid="playbook-edit-steps">
          <HiOutlinePlayCircle className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{t('playbook.steps.editSteps', 'Picture and steps')}</span>
            <span className="block text-[13px] text-ink-3">
              {tooManySteps
                ? t('playbook.steps.tooManySteps', 'The picture can be edited only with at most {{max}} steps. You can edit the texts below.', { max: TRAINING_LIMITS.DIAGRAM_FRAMES_MAX })
                : t('playbook.steps.editStepsHint', 'Move the players, draw the movements, add steps.')}
            </span>
          </span>
        </button>
        <button type="button" onClick={onTexts} className={option} data-testid="playbook-edit-texts">
          <HiOutlineDocumentText className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{t('playbook.steps.editTexts', 'Texts only')}</span>
            <span className="block text-[13px] text-ink-3">{t('playbook.steps.editTextsHint', "Edit the name, the steps' texts and the question on one page.")}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className={`mt-1 h-12 w-full rounded-full text-[16px] font-semibold text-ink-2 hover:text-ink ${FOCUS_RING}`}
          data-testid="playbook-edit-cancel"
        >
          {t('common.cancel', 'Cancel')}
        </button>
      </div>
    </div>
  );
}
