'use client';

import React, { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts/ToastProvider';
import PlaybookPresentation, { type AddToGameAction } from './PlaybookPresentation';
import type { OwnConceptHost } from './OwnConceptActions';
import { useGameThemes } from './useGameThemes';
import { MAX_GAME_THEMES, sameGameTheme, type GameTheme } from './gameThemeTypes';
import type { Concept } from './types';

/**
 * The library's presentation with "Lisää seuraavaan otteluun" (owner 2026-12-23, review item 5):
 * a concept found while browsing goes straight into the next match's themes (the match the Home
 * next-match card shows), with a toast and Undo. Already one of its themes: shown as done. The
 * match already has MAX_GAME_THEMES: not offered. Saved local-first like every theme pick
 * (useGameThemes); a failed save says so.
 */
export interface NextGameTarget {
  id: string;
  /** The match as the coach knows it, e.g. "ti 15.12. vs Rantakylän FC". */
  label: string;
}

interface Props {
  concept: Concept;
  /** The playbook the concept was opened from (a theme is the pair). */
  playbookId: string;
  nextGame: NextGameTarget;
  onClose: () => void;
  /** "Kopioi omaksi harjoitteeksi" too (PlaybookPresentation's copyToDrill). */
  copyToDrill?: boolean;
  /** The own-concept actions (PlaybookPresentation's ownHost). */
  ownHost?: OwnConceptHost;
}

export default function PresentationWithAddToNextGame({ concept, playbookId, nextGame, onClose, copyToDrill, ownHost }: Props) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { themes, isLoading, update } = useGameThemes(nextGame.id);
  const theme = useMemo<GameTheme>(() => ({ playbookId, conceptId: concept.id }), [playbookId, concept.id]);
  const added = themes.some((x) => sameGameTheme(x, theme));

  const add = useCallback(async () => {
    const ok = await update((list) =>
      list.some((x) => sameGameTheme(x, theme)) || list.length >= MAX_GAME_THEMES ? list : [...list, theme],
    );
    if (!ok) {
      showToast(t('playbook.addFailed', 'Could not add it. Try again.'), 'error');
      return;
    }
    showToast(t('playbook.addedToNextGame', 'Added to the match {{game}}', { game: nextGame.label }), 'success', {
      action: {
        label: t('controlBar.undo', 'Undo'),
        // Takes back only this theme, from the list as it is then.
        onClick: () => void update((list) => list.filter((x) => !sameGameTheme(x, theme))),
      },
    });
  }, [update, theme, showToast, t, nextGame.label]);

  const action: AddToGameAction | undefined =
    isLoading || (!added && themes.length >= MAX_GAME_THEMES)
      ? undefined
      : { label: nextGame.label, added, onAdd: () => void add() };

  return <PlaybookPresentation isOpen concept={concept} onClose={onClose} addToGame={action} copyToDrill={copyToDrill} ownHost={ownHost} />;
}
