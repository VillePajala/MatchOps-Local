'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiOutlineSquare3Stack3D, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { Personnel } from '@/types/personnel';
import { levelGroups, mixedGroups, movePlayerToGroup } from './sessionBuilder';
import { inlineFieldStyle } from '@/styles/modalStyles';
import { groupLabel, groupSizeText } from './SessionBlocks';
import type { GroupingMode, GroupsBlock, TrainingGroup, TrainingLevel } from './types';

/**
 * Make the groups of a "Ryhmissä" part (plan section 13 #10 / #12 / #13):
 * name each group, give it its coaches (models A / C - in B the coach is on
 * the piste) and, with levels, its level. Fill them by level, mixed (levels
 * spread evenly; an even split without levels) or by hand: select-and-place,
 * tap a player, then tap a group (never drag). The players come from the
 * whole roster (or those not marked away when attendance is on). Done hands
 * the part back; close drops the changes.
 */
export default function GroupsEditor({
  block,
  initialPlayers,
  poolIds,
  playerName,
  personnel,
  levels,
  playerLevels,
  sizingPlayers,
  onDone,
  onClose,
}: {
  block: GroupsBlock;
  /** The groups' players as shown now (one list per group). */
  initialPlayers: string[][];
  /** Everyone taking part, in roster order. */
  poolIds: string[];
  playerName: (id: string) => string;
  personnel: Personnel[];
  levels: TrainingLevel[];
  playerLevels: Record<string, string>;
  /** The expected count (else the pool's size), for "7-8 / group". */
  sizingPlayers: number;
  onDone: (block: GroupsBlock) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [groups, setGroups] = useState<TrainingGroup[]>(() =>
    block.groups.map((g, i) => ({ ...g, playerIds: [...(initialPlayers[i] ?? [])], coachIds: [...g.coachIds] })),
  );
  const [grouping, setGrouping] = useState<GroupingMode | undefined>(block.grouping);
  const [selected, setSelected] = useState<string | null>(null);
  useEscapeToClose(true, onClose);
  // Device back: a picked player is let go first (its own pre-pushed entry), then the editor closes.
  useHardwareBackSubLevel(!!selected, () => setSelected(null));
  useModalHardwareBack(true, () => {
    onClose();
  });

  const levelName = (id?: string) => (id ? levels.find((l) => l.id === id)?.name : undefined);
  const setPlayers = (lists: string[][], levelIds?: (string | undefined)[]) =>
    setGroups((gs) =>
      gs.map((g, i) => {
        const { levelId: _l, ...rest } = g;
        const levelId = levelIds ? levelIds[i] : g.levelId;
        return { ...rest, playerIds: lists[i] ?? [], ...(levelId ? { levelId } : {}) };
      }),
    );
  const patch = (index: number, change: Partial<TrainingGroup>) => setGroups((gs) => gs.map((g, i) => (i === index ? { ...g, ...change } : g)));

  const fillMixed = () => {
    setPlayers(mixedGroups(poolIds, groups.length, levels, playerLevels), groups.map(() => undefined));
    setGrouping('mixed');
    setSelected(null);
  };
  const fillByLevel = () => {
    const made = levelGroups(poolIds, groups.length, levels, playerLevels);
    setPlayers(made.groups, made.levelIds);
    setGrouping('level');
    setSelected(null);
  };
  const placeIn = (groupIndex: number) => {
    if (!selected) return;
    const moved = movePlayerToGroup(groups.map((g) => g.playerIds), selected, groupIndex);
    setPlayers(moved);
    setGrouping('hand');
    setSelected(null);
  };
  const selectedName = selected ? playerName(selected) : '';
  const placed = new Set(groups.flatMap((g) => g.playerIds));
  const unplaced = poolIds.filter((id) => !placed.has(id));
  const sizing = groupSizeText(t, sizingPlayers, groups.length);
  const coachesHere = block.model !== 'rotate' && personnel.length > 0;

  const done = () =>
    onDone({
      ...block,
      groups: groups.map((g) => {
        const { name: _n, ...rest } = g;
        const name = g.name?.trim().slice(0, 64);
        return { ...rest, ...(name ? { name } : {}) };
      }),
      ...(grouping ? { grouping } : {}),
    });

  const playerChip = (id: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={selected === id}
      onClick={() => setSelected(selected === id ? null : id)}
      className={`h-11 rounded-full px-4 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
        selected === id ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink'
      }`}
      data-testid="group-player"
    >
      {playerName(id)}
      {levelName(playerLevels[id]) && <span className="ml-1.5 text-[12px] font-semibold text-ink-3">{levelName(playerLevels[id])}</span>}
    </button>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="groups-editor-title"
      data-testid="groups-editor"
      className="s1-canvas fixed inset-0 z-[70] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pb-28 sm:px-7">
        <div className="flex items-center gap-3">
          <h2 id="groups-editor-title" className="min-w-0 flex-1 font-display text-[clamp(26px,7vw,32px)] font-extrabold leading-none">
            {t('training.session.groupsTitle', 'Groups')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.cancel', 'Cancel')}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {sizing && (
          <p className="text-[15px] font-semibold text-ink-2" data-testid="groups-sizing">
            {sizing}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('training.groups.fill', 'Fill the groups')}>
          <button
            type="button"
            onClick={fillMixed}
            aria-pressed={grouping === 'mixed'}
            className="s1-ghost flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="groups-split"
          >
            <HiArrowPath className="h-5 w-5" aria-hidden="true" />
            {levels.length > 0 ? t('training.groups.mixed', 'Mixed (levels evenly)') : t('training.session.splitEvenly', 'Split evenly')}
          </button>
          {levels.length > 0 && (
            <button
              type="button"
              onClick={fillByLevel}
              aria-pressed={grouping === 'level'}
              className="s1-ghost flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="groups-by-level"
            >
              <HiOutlineSquare3Stack3D className="h-5 w-5" aria-hidden="true" />
              {t('training.groups.byLevel', 'By level')}
            </button>
          )}
        </div>
        <p className="text-[14px] leading-snug text-ink-3" aria-live="polite" data-testid="groups-hint">
          {selected
            ? t('training.session.placeHint', 'Tap a group for {{name}}.', { name: selectedName })
            : t('training.groups.byHandHint', 'By hand: tap a player, then tap a group.')}
        </p>

        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {groups.map((group, gi) => {
            const label = groupLabel(t, group, gi);
            return (
              <li key={group.id} className="s1-raised flex flex-col gap-2 rounded-[18px] p-3" data-testid="group">
                <input
                  type="text"
                  value={group.name ?? ''}
                  maxLength={64}
                  onChange={(e) => patch(gi, { name: e.target.value })}
                  placeholder={t('training.session.groupN', 'Group {{n}}', { n: gi + 1 })}
                  aria-label={t('training.groups.nameLabel', 'Name of group {{n}}', { n: gi + 1 })}
                  className={inlineFieldStyle}
                  data-testid="group-name"
                />
                {levels.length > 0 && (
                  <select
                    value={group.levelId ?? ''}
                    onChange={(e) => {
                      const { levelId: _l, ...rest } = group;
                      setGroups((gs) => gs.map((g, i) => (i === gi ? { ...rest, ...(e.target.value ? { levelId: e.target.value } : {}) } : g)));
                    }}
                    aria-label={t('training.groups.levelLabel', 'Level of {{group}}', { group: label })}
                    className={inlineFieldStyle}
                    data-testid="group-level"
                  >
                    <option value="">{t('training.groups.noLevel', 'Mixed levels')}</option>
                    {levels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                )}
                {coachesHere && (
                  <div role="group" aria-label={t('training.groups.coachesOf', 'Coaches of {{group}}', { group: label })} className="flex flex-wrap gap-2" data-testid="group-coaches">
                    {personnel.map((p) => {
                      const on = group.coachIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => patch(gi, { coachIds: on ? group.coachIds.filter((id) => id !== p.id) : [...group.coachIds, p.id] })}
                          className={`h-11 rounded-full px-4 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                            on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                          }`}
                          data-testid="group-coach"
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => placeIn(gi)}
                  disabled={!selected}
                  aria-label={selected ? t('training.session.moveToGroup', 'Move {{name}} to {{group}}', { name: selectedName, group: label }) : undefined}
                  className={`flex h-11 items-center justify-between rounded-[12px] px-3 text-left text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    selected ? 'border-2 border-dashed border-action/70 bg-action/10 text-ink' : 'text-ink'
                  }`}
                  data-testid="group-target"
                >
                  <span className="truncate">{label}</span>
                  <span className="text-[14px] font-semibold tabular-nums text-ink-3">{group.playerIds.length}</span>
                </button>
                <div className="flex flex-wrap gap-2">
                  {group.playerIds.map(playerChip)}
                  {group.playerIds.length === 0 && <span className="py-2 text-[14px] text-ink-3">{t('training.session.emptyGroup', 'No players')}</span>}
                </div>
              </li>
            );
          })}
        </ul>

        {unplaced.length > 0 && (
          <section className="flex flex-col gap-2" aria-labelledby="groups-unplaced" data-testid="groups-unplaced">
            <h3 id="groups-unplaced" className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              {t('training.groups.unplaced', 'Not in a group ({{n}})', { n: unplaced.length })}
            </h3>
            <div className="flex flex-wrap gap-2">{unplaced.map(playerChip)}</div>
          </section>
        )}
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-[70] border-t border-hairline bg-carbon"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex w-full max-w-[640px] items-center gap-3 px-4 pt-3 sm:px-7">
          <button
            type="button"
            onClick={onClose}
            className="s1-ghost h-12 flex-1 rounded-full px-5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={done}
            className="s1-primary h-12 flex-[2] rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="groups-done"
          >
            {t('training.session.groupsDone', 'Done')}
          </button>
        </div>
      </div>
    </div>
  );
}
