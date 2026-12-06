'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiArrowDown,
  HiArrowUp,
  HiMinus,
  HiOutlineBookOpen,
  HiOutlineClipboardDocumentList,
  HiOutlinePencilSquare,
  HiOutlineTrash,
  HiOutlineUserGroup,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import type { Personnel } from '@/types/personnel';
import type { GameType } from '@/types/game';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import {
  addPartDrill,
  groupSizeRange,
  moveBlock,
  partDrillStarts,
  removePartDrill,
  rotationSchedule,
  setGroupCount,
  setGroupModel,
  setPartDrillCopy,
  setPisteCount,
  setRotationMinutes,
  stationLabel,
  updatePartDrill,
} from './sessionBuilder';
import {
  GROUP_MODELS,
  TRAINING_LIMITS,
  groupsBlockMinutes,
  type ActivityBlock,
  type DrillDiagram,
  type GroupModel,
  type GroupsBlock,
  type LevelVariant,
  type PartDrill,
  type TrainingBlock,
  type TrainingGroup,
  type TrainingLevel,
} from './types';
import { TRAINING_GROUPS_ENABLED } from './feature';

/**
 * The harjoitteet of the session editor (plan section 13 #7): a single
 * harjoite (from the library, made for this practice, or the warm-up) and a
 * "Ryhmissä" part - consecutive harjoitteet done in groups with one of three
 * models (A same harjoitteet per group, B pistes with a coach each and the
 * groups rotating, C the coach moving with their group). Each unit moves with
 * up / down buttons (never drag). A harjoite opens in the drill editor
 * ("Muokkaa", #16); level variants (#13) are typed here. Pure presentation:
 * SessionEditor owns the session.
 */

type T = ReturnType<typeof useTranslation>['t'];

export const FIELD =
  'w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-4 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none';
export const LABEL = 'block text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3';
const ICON_BTN =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-30';
const SMALL_BTN =
  's1-ghost flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35';
const CHIP = (on: boolean) =>
  `h-11 rounded-full px-4 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
    on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
  }`;

export const minutesText = (t: T, n: number) => t('training.drills.minutesShort', '{{n}} min', { n });

/** The model's letter and name ("A · Sama harjoite"). */
export const modelName = (t: T, model: GroupModel): string =>
  model === 'same'
    ? t('training.groups.model.same', 'A · Same drills per group')
    : model === 'rotate'
      ? t('training.groups.model.rotate', 'B · Stations, groups rotate')
      : t('training.groups.model.coachMoves', 'C · Coach moves with the group');

/** A group's name: the coach's own, else "Group n". */
export const groupLabel = (t: T, group: Pick<TrainingGroup, 'name'> | undefined, index: number): string =>
  group?.name?.trim() || t('training.session.groupN', 'Group {{n}}', { n: index + 1 });

/** "30 players, 4 groups -> 7-8 / group" (#3). Null when there is nothing to size. */
export function groupSizeText(t: T, players: number, groups: number): string | null {
  const range = groupSizeRange(players, groups);
  if (!range) return null;
  const size = range.min === range.max ? String(range.min) : `${range.min}–${range.max}`;
  return t('training.groups.sizing', '{{players}} players, {{groups}} groups → {{size}} / group', { players, groups, size });
}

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

/** Where a picked / new / edited harjoite goes. */
export type HarjoiteTarget =
  | { kind: 'block'; blockId: string }
  | { kind: 'part'; blockId: string; itemId: string };

export interface BlockCardProps {
  block: TrainingBlock;
  index: number;
  count: number;
  gameType: GameType;
  personnel: Personnel[];
  levels: TrainingLevel[];
  /** Groups parts: the groups as shown (stored groups, following attendance). */
  groups?: string[][];
  /** How many players the groups are sized for (the expected count, else the roster). */
  sizingPlayers: number;
  playerName: (id: string) => string;
  onChange: (block: TrainingBlock) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  /** Pick a library drill for a harjoite of a part (an existing one, or a new one when itemId is null). */
  onPickPartDrill?: (blockId: string, itemId: string | null) => void;
  /** Design a new harjoite for a part (the drill editor, #16). */
  onNewPartDrill?: (blockId: string) => void;
  /** Open a harjoite in the drill editor (#16). */
  onEdit?: (target: HarjoiteTarget) => void;
  /** Open the groups editor (groups parts). */
  onEditGroups?: () => void;
}

