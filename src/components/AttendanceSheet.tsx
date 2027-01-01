'use client';

/**
 * AttendanceSheet - "Ketkä ovat paikalla?" (Onboarding v3, step 7).
 *
 * One bottom sheet for every coach and both layouts: the game's players as
 * ticked name chips, "{{present}} / {{total}}", tap the absent ones. Opened
 * from Home's next-game card ("Aloita ottelu" on game day -> mode 'start',
 * "Merkitse poissaolijat" otherwise -> mode 'save') and from the match menu
 * before kick-off (mode 'save'). What saving does lives in services/attendance.
 *
 * When the coach had moved discs by hand since the plan was applied, a change
 * here redoes the line-up, so the sheet says so before the save button does it
 * (the save button is the confirm, "Peruuta" the cancel).
 *
 * While the game's opponent is still the placeholder the next-game step saves
 * for an empty answer ("Vastustaja"), the sheet also asks who the opponent is
 * (review R13): match day is when the coach finally knows.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import BottomSheet from '@/components/BottomSheet';
import ConfirmationModal from '@/components/ConfirmationModal';
import { FailedCard } from '@/components/StateCards';
import { useToast } from '@/contexts/ToastProvider';
import {
  attendanceChanged,
  loadAttendance,
  saveAttendance,
  saveEvenedPlan,
  type AttendanceContext,
  type AttendanceDeps,
} from '@/services/attendance';
import { getGame, saveGame } from '@/utils/savedGames';
import { getPlanLink } from '@/utils/playtimePlanner/planLinks';
import { getPlan, savePlan } from '@/utils/playtimePlanner/storage';
import { becameLessEven, evenOutOffer, type EvenOutOffer } from '@/utils/playtimePlanner/evenOut';
import { setGameSubs } from '@/utils/playtimePlanner/gameSubs';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import logger from '@/utils/logger';
import {
  subtextStyle,
  chipStyle,
  chipSelectedStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  labelStyle,
  inputBaseStyle,
} from '@/styles/modalStyles';

/**
 * The opponent names the next-game step saves when the coach left it empty, in
 * both app languages (the game keeps whichever language it was created in).
 */
const PLACEHOLDER_OPPONENTS = ['vastustaja', 'opponent'];
export function isPlaceholderOpponent(name: string | undefined, current?: string): boolean {
  const n = (name ?? '').trim().toLowerCase();
  if (!n) return true;
  return PLACEHOLDER_OPPONENTS.includes(n) || (!!current && n === current.trim().toLowerCase());
}

export interface AttendanceSheetProps {
  gameId: string;
  /** 'start': the button reads "Aloita" and `onStart` opens the game after saving. */
  mode: 'save' | 'start';
  userId: string | undefined;
  onClose: () => void;
  /** After a save that changed the game (refresh Home, or the live match). */
  onSaved?: (gameId: string) => void;
  /** Mode 'start': open the game. Also offered when the game already kicked off. */
  onStart?: () => void;
  /** Injected in tests; the real storage otherwise. */
  deps?: AttendanceDeps;
}

