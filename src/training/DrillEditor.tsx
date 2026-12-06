'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiMinus, HiPlus, HiOutlineStar, HiStar, HiXMark } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import DrillDiagramEditor from './DrillDiagramEditor';
import { parseCoachingPoints } from './drillLibrary';
import { DRILL_SHELVES, categoriesOfShelf, type DrillShelf } from './drillBrowse';
import {
  DRILL_FOCUS_TAGS,
  POINTS_HEADINGS,
  TRAINING_LIMITS,
  isFixedFocusTag,
  normalizeFocusTags,
  normalizePlayerRange,
  type Drill,
  type DrillCategory,
  type DrillEquipment,
  type PointsHeading,
} from './types';

/**
 * Create or edit one own drill (full screen, over the library): name,
 * category, minutes, the diagram, the instructions (several paragraphs), the
 * goals list under a heading the coach picks (#9: Tavoitteet / Tekninen
 * sisältö / Taktinen sisältö; one per line), equipment and favourite. Save
 * needs a name. Leaving with unsaved changes asks first. Back / Escape = cancel.
 */

interface DrillEditorProps {
  drill: Drill;
  isNew: boolean;
  /** Resolves false when the save failed (the editor stays open). */
  onSave: (drill: Drill) => Promise<boolean>;
  onClose: () => void;
}

const MINUTES_STEP = 5;
const FIELD =
  'w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-4 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none';
const LABEL = 'block text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3';

export const categoryLabel = (t: ReturnType<typeof useTranslation>['t'], c: DrillCategory): string =>
  t(`training.category.${c}`, CATEGORY_FALLBACK[c]);

export const SHELF_FALLBACK: Record<DrillShelf, string> = {
  warmup: 'Warm-up & ball routines',
  technique: 'Technique',
  smallGames: 'Small-sided games & rondos',
  finishing: 'Finishing',
  games: 'Games',
  goalkeeper: 'Goalkeeper',
};

/** A browse category's name (#14). */
export const shelfLabel = (t: ReturnType<typeof useTranslation>['t'], shelf: DrillShelf): string =>
  t(`training.shelf.${shelf}`, SHELF_FALLBACK[shelf]);

/** A focus tag as shown: a fixed id translated, an own tag as typed. */
export const focusTagLabel = (t: ReturnType<typeof useTranslation>['t'], tag: string): string =>
  isFixedFocusTag(tag) ? t(`training.focus.${tag}`, FOCUS_FALLBACK[tag]) : tag;

export const POINTS_HEADING_FALLBACK: Record<PointsHeading, string> = {
  goals: 'Goals',
  technical: 'Technical content',
  tactical: 'Tactical content',
};

/** The heading of a harjoite's points list (#9); absent = "Goals". */
export const pointsHeadingLabel = (t: ReturnType<typeof useTranslation>['t'], heading: PointsHeading | undefined): string =>
  t(`training.pointsHeading.${heading ?? 'goals'}`, POINTS_HEADING_FALLBACK[heading ?? 'goals']);

/**
 * A harjoite's instructions as paragraphs: a blank line starts a new
 * paragraph, a single line break stays a line break (a converted warm-up keeps
 * its "title / content" lines). Used wherever the instructions are shown.
 */