/** The title a unit shows in headings and button labels. */
export function blockName(t: T, block: TrainingBlock): string {
  if (block.type === 'groups') return t('training.groups.title', 'In groups');
  return block.title?.trim() || (block.phase === 'warmup' ? t('training.session.warmup', 'Warm-up') : t('training.session.untitledBlock', 'Untitled drill'));
}

/** The title a harjoite inside a part shows. */
export function partDrillName(t: T, item: PartDrill, index: number, model: GroupModel): string {
  return (
    item.title?.trim() ||
    (model === 'same'
      ? t('training.session.untitledBlock', 'Untitled drill')
      : t('training.session.stationTitle', 'Station {{label}}', { label: stationLabel(index) }))
  );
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
          {block.type === 'groups'
            ? t('training.groups.titleMinutes', 'In groups · {{n}} min', { n: groupsBlockMinutes(block) })
            : block.phase === 'warmup'
              ? t('training.session.warmup', 'Warm-up')
              : t('training.session.drillBlock', 'Drill')}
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
      {block.type === 'groups' ? <GroupsBody {...props} block={block} /> : <ActivityBody {...props} block={block} />}
    </li>
  );
}

/** Level variants of one harjoite (#13): one text per level, used by level groups only. */
export function LevelVariantsEditor({
  levels,
  variants,
  onChange,
  name,
}: {
  levels: TrainingLevel[];
  variants: LevelVariant[] | undefined;
  onChange: (variants: LevelVariant[]) => void;
  name: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => (variants?.length ?? 0) > 0);
  if (levels.length === 0) return null;
  const textOf = (levelId: string) => variants?.find((v) => v.levelId === levelId)?.text ?? '';
  const order = (id: string) => levels.findIndex((l) => l.id === id);
  const set = (levelId: string, text: string) =>
    onChange(
      [...(variants ?? []).filter((v) => v.levelId !== levelId), ...(text ? [{ levelId, text: text.slice(0, TRAINING_LIMITS.TEXT_MAX) }] : [])].sort(
        (a, b) => order(a.levelId) - order(b.levelId),
      ),
    );
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="min-h-[36px] self-start text-[14px] font-semibold text-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="level-variants-toggle"
      >
        {t('training.levels.variants', 'Level variants')}
        {(variants?.length ?? 0) > 0 ? ` (${variants?.length})` : ''}
      </button>
      {open &&
        levels.map((level) => (
          <label key={level.id} className="flex flex-col gap-1">
            <span className="text-[13px] font-semibold text-ink-2">{level.name}</span>
            <textarea
              rows={2}
              value={textOf(level.id)}
              maxLength={TRAINING_LIMITS.TEXT_MAX}
              onChange={(e) => set(level.id, e.target.value)}
              placeholder={t('training.levels.variantPlaceholder', 'e.g. 6v6, smaller area')}
              aria-label={t('training.levels.variantLabel', '{{level}}: {{name}}', { level: level.name, name })}
              className={`${FIELD} py-2`}
              data-testid="level-variant"
            />
          </label>
        ))}
    </div>
  );
}

