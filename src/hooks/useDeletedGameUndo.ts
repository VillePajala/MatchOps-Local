'use client';

/**
 * "Ottelu poistettu · Kumoa": brings a just-deleted match back, with its plan,
 * themes and voice clips. Shared by the saved-games list and basic Home.
 *
 * The offer goes when the account changes or the owner unmounts: a match must
 * never be written into another account's data.
 */

import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts/ToastProvider';
import { restoreDeletedGame, type DeletedGame } from '@/services/deleteGame';
import logger from '@/utils/logger';

/** Same as the planner's undo after clearing a whole plan. */
const DELETE_UNDO_TOAST_MS = 10000;

export function useDeletedGameUndo(
  userId: string | undefined,
  onRestored: () => void | Promise<unknown>,
): (deleted: DeletedGame | null) => void {
  const { t } = useTranslation();
  const { showToast, dismissToast } = useToast();
  const offerRef = useRef<{ toastId: string | undefined } | null>(null);
  const onRestoredRef = useRef(onRestored);
  useEffect(() => {
    onRestoredRef.current = onRestored;
  }, [onRestored]);

  useEffect(
    () => () => {
      const offer = offerRef.current;
      offerRef.current = null;
      if (offer?.toastId) dismissToast?.(offer.toastId);
    },
    [userId, dismissToast],
  );

  return useCallback(
    (deleted: DeletedGame | null) => {
      if (!deleted) {
        showToast(t('deletedGame.removed', 'Game deleted'), 'success');
        return;
      }
      const offer: { toastId: string | undefined } = { toastId: undefined };
      offerRef.current = offer;
      const restore = async () => {
        if (offerRef.current !== offer) return;
        offerRef.current = null;
        try {
          const whole = await restoreDeletedGame(deleted, userId);
          if (whole) showToast(t('deletedGame.restored', 'Game restored'), 'success');
          else {
            showToast(t('deletedGame.restoredPartly', 'The game is back, but some of its details could not be restored.'), 'error');
          }
        } catch (error) {
          logger.error('[useDeletedGameUndo] restore failed:', error);
          showToast(t('deletedGame.restoreFailed', 'The game could not be restored.'), 'error');
        }
        await onRestoredRef.current();
      };
      offer.toastId = showToast(t('deletedGame.removed', 'Game deleted'), 'success', {
        durationMs: DELETE_UNDO_TOAST_MS,
        action: { label: t('controlBar.undo', 'Undo'), onClick: () => void restore() },
      });
    },
    [userId, showToast, t],
  );
}