export function TextParagraphs({ text, className = '', testId }: { text?: string; className?: string; testId?: string }) {
  const paragraphs = (text ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return null;
  return (
    <div className={`flex flex-col gap-2 ${className}`} data-testid={testId}>
      {paragraphs.map((p, i) => (
        <p key={i} className="whitespace-pre-line" data-testid="text-paragraph">
          {p}
        </p>
      ))}
    </div>
  );
}

export const FOCUS_FALLBACK: Record<(typeof DRILL_FOCUS_TAGS)[number], string> = {
  warmup: 'Warm-up',
  passing: 'Passing',
  dribbling: 'Dribbling',
  shooting: 'Shooting',
  defending: 'Defending',
  attacking: 'Attacking',
  transitions: 'Transitions',
  goalkeeping: 'Goalkeeping',
  small_sided: 'Small-sided game',
  physical: 'Physical',
};

export const CATEGORY_FALLBACK: Record<DrillCategory, string> = {
  warmup: 'Warm-up',
  technical: 'Technique',
  tactical: 'Tactics',
  physical: 'Physical',
  small_sided_game: 'Small-sided game',
  rondo: 'Rondo',
  set_piece: 'Set piece',
  goalkeeping: 'Goalkeeping',
  cooldown: 'Cool-down',
  other: 'Other',
  finishing: 'Finishing',
  game: 'Game',
};

interface Draft {
  name: string;
  category: DrillCategory;
  durationMinutes: number;
  description: string;
  coachingPointsText: string;
  equipment: DrillEquipment[];
  isFavorite: boolean;
  diagram: Drill['diagram'];
  /** The number inputs' text ('' = open end). */
  playersMin: string;
  playersMax: string;
  focusTags: string[];
  pointsHeading: PointsHeading;
}

const toDraft = (d: Drill): Draft => ({
  name: d.name,
  category: d.category,
  durationMinutes: d.durationMinutes,
  description: d.description,
  coachingPointsText: d.coachingPoints.join('\n'),
  equipment: d.equipment.map((e) => ({ ...e })),
  isFavorite: d.isFavorite,
  diagram: d.diagram,
  playersMin: d.playersMin === undefined ? '' : String(d.playersMin),
  playersMax: d.playersMax === undefined ? '' : String(d.playersMax),
  focusTags: d.focusTags ?? [],
  pointsHeading: d.pointsHeading ?? 'goals',
});

const countOrUndefined = (text: string): number | undefined => {
  const n = Number(text);
  return text.trim() === '' || !Number.isFinite(n) || n < 1 ? undefined : n;
};

export default function DrillEditor({ drill, isNew, onSave, onClose }: DrillEditorProps) {
  const { t } = useTranslation();
  const initial = useMemo(() => toDraft(drill), [drill]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [nameError, setNameError] = useState(false);
  const [ownTag, setOwnTag] = useState('');

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  const requestClose = useCallback(() => {
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return true;
    }
    if (dirty) {
      setConfirmDiscard(true);
      return true;
    }
    onClose();
    return false;
  }, [dirty, confirmDiscard, onClose]);
  // The picture's full screen (#21) owns Escape and back while it is open.
  const [diagramFull, setDiagramFull] = useState(false);
  useEscapeToClose(!confirmDiscard && !diagramFull, () => void requestClose());
  // Back while the discard question is up answers "keep editing"; back with changes asks.
  useModalHardwareBack(true, requestClose);

  const save = async () => {
    const name = draft.name.trim();
    if (!name) {
      setNameError(true);
      document.getElementById('drill-name')?.focus();
      return;
    }
    setSaving(true);
    // Drop the old count / tags first: an emptied field must not keep the old value.
    const { playersMin: _min, playersMax: _max, focusTags: _tags, pointsHeading: _heading, ...rest } = drill;
    const range = normalizePlayerRange(countOrUndefined(draft.playersMin), countOrUndefined(draft.playersMax));
    const focusTags = normalizeFocusTags(draft.focusTags);
    const ok = await onSave({
      ...rest,
      ...range,
      ...(focusTags.length > 0 ? { focusTags } : {}),
      ...(draft.pointsHeading !== 'goals' ? { pointsHeading: draft.pointsHeading } : {}),
      name: name.slice(0, TRAINING_LIMITS.NAME_MAX),
      category: draft.category,
      durationMinutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(0, Math.round(draft.durationMinutes))),
      description: draft.description.trim().slice(0, TRAINING_LIMITS.TEXT_MAX),
      coachingPoints: parseCoachingPoints(draft.coachingPointsText),
      equipment: draft.equipment
        .map((e) => ({ ...e, type: e.type.trim() }))
        .filter((e) => e.type)
        .slice(0, TRAINING_LIMITS.LIST_MAX),
      isFavorite: draft.isFavorite,
      diagram: draft.diagram,
      source: 'own',
    });
    setSaving(false);
    if (ok) onClose();
  };

  const hasTagIn = (list: string[], tag: string) => list.some((x) => x.toLocaleLowerCase('fi') === tag.toLocaleLowerCase('fi'));
  const toggleTag = (tag: string) =>
    set('focusTags', hasTagIn(draft.focusTags, tag) ? draft.focusTags.filter((x) => x !== tag) : [...draft.focusTags, tag]);
  const addOwnTag = () => {
    const tag = ownTag.trim().slice(0, TRAINING_LIMITS.TAG_MAX);
    if (!tag) return;
    if (!hasTagIn(draft.focusTags, tag) && draft.focusTags.length < TRAINING_LIMITS.TAGS_MAX) set('focusTags', [...draft.focusTags, tag]);
    setOwnTag('');
  };
  const ownTags = draft.focusTags.filter((x) => !isFixedFocusTag(x));
  const tagsFull = draft.focusTags.length >= TRAINING_LIMITS.TAGS_MAX;

  const updateEquipment = (i: number, patch: Partial<DrillEquipment>) =>
    set('equipment', draft.equipment.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drill-editor-title"
        data-testid="drill-editor"
        className="s1-canvas fixed inset-0 z-[65] overflow-y-auto font-ui text-ink antialiased"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
        aria-hidden={confirmDiscard ? true : undefined}
      >
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-5 px-4 pb-28 sm:px-7">
          <div className="flex items-center gap-3">
            <h2 id="drill-editor-title" className="min-w-0 flex-1 font-display text-[clamp(28px,7vw,36px)] font-extrabold leading-none">
              {isNew ? t('training.drills.newTitle', 'New drill') : t('training.drills.editTitle', 'Edit drill')}
            </h2>
            <button
              type="button"
              onClick={() => set('isFavorite', !draft.isFavorite)}
              aria-pressed={draft.isFavorite}
              aria-label={t('training.drills.favorite', 'Favourite')}
              data-testid="drill-favorite"
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              {draft.isFavorite ? <HiStar className="h-6 w-6 text-action" aria-hidden="true" /> : <HiOutlineStar className="h-6 w-6 text-ink-2" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => void requestClose()}
              aria-label={t('common.cancel', 'Cancel')}
              data-testid="drill-editor-cancel"
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Name */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="drill-name" className={LABEL}>
              {t('training.drills.name', 'Name')}
            </label>
            <input
              id="drill-name"
              type="text"
              value={draft.name}
              maxLength={TRAINING_LIMITS.NAME_MAX}
              onChange={(e) => {
                set('name', e.target.value);
                if (e.target.value.trim()) setNameError(false);
              }}
              placeholder={t('training.drills.namePlaceholder', 'e.g. Rondo 4v1')}
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? 'drill-name-error' : undefined}
              className={`${FIELD} h-12`}
              data-testid="drill-name"
            />
            {nameError && (
              <p id="drill-name-error" role="alert" className="text-[14px] text-loss">
                {t('training.drills.nameRequired', 'Give the drill a name.')}
              </p>
            )}
          </div>

          {/* Category + minutes */}
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="drill-category" className={LABEL}>
                {t('training.drills.category', 'Type')}
              </label>
              <select
                id="drill-category"
                value={draft.category}
                onChange={(e) => set('category', e.target.value as DrillCategory)}
                className={`${FIELD} h-12`}
                data-testid="drill-category"
              >
                {/* Grouped by the browse categories the picker shows (#14); "Other" last. */}
                {DRILL_SHELVES.map((shelf) => (
                  <optgroup key={shelf} label={shelfLabel(t, shelf)}>
                    {categoriesOfShelf(shelf).map((c) => (
                      <option key={c} value={c}>
                        {categoryLabel(t, c)}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value="other">{categoryLabel(t, 'other')}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <span id="drill-minutes-label" className={LABEL}>
                {t('training.drills.minutes', 'Minutes')}
              </span>
              <div role="group" aria-labelledby="drill-minutes-label" className="flex h-12 items-center gap-1 rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-1">
                <button
                  type="button"
                  onClick={() => set('durationMinutes', Math.max(0, draft.durationMinutes - MINUTES_STEP))}
                  aria-label={t('training.drills.minutesLess', 'Fewer minutes')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                >
                  <HiMinus className="h-5 w-5" aria-hidden="true" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={TRAINING_LIMITS.MINUTES_MAX}
                  value={draft.durationMinutes}
                  onChange={(e) => set('durationMinutes', Math.max(0, Number(e.target.value) || 0))}
                  aria-labelledby="drill-minutes-label"
                  className="h-10 w-12 bg-transparent text-center text-[17px] font-semibold tabular-nums text-ink focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                  data-testid="drill-minutes"
                />
                <button
                  type="button"
                  onClick={() => set('durationMinutes', Math.min(TRAINING_LIMITS.MINUTES_MAX, draft.durationMinutes + MINUTES_STEP))}
                  aria-label={t('training.drills.minutesMore', 'More minutes')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                >
                  <HiPlus className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          {/* Players (min - max) */}
          <div className="flex flex-col gap-1.5">
            <span id="drill-players-label" className={LABEL}>
              {t('training.drills.players', 'Players')}
            </span>
            <div role="group" aria-labelledby="drill-players-label" className="flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={TRAINING_LIMITS.PLAYERS_MAX}
                value={draft.playersMin}
                onChange={(e) => set('playersMin', e.target.value)}
                placeholder={t('training.drills.playersMin', 'min')}
                aria-label={t('training.drills.playersMinLabel', 'Fewest players')}
                className={`${FIELD} h-12 min-w-0 flex-1 text-center tabular-nums`}
                data-testid="drill-players-min"
              />
              <span aria-hidden="true" className="text-ink-3">–</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={TRAINING_LIMITS.PLAYERS_MAX}
                value={draft.playersMax}
                onChange={(e) => set('playersMax', e.target.value)}
                placeholder={t('training.drills.playersMax', 'max')}
                aria-label={t('training.drills.playersMaxLabel', 'Most players')}
                className={`${FIELD} h-12 min-w-0 flex-1 text-center tabular-nums`}
                data-testid="drill-players-max"
              />
            </div>
          </div>

          {/* Focus tags: the fixed list + the coach's own */}
          <div className="flex flex-col gap-2">
            <span id="drill-tags-label" className={LABEL}>
              {t('training.drills.focus', 'Focus')}
            </span>
            <div role="group" aria-labelledby="drill-tags-label" className="flex flex-wrap gap-2" data-testid="drill-tags">
              {DRILL_FOCUS_TAGS.map((tag) => {
                const on = draft.focusTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={on}
                    disabled={!on && tagsFull}
                    onClick={() => toggleTag(tag)}
                    className={`h-11 rounded-full px-4 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35 ${
                      on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                    }`}
                  >
                    {focusTagLabel(t, tag)}
                  </button>
                );
              })}
              {ownTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  aria-label={t('training.drills.tagRemove', 'Remove tag {{tag}}', { tag })}
                  className="s1-primary flex h-11 items-center gap-1.5 rounded-full pl-4 pr-3 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  data-testid="drill-own-tag"
                >
                  {tag}
                  <HiXMark className="h-4 w-4" aria-hidden="true" />
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={ownTag}
                maxLength={TRAINING_LIMITS.TAG_MAX}
                onChange={(e) => setOwnTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addOwnTag();
                  }
                }}
                disabled={tagsFull}
                placeholder={t('training.drills.ownTagPlaceholder', 'Own tag, e.g. 1v1')}
                aria-label={t('training.drills.ownTagLabel', 'Own tag')}
                className={`${FIELD} h-11 min-w-0 flex-1`}
                data-testid="drill-own-tag-input"
              />
              <button
                type="button"
                onClick={addOwnTag}
                disabled={!ownTag.trim() || tagsFull}
                className="s1-ghost flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35"
                data-testid="drill-own-tag-add"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
                {t('training.drills.ownTagAdd', 'Add')}
              </button>
            </div>
          </div>

          {/* Diagram */}
          <section aria-labelledby="drill-diagram-title" className="s1-list flex flex-col gap-3 p-3 sm:p-4">
            <h3 id="drill-diagram-title" className={LABEL}>
              {t('training.drills.diagram', 'Picture')}
            </h3>
            <DrillDiagramEditor value={draft.diagram} gameType={drill.gameType} onChange={(d) => set('diagram', d)} onFullscreenChange={setDiagramFull} />
          </section>

          {/* Instructions: several paragraphs (#9) */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="drill-description" className={LABEL}>
              {t('training.drills.description', 'How it works')}
            </label>
            <textarea
              id="drill-description"
              rows={6}
              value={draft.description}
              maxLength={TRAINING_LIMITS.TEXT_MAX}
              onChange={(e) => set('description', e.target.value)}
              placeholder={t('training.drills.descriptionPlaceholder', 'Organisation, rules, how to score…')}
              aria-describedby="drill-description-hint"
              className={`${FIELD} min-h-[150px] resize-y py-3 leading-relaxed`}
              data-testid="drill-description"
            />
            <p id="drill-description-hint" className="text-[13px] text-ink-3">
              {t('training.drills.descriptionHint', 'Leave an empty line between paragraphs.')}
            </p>
          </div>

          {/* The goals list and its heading (#9) */}
          <div className="flex flex-col gap-1.5">
            <span id="drill-points-heading-label" className={LABEL}>
              {t('training.drills.pointsHeading', 'List heading')}
            </span>
            <div role="radiogroup" aria-labelledby="drill-points-heading-label" className="flex flex-wrap gap-2" data-testid="drill-points-heading">
              {POINTS_HEADINGS.map((heading) => {
                const on = draft.pointsHeading === heading;
                return (
                  <button
                    key={heading}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set('pointsHeading', heading)}
                    className={`h-11 rounded-full px-4 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                      on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                    }`}
                    data-testid={`drill-points-heading-${heading}`}
                  >
                    {pointsHeadingLabel(t, heading)}
                  </button>
                );
              })}
            </div>
            <label htmlFor="drill-points" className="sr-only">
              {pointsHeadingLabel(t, draft.pointsHeading)}
            </label>
            <textarea
              id="drill-points"
              rows={4}
              value={draft.coachingPointsText}
              onChange={(e) => set('coachingPointsText', e.target.value)}
              placeholder={t('training.drills.coachingPointsPlaceholder', 'One per line')}
              aria-describedby="drill-points-hint"
              className={`${FIELD} py-3 leading-relaxed`}
              data-testid="drill-points"
            />
            <p id="drill-points-hint" className="text-[13px] text-ink-3">
              {t('training.drills.coachingPointsHint', 'One point per line.')}
            </p>
          </div>

          {/* Equipment */}
          <div className="flex flex-col gap-2">
            <span className={LABEL}>{t('training.drills.equipment', 'Equipment')}</span>
            {draft.equipment.map((e, i) => (
              <div key={i} className="flex items-center gap-2" data-testid="drill-equipment-row">
                <input
                  type="text"
                  value={e.type}
                  onChange={(ev) => updateEquipment(i, { type: ev.target.value })}
                  placeholder={t('training.drills.equipmentType', 'e.g. cones')}
                  aria-label={t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 })}
                  maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
                  className={`${FIELD} h-11 min-w-0 flex-1`}
                />
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={999}
                  value={e.quantity}
                  onChange={(ev) => updateEquipment(i, { quantity: Math.min(999, Math.max(0, Number(ev.target.value) || 0)) })}
                  aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 })}
                  className={`${FIELD} h-11 w-20 text-center tabular-nums`}
                />
                <button
                  type="button"
                  onClick={() => set('equipment', draft.equipment.filter((_, j) => j !== i))}
                  aria-label={t('training.drills.equipmentRemove', 'Remove equipment {{n}}', { n: i + 1 })}
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                >
                  <HiXMark className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            ))}
            {draft.equipment.length < TRAINING_LIMITS.LIST_MAX && (
              <button
                type="button"
                onClick={() => set('equipment', [...draft.equipment, { type: '', quantity: 1 }])}
                className="flex h-11 items-center gap-2 self-start rounded-full px-1 text-[15px] font-semibold text-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="drill-equipment-add"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
                {t('training.drills.equipmentAdd', 'Add equipment')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Save bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-[65] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] font-ui text-ink backdrop-blur-sm"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        aria-hidden={confirmDiscard ? true : undefined}
      >
        <div className="mx-auto flex w-full max-w-[640px] items-center gap-3 px-4 pt-3 sm:px-7">
          <button
            type="button"
            onClick={() => void requestClose()}
            className="s1-ghost h-12 flex-1 rounded-full px-5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="s1-primary h-12 flex-[2] rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="drill-save"
          >
            {t('training.drills.save', 'Save drill')}
          </button>
        </div>
      </div>

      <ConfirmationModal
        isOpen={confirmDiscard}
        title={t('training.drills.discardTitle', 'Discard changes?')}
        message={t('training.drills.discardBody', 'Your changes to this drill are not saved.')}
        confirmLabel={t('training.drills.discard', 'Discard')}
        cancelLabel={t('training.drills.keepEditing', 'Keep editing')}
        variant="danger"
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
}
