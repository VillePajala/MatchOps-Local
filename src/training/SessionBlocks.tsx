'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiArrowDown,
  HiArrowUp,
  HiMinus,
  HiOutlineClipboardDocumentList,
  HiOutlineTrash,
  HiOutlineUserGroup,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import type { Personnel } from '@/types/personnel';
import type { GameType } from '@/types/game';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import { rotationSchedule, setRotationMinutes, setStationCount, setStationDrill, stationLabel } from './sessionBuilder';
import { TRAINING_LIMITS, type DrillDiagram, type Station, type StationsBlock, type TrainingBlock } from './types';

/**
 * The blocks (osiot) of the session editor: a drill or free block, a
 * stations block (pisteet) with its stations, groups and rotation schedule,
 * and a warm-up block (a read-only copy of the warm-up plan; only its minutes change here). Each block moves with up / down buttons
 * (never drag). Pure presentation: SessionEditor owns the session.
 */

type T = ReturnType<typeof useTranslation>['t'];

export const FIELD =
  'w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-4 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none';
export const LABEL = 'block text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3';
const ICON_BTN =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-30';

export const minutesText = (t: T, n: number) => t('training.drills.minutesShort', '{{n}} min', { n });

/** A number with - / + buttons (44 px targets) and a typed value. */
export function Stepper({
  value,
  onChange,
  label,
  step = 5,
  min = 0,
  max = TRAINING_LIMITS.MINUTES_MAX,
  testId,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  step?: number;
  min?: number;
  max?: number;
  testId?: string;
}) {
  const { t } = useTranslation();
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
  return (
    <div role="group" aria-label={label} className="flex h-12 flex-shrink-0 items-center gap-0.5 rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-0.5">
      <button
        type="button"
        onClick={() => onChange(clamp(value - step))}
        disabled={value <= min}
        aria-label={t('training.session.less', 'Less: {{what}}', { what: label })}
        className={ICON_BTN}
        data-testid={testId ? `${testId}-less` : undefined}
      >
        <HiMinus className="h-5 w-5" aria-hidden="true" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value) || 0))}
        aria-label={label}
        className="h-10 w-11 bg-transparent text-center text-[17px] font-semibold tabular-nums text-ink focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        data-testid={testId}
      />
      <button
        type="button"
        onClick={() => onChange(clamp(value + step))}
        disabled={value >= max}
        aria-label={t('training.session.more', 'More: {{what}}', { what: label })}
        className={ICON_BTN}
        data-testid={testId ? `${testId}-more` : undefined}
      >
        <HiPlus className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

function Thumb({ diagram, gameType, size = 'w-[84px]' }: { diagram?: DrillDiagram | null; gameType: GameType; size?: string }) {
  return (
    <div className={`${size} flex-shrink-0 overflow-hidden rounded-[10px]`}>
      {diagram ? (
        <DrillDiagramThumb diagram={diagram} gameType={gameType} fallbackWidth={84} />
      ) : (
        <div className="flex aspect-[4/3] w-full items-center justify-center bg-surface-2" aria-hidden="true">
          <HiOutlineClipboardDocumentList className="h-6 w-6 text-ink-3" />
        </div>
      )}
    </div>
  );
}

export interface BlockCardProps {
  block: TrainingBlock;
  index: number;
  count: number;
  gameType: GameType;
  personnel: Personnel[];
  /** The groups as shown (stored groups, following attendance); stations blocks only. */
  groups?: string[][];
  playerName: (id: string) => string;
  onChange: (block: TrainingBlock) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  /** Pick a library drill for a station (stations blocks). */
  onPickStationDrill?: (stationId: string) => void;
  /** Open the groups editor (stations blocks). */
  onEditGroups?: () => void;
}

/** The title a block shows in headings and button labels. */
export function blockName(t: T, block: TrainingBlock): string {
  if (block.type === 'stations') return t('training.session.stations', 'Stations');
  if (block.type === 'warmup') return t('training.session.warmup', 'Warm-up');
  return block.title?.trim() || t('training.session.untitledBlock', 'Untitled block');
}

