/**
 * Kirjuri notes on a game (PR 3): the accepted `note` events, in clock order,
 * beside the goal list. Deletion asks first - a note is the coach's own
 * words and cannot be re-recorded.
 */

'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineTrash } from 'react-icons/hi2';
import type { GameEvent, Player } from '@/types';
import ConfirmationModal from '@/components/ConfirmationModal';
import { cardStyle, iconButtonDangerStyle, itemRowStyle, pillQuietStyle } from '@/styles/modalStyles';
import { formatClock } from './DictationInbox';

interface GameNotesListProps {
  notes: GameEvent[];
  availablePlayers: Player[];
  onDeleteNote?: (id: string) => void;
}

const GameNotesList: React.FC<GameNotesListProps> = ({ notes, availablePlayers, onDeleteNote }) => {
  const { t } = useTranslation();
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const nameOf = useMemo(() => {
    const map = new Map(availablePlayers.map((p) => [p.id, p.nickname || p.name]));
    return (id?: string) => (id ? map.get(id) ?? null : null);
  }, [availablePlayers]);

  if (notes.length === 0) return null;

  const sourceLabel = (source?: GameEvent['source']) =>
    source === 'ai'
      ? t('dictation.sourceAi', 'AI')
      : source === 'manual'
        ? t('dictation.sourceManual', 'typed')
        : t('dictation.sourceDictation', 'voice');

  return (
    <div data-testid="game-notes" className={`${cardStyle} font-ui`}>
      <h3 className="text-base font-semibold text-ink mb-1">{t('dictation.notesTitle', 'Notes')}</h3>
      <ul>
        {notes.map((note) => {
          const who = nameOf(note.entityId);
          return (
            <li key={note.id} data-testid="game-note" className={itemRowStyle}>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  <span className="font-semibold text-ink-2">
                    {t('dictation.periodClock', 'P{{period}} {{clock}}', { period: note.period ?? '', clock: formatClock(note.time) })}
                  </span>
                  {who && <span className="text-ink-2 font-medium">{who}</span>}
                  <span className={pillQuietStyle}>{sourceLabel(note.source)}</span>
                </div>
                <p className="text-sm text-ink mt-1 whitespace-pre-wrap break-words">{note.text}</p>
              </div>
              {onDeleteNote && (
                <button
                  type="button"
                  onClick={() => setPendingDelete(note.id)}
                  aria-label={t('common.delete', 'Delete')}
                  className={`${iconButtonDangerStyle} -mr-2 shrink-0`}
                >
                  <HiOutlineTrash className="h-5 w-5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmationModal
        isOpen={pendingDelete !== null}
        title={t('dictation.deleteNoteTitle', 'Delete note?')}
        message={t('dictation.deleteNoteBody', 'This removes the note from the game.')}
        confirmLabel={t('common.delete', 'Delete')}
        cancelLabel={t('common.cancel', 'Cancel')}
        variant="danger"
        onConfirm={() => {
          if (pendingDelete) onDeleteNote?.(pendingDelete);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};

export default GameNotesList;