const AttendanceSheet: React.FC<AttendanceSheetProps> = ({
  gameId,
  mode,
  userId,
  onClose,
  onSaved,
  onStart,
  deps: injectedDeps,
}) => {
  const { t } = useTranslation();
  const { showToast } = useToast();

  const deps = useMemo<AttendanceDeps>(
    () =>
      injectedDeps ?? {
        getGame: (id) => getGame(id, userId),
        saveGame: (id, g) => saveGame(id, g, userId),
        getPlanLink,
        getPlan,
        savePlan,
        getMasterRoster: () => getMasterRoster(userId),
        setGameSubs,
      },
    [injectedDeps, userId],
  );

  const [ctx, setCtx] = useState<AttendanceContext | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [present, setPresent] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  /** Saved, and the minutes came out uneven: asked before the sheet goes. */
  const [evenOut, setEvenOut] = useState<EvenOutOffer | null>(null);
  // The game's stored opponent; the field shows only while it is still the
  // placeholder (R13).
  const [storedOpponent, setStoredOpponent] = useState<string | null>(null);
  const [opponentDraft, setOpponentDraft] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [loaded, game] = await Promise.all([loadAttendance(deps, gameId), deps.getGame(gameId)]);
        if (cancelled) return;
        if (!loaded) {
          setLoadFailed(true);
          return;
        }
        setCtx(loaded);
        setPresent(new Set(loaded.presentIds));
        setStoredOpponent(game ? game.opponentName ?? '' : null);
      } catch (error) {
        logger.error('[AttendanceSheet] load failed:', error);
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deps, gameId]);

  const toggle = useCallback((id: string) => {
    setPresent((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const presentIds = useMemo(() => (ctx ? ctx.players.map((p) => p.id).filter((id) => present.has(id)) : []), [ctx, present]);
  const changed = !!ctx && attendanceChanged(ctx, presentIds);
  const showRedoWarning = ctx?.kind === 'plan' && ctx.handEdited && changed;
  const askOpponent =
    !!ctx &&
    ctx.kind !== 'started' &&
    storedOpponent !== null &&
    isPlaceholderOpponent(storedOpponent, t('nextGameStep.opponentDefault', 'Opponent'));

  // Closed while a save was still going: nothing opens the match after that.
  const closedRef = useRef(false);
  const close = useCallback(() => {
    closedRef.current = true;
    onClose();
  }, [onClose]);
  const leave = useCallback(() => {
    if (closedRef.current) return;
    close();
    if (mode === 'start') onStart?.();
  }, [mode, close, onStart]);

  const handleEvenOut = useCallback(async () => {
    if (!evenOut || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (!(await saveEvenedPlan(deps, gameId, evenOut))) throw new Error('plan not applied');
      showToast(t('firstPlan.evenedOut', 'Playing times evened out'), 'success');
      onSaved?.(gameId);
    } catch (error) {
      // The absences are saved; the minutes can still be evened out in the plan.
      logger.error('[AttendanceSheet] evening out failed:', error);
      showToast(t('firstPlan.saveError', 'Could not save the change. Please try again.'), 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    leave();
  }, [evenOut, deps, gameId, onSaved, leave, showToast, t]);

  const handleSave = useCallback(async () => {
    if (!ctx || savingRef.current) return;
    if (ctx.kind === 'started') {
      leave();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await saveAttendance(deps, ctx, presentIds);
      if (!result.ok) {
        showToast(
          result.reason === 'started'
            ? t('attendance.alreadyStarted', 'The match has already started, so absences can no longer be marked.')
            : t('attendance.saveError', 'Could not save who is here. Please try again.'),
          'error',
        );
        return;
      }
      // The opponent, when the coach named one (after the attendance save,
      // which re-reads and rewrites the game - this must not be overwritten).
      const opponent = askOpponent ? opponentDraft.trim() : '';
      let opponentChanged = false;
      if (opponent) {
        const game = await deps.getGame(gameId);
        if (game && game.opponentName !== opponent) {
          await deps.saveGame(gameId, { ...game, opponentName: opponent });
          opponentChanged = true;
        }
      }
      if (result.changed || opponentChanged) onSaved?.(gameId);
      // Only when the absence did it: minutes the coach planned uneven are not asked about again.
      const offer =
        result.plan && ctx.kind === 'plan' && becameLessEven(ctx.plan, result.plan) ? evenOutOffer(result.plan) : null;
      if (offer) {
        setEvenOut(offer);
        return;
      }
      leave();
    } catch (error) {
      logger.error('[AttendanceSheet] save failed:', error);
      showToast(t('attendance.saveError', 'Could not save who is here. Please try again.'), 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [ctx, deps, presentIds, leave, onSaved, showToast, t, gameId, askOpponent, opponentDraft]);

  const title = t('attendance.title', 'Who is here?');
  const total = ctx?.players.length ?? 0;

  return (
    <BottomSheet
      title={title}
      aside={
        ctx && (
          <span className="text-base font-semibold tabular-nums text-ink-2" data-testid="attendance-count">
            {t('attendance.count', '{{present}} / {{total}}', { present: presentIds.length, total })}
          </span>
        )
      }
      subtitle={
        ctx && !loadFailed && ctx.kind !== 'started' ? (
          <p className={`${subtextStyle} mt-1`}>{t('attendance.tapAbsent', 'Tap the players who are away')}</p>
        ) : undefined
      }
      onClose={close}
      layer="modalNested"
      phoneBack="modal"
      closeOnEscape={false}
      noCloseToday
      testId="attendance-sheet-backdrop"
      dialogTestId="attendance-sheet"
      footer={
        <div className="flex gap-2.5">
          <button type="button" onClick={close} className={`${secondaryButtonStyle} flex-1 min-h-12`}>
            {t('common.cancel', 'Cancel')}
          </button>
          {!loadFailed && !(ctx?.kind === 'started' && mode === 'save') && (
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!ctx || saving}
              data-testid="attendance-save"
              className={`${primaryButtonStyle} flex-1 min-h-12`}
            >
              {ctx?.kind === 'started'
                ? t('attendance.openGame', 'Open the match')
                : mode === 'start'
                  ? t('attendance.start', 'Start')
                  : t('attendance.save', 'Save')}
            </button>
          )}
        </div>
      }
    >
      {loadFailed ? (
        // Inside the sheet: no card of its own, and "Peruuta" below is the way out.
        <FailedCard plain title={t('attendance.loadError', 'The match could not be opened')} testId="attendance-load-error" />
      ) : !ctx ? (
        <p className={`${subtextStyle} px-1`} role="status">{t('common.loading', 'Loading...')}</p>
      ) : ctx.kind === 'started' ? (
        <p className="px-1 text-[15px] leading-snug text-ink-2" data-testid="attendance-started">
          {t('attendance.alreadyStarted', 'The match has already started, so absences can no longer be marked.')}
        </p>
      ) : (
        <>
          {showRedoWarning && (
            <p
              role="alert"
              data-testid="attendance-redo-warning"
              className="rounded-2xl bg-action/10 px-3.5 py-2.5 text-[14px] leading-snug text-ink ring-1 ring-inset ring-action/30"
            >
              {t('attendance.redoWarning', 'The line-up will be made again from the plan. Changes made by hand on the pitch are replaced.')}
            </p>
          )}
          {askOpponent && (
            <div>
              <label htmlFor="attendance-opponent" className={labelStyle}>
                {t('attendance.opponentLabel', 'Opponent')}
              </label>
              <input
                id="attendance-opponent"
                type="text"
                data-testid="attendance-opponent"
                value={opponentDraft}
                maxLength={VALIDATION_LIMITS.TEAM_NAME_MAX}
                onChange={(e) => setOpponentDraft(e.target.value)}
                placeholder={t('nextGameStep.opponentPlaceholder', 'e.g. FC Kasiysi') ?? undefined}
                className={inputBaseStyle}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-1" data-testid="attendance-chips">
            {ctx.players.map((p) => {
              const here = present.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggle(p.id)}
                  aria-pressed={here}
                  className={`${here ? chipSelectedStyle : `${chipStyle} line-through decoration-ink-3`} min-h-11`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </>
      )}

      <ConfirmationModal
        isOpen={evenOut !== null}
        title={t('attendance.evenOutTitle', 'Even out the playing times?')}
        message={t(
          'attendance.evenOutBody',
          'The absences are saved. Playing times now vary: {{min}}–{{max}} min. Evening them out changes only the substitutions.',
          { min: evenOut?.min, max: evenOut?.max },
        )}
        confirmLabel={t('firstPlan.evenOut', 'Even them out')}
        cancelLabel={t('attendance.evenOutKeep', 'Keep as is')}
        onConfirm={() => void handleEvenOut()}
        onCancel={leave}
        onDismiss={close}
        isConfirming={saving}
        variant="primary"
      />
    </BottomSheet>
  );
};

export default AttendanceSheet;
