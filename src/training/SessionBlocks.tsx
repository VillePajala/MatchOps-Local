'use client';

import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HyphenatedText } from '@/components/HyphenatedText';
import {
  HiArrowDown,
  HiArrowUp,
  HiMinus,
  HiOutlineBookOpen,
  HiOutlineMagnifyingGlass,
  HiOutlinePencilSquare,
  HiOutlineTrash,
  HiOutlineUserGroup,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { MdDragIndicator } from 'react-icons/md';
import type { Personnel } from '@/types/personnel';
import {
  chipSelectedStyle,
  chipStyle,
  iconButtonDangerStyle,
  iconButtonEditStyle,
  inlineFieldStyle,
  labelStyle,
  linkStyle,
  secondaryButtonStyle,
  textareaStyle,
} from '@/styles/modalStyles';
import type { ThumbKind } from './DrillDiagramBoard';
import DrillPicture from './DrillPicture';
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
import type { DragHandleProps } from './useDragReorder';
import NumericInput from '@/components/NumericInput';

/**
 * The harjoitteet of the session editor (plan section 13 #7): a single
 * harjoite (from the library, made for this practice, or the warm-up) and a
 * "Ryhmissä" part - consecutive harjoitteet done in groups with one of three
 * models (A same harjoitteet per group, B pistes with a coach each and the
 * groups rotating, C the coach moving with their group). r5 (owner
 * 2026-12-11): a single harjoite or a break is one compact timeline row
 * (clock time, name, minutes, the ⋮⋮ drag handle); a tap opens the harjoite
 * in the drill editor (#16); level variants (#13) are typed here. Pure
 * presentation: SessionEditor owns the session.
 */

type T = ReturnType<typeof useTranslation>['t'];

// The app's own form primitives (src/styles/modalStyles.tsx, design review 2026-12-06 X1).
const SMALL_BTN = `${secondaryButtonStyle} min-h-11! px-4! text-sm! flex-shrink-0`;
const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11!`;
/** The stepper's well: the house text field's inset look, holding - value +. */
const STEPPER_WELL =
  'inline-flex h-12 flex-shrink-0 items-center gap-0.5 rounded-[14px] bg-carbon px-0.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),inset_0_2px_4px_rgb(2_6_23/0.5)]';
/** The compact well of the timeline rows (r5). */
const STEPPER_WELL_COMPACT =
  'inline-flex h-11 flex-shrink-0 items-center rounded-full bg-carbon shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),inset_0_2px_4px_rgb(2_6_23/0.5)]';
/** A row of a grouped list that holds more than one line (hairline above, not above the first). */
export const LIST_ITEM_ROW =
  'relative flex flex-col gap-2.5 py-3 pl-4 pr-2 font-ui before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden';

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
  compact = false,
  warn = false,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  step?: number;
  min?: number;
  max?: number;
  testId?: string;
  /** r5 timeline rows: a narrower well (44 px tall targets, 34 px wide) so the name keeps its room. */
  compact?: boolean;
  /** r35 rule 10: a stored value under the floor (0 min) shows in amber. */
  warn?: boolean;
}) {
  const { t } = useTranslation();
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
  const button = compact ? `${iconButtonEditStyle} min-w-[34px]! w-[34px]` : iconButtonEditStyle;
  return (
    <div role="group" aria-label={label} className={compact ? STEPPER_WELL_COMPACT : STEPPER_WELL}>
      <button
        type="button"
        onClick={() => onChange(clamp(value - step))}
        disabled={value <= min}
        aria-label={t('training.session.less', 'Less: {{what}}', { what: label })}
        className={button}
        data-testid={testId ? `${testId}-less` : undefined}
      >
        <HiMinus className="h-5 w-5" aria-hidden="true" />
      </button>
      <NumericInput
        min={min}
        max={max}
        value={value}
        onValueChange={(next) => {
          if (next !== undefined) onChange(clamp(next));
        }}
        aria-label={label}
        className={`${compact ? 'h-9 w-8 font-display text-[18px] font-bold' : 'h-10 w-11 text-[17px] font-semibold'} bg-transparent text-center tabular-nums ${warn ? 'text-action' : 'text-ink'} focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`}
        data-testid={testId}
      />
      <button
        type="button"
        onClick={() => onChange(clamp(value + step))}
        disabled={value >= max}
        aria-label={t('training.session.more', 'More: {{what}}', { what: label })}
        className={button}
        data-testid={testId ? `${testId}-more` : undefined}
      >
        <HiPlus className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

function Thumb({ diagram, size = 'w-[84px]', kind }: { diagram: DrillDiagram | null | undefined; size?: string; kind?: ThumbKind }) {
  return (
    // A picture only: its text labels are not read out with the row (U18).
    <DrillPicture diagram={diagram} shape="square" fallbackWidth={84} kind={kind} className={size} />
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
  personnel: Personnel[];
  levels: TrainingLevel[];
  /** Groups parts: the groups as shown (stored groups, following attendance). */
  groups?: string[][];
  /** How many players the groups are sized for (the expected count, else the roster). */
  sizingPlayers: number;
  /** The library drill's own type ("Small-sided game"), shown as the row's kind (U12); none for a practice-only harjoite. */
  kindLabel?: string;
  playerName: (id: string) => string;
  onChange: (block: TrainingBlock) => void;
  onMove: (direction: -1 | 1) => void;
  /** The drag handle's handlers (P: reorder by ⋮⋮); without them no handle shows. */
  dragHandle?: DragHandleProps;
  /** The one-time "Raahaa tästä järjestystä" hint by this row's handle (owner round 2); a tap puts it away. */
  dragHint?: () => void;
  onRemove: () => void;
  /** Pick a library drill for a harjoite of a part (an existing one, or a new one when itemId is null). */
  onPickPartDrill?: (blockId: string, itemId: string | null) => void;
  /** Design a new harjoite for a part (the drill editor, #16). */
  onNewPartDrill?: (blockId: string) => void;
  /** Open a harjoite in the drill editor (#16). */
  onEdit?: (target: HarjoiteTarget) => void;
  /** Open the groups editor (groups parts). */
  onEditGroups?: () => void;
  /** The AI funnel (AiRowFunnel.tsx): the row has no drill - its edit button reads "Edit by hand". */
  noDrill?: boolean;
  /** The AI funnel's mark and buttons for this row, shown under the row's buttons. */
  funnel?: React.ReactNode;
  /** The row's start on the clock ("17:30"), when the practice has a start time. */
  startClock?: string;
  /** A tap on a harjoite row: open it in the drill editor (#16). Breaks have none. */
  onOpen?: () => void;
  /** "Kirjastosta" on a row with no drill: pick a library drill into this row. */
  onPickDrill?: () => void;
  /**
   * The row's own bin, beside its minutes (r25: a break - it has no editor to remove it from; a
   * harjoite is removed from its editor's "Poista treenistä"). Undo is in the practice's toast.
   */
  removing?: boolean;
  /** The row's number in its rasti section ("Rasti 2"), when it is a rasti (owner 2026-12-18). */
  rastiNumber?: number;
  /**
   * The selection mode (T28 "D": one mode for Poista and Rasteiksi, started by a long press or
   * "Valitse"): the row's tick circle and a tap that toggles it, or 'none' for a row that cannot be
   * picked (a groups part). The minutes, the handle and the bin keep their room but are hidden, so
   * the rows do not jump.
   */
  select?: { picked: boolean; onToggle: () => void } | 'none';
}

/**
 * T31: how the selection mode comes and goes. Only opacity and transform change (never the layout),
 * so the rows move sideways only; with reduced motion the change is immediate.
 */
export const SELECT_FADE = 'transition-opacity duration-200 motion-reduce:transition-none';
const SELECT_SLIDE = 'transition-transform duration-200 ease-out motion-reduce:transition-none';

/** The tick circle of the selection mode (T28 "D": 22 px; the whole row is the target). */
function PickCircle({ picked }: { picked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid h-[22px] w-[22px] flex-shrink-0 place-items-center self-center rounded-full border-2 ${
        picked ? 'border-action bg-action text-on-action' : 'border-ink-3'
      }`}
      data-testid="rasti-pick-circle"
      data-picked={picked ? 'true' : undefined}
    >
      {picked && (
        <svg viewBox="0 0 12 12" className="h-3 w-3">
          <path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

/** The title a unit shows in headings and button labels. */
export function blockName(t: T, block: TrainingBlock): string {
  if (block.type === 'groups') return t('training.groups.title', 'In groups');
  return (
    block.title?.trim() ||
    (block.phase === 'warmup'
      ? t('training.session.warmup', 'Warm-up')
      : block.phase === 'break'
        ? t('training.session.break', 'Drinks break')
        : t('training.session.untitledBlock', 'Untitled drill'))
  );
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
  // r5 (owner 2026-12-11): a single harjoite or a break is one compact timeline row; a
  // "Ryhmissä" part (hidden for now, #20) keeps its full card.
  if (props.block.type === 'activity') return <ActivityRow {...props} block={props.block} />;
  return <GroupsCard {...props} block={props.block} />;
}

/** The ⋮⋮ handle (P: reorder by dragging; the arrow keys on it move one place) and the screen reader moves. */
function ReorderControls({
  block,
  index,
  count,
  onMove,
  dragHandle,
  dragHint,
  size = 'h-12 w-12',
  hitArea = false,
}: BlockCardProps & { size?: string; hitArea?: boolean }) {
  const { t } = useTranslation();
  const name = blockName(t, block);
  return (
    <>
      {dragHandle && (
        <button
          type="button"
          {...dragHandle}
          data-reorder-index={index}
          aria-label={t('training.session.dragHandle', 'Reorder: {{name}}', { name })}
          aria-describedby="session-drag-hint"
          className={`${hitArea ? "relative before:absolute before:-inset-y-3 before:-left-2.5 before:-right-1.5 before:content-['']" : ''} flex ${size} flex-shrink-0 cursor-grab select-none items-center justify-center rounded-[12px] text-ink-3 transition-colors hover:text-ink active:cursor-grabbing active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
            dragHint ? 'text-action shadow-[inset_0_0_0_2px_var(--color-action)]' : ''
          }`}
          data-testid="block-drag"
        >
          <MdDragIndicator className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
      {/* "Siirrä ylös / alas" for screen readers (the handle's drag is not for them); out of the Tab order. */}
      <button type="button" className="sr-only" tabIndex={-1} disabled={index === 0} onClick={() => onMove(-1)} data-testid="block-up">
        {t('training.session.moveUp', 'Move up: {{name}}', { name })}
      </button>
      <button type="button" className="sr-only" tabIndex={-1} disabled={index === count - 1} onClick={() => onMove(1)} data-testid="block-down">
        {t('training.session.moveDown', 'Move down: {{name}}', { name })}
      </button>
    </>
  );
}

/** The one-time "Raahaa tästä järjestystä" hint under the first row's handle (owner round 2); a tap puts it away. */
function DragHintBubble({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="-mt-1 flex justify-end pr-1">
      <button
        type="button"
        onClick={onDismiss}
        className="relative rounded-[12px] bg-action px-3 py-2 text-[14px] font-semibold leading-snug text-on-action shadow-[0_6px_16px_-6px_rgb(2_6_23/0.8)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        data-testid="block-drag-hint"
      >
        {/* The pointer up to the handle. */}
        <span aria-hidden="true" className="absolute -top-1.5 right-4 h-3 w-3 rotate-45 bg-action" />
        <span className="relative">{t('training.session.dragHintOnce', 'Drag from here to reorder')}</span>
      </button>
    </div>
  );
}

/** The remove button, shown in place of the minutes while the list is in "Poista harjoitteita" (r5). */
function RemoveButton({ block, onRemove }: { block: TrainingBlock; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={`${iconButtonDangerStyle} text-red-300!`}
      onClick={onRemove}
      aria-label={t('training.session.removeBlock', 'Remove: {{name}}', { name: blockName(t, block) })}
      data-testid="block-remove"
    >
      <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

/** A drop: the mark of a break (r5: blue = break). */
export function DropIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2c-2 2.6-6 7.6-6 11.1a6 6 0 0 0 12 0c0-3.5-4-8.5-6-11.1Z" />
    </svg>
  );
}

/**
 * One harjoite or break of the practice as a timeline row (r5, owner 2026-12-11; T28 "D" layout,
 * owner 2026-12-19): a big picture filling the left side, "17:30 · Lämmittely" (wraps, never cut),
 * the name with two lines always reserved (four at most), the minutes stepper under the name at
 * every text size, and the ⠿ handle. A tap on the row opens the drill; a long press starts the
 * selection (SessionEditor). A break is blue (a drop, a blue left accent). A row with no drill
 * ("Ei harjoitetta") has a dashed amber border and offers "Luo harjoite (AI)" (with the AI) and
 * "Kirjastosta".
 *
 * The tap target is one button laid over the row (`data-press-area`): the picture and the text are
 * drawn above it without taking touches, and only the stepper, the bin and the handle take their own.
 * So the whole picture-and-name area opens (or toggles) the row and the controls never do.
 */
function ActivityRow(props: BlockCardProps & { block: ActivityBlock }) {
  const { t } = useTranslation();
  const { block, levels, onChange, onOpen, onPickDrill, noDrill, funnel, removing, onRemove, startClock, dragHint, select } = props;
  const uid = useId();
  const captionId = `${uid}-caption`;
  const nameId = `${uid}-name`;
  const editId = `${uid}-edit`;
  // T31 (owner 2026-12-19): entering the selection moves the rows ONLY sideways. The minutes, the bin
  // and the handle keep their room (they fade out of sight, touch and assistive tech), and the content
  // slides right by the tick circle's room (22 px + the 12 px gap) with a transform, into the handle's
  // room (32 px + 4 px). The layout never changes, so no row changes height and the name never rewraps.
  const controlsHidden = !!select;
  const hidden = controlsHidden ? `${SELECT_FADE} opacity-0` : SELECT_FADE;
  const name = blockName(t, block);
  const isBreak = block.phase === 'break';
  const kind = block.phase === 'warmup' ? t('training.session.warmup', 'Warm-up') : props.kindLabel;
  // A row with no drill: "18:50 · 5 min jäljellä" over "Ei harjoitetta" (or the name read from a photo).
  const caption = [props.rastiNumber ? t('training.rasti.rastiN', 'Station {{n}}', { n: props.rastiNumber }) : startClock, noDrill ? t('training.session.noDrillMinutes', '{{n}} min to fill', { n: block.minutes }) : isBreak ? undefined : kind]
    .filter(Boolean)
    // The dot stays with the word after it (a no-break space): at large text the line wraps as
    // "17:30" / "· Lämmittely", never "17:30 ·" / "Lämmittely" (verifier S3).
    .join(' ·\u00a0');
  const shownName = noDrill && !block.title?.trim() ? t('training.aiFunnel.noDrill', 'No drill') : name;
  const libraryButton = noDrill && onPickDrill && (
    <button type="button" className={`${secondaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`} onClick={onPickDrill} data-testid="block-pick-drill">
      <HiOutlineMagnifyingGlass className="h-4 w-4" aria-hidden="true" />
      {t('training.session.fromLibrary', 'From the library')}
    </button>
  );
  // r35 rule 8: a rasti has no stepper of its own (the set header sets them all).
  const hasStepper = !props.rastiNumber;
  const labelledBy = [caption ? captionId : null, nameId].filter(Boolean).join(' ');
  const overlayClass =
    'absolute inset-0 rounded-[12px] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
  const pickable = select && select !== 'none' ? select : null;
  const overlay = pickable ? (
    <button
      type="button"
      onClick={pickable.onToggle}
      aria-pressed={pickable.picked}
      aria-labelledby={labelledBy}
      className={overlayClass}
      data-testid="rasti-pick"
      data-press-area=""
    />
  ) : select === 'none' ? null : onOpen ? (
    <button type="button" onClick={onOpen} aria-labelledby={`${labelledBy} ${editId}`} className={overlayClass} data-testid="block-edit" data-press-area="">
      <span id={editId} className="sr-only">
        {noDrill ? t('training.aiFunnel.editByHand', 'Edit by hand') : t('training.session.editDrill', 'Edit')}
      </span>
    </button>
  ) : (
    // A break opens nothing on a tap; a long press on it still starts the selection.
    <span aria-hidden="true" className="absolute inset-0" data-press-area="" />
  );
  return (
    <li
      className={`@container relative flex flex-col gap-2 font-ui [--pic:max(84px,min(30cqw,6.5rem))] ${
        noDrill
          ? 'mx-3 my-3 rounded-[16px] border border-dashed border-action/60 py-2.5 pl-3.5 pr-1.5'
          : `py-2.5 pl-3 pr-1.5 before:absolute before:top-0 before:left-3 before:right-0 before:h-px before:bg-hairline first:before:hidden ${isBreak ? 'bg-sky-400/[0.07]' : props.rastiNumber ? 'bg-action/[0.06]' : ''}`
      } ${controlsHidden ? 'overflow-x-clip' : ''}`}
      data-testid="session-block"
      data-block-type={block.type}
      data-block-id={block.id}
      data-phase={block.phase}
      data-no-drill={noDrill ? '' : undefined}
      data-reorder-item=""
    >
      {isBreak && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-sky-400" />}
      {!!props.rastiNumber && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[4px] bg-action" />}
      {/* No text selection or Android press menu on a row: a long press selects the row instead. */}
      <div className="relative flex select-none items-stretch gap-1 [-webkit-touch-callout:none]">
        {overlay}
        <div
          className={`pointer-events-none relative flex min-h-14 min-w-0 flex-1 items-start gap-3 ${SELECT_SLIDE} ${controlsHidden ? 'translate-x-[34px]' : ''}`}
          data-testid="block-content"
        >
          {/* The circle rides in with the content from beyond the row's left edge (clipped there). */}
          {pickable && (
            <span className="absolute -left-[34px] top-0 flex h-full items-center">
              <PickCircle picked={pickable.picked} />
            </span>
          )}
          {isBreak ? (
            <span className="flex w-[var(--pic)] flex-shrink-0 items-center justify-center self-stretch text-sky-300">
              <DropIcon className="h-7 w-7" />
            </span>
          ) : noDrill ? null : (
            // No picture: the navy no-picture tile with the part's glyph (the name is beside it).
            <Thumb diagram={block.diagram} size="w-[var(--pic)]" kind={block.phase} />
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch">
            {caption && (
              <span id={captionId} className={`break-words text-[13px] font-semibold tabular-nums ${isBreak ? 'text-sky-300' : 'text-ink-3'}`} data-testid="block-kind">
                {caption}
              </span>
            )}
            {/* Two lines always reserved, four at most (large text, narrow screen, the selection). A long word breaks with a hyphen
                at a syllable (HyphenatedText for Finnish, `hyphens-auto` + <html lang> for English,
                r23); `break-words` only as the last resort. */}
            <span
              id={nameId}
              className={`line-clamp-4 min-h-[2.4em] hyphens-auto break-words text-[17px] font-semibold leading-[1.2] ${
                isBreak ? 'text-sky-300' : noDrill ? 'text-action' : block.title?.trim() || block.drillId ? 'text-ink' : 'text-ink-3'
              }`}
              data-testid="block-name"
            >
              <HyphenatedText text={shownName} />
            </span>
            {(hasStepper || removing) && (
              <span
                className={`pointer-events-auto mt-auto flex items-center justify-between gap-2 pt-1 ${hidden}`}
                aria-hidden={controlsHidden || undefined}
                inert={controlsHidden || undefined}
                data-testid="block-controls"
              >
                {/* Rule 10: the floor is 1 minute; a stored 0 shows in amber until it is changed. */}
                {hasStepper ? (
                  <Stepper
                    value={block.minutes}
                    onChange={(n) => onChange({ ...block, minutes: n })}
                    label={t('training.session.blockMinutesOf', 'Minutes: {{name}}', { name })}
                    testId="block-minutes"
                    min={1}
                    warn={block.minutes < 1}
                    compact
                  />
                ) : (
                  <span />
                )}
                {removing && <RemoveButton block={block} onRemove={onRemove} />}
              </span>
            )}
          </span>
        </div>
        {/* r25: the handle is 32 px wide in the layout but takes presses on a 48 px wide strip, the row's
            full height (the gap before it and the row's edge), so it is easy to hit. In the selection it
            fades but keeps its room: the content slides into it (T31). */}
        <div
          className={`relative flex items-center ${hidden}`}
          aria-hidden={controlsHidden || undefined}
          inert={controlsHidden || undefined}
          data-testid="block-handle"
        >
          <ReorderControls {...props} size="h-12 w-8" hitArea />
        </div>
      </div>
      {dragHint && <DragHintBubble onDismiss={dragHint} />}
      {noDrill && (funnel ?? <div className="flex flex-wrap gap-2">{libraryButton}</div>)}
      {!noDrill && funnel}
      <LevelVariantsEditor levels={levels} variants={block.levelVariants} name={name} onChange={(levelVariants) => onChange({ ...block, levelVariants })} />
    </li>
  );
}

/** A "Ryhmissä" part (hidden for now, #20): its own card in the list, as before r5. */
function GroupsCard(props: BlockCardProps & { block: GroupsBlock }) {
  const { t } = useTranslation();
  const { block, index, onRemove, dragHint, startClock } = props;
  return (
    <li className={LIST_ITEM_ROW} data-testid="session-block" data-block-type={block.type} data-reorder-item="">
      <div className="flex items-center gap-2">
        <span
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[14px] font-bold tabular-nums text-ink-2"
          aria-hidden="true"
          data-testid="block-number"
        >
          {index + 1}
        </span>
        <h4 className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-3" data-testid="block-kind">
          {[startClock, t('training.groups.titleMinutes', 'In groups · {{n}} min', { n: groupsBlockMinutes(block) })].filter(Boolean).join(' · ')}
        </h4>
        {/* r35: the rasti selection mode hides a groups part's controls (it cannot be a rasti). */}
        <span
          className={`flex items-center gap-2 ${props.select ? `${SELECT_FADE} opacity-0` : SELECT_FADE}`}
          aria-hidden={props.select ? true : undefined}
          inert={props.select ? true : undefined}
        >
          <ReorderControls {...props} />
          <RemoveButton block={block} onRemove={onRemove} />
        </span>
      </div>
      {dragHint && <DragHintBubble onDismiss={dragHint} />}
      <GroupsBody {...props} block={block} />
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
        className={`${linkStyle} min-h-11 self-start text-[14px]`}
        data-testid="level-variants-toggle"
      >
        {t('training.levels.variants', 'Level variants')}
        {(variants?.length ?? 0) > 0 ? ` (${variants?.length})` : ''}
      </button>
      {open &&
        levels.map((level) => (
          <label key={level.id} className="flex flex-col">
            <span className={labelStyle}>{level.name}</span>
            <textarea
              rows={2}
              value={textOf(level.id)}
              maxLength={TRAINING_LIMITS.TEXT_MAX}
              onChange={(e) => set(level.id, e.target.value)}
              placeholder={t('training.levels.variantPlaceholder', 'e.g. 6v6, smaller area')}
              aria-label={t('training.levels.variantLabel', '{{level}}: {{name}}', { level: level.name, name })}
              className={textareaStyle}
              data-testid="level-variant"
            />
          </label>
        ))}
    </div>
  );
}

function GroupsBody({
  block,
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
        <span id={`${block.id}-model`} className={labelStyle}>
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
              className={`${block.model === m ? chipSelectedStyle : chipStyle} min-h-11! justify-start rounded-[12px]! py-2 text-left`}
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
            <span className={labelStyle}>{t('training.groups.groupCount', 'Groups')}</span>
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
              <span className={labelStyle}>{t('training.session.stationCount', 'Stations')}</span>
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
              <span className={labelStyle}>{t('training.session.rotation', 'Rotation (min)')}</span>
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
            <li key={item.id} className="relative flex flex-col gap-2 py-2.5 before:absolute before:top-0 before:inset-x-0 before:h-px before:bg-hairline first:before:hidden" data-testid="station">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 min-w-9 flex-shrink-0 items-center justify-center rounded-full bg-white/[0.06] px-2 font-display text-[16px] font-extrabold text-ink-2" aria-hidden="true">
                  {isA ? `${starts[i]}′` : stationLabel(i)}
                </span>
                <Thumb diagram={item.diagram} size="w-[64px]" kind={block.phase} />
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
                    className={`${inlineFieldStyle} min-w-0 flex-1`}
                    data-testid="station-title"
                  />
                )}
                {item.drillId && (
                  <button
                    type="button"
                    className={iconButtonEditStyle}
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
                      className={iconButtonEditStyle}
                      disabled={i === 0}
                      onClick={() => onChange({ ...block, drills: moveBlock(block.drills, i, -1) })}
                      aria-label={t('training.session.moveUp', 'Move up: {{name}}', { name })}
                      data-testid="part-drill-up"
                    >
                      <HiArrowUp className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={iconButtonEditStyle}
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
                    className={iconButtonEditStyle}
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
                        className={chip(on)}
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
          <span className={`${labelStyle} mb-0! flex-1`}>{t('training.session.groups', 'Groups')}</span>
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
              <li key={g.id} className="rounded-[12px] bg-white/[0.04] px-3 py-2" data-testid="group-summary-item">
                <span className="block text-[14px] font-semibold text-ink">
                  {groupLabel(t, g, i)}
                  {players.length > 0 ? ` · ${players.length}` : ''}
                  {level ? ` · ${level}` : ''}
                </span>
                {coaches && <span className="block text-[13px] font-semibold text-ink-2">{coaches}</span>}
                {players.length > 0 && <span className="line-clamp-2 block text-[13px] leading-snug text-ink-3">{players.map(playerName).join(', ')}</span>}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Rotation (B / C): group by group, which piste in which turn. */}
      {full && !isA && (
        <div className="flex flex-col gap-2">
          <span className={labelStyle}>{t('training.session.schedule', 'Rotation')}</span>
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
