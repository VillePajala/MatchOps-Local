'use client';

/**
 * Playing-Time Planner — per-game substitutions (Phase 1, PR 1.4).
 *
 * Schedules who comes on and when for one game. Each sub, at its minute, hands a
 * position to an incoming bench player (the starter comes off) - the exact shape
 * the minutes engine reads. Defaults to a single half-time swap window but the
 * minute is editable. Pure logic lives in `subs.ts`.
 */

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getGameSlots, ensureStartingSlots } from '@/utils/playtimePlanner/lineup';
import { subtextStyle, sectionLabelStyle, groupedListStyle } from '@/styles/modalStyles';
import { HiChevronRight } from 'react-icons/hi2';
import type { PlanGame, PlanPlayer } from '@/utils/playtimePlanner/types';

interface PlanSubsEditorProps {
  game: PlanGame;
  players: PlanPlayer[];
  /** Open one planned change for editing (minute, player, remove). */
  onEdit: (subId: string) => void;
  /** Rows only, without the heading and the card: for a list inside another card. */
  bare?: boolean;
}

const PlanSubsEditor: React.FC<PlanSubsEditorProps> = ({ game, players, onEdit, bare = false }) => {
  const { t } = useTranslation();

  const slots = useMemo(() => getGameSlots(game.formationId), [game.formationId]);
  const starting = useMemo(() => ensureStartingSlots(game), [game]);
  const nameById = useMemo(() => new Map(players.map((p) => [p.id, p.name])), [players]);

  // Localized goalkeeper shorthand (fi coaches read "MV", not "GK").
  const gkLabel = t('playtimePlanner.gkShort', 'GK');
  const goalSlotId = slots.find((s) => s.isGoalie)?.slotId;
  const sortedSubs = useMemo(
    () => [...game.subs].sort((a, b) => a.timeSeconds - b.timeSeconds),
    [game.subs],
  );

  // Who comes OFF for each sub: walk the schedule in time order, tracking each
  // slot's occupant (a second sub on the same slot replaces the previous incoming
  // player, not the original starter). Without this the row "12' — Matti → #3"
  // read as Matti moving positions rather than a swap.
  const outNameBySubId = useMemo(() => {
    const occupant = new Map(starting.map((s) => [s.slotId, s.playerId]));
    const m = new Map<string, string | null>();
    for (const sub of [...game.subs].sort((a, b) => a.timeSeconds - b.timeSeconds)) {
      const outId = occupant.get(sub.slotId) ?? null;
      m.set(sub.id, outId ? (nameById.get(outId) ?? null) : null);
      occupant.set(sub.slotId, sub.inPlayerId);
    }
    return m;
  }, [game.subs, starting, nameById]);

  return (
    <div className={bare ? 'font-ui' : 'max-w-sm mx-auto font-ui'}>
      {!bare && (
        <h4 className={`${sectionLabelStyle} px-1 mb-2.5`}>{t('playtimePlanner.subs.heading', 'Substitutions')}</h4>
      )}

      {sortedSubs.length === 0 ? (
        <p className={`${subtextStyle} ${bare ? 'px-[18px] pb-2' : 'px-1'}`}>{t('playtimePlanner.subs.none', 'No substitutions yet.')}</p>
      ) : (
        <ul className={bare ? undefined : groupedListStyle}>
          {sortedSubs.map((sub) => {
            const inName = nameById.get(sub.inPlayerId ?? '') ?? '-';
            const outName = outNameBySubId.get(sub.id) ?? null;
            // Players, not position numbers (read as shirt numbers); only the
            // goal is worth naming.
            const names = { minute: Math.round(sub.timeSeconds / 60), player: inName };
            const inGoal = sub.slotId === goalSlotId;
            const text = outName
              ? inGoal
                ? t('playtimePlanner.subs.rowInOut', "{{minute}}' {{player}} in for {{out}} ({{position}})", {
                    ...names,
                    out: outName,
                    position: gkLabel,
                  })
                : t('playtimePlanner.subs.rowInOutField', "{{minute}}' {{player}} in for {{out}}", { ...names, out: outName })
              : inGoal
                ? t('playtimePlanner.subs.row', "{{minute}}' {{player}} in ({{position}})", { ...names, position: gkLabel })
                : t('playtimePlanner.subs.rowField', "{{minute}}' {{player}} in", names);
            return (
              <li
                key={sub.id}
                className="relative before:absolute before:top-0 before:left-[18px] before:right-0 before:h-px before:bg-hairline first:before:hidden"
              >
                {/* The whole row opens the change; removing lives in the sheet. */}
                <button
                  type="button"
                  onClick={() => onEdit(sub.id)}
                  aria-label={`${t('playtimePlanner.lineup.editSubAction', 'Edit sub')}: ${text}`}
                  className="w-full min-h-14 flex items-center justify-between gap-3 pl-[18px] pr-3.5 text-left font-ui text-[15px] text-ink-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                >
                  {bare ? (
                    <span className="flex min-w-0 items-baseline gap-3 py-2">
                      <span className="w-[2.25em] shrink-0 text-base font-semibold tabular-nums text-action">{names.minute}&#39;</span>
                      <span className="min-w-0 break-words">
                        <span className="block text-base leading-snug text-ink">
                          {t('playtimePlanner.subs.comesOn', '{{player}} on', { player: inName })}
                          {inGoal && ` (${gkLabel})`}
                        </span>
                        {outName && (
                          <span className={`${subtextStyle} block`}>
                            {t('playtimePlanner.subs.goesOff', '{{player}} off', { player: outName })}
                          </span>
                        )}
                      </span>
                    </span>
                  ) : (
                    <span className="min-w-0 py-2">{text}</span>
                  )}
                  <HiChevronRight aria-hidden="true" className="w-5 h-5 shrink-0 text-ink-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Creation moved to the field: tap a filled disc, choose "Sub…" - the
          bottom sheet has the minute + a live bench grid. This list is for
          reviewing what's scheduled and opening it for editing. */}
    </div>
  );
};

export default PlanSubsEditor;
