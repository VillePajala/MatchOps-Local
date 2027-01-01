'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Player } from '@/types';
import { usePlayerTeamNames } from '@/hooks/usePlayerTeamNames';
import { findSimilarPlayers } from '@/utils/similarPlayers';
import ConfirmationModal from './ConfirmationModal';

type Answer = 'same' | 'different' | 'dismissed';

interface Question {
  typed: string;
  player: Player;
  answer: (answer: Answer) => void;
}

/** "Emmi K." ends its own sentence: no second full stop after it. */
const beforeFullStop = (name: string): string => name.replace(/\.$/, '');

const SamePlayerDialog: React.FC<{ question: Question }> = ({ question: { typed, player, answer } }) => {
  const { t } = useTranslation();
  const team = usePlayerTeamNames()?.get(player.id);
  return (
    <ConfirmationModal
      isOpen
      title={t('samePlayer.title', 'Is this the same player?')}
      message={
        team
          ? t('samePlayer.message', 'You typed {{typed}}. Already on the list: {{name}} ({{team}}).', {
              typed: beforeFullStop(typed),
              name: player.name,
              team,
            })
          : t('samePlayer.messageNoTeam', 'You typed {{typed}}. Already on the list: {{name}}.', {
              typed: beforeFullStop(typed),
              name: beforeFullStop(player.name),
            })
      }
      confirmLabel={t('samePlayer.same', 'Same player')}
      cancelLabel={t('samePlayer.different', 'Different player')}
      onConfirm={() => answer('same')}
      onCancel={() => answer('different')}
      // Back and Escape answer nothing: they must never add a second player.
      onDismiss={() => answer('dismissed')}
      variant="primary"
      hardwareBack
    />
  );
};

/**
 * The guard of the shared player list, for every place that adds a player.
 * `askSamePlayer(name)` asks about each player the name may already be and gives
 * that player, 'different' (go on and add) or 'dismissed' (add nobody). Render
 * `samePlayerDialog` in the same view. An exactly equal name is the caller's own
 * rule and comes first.
 */
export function useSamePlayerQuestion(players: readonly Player[]) {
  const [question, setQuestion] = useState<Question | null>(null);
  const openRef = useRef<Question | null>(null);

  // The view closed under the question: nobody is added.
  useEffect(() => () => openRef.current?.answer('dismissed'), []);

  const askSamePlayer = useCallback(
    async (name: string): Promise<Player | 'different' | 'dismissed'> => {
      // One question at a time: an unanswered one adds nobody, and its caller goes on.
      openRef.current?.answer('dismissed');
      for (const player of findSimilarPlayers(name, players)) {
        let asked: Question | null = null;
        const answer = await new Promise<Answer>((resolve) => {
          asked = { typed: name, player, answer: resolve };
          openRef.current = asked;
          setQuestion(asked);
        });
        // Replaced by a newer question: that one stays open.
        if (openRef.current === asked) {
          openRef.current = null;
          setQuestion(null);
        }
        if (answer === 'same') return player;
        if (answer === 'dismissed') return 'dismissed';
      }
      return 'different';
    },
    [players],
  );

  return { askSamePlayer, samePlayerDialog: question && <SamePlayerDialog question={question} /> };
}
