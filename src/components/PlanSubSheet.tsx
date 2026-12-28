'use client';

/**
 * Playing-Time Planner — bottom-sheet substitution creator.
 *
 * The standalone planner's sub flow, ported: tap a filled disc, choose "Sub…",
 * and this sheet slides up with the minute pre-filled to half-time and a LIVE
 * bench grid - every candidate as a tappable chip carrying their ramp-tinted
 * cumulative minutes, so the fair choice is self-evident. Tapping a player
 * creates the sub and closes the sheet. Replaces the old three-dropdown form.
 *
 * With `editSubId` the same sheet EDITS that planned change instead: its own
 * minute and player are filled in, a tap on a player only chooses, and
 * "Tallenna" saves both as one step (or "Poista vaihto" removes it). What
 * saving would do - and why it cannot be saved - comes from `editPlannedSub`,
 * the same function the plan update applies. Closing changes nothing.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getGameSlots, ensureStartingSlots } from '@/utils/playtimePlanner/lineup';
import { HiChevronRight } from 'react-icons/hi2';
import { defaultSubTimeSeconds, findSubAtMinute, makeSub } from '@/utils/playtimePlanner/subs';
import { editPlannedSub, openingMinute } from '@/utils/playtimePlanner/editSub';
import { fairnessText } from '@/utils/playtimePlanner/colors';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import {
  sectionLabelStyle,
  subtextStyle,
  chipStyle,
  chipSelectedStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  groupedListStyle,
  dialogTitleStyle,
  Z_LAYER,
} from '@/styles/modalStyles';

/** The minute stepper's round keys: 44px at every text size, or the row outgrows a 360px phone at 150 %. */
const stepKeyStyle =
  'w-[44px] h-[44px] shrink-0 rounded-full s1-raised font-ui text-ink font-semibold leading-none transition-colors hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-surface';
import type { PlanGame, PlanPlayer, PlanSub } from '@/utils/playtimePlanner/types';
import type { PlanPlayerMinutes } from '@/components/PlanFieldView';

interface PlanSubSheetProps {
  game: PlanGame;
  /** The slot receiving the substitution. */
  slotId: string;
  players: PlanPlayer[];
  minutesByPlayer?: Record<string, PlanPlayerMinutes>;
  onAdd: (sub: PlanSub) => void;
  /** The planned change being edited; omit to add a new one. */
  editSubId?: string | null;
  /** Open one of the position's planned changes for editing (its row). */
  onEdit?: (subId: string) => void;
  /** Save the edited change. */
  onSave?: (subId: string, edit: { minute: number; playerId: string | null }) => void;
  /** Remove the edited change. */
  onRemove?: (subId: string) => void;
  onClose: () => void;
}

