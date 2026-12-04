'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { movePlayerToGroup, splitIntoGroups } from './sessionBuilder';

/**
 * Split the players into station groups. "Split evenly" deals the players
 * into the groups; then select-and-place adjusts them: tap a player, tap a
 * group (never drag). Done hands the groups back; close drops the changes.
 */
export default function StationGroupsEditor({
  initialGroups,
  playerIds,
  playerName,
  onDone,
  onClose,
}: {
  /** The groups as shown now (one list per group). */
  initialGroups: string[][];
  /** Everyone attending, in roster order (what "split evenly" deals). */
  playerIds: string[];
  playerName: (id: string) => string;
  onDone: (groups: string[][]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [groups, setGroups] = useState<string[][]>(() => initialGroups.map((g) => [...g]));
  const [selected, setSelected] = useState<string | null>(null);
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    if (selected) {
      setSelected(null);
      return true;
    }
    onClose();
    return false;
  });

  const placeIn = (groupIndex: number) => {
    if (!selected) return;
    setGroups((g) => movePlayerToGroup(g, selected, groupIndex));
    setSelected(null);
  };
  const groupName = (g: number) => t('training.session.groupN', 'Group {{n}}', { n: g + 1 });
  const selectedName = selected ? playerName(selected) : '';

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

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setGroups(splitIntoGroups(playerIds, groups.length));
              setSelected(null);
            }}
            className="s1-ghost flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="groups-split"
          >
            <HiArrowPath className="h-5 w-5" aria-hidden="true" />
            {t('training.session.splitEvenly', 'Split evenly')}
          </button>
          <p className="min-w-0 flex-1 text-[14px] leading-snug text-ink-3" aria-live="polite" data-testid="groups-hint">
            {selected
              ? t('training.session.placeHint', 'Tap a group for {{name}}.', { name: selectedName })
              : t('training.session.selectHint', 'Tap a player, then tap a group.')}
          </p>
        </div>

        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {groups.map((group, gi) => (
            <li key={gi} className="s1-raised flex flex-col gap-2 rounded-[18px] p-3" data-testid="group">
              <button
                type="button"
                onClick={() => placeIn(gi)}
                disabled={!selected}
                aria-label={
                  selected
                    ? t('training.session.moveToGroup', 'Move {{name}} to {{group}}', { name: selectedName, group: groupName(gi) })
                    : undefined
                }
                className={`flex h-11 items-center justify-between rounded-[12px] px-3 text-left text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                  selected ? 'border-2 border-dashed border-action/70 bg-action/10 text-ink' : 'text-ink'
                }`}
                data-testid="group-target"
              >
                <span>{groupName(gi)}</span>
                <span className="text-[14px] font-semibold tabular-nums text-ink-3">{group.length}</span>
              </button>
              <div className="flex flex-wrap gap-2">
                {group.map((id) => (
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
                  </button>
                ))}
                {group.length === 0 && <span className="py-2 text-[14px] text-ink-3">{t('training.session.emptyGroup', 'No players')}</span>}
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-[70] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] backdrop-blur-sm"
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
            onClick={() => onDone(groups)}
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