function ActivityBody({ block, gameType, levels, onChange, onEdit }: BlockCardProps & { block: ActivityBlock }) {
  const { t } = useTranslation();
  const isFree = !block.drillId;
  const name = blockName(t, block);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        {(block.drillId || block.diagram) && <Thumb diagram={block.diagram} gameType={gameType} />}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {isFree ? (
            <input
              type="text"
              value={block.title ?? ''}
              maxLength={TRAINING_LIMITS.NAME_MAX}
              onChange={(e) => onChange({ ...block, title: e.target.value })}
              placeholder={block.phase === 'warmup' ? t('training.session.warmup', 'Warm-up') : t('training.session.freeTitlePlaceholder', 'e.g. Games')}
              aria-label={t('training.session.freeTitle', 'Drill name')}
              className={`${FIELD} h-12`}
              data-testid="block-title"
            />
          ) : (
            <p className="line-clamp-2 font-display text-[19px] font-extrabold leading-[1.1] text-ink" data-testid="block-name">
              {name}
            </p>
          )}
          {block.description && (
            <p className="line-clamp-3 whitespace-pre-line text-[14px] leading-snug text-ink-3" data-testid="block-description">
              {block.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Stepper
              value={block.minutes}
              onChange={(n) => onChange({ ...block, minutes: n })}
              label={t('training.session.blockMinutes', 'Minutes')}
              testId="block-minutes"
            />
            {onEdit && (
              <button type="button" className={SMALL_BTN} onClick={() => onEdit({ kind: 'block', blockId: block.id })} data-testid="block-edit">
                <HiOutlinePencilSquare className="h-4 w-4" aria-hidden="true" />
                {t('training.session.editDrill', 'Edit')}
              </button>
            )}
          </div>
        </div>
      </div>
      <LevelVariantsEditor levels={levels} variants={block.levelVariants} name={name} onChange={(levelVariants) => onChange({ ...block, levelVariants })} />
    </div>
  );
}

function GroupsBody({
  block,
  gameType,
  personnel,
  levels,
  groups,
  sizingPlayers,
  playerName,
  onChange,
  onPickPartDrill,
  onNewPartDrill,
  onEdit,
  onEditGroups,
}: BlockCardProps & { block: GroupsBlock }) {
  const { t } = useTranslation();
  const isA = block.model === 'same';
  const schedule = isA ? [] : rotationSchedule(block);
  const starts = isA ? partDrillStarts(block) : [];
  const shownGroups = groups ?? [];
  const sizing = groupSizeText(t, sizingPlayers, block.groups.length);
  const coachNames = (ids: string[]) => ids.map((id) => personnel.find((p) => p.id === id)?.name).filter(Boolean).join(', ');
  const levelName = (id?: string) => (id ? levels.find((l) => l.id === id)?.name : undefined);
  const cap = isA ? TRAINING_LIMITS.PART_DRILLS_MAX : TRAINING_LIMITS.STATIONS_MAX;
  const update = (item: PartDrill) => onChange(updatePartDrill(block, item));
  // Ryhmissä hidden (#20): an existing part shows its harjoitteet (editable) and its groups; nothing more.
  const full = TRAINING_GROUPS_ENABLED;

  return (
    <div className="flex flex-col gap-4">
      {!full && (
        <p className="text-[13px] leading-snug text-ink-3" data-testid="groups-part-legacy">
          {t('training.groups.legacyNote', 'A part in groups from an earlier plan. You can edit its drills or remove it.')}
        </p>
      )}
      {/* The model: A / B / C */}
      {full && (
      <div className="flex flex-col gap-1.5">
        <span id={`${block.id}-model`} className={LABEL}>
          {t('training.groups.modelLabel', 'How the groups work')}
        </span>
        <div role="radiogroup" aria-labelledby={`${block.id}-model`} className="flex flex-col gap-1.5">
          {GROUP_MODELS.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={block.model === m}
              // B / C have one piste per group, at most STATIONS_MAX: never cut harjoitteet or groups by switching.
              disabled={m !== 'same' && m !== block.model && Math.max(block.drills.length, block.groups.length) > TRAINING_LIMITS.STATIONS_MAX}
              onClick={() => onChange(setGroupModel(block, m))}
              className={`disabled:opacity-35 min-h-[44px] rounded-[12px] px-3 py-2 text-left text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                block.model === m ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
              }`}
              data-testid={`group-model-${m}`}
            >
              {modelName(t, m)}
            </button>
          ))}
        </div>
        <p className="text-[13px] leading-snug text-ink-3" data-testid="group-model-help">
          {isA
            ? t('training.groups.help.same', 'Every coach runs these drills with their own group. Nobody moves.')
            : block.model === 'rotate'
              ? t('training.groups.help.rotate', 'Each drill is a station with its coach. The groups move on every rotation.')
              : t('training.groups.help.coachMoves', 'Each coach goes round the stations with their own group.')}
        </p>
      </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        {isA ? (
          full && (
          <div className="flex flex-col gap-1.5">
            <span className={LABEL}>{t('training.groups.groupCount', 'Groups')}</span>
            <Stepper
              value={block.groups.length}
              onChange={(n) => onChange(setGroupCount(block, n))}
              label={t('training.groups.groupCount', 'Groups')}
              step={1}
              min={TRAINING_LIMITS.GROUPS_MIN}
              max={TRAINING_LIMITS.GROUPS_MAX}
              testId="group-count"
            />
          </div>
          )
        ) : (
          <>
            {full && (
            <div className="flex flex-col gap-1.5">
              <span className={LABEL}>{t('training.session.stationCount', 'Stations')}</span>
              <Stepper
                value={block.drills.length}
                onChange={(n) => onChange(setPisteCount(block, n))}
                label={t('training.session.stationCount', 'Stations')}
                step={1}
                min={TRAINING_LIMITS.STATIONS_MIN}
                max={TRAINING_LIMITS.STATIONS_MAX}
                testId="station-count"
              />
            </div>
            )}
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
          </>
        )}
      </div>

      {/* The harjoitteet (A: in turn; B / C: the pistes) */}
      <ol className="flex flex-col gap-2" aria-label={isA ? t('training.session.blocks', 'Drills') : t('training.session.stations', 'Stations')}>
        {block.drills.map((item, i) => {
          const name = partDrillName(t, item, i, block.model);
          return (
            <li key={item.id} className="flex flex-col gap-2 rounded-[14px] bg-surface-2/60 p-2.5" data-testid="station">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 min-w-9 flex-shrink-0 items-center justify-center rounded-full bg-action/15 px-2 font-display text-[16px] font-extrabold text-action" aria-hidden="true">
                  {isA ? `${starts[i]}′` : stationLabel(i)}
                </span>
                {item.drillId || item.diagram ? <Thumb diagram={item.diagram} gameType={gameType} size="w-[64px]" /> : null}
                {item.drillId ? (
                  <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink" data-testid="station-drill">
                    {item.title}
                  </span>
                ) : (
                  <input
                    type="text"
                    value={item.title ?? ''}
                    maxLength={TRAINING_LIMITS.NAME_MAX}
                    onChange={(e) => update({ ...item, title: e.target.value })}
                    placeholder={t('training.session.stationTitlePlaceholder', 'What is done here')}
                    aria-label={isA ? t('training.groups.partDrillTitle', 'Drill {{n}}', { n: i + 1 }) : t('training.session.stationTitle', 'Station {{label}}', { label: stationLabel(i) })}
                    className={`${FIELD} h-11 min-w-0 flex-1`}
                    data-testid="station-title"
                  />
                )}
                {item.drillId && (
                  <button
                    type="button"
                    className={ICON_BTN}
                    onClick={() => update(setPartDrillCopy(item, null))}
                    aria-label={t('training.session.clearStationDrill', 'Remove the drill from {{label}}', { label: name })}
                  >
                    <HiXMark className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-[46px]">
                {isA && (
                  <Stepper
                    value={item.minutes}
                    onChange={(n) => update({ ...item, minutes: n })}
                    label={t('training.session.blockMinutes', 'Minutes')}
                    testId="part-drill-minutes"
                  />
                )}
                {!item.drillId && onPickPartDrill && (
                  <button type="button" className={SMALL_BTN} onClick={() => onPickPartDrill(block.id, item.id)} data-testid="station-pick-drill">
                    <HiOutlineBookOpen className="h-4 w-4" aria-hidden="true" />
                    {t('training.session.pickDrill', 'From library')}
                  </button>
                )}
                {onEdit && (
                  <button type="button" className={SMALL_BTN} onClick={() => onEdit({ kind: 'part', blockId: block.id, itemId: item.id })} data-testid="station-edit">
                    <HiOutlinePencilSquare className="h-4 w-4" aria-hidden="true" />
                    {t('training.session.editDrill', 'Edit')}
                  </button>
                )}
                {isA && (
                  <>
                    <button
                      type="button"
                      className={ICON_BTN}
                      disabled={i === 0}
                      onClick={() => onChange({ ...block, drills: moveBlock(block.drills, i, -1) })}
                      aria-label={t('training.session.moveUp', 'Move up: {{name}}', { name })}
                      data-testid="part-drill-up"
                    >
                      <HiArrowUp className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={ICON_BTN}
                      disabled={i === block.drills.length - 1}
                      onClick={() => onChange({ ...block, drills: moveBlock(block.drills, i, 1) })}
                      aria-label={t('training.session.moveDown', 'Move down: {{name}}', { name })}
                      data-testid="part-drill-down"
                    >
                      <HiArrowDown className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </>
                )}
                {(isA ? block.drills.length > 1 : block.drills.length > TRAINING_LIMITS.STATIONS_MIN) && (
                  <button
                    type="button"
                    className={ICON_BTN}
                    onClick={() => onChange(removePartDrill(block, item.id))}
                    aria-label={t('training.session.removeBlock', 'Remove: {{name}}', { name })}
                    data-testid="part-drill-remove"
                  >
                    <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </div>
              {/* B: the coach stays at the piste (#10). */}
              {full && block.model === 'rotate' && personnel.length > 0 && (
                <div
                  role="group"
                  aria-label={t('training.session.stationCoaches', 'Coaches at station {{label}}', { label: stationLabel(i) })}
                  className="flex flex-wrap gap-2 pl-[46px]"
                  data-testid="station-coaches"
                >
                  {personnel.map((p) => {
                    const on = item.coachIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => update({ ...item, coachIds: on ? item.coachIds.filter((id) => id !== p.id) : [...item.coachIds, p.id] })}
                        className={CHIP(on)}
                        data-testid="station-coach"
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="pl-[46px]">
                <LevelVariantsEditor levels={levels} variants={item.levelVariants} name={name} onChange={(levelVariants) => update({ ...item, levelVariants })} />
              </div>
            </li>
          );
        })}
      </ol>
      {full && block.drills.length < cap && (
        <div className="flex flex-wrap gap-2">
          {onPickPartDrill ? (
            <button type="button" className={SMALL_BTN} onClick={() => onPickPartDrill(block.id, null)} data-testid="part-add-library">
              <HiPlus className="h-4 w-4" aria-hidden="true" />
              {isA ? t('training.groups.addDrill', 'Add a drill') : t('training.groups.addStation', 'Add a station')}
            </button>
          ) : (
            <button type="button" className={SMALL_BTN} onClick={() => onChange(addPartDrill(block, null))} data-testid="part-add-empty">
              <HiPlus className="h-4 w-4" aria-hidden="true" />
              {isA ? t('training.groups.addDrill', 'Add a drill') : t('training.groups.addStation', 'Add a station')}
            </button>
          )}
          {onNewPartDrill && (
            <button type="button" className={SMALL_BTN} onClick={() => onNewPartDrill(block.id)} data-testid="part-add-new">
              <HiOutlinePencilSquare className="h-4 w-4" aria-hidden="true" />
              {t('training.session.newDrill', 'New drill')}
            </button>
          )}
        </div>
      )}

      {/* Groups: names, coaches (A / C), levels, players */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className={`${LABEL} flex-1`}>{t('training.session.groups', 'Groups')}</span>
          {full && onEditGroups && (
            <button type="button" onClick={onEditGroups} className={SMALL_BTN} data-testid="edit-groups">
              <HiOutlineUserGroup className="h-5 w-5" aria-hidden="true" />
              {t('training.session.editGroups', 'Make groups')}
            </button>
          )}
        </div>
        {full && sizing && (
          <p className="text-[14px] font-semibold text-ink-2" data-testid="group-sizing">
            {sizing}
          </p>
        )}
        <ul className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2" data-testid="group-summary">
          {block.groups.map((g, i) => {
            const players = shownGroups[i] ?? [];
            const coaches = full && block.model !== 'rotate' ? coachNames(g.coachIds) : '';
            const level = full ? levelName(g.levelId) : undefined;
            return (
              <li key={g.id} className="rounded-[12px] bg-surface-2/60 px-3 py-2" data-testid="group-summary-item">
                <span className="block text-[14px] font-semibold text-ink">
                  {groupLabel(t, g, i)}
                  {players.length > 0 ? ` · ${players.length}` : ''}
                  {level ? ` · ${level}` : ''}
                </span>
                {coaches && <span className="block text-[13px] font-semibold text-action">{coaches}</span>}
                {players.length > 0 && <span className="line-clamp-2 block text-[13px] leading-snug text-ink-3">{players.map(playerName).join(', ')}</span>}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Rotation (B / C): group by group, which piste in which turn. */}
      {full && !isA && (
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
                {block.groups.map((g, gi) => (
                  <tr key={g.id}>
                    <th scope="row" className="max-w-[96px] truncate whitespace-nowrap pr-1 text-left text-[13px] font-semibold text-ink-2">
                      {groupLabel(t, g, gi)}
                    </th>
                    {schedule.map((r) => (
                      <td key={r.round} className="h-9 min-w-9 rounded-[8px] bg-surface-2 font-display text-[16px] font-extrabold text-ink">
                        {stationLabel(r.stationOfGroup[gi])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
