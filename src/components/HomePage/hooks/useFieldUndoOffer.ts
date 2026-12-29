/**
 * The "Kumoa" offered after a substitution on the field (C5 "Make the sub",
 * C9 bench swap, C10 placement onto an occupied spot).
 *
 * The toast's undo is a targeted one - it moves back only the players that
 * substitution moved - and it is offered only while the field is still exactly
 * as the substitution left it: the next field change (anything that moves a
 * disc, including the global undo) or the next game event takes the offer
 * down, so an old undo can never clobber something the coach did since.
 * It goes with the match screen too: from Home there is no field to move back.
 * Comparing positions only (positionsKey) keeps it up through changes that move
 * nobody - a goalie flag set by the move itself, a renamed player.
 */

import { useCallback, useEffect, useRef } from 'react';
import { positionsKey } from '@/utils/fieldSubstitution';
import type { GameEvent, Player } from '@/types';

/** "about 5 s" (spec C9): long enough to read and reach the action. */
export const FIELD_UNDO_TOAST_MS = 5000;

type ShowToast = (
  message: string,
  type?: 'success' | 'error' | 'info',
  options?: { action?: { label: string; onClick: () => void }; durationMs?: number },
) => string | undefined;

export interface FieldUndoOfferParams {
  playersOnField: Player[];
  gameEvents: GameEvent[];
  showToast: ShowToast;
  /** Optional so callers with a partial toast context (tests) still work. */
  dismissToast?: (id: string) => void;
  undoLabel: string;
}

export interface FieldUndoOffer {
  /** The field the substitution leaves (positions only matter) and its undo. */
  offer: (args: { message: string; playersAfter: Player[]; undo: () => void }) => void;
}

interface ActiveOffer {
  toastId: string | undefined;
  key: string;
  events: GameEvent[];
}

export function useFieldUndoOffer({
  playersOnField,
  gameEvents,
  showToast,
  dismissToast,
  undoLabel,
}: FieldUndoOfferParams): FieldUndoOffer {
  const activeRef = useRef<ActiveOffer | null>(null);
  const eventsRef = useRef(gameEvents);
  useEffect(() => {
    eventsRef.current = gameEvents;
  }, [gameEvents]);

  const withdraw = useCallback(() => {
    const active = activeRef.current;
    activeRef.current = null;
    if (active?.toastId) dismissToast?.(active.toastId);
  }, [dismissToast]);

  // The field or the events moved on from what the substitution left: the
  // offer is stale. Runs only when one of them changes, and the change that
  // the offer itself describes commits with the same key.
  useEffect(() => {
    const active = activeRef.current;
    if (!active) return;
    if (positionsKey(playersOnField) !== active.key || gameEvents !== active.events) withdraw();
  }, [playersOnField, gameEvents, withdraw]);

  // The match screen closed (Home): nothing is left that could carry the undo out.
  useEffect(() => withdraw, [withdraw]);

  const offer = useCallback<FieldUndoOffer['offer']>(({ message, playersAfter, undo }) => {
    withdraw();
    const entry: ActiveOffer = { toastId: undefined, key: positionsKey(playersAfter), events: eventsRef.current };
    activeRef.current = entry;
    entry.toastId = showToast(message, 'success', {
      action: {
        label: undoLabel,
        onClick: () => {
          // Only the live offer undoes; a tap on a toast that is already
          // leaving (the offer was withdrawn) does nothing.
          if (activeRef.current !== entry) return;
          activeRef.current = null;
          undo();
        },
      },
      durationMs: FIELD_UNDO_TOAST_MS,
    });
  }, [showToast, undoLabel, withdraw]);

  return { offer };
}