const PlanSubSheet: React.FC<PlanSubSheetProps> = ({
  game,
  slotId,
  players,
  minutesByPlayer,
  onAdd,
  editSubId = null,
  onEdit,
  onSave,
  onRemove,
  onClose,
}) => {
  const { t } = useTranslation();

  const slots = useMemo(() => getGameSlots(game.formationId), [game.formationId]);
  const starting = useMemo(() => ensureStartingSlots(game), [game]);
  const nameById = useMemo(() => new Map(players.map((p) => [p.id, p.name])), [players]);
  const nameOf = (id: string | null): string => (id ? nameById.get(id) ?? id : '?');
  const editing = editSubId ? game.subs.find((s) => s.id === editSubId) ?? null : null;

  const slotIndex = slots.findIndex((s) => s.slotId === slotId);
  const slot = slotIndex >= 0 ? slots[slotIndex] : null;
  const positionLabel = slot?.isGoalie ? t('playtimePlanner.gkShort', 'GK') : `#${slotIndex}`;
  const occupantId = starting.find((a) => a.slotId === slotId)?.playerId ?? null;
  const occupantName = occupantId ? nameById.get(occupantId) ?? occupantId : '';

  // Subs already scheduled INTO this slot, earliest first - each opens for
  // editing right here, without hunting the list below the field.
  const slotSubs = useMemo(
    () => game.subs.filter((sub) => sub.slotId === slotId).sort((a, b) => a.timeSeconds - b.timeSeconds),
    [game.subs, slotId],
  );

  const defaultMinute = Math.round(defaultSubTimeSeconds(game) / 60);
  // Cap strictly BELOW the final whistle: a sub at full time grants zero seconds
  // and would silently defeat the full-game bench alarm.
  const maxMinute = Math.max(1, game.numberOfPeriods * game.periodMinutes - 1);
  const [minute, setMinute] = useState(() =>
    editing ? Math.round(editing.timeSeconds / 60) : openingMinute(game, slotId, defaultMinute, maxMinute),
  );
  const [chosenId, setChosenId] = useState<string | null>(editing?.inPlayerId ?? null);
  // What saving would give (edit mode): the plan after it, or why it cannot be saved.
  const result = useMemo(
    () => (editing ? editPlannedSub(game, editing.id, { minute, playerId: chosenId }) : null),
    [game, editing, minute, chosenId],
  );
  // Adding on a minute this position already uses is stopped the same way: one
  // change per position per minute, and nothing is ever silently replaced.
  const takenBy = useMemo(
    () => (editing ? undefined : findSubAtMinute(game.subs, slotId, minute * 60)),
    [game.subs, slotId, minute, editing],
  );

  // ANY player may come on (rotations: two players trading a slot, a starter
  // re-entering after coming off). True bench players (appearing nowhere in
  // this game yet) list first; players already in the game follow under their
  // own label. Excluded: absentees, and whoever holds THIS slot at the chosen
  // minute - subbing a player in for themselves is the one true no-op (it
  // would render as "12' Alex in for Alex"). Impossible same-minutes overlaps
  // elsewhere are flagged by the lineup's conflict banner, not blocked here.
  const { benchIds, inGameIds } = useMemo(() => {
    const absent = new Set(game.absentIds ?? []);
    const appearing = new Set<string>();
    starting.forEach((a) => {
      if (a.playerId) appearing.add(a.playerId);
    });
    game.subs.forEach((sub) => {
      if (sub.inPlayerId) appearing.add(sub.inPlayerId);
    });
    // Walk THIS slot's schedule to find who is on just before the chosen minute.
    let occupantBefore = starting.find((a) => a.slotId === slotId)?.playerId ?? null;
    [...game.subs]
      .filter((sub) => sub.slotId === slotId && sub.timeSeconds < minute * 60 && sub.id !== editing?.id)
      .sort((a, b) => a.timeSeconds - b.timeSeconds)
      .forEach((sub) => {
        occupantBefore = sub.inPlayerId;
      });
    // The edited change's own player always has a chip of their own (first).
    // The chosen one never vanishes from the list, even when the minute makes
    // them impossible - the note above says why.
    const ids = players
      .map((p) => p.id)
      .filter(
        (id) =>
          !absent.has(id) &&
          id !== (editing?.inPlayerId ?? null) &&
          (id !== occupantBefore || (editing !== null && id === chosenId)),
      );
    return {
      benchIds: ids.filter((id) => !appearing.has(id)),
      inGameIds: ids.filter((id) => appearing.has(id)),
    };
  }, [players, starting, game.subs, game.absentIds, slotId, minute, editing, chosenId]);
  const atHalftime = minute === defaultMinute && game.numberOfPeriods === 2;

  // Focus the dialog ONCE on mount (an inline callback ref re-fired on every
  // render, yanking focus off the minute stepper after each press) and hand
  // focus back to the opener on close.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => opener?.focus();
  }, []);
  // House modal behaviour: Tab cycles inside the sheet and the app behind goes
  // inert - without this, keyboard focus could wander into the backdrop.
  useFocusTrap(dialogRef, true);

  const step = (delta: number) =>
    setMinute((m) => Math.min(maxMinute, Math.max(1, m + delta)));

  const pick = (playerId: string) => {
    if (editing) {
      setChosenId(playerId);
      return;
    }
    onAdd(makeSub(slotId, playerId, minute * 60));
    onClose();
  };

  // The words under the minute: what stops the save, or what saving also does.
  const changeText = (sub: PlanSub) => `${Math.round(sub.timeSeconds / 60)}' ${nameOf(sub.inPlayerId)}`;
  const notes: { key: string; text: string; alert: boolean }[] = [];
  const block = result?.block ?? (takenBy ? ({ reason: 'minuteTaken', by: takenBy } as const) : null);
  if (block?.reason === 'afterEnd') {
    notes.push({
      key: 'afterEnd',
      alert: true,
      text: t('playtimePlanner.subSheet.afterEnd', "The game ends at {{minute}}'. Pick an earlier minute.", {
        minute: block.endMinute,
      }),
    });
  } else if (block?.reason === 'minuteTaken') {
    notes.push({
      key: 'minuteTaken',
      alert: true,
      text: t(
        'playtimePlanner.subSheet.minuteTaken',
        "This position already has a sub at {{minute}}' ({{player}}). Pick another minute.",
        { minute, player: nameOf(block.by.inPlayerId) },
      ),
    });
  } else if (block?.reason === 'alreadyHere') {
    notes.push({
      key: 'alreadyHere',
      alert: true,
      text: block.playerId
        ? t(
            'playtimePlanner.subSheet.alreadyHere',
            '{{player}} is already in this position then. Pick another minute or player.',
            { player: nameOf(block.playerId) },
          )
        : t(
            'playtimePlanner.subSheet.alreadyEmpty',
            'This position is already empty then. Pick another minute or a player.',
          ),
    });
  } else if (block?.reason === 'refused') {
    notes.push({
      key: 'refused',
      alert: true,
      text: t(
        'playtimePlanner.lineup.promoteBlocked',
        '{{player}} already plays in another position then. Swap the players instead.',
        { player: nameOf(block.playerId) },
      ),
    });
  }
  if (result?.swap) {
    const names = { player: nameOf(result.swap.playerId), other: nameOf(result.swap.otherId) };
    notes.push({
      key: 'swap',
      alert: false,
      text:
        result.swap.laterMinute === null
          ? t(
              'playtimePlanner.subSheet.swapsWith',
              '{{player}} is already on the field then. If you save, {{player}} and {{other}} swap places for the whole game.',
              names,
            )
          : t(
              'playtimePlanner.subSheet.swapsWithLater',
              "{{player}} comes on in another position at {{minute}}'. If you save, {{player}} and {{other}} swap places for the whole game.",
              { ...names, minute: result.swap.laterMinute },
            ),
    });
  }
  if (result?.leavesOpen) {
    notes.push({
      key: 'leavesOpen',
      alert: false,
      text: t(
        'playtimePlanner.subSheet.leavesOpen',
        '{{player}} is already on the field then. If you save, {{player}} moves here and the old position is left empty.',
        { player: nameOf(result.leavesOpen) },
      ),
    });
  }
  if (result?.overlap) {
    notes.push({
      key: 'overlap',
      alert: true,
      text: t(
        'playtimePlanner.subSheet.overlap',
        "{{player}} is in two positions at once ({{from}}–{{to}}'). Edit the other sub too.",
        {
          player: nameOf(result.overlap.playerId),
          // Word joiners: "35–38'" never breaks at the dash.
          from: `${Math.floor(result.overlap.overlapStartSeconds / 60)}\u2060`,
          to: `\u2060${Math.ceil(result.overlap.overlapEndSeconds / 60)}`,
        },
      ),
    });
  }
  if (result && result.dropped.length > 0) {
    notes.push({
      key: 'dropped',
      alert: false,
      text: t(
        'playtimePlanner.subSheet.dropped',
        'If you save, the sub {{changes}} is removed too, as the player is already in that position then.',
        { changes: result.dropped.map(changeText).join(', ') },
      ),
    });
  }

  // A player far down the list can bring up a note above the visible part (a
  // whole-game swap!): bring it into view, so saving never says it unseen.
  const notesRef = useRef<HTMLDivElement>(null);
  const notesText = notes.map((note) => note.text).join(' ');
  useEffect(() => {
    if (notesText) notesRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [notesText]);

  // The position's whole run: as saving would leave it, or (blocked) as it is.
  const shownGame = result && !result.block ? result.game : game;
  const run = [
    {
      id: 'start',
      text: `${t('playtimePlanner.chainSheet.start', 'Start')} ${nameOf(
        ensureStartingSlots(shownGame).find((a) => a.slotId === slotId)?.playerId ?? null,
      )}`,
    },
    ...shownGame.subs
      .filter((sub) => sub.slotId === slotId)
      .sort((a, b) => a.timeSeconds - b.timeSeconds)
      .map((sub) => ({ id: sub.id, text: changeText(sub) })),
  ];

  const title = editing
    ? t('playtimePlanner.subSheet.editTitle', 'Edit sub · {{position}}', { position: positionLabel })
    : t('playtimePlanner.subSheet.title', 'Substitution · {{position}} ({{player}})', {
        position: positionLabel,
        player: occupantName,
      });

  const save = () => {
    if (!editing || !result || result.block) return;
    // Nothing changed: just close, no undo step.
    if (result.game !== game) onSave?.(editing.id, { minute, playerId: chosenId });
    onClose();
  };
  const remove = () => {
    if (!editing) return;
    onRemove?.(editing.id);
    onClose();
  };

  const playerChip = (id: string, inGame: boolean) => {
    const chosen = editing !== null && id === chosenId;
    const fair = minutesByPlayer?.[id];
    return (
      <button
        key={id}
        type="button"
        onClick={() => pick(id)}
        disabled={takenBy !== undefined}
        aria-pressed={editing ? chosen : undefined}
        className={`min-h-11! disabled:opacity-40 disabled:cursor-not-allowed ${
          chosen
            ? chipSelectedStyle
            : inGame
              ? `${chipStyle} bg-transparent! shadow-none! border border-dashed border-white/25`
              : `${chipStyle} text-ink!`
        }`}
      >
        {nameOf(id)}
        {fair && !chosen && (
          <span className="text-xs font-semibold tabular-nums" style={{ color: fairnessText(fair.ratio) }}>
            {fair.minutes}&#39;
          </span>
        )}
      </button>
    );
  };
  const benchChips = editing?.inPlayerId ? [editing.inPlayerId, ...benchIds] : benchIds;

  return (
    <div
      className={`fixed inset-0 ${Z_LAYER.modal} flex items-end justify-center bg-black/60`}
      onClick={onClose}
      data-testid="plan-sub-sheet-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        // One height in both modes, so the minute keys stay under the thumb
        // when a note appears below them. The content scrolls, the save row stays.
        className="w-full max-w-sm h-[80vh] flex flex-col s1-sheet rounded-t-[26px] overflow-hidden font-ui focus:outline-none"
        onClick={(e) => e.stopPropagation()}
        tabIndex={-1}
        ref={dialogRef}
      >
        <div
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-3 ${
            editing ? 'pb-4' : 'pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]'
          }`}
        >
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4" aria-hidden="true" />
        <h4 className={`${dialogTitleStyle} text-center`}>{title}</h4>

        {/* Minute stepper - pre-filled to half-time so the common case is zero edits. */}
        <p className={`${sectionLabelStyle} px-1 mt-5 mb-2.5`}>{t('playtimePlanner.subs.timeLabel', 'Minute')}</p>
        <div className="flex items-center justify-center gap-2 mb-1">
          <button
            type="button"
            onClick={() => step(-5)}
            aria-label="-5"
            className={`${stepKeyStyle} text-sm tabular-nums`}
          >
            −5
          </button>
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label="-1"
            className={`${stepKeyStyle} text-xl`}
          >
            −
          </button>
          <span className="s1-numeral min-w-[72px] pr-[3px] text-center font-display text-[40px] font-bold italic leading-none tabular-nums">
            {minute}&#39;
          </span>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label="+1"
            className={`${stepKeyStyle} text-xl`}
          >
            +
          </button>
          <button
            type="button"
            onClick={() => step(5)}
            aria-label="+5"
            className={`${stepKeyStyle} text-sm tabular-nums`}
          >
            +5
          </button>
        </div>
        {/* Reserved line, so the grid below does not jump when the stepper
            leaves half-time; a note takes its place. */}
        <div ref={notesRef} role="status" className="mb-4 scroll-mt-20">
          {notes.length > 0 ? (
            notes.map((note) => (
              <p
                key={note.key}
                data-testid={`plan-sub-note-${note.key}`}
                className={`rounded-xl px-3.5 py-2.5 mt-2 text-sm leading-snug text-ink ${
                  note.alert
                    ? 'bg-red-500/10 shadow-[inset_0_0_0_1px_rgb(248_113_113/0.5)]'
                    : 'bg-amber-400/10 shadow-[inset_0_0_0_1px_rgb(255_178_36/0.55)]'
                }`}
              >
                {note.text}
              </p>
            ))
          ) : (
            <p className={`${subtextStyle} text-center min-h-5`}>
              {atHalftime ? t('playtimePlanner.subSheet.halftime', 'half-time') : null}
            </p>
          )}
        </div>

        {slotSubs.length > 0 && (editing || onEdit) && (
          <div className="mb-5">
            <p className={`${sectionLabelStyle} px-1 mb-2.5`}>
              {t('playtimePlanner.subSheet.existing', 'Planned for this position')}
            </p>
            {editing ? (
              /* The position's run as saving would leave it, the edited change in amber. */
              <p data-testid="plan-sub-run" className="px-1 text-[15px] leading-relaxed text-ink-2 tabular-nums">
                {run.map((step, i) => (
                  <React.Fragment key={step.id}>
                    {i > 0 && <span className="text-ink-3"> → </span>}
                    <span
                      className={`inline-block max-w-full truncate align-bottom ${step.id === editing.id ? 'font-bold text-action' : ''}`}
                    >
                      {step.text}
                    </span>
                  </React.Fragment>
                ))}
              </p>
            ) : (
              <ul className={groupedListStyle}>
                {slotSubs.map((sub) => (
                  <li
                    key={sub.id}
                    className="relative before:absolute before:top-0 before:left-[18px] before:right-0 before:h-px before:bg-hairline first:before:hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onEdit?.(sub.id)}
                      aria-label={`${t('playtimePlanner.lineup.editSubAction', 'Edit sub')}: ${changeText(sub)}`}
                      className="w-full min-h-12 flex items-center justify-between gap-3 pl-[18px] pr-3.5 text-left font-ui focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                    >
                      <span className="min-w-0 truncate text-[15px] text-ink tabular-nums">{changeText(sub)}</span>
                      <HiChevronRight aria-hidden="true" className="w-5 h-5 shrink-0 text-ink-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Live player grid. Adding: tap = create the sub. Editing: tap = choose.
            Tinted minutes make the fair pick obvious. Bench first; players
            already in this game follow under their own label (picking one plans
            a rotation / re-entry). */}
        <p className={`${sectionLabelStyle} px-1 mb-2.5`}>{t('playtimePlanner.subs.inLabel', 'Player on')}</p>
        {benchChips.length === 0 && inGameIds.length === 0 ? (
          <p className={`${subtextStyle} px-1`}>
            {t('playtimePlanner.subs.noBench', 'No bench players available.')}
          </p>
        ) : (
          <>
            {benchChips.length > 0 && (
              <div className="flex flex-wrap gap-2">{benchChips.map((id) => playerChip(id, false))}</div>
            )}
            {inGameIds.length > 0 && (
              <div className="mt-5">
                <p className={`${sectionLabelStyle} px-1 mb-2.5`}>
                  {t('playtimePlanner.subs.inGameGroup', 'Already in this game')}
                </p>
                <div className="flex flex-wrap gap-2">{inGameIds.map((id) => playerChip(id, true))}</div>
              </div>
            )}
          </>
        )}
        </div>

        {editing && (
          <div className="shrink-0 flex gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-hairline">
            <button
              type="button"
              onClick={remove}
              className={`${secondaryButtonStyle} flex-1 text-red-400! shadow-[inset_0_0_0_1.5px_rgb(248_113_113/0.6)]! hover:bg-red-500/10!`}
            >
              {t('playtimePlanner.lineup.removeSubAction', 'Remove sub')}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!result || result.block !== null}
              className={`${primaryButtonStyle} flex-1`}
            >
              {t('common.save', 'Save')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default PlanSubSheet;