export function BlockCard(props: BlockCardProps) {
  const { t } = useTranslation();
  const { block, index, count, onMove, onRemove } = props;
  const name = blockName(t, block);
  return (
    <li className="s1-raised flex flex-col gap-3 rounded-[20px] p-3" data-testid="session-block" data-block-type={block.type}>
      <div className="flex items-center gap-2">
        <span
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-surface-2 text-[14px] font-bold tabular-nums text-ink-2"
          aria-hidden="true"
          data-testid="block-number"
        >
          {index + 1}
        </span>
        <h4 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink-2">
          {block.type === 'stations'
            ? t('training.session.stationsTitle', 'Stations · {{n}} min', { n: block.stations.length * block.rotationMinutes })
            : block.type === 'warmup'
              ? name
              : block.drillId
                ? t('training.session.drillBlock', 'Drill')
                : t('training.session.freeBlock', 'Free block')}
        </h4>
        <button
          type="button"
          className={ICON_BTN}
          disabled={index === 0}
          onClick={() => onMove(-1)}
          aria-label={t('training.session.moveUp', 'Move up: {{name}}', { name })}
          data-testid="block-up"
        >
          <HiArrowUp className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={ICON_BTN}
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          aria-label={t('training.session.moveDown', 'Move down: {{name}}', { name })}
          data-testid="block-down"
        >
          <HiArrowDown className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={ICON_BTN}
          onClick={onRemove}
          aria-label={t('training.session.removeBlock', 'Remove: {{name}}', { name })}
          data-testid="block-remove"
        >
          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {block.type === 'stations' ? <StationsBody {...props} block={block} /> : <ActivityBody {...props} />}
    </li>
  );
}

function ActivityBody({ block, gameType, onChange }: BlockCardProps) {
  const { t } = useTranslation();
  if (block.type === 'stations') return null;
  const isFree = block.type === 'activity' && !block.drillId;
  return (
    <div className="flex items-center gap-3">
      {block.type === 'activity' && block.drillId && <Thumb diagram={block.diagram} gameType={gameType} />}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {isFree && block.type === 'activity' ? (
          <input
            type="text"
            value={block.title ?? ''}
            maxLength={TRAINING_LIMITS.NAME_MAX}
            onChange={(e) => onChange({ ...block, title: e.target.value })}
            placeholder={t('training.session.freeTitlePlaceholder', 'e.g. Games')}
            aria-label={t('training.session.freeTitle', 'Block title')}
            className={`${FIELD} h-12`}
            data-testid="block-title"
          />
        ) : (
          <p className="line-clamp-2 font-display text-[19px] font-extrabold leading-[1.1] text-ink" data-testid="block-name">
            {blockName(t, block)}
          </p>
        )}
        {block.type === 'warmup' && (
          /* A copy of the warm-up plan: edited in the plan itself (Lämmittely), not here. */
          <p className="line-clamp-3 text-[14px] leading-snug text-ink-3" data-testid="warmup-sections">
            {block.sections.length > 0
              ? block.sections.map((s) => s.title || s.content.split('\n')[0]).join(' · ')
              : t('training.session.warmupEmpty', 'The warm-up plan is empty.')}
          </p>
        )}
        <Stepper
          value={block.minutes}
          onChange={(n) => onChange({ ...block, minutes: n })}
          label={t('training.session.blockMinutes', 'Minutes')}
          testId="block-minutes"
        />
      </div>
    </div>
  );
}

