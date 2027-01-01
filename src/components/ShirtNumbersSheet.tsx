'use client';

/**
 * "Pelinumerot": every player of the match with a number field, opened from the
 * finish screen's "Lisää numerot" (finding C21).
 *
 * A number is saved the way the player editor saves it: to the shared player list,
 * by player id. The open match takes it from there (useGameDataManagement), so its
 * own player copy and the "numbers missing" line follow at once. A player who has
 * been deleted from the list lives only in this match, so the number goes there.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import BottomSheet from '@/components/BottomSheet';
import { queryKeys } from '@/config/queryKeys';
import { useToast } from '@/contexts/ToastProvider';
import { useDataStore } from '@/hooks/useDataStore';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import { playerListLabel, sortPlayersByLastName } from '@/utils/gamePlayerList';
import { getMasterRoster, updatePlayer } from '@/utils/masterRosterManager';
import { useHoldUnsavedInput } from '@/utils/unsavedInputSignal';
import {
  dialogActionsStyle,
  fieldErrorStyle,
  groupedListStyle,
  inputBaseStyle,
  listRowStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import type { Player } from '@/types';

/** 0-999, as in utils/validation.ts; the match sheet takes digits only. */
const MAX_DIGITS = 3;

interface ShirtNumbersSheetProps {
  /** The match's players, as the match has them now. */
  players: readonly Player[];
  /** Numbers by player id for players who are no longer on the shared list: this match only. */
  onSetMatchNumbers?: (numbers: Record<string, string>) => void;
  onClose: () => void;
}

export default function ShirtNumbersSheet({ players, onSetMatchNumbers, onClose }: ShirtNumbersSheetProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  const keyboardInset = useKeyboardInset();
  const listRef = useRef<HTMLUListElement>(null);

  /** What was typed, by player id. Everyone else shows the number they have. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Same query key as the player list itself: one cache. Undefined = not read, so nobody counts as deleted.
  const rosterKey = [...queryKeys.masterRoster, userId];
  const { data: roster } = useQuery({ queryKey: rosterKey, queryFn: () => getMasterRoster(userId) });
  const isDeleted = (id: string) => roster !== undefined && !roster.some((p) => p.id === id);

  const rows = useMemo(() => sortPlayersByLastName(players), [players]);
  const numberOf = (p: Player) => typed[p.id] ?? p.jerseyNumber ?? '';
  const changed = rows.filter((p) => numberOf(p) !== (p.jerseyNumber ?? ''));
  const sameNumberAs = (player: Player) => {
    const number = numberOf(player).trim();
    return number ? rows.filter((p) => p.id !== player.id && numberOf(p).trim() === number) : [];
  };

  useHoldUnsavedInput(changed.length > 0);

  // The keyboard came up and the sheet got shorter: the field being typed stays in sight.
  useEffect(() => {
    const field = document.activeElement;
    if (keyboardInset > 0 && field && listRef.current?.contains(field)) {
      (field.closest('li') ?? field).scrollIntoView?.({ block: 'nearest' });
    }
  }, [keyboardInset]);

  // The phone's back can close the sheet while a save is still going.
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  const save = async () => {
    if (savingRef.current) return;
    if (changed.length === 0) {
      onClose();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    const saved = new Map<string, Player>();
    const matchOnly: Record<string, string> = {};
    const failed: Player[] = [];
    for (const player of changed) {
      const jerseyNumber = numberOf(player);
      if (onSetMatchNumbers && isDeleted(player.id)) {
        matchOnly[player.id] = jerseyNumber;
        continue;
      }
      // Never throws: null = not saved.
      const updated = await updatePlayer(player.id, { jerseyNumber }, userId);
      if (updated) saved.set(updated.id, updated);
      else failed.push(player);
    }

    if (Object.keys(matchOnly).length > 0) onSetMatchNumbers?.(matchOnly);
    if (saved.size > 0) {
      queryClient.setQueryData<Player[]>(rosterKey, (prev) => prev?.map((p) => saved.get(p.id) ?? p));
    }
    // Also after a failure: the player may have been deleted on another device.
    void queryClient.invalidateQueries({ queryKey: rosterKey });
    savingRef.current = false;

    if (failed.length === 0) {
      if (openRef.current) onClose();
      return;
    }
    const message =
      failed.length === changed.length
        ? t('afterRecord.saveError', 'Could not save. Please try again.')
        : t('taso.numbersPartlySaved', 'Some numbers were not saved: {{names}}. Try again.', {
            names: failed.map((p) => p.name).join(', '),
          });
    if (openRef.current) {
      setError(message);
      setSaving(false);
    } else {
      showToast(message, 'error');
    }
  };

  return (
    <BottomSheet
      title={t('taso.numbersTitle', 'Shirt numbers')}
      onClose={onClose}
      layer="modalNested"
      phoneBack="subLevel"
      closeOnEscape={!saving}
      // A stray tap must not throw away typed numbers.
      closeOnTapOutside={!saving && changed.length === 0}
      noCloseToday
      busy={saving}
      initialFocus="sheet"
      returnFocus
      trapFocus
      keyboardInset={keyboardInset}
      dialogTestId="shirt-numbers-sheet"
      footer={
        <>
          {error && (
            <p role="alert" className={`${fieldErrorStyle} mt-0! mb-3 break-words`}>
              {error}
            </p>
          )}
          <div className={dialogActionsStyle}>
            <button type="button" onClick={onClose} disabled={saving} className={`${secondaryButtonStyle} min-h-12`}>
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              data-testid="shirt-numbers-save"
              className={`${primaryButtonStyle} min-h-12`}
            >
              {t('common.save', 'Save')}
            </button>
          </div>
        </>
      }
    >
      <ul ref={listRef} className={groupedListStyle}>
        {rows.map((player) => {
          const id = `shirt-number-${player.id}`;
          const same = sameNumberAs(player);
          const notes = [
            isDeleted(player.id) && t('rosterSettingsModal.removedBadge', 'removed from player list'),
            same.length > 0 &&
              t('taso.sameNumber', 'Same number: {{names}}', { names: same.map((p) => p.name).join(', ') }),
          ].filter((note): note is string => !!note);
          return (
            <li key={player.id} className={`${listRowStyle} py-1.5 pr-3!`}>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor={id}
                  className="flex min-h-11 items-center text-base font-medium leading-snug text-ink"
                >
                  <span className="min-w-0 break-words">{playerListLabel(player)}</span>
                </label>
                {notes.length > 0 && (
                  <div id={`${id}-note`} className={`${subtextStyle} -mt-1.5 pb-1`}>
                    {notes.map((note) => (
                      <p key={note} className="break-words">{note}</p>
                    ))}
                  </div>
                )}
              </div>
              <input
                id={id}
                type="text"
                inputMode="numeric"
                enterKeyHint="next"
                autoComplete="off"
                value={numberOf(player)}
                readOnly={saving}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const number = e.target.value.replace(/\D/g, '').slice(0, MAX_DIGITS);
                  setTyped((prev) => ({ ...prev, [player.id]: number }));
                }}
                aria-describedby={notes.length > 0 ? `${id}-note` : undefined}
                className={`${inputBaseStyle} w-[4.5rem]! min-h-11! shrink-0 px-2! py-1.5! text-center tabular-nums`}
              />
            </li>
          );
        })}
      </ul>
    </BottomSheet>
  );
}
