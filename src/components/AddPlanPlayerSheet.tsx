'use client';

/**
 * "Lisää pelaaja" for one planned match: a player from the shared player list,
 * or a new one. One field does both: typing narrows the list, and a name that
 * is not there yet can be added. A new player always goes into the shared list
 * first, behind the same "is this the same player?" question as everywhere else.
 */

import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HiPlus } from 'react-icons/hi2';
import BottomSheet from '@/components/BottomSheet';
import { useSamePlayerQuestion } from '@/components/SamePlayerQuestion';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import { queryKeys } from '@/config/queryKeys';
import { usePlayerTeamNames } from '@/hooks/usePlayerTeamNames';
import { matchesSearch, playerSearchFields } from '@/utils/listSearch';
import logger from '@/utils/logger';
import { addPlayer, getMasterRoster } from '@/utils/masterRosterManager';
import {
  fieldErrorStyle,
  groupedListStyle,
  inputBaseStyle,
  labelStyle,
  listRowStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import type { Player } from '@/types';

interface AddPlanPlayerSheetProps {
  userId: string | undefined;
  /** Already in the plan: not offered. */
  planPlayerIds: readonly string[];
  onAdd: (player: Player) => void;
  onClose: () => void;
}

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const NO_PLAYERS: Player[] = [];

const AddPlanPlayerSheet: React.FC<AddPlanPlayerSheetProps> = ({ userId, planPlayerIds, onAdd, onClose }) => {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const busyRef = useRef(false);

  // Same query key as the player list itself: one cache.
  const { data: roster = NO_PLAYERS, isSuccess } = useQuery({
    queryKey: [...queryKeys.masterRoster, userId],
    queryFn: () => getMasterRoster(userId),
  });
  const teamNames = usePlayerTeamNames();
  const { askSamePlayer, samePlayerDialog } = useSamePlayerQuestion(roster);

  const name = typed.trim();
  const inPlan = useMemo(() => new Set(planPlayerIds), [planPlayerIds]);
  const available = useMemo(
    () =>
      roster
        .filter((p) => !p.archived && !inPlan.has(p.id))
        .sort((a, b) => a.name.localeCompare(b.name, i18n?.language)),
    [roster, inPlan, i18n?.language],
  );
  const found = available.filter((p) => matchesSearch(typed, playerSearchFields(p)));
  const exact = name ? roster.find((p) => sameName(p.name, name)) : undefined;

  /** A player who is on the list already: into the match, or why not. */
  const addExisting = (player: Player) => {
    if (inPlan.has(player.id)) setError(t('firstPlan.alreadyInPlan', '{{name}} is already added', { name: player.name }));
    else if (player.archived) {
      setError(
        t('gameSettingsModal.playerIsArchived', '{{name}} is archived - restore them in the player list first.', {
          name: player.name,
        }),
      );
    } else {
      onAdd(player);
      onClose();
    }
  };

  const addNew = async () => {
    if (!name || !isSuccess || busyRef.current) return;
    busyRef.current = true;
    try {
      const same = exact ?? (await askSamePlayer(name));
      if (same === 'dismissed') return;
      if (same !== 'different') {
        addExisting(same);
        return;
      }
      const player = await addPlayer({ name }, userId);
      if (!player) {
        setError(t('gameSettingsModal.addToClubRosterFailed', 'Adding the player failed. Please try again.'));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: [...queryKeys.masterRoster, userId] });
      addExisting(player);
    } catch (e) {
      logger.error('[AddPlanPlayerSheet] adding a player failed:', e);
      setError(t('gameSettingsModal.addToClubRosterFailed', 'Adding the player failed. Please try again.'));
    } finally {
      busyRef.current = false;
    }
  };

  return (
    <>
      <BottomSheet
        title={t('firstPlan.addPlayer', 'Add a player')}
        onClose={onClose}
        layer="modal"
        phoneBack="modal"
        closeOnEscape={!samePlayerDialog}
        initialFocus="sheet"
        returnFocus
        trapFocus={!samePlayerDialog}
        height="fixed"
        testId="plan-add-player"
      >
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addNew();
          }}
        >
          <label htmlFor="plan-add-player-name" className={labelStyle}>
            {t('firstPlan.playerName', "Player's name")}
          </label>
          <input
            id="plan-add-player-name"
            type="text"
            value={typed}
            maxLength={VALIDATION_LIMITS.PLAYER_NAME_MAX}
            autoComplete="off"
            onChange={(e) => {
              setTyped(e.target.value);
              setError('');
            }}
            className={inputBaseStyle}
          />
          {error && (
            <p role="alert" className={fieldErrorStyle}>
              {error}
            </p>
          )}
          {name && !exact && isSuccess && (
            <button type="submit" className={`${secondaryButtonStyle} w-full min-h-12`}>
              <HiPlus className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">
                {t('firstPlan.addNewPlayer', 'Add a new player: {{name}}', { name })}
              </span>
            </button>
          )}
        </form>
        {found.length > 0 ? (
          <ul className={groupedListStyle} data-testid="plan-add-player-list">
            {found.map((player) => (
              <li key={player.id} className={`${listRowStyle} p-0!`}>
                <button
                  type="button"
                  onClick={() => addExisting(player)}
                  className="flex min-h-14 w-full items-center gap-3 py-2 pl-[18px] pr-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base font-medium leading-snug text-ink">{player.name}</span>
                    {teamNames?.get(player.id) && (
                      <span className={`${subtextStyle} block break-words`}>{teamNames.get(player.id)}</span>
                    )}
                  </span>
                  <HiPlus className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          !name && isSuccess && (
            <p className={subtextStyle}>{t('firstPlan.allPlayersIn', 'Everyone is already added.')}</p>
          )
        )}
      </BottomSheet>
      {samePlayerDialog}
    </>
  );
};

export default AddPlanPlayerSheet;