function StationsBody({ block, gameType, personnel, groups, playerName, onChange, onPickStationDrill, onEditGroups }: BlockCardProps & { block: StationsBlock }) {
  const { t } = useTranslation();
  const updateStation = (id: string, patch: Partial<Station>) =>
    onChange({ ...block, stations: block.stations.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const schedule = rotationSchedule(block);
  const shownGroups = groups ?? [];
  const anyPlayers = shownGroups.some((g) => g.length > 0);
  const groupName = (g: number) => t('training.session.groupN', 'Group {{n}}', { n: g + 1 });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <span id={`${block.id}-count`} className={LABEL}>
            {t('training.session.stationCount', 'Stations')}
          </span>
          {/* Rounded squares, not circles: a round filled "3" here read as the
              block's own number badge (the next block showed "3" too). */}
          <div role="radiogroup" aria-labelledby={`${block.id}-count`} className="flex gap-1.5">
            {[2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={block.stations.length === n}
                onClick={() => onChange(setStationCount(block, n))}
                className={`h-11 min-w-[52px] rounded-[12px] px-3 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                  block.stations.length === n ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                }`}
                data-testid={`station-count-${n}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>{t('training.session.rotation', 'Rotation (min)')}</span>
          <Stepper
            value={block.rotationMinutes}
            onChange={(n) => onChange(setRotationMinutes(block, n))}
            label={t('training.session.rotationLabel', 'Minutes per station')}
            step={1}
            min={1}
            max={60}
            testId="rotation-minutes"
          />
        </div>
      </div>

      <ul className="flex flex-col gap-2" aria-label={t('training.session.stations', 'Stations')}>
        {block.stations.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 rounded-[14px] bg-surface-2/60 p-2.5" data-testid="station">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-action/15 font-display text-[18px] font-extrabold text-action" aria-hidden="true">
                {s.label}
              </span>
              {s.drillId ? (
                <>
                  <Thumb diagram={s.diagram} gameType={gameType} size="w-[64px]" />
                  <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink" data-testid="station-drill">
                    {s.title}
                  </span>
                  <button
                    type="button"
                    className={ICON_BTN}
                    onClick={() => onChange({ ...block, stations: block.stations.map((x) => (x.id === s.id ? setStationDrill(x, null) : x)) })}
                    aria-label={t('training.session.clearStationDrill', 'Remove the drill from station {{label}}', { label: s.label })}
                  >
                    <HiXMark className="h-5 w-5" aria-hidden="true" />
                  </button>
                </>
              ) : (
                <input
                  type="text"
                  value={s.title ?? ''}
                  maxLength={TRAINING_LIMITS.NAME_MAX}
                  onChange={(e) => updateStation(s.id, { title: e.target.value })}
                  placeholder={t('training.session.stationTitlePlaceholder', 'What is done here')}
                  aria-label={t('training.session.stationTitle', 'Station {{label}}', { label: s.label })}
                  className={`${FIELD} h-11 min-w-0 flex-1`}
                  data-testid="station-title"
                />
              )}
            </div>
            {!s.drillId && onPickStationDrill && (
              <div className="flex items-center gap-2 pl-[46px]">
                <button
                  type="button"
                  onClick={() => onPickStationDrill(s.id)}
                  className="s1-ghost flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="station-pick-drill"
                >
                  <HiPlus className="h-4 w-4" aria-hidden="true" />
                  {t('training.session.pickDrill', 'Drill')}
                </button>
              </div>
            )}
            {personnel.length > 0 && (
              <div
                role="group"
                aria-label={t('training.session.stationCoaches', 'Coaches at station {{label}}', { label: s.label })}
                className="flex flex-wrap gap-2 pl-[46px]"
                data-testid="station-coaches"
              >
                {personnel.map((p) => {
                  const on = s.coachIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => updateStation(s.id, { coachIds: on ? s.coachIds.filter((id) => id !== p.id) : [...s.coachIds, p.id] })}
                      className={`h-11 rounded-full px-4 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                        on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                      }`}
                      data-testid="station-coach"
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            )}
          </li>
        ))}
      </ul>

      {/* Groups */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className={`${LABEL} flex-1`}>{t('training.session.groups', 'Groups')}</span>
          {onEditGroups && (
            <button
              type="button"
              onClick={onEditGroups}
              className="s1-ghost flex h-11 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="edit-groups"
            >
              <HiOutlineUserGroup className="h-5 w-5" aria-hidden="true" />
              {t('training.session.editGroups', 'Split players')}
            </button>
          )}
        </div>
        {anyPlayers ? (
          <ul className="grid grid-cols-2 gap-2" data-testid="group-summary">
            {shownGroups.map((g, i) => (
              <li key={i} className="rounded-[12px] bg-surface-2/60 px-3 py-2">
                <span className="block text-[13px] font-semibold text-ink-2">
                  {groupName(i)} · {g.length}
                </span>
                <span className="line-clamp-2 block text-[13px] leading-snug text-ink-3">{g.map(playerName).join(', ')}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-ink-3">{t('training.session.noPlayers', 'The team has no players yet. The rotation is shown by group.')}</p>
        )}
      </div>

      {/* Rotation schedule: group by group, which station in which turn. */}
      <div className="flex flex-col gap-2">
        <span className={LABEL}>{t('training.session.schedule', 'Rotation')}</span>
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-center text-[14px]" data-testid="rotation-table">
            <caption className="sr-only">{t('training.session.scheduleCaption', 'Which station each group is at, turn by turn')}</caption>
            <thead>
              <tr>
                <th scope="col" className="text-left text-[12px] font-semibold text-ink-3">
                  <span className="sr-only">{t('training.session.groups', 'Groups')}</span>
                </th>
                {schedule.map((r) => (
                  <th key={r.round} scope="col" className="text-[12px] font-semibold tabular-nums text-ink-3">
                    {r.startMinute}–{r.startMinute + block.rotationMinutes}′
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: block.groupCount }, (_, g) => (
                <tr key={g}>
                  <th scope="row" className="whitespace-nowrap pr-1 text-left text-[13px] font-semibold text-ink-2">
                    {groupName(g)}
                  </th>
                  {schedule.map((r) => (
                    <td key={r.round} className="h-9 min-w-9 rounded-[8px] bg-surface-2 font-display text-[16px] font-extrabold text-ink">
                      {stationLabel(r.stationOfGroup[g])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
