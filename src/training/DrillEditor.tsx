'use client';

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiMinus, HiPlus, HiOutlineStar, HiOutlineTrash, HiStar, HiXMark } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  ModalStickyPrimary,
  Z_LAYER,
  cardStyle,
  chipSelectedStyle,
  chipStyle,
  fieldErrorStyle,
  fieldHintStyle,
  iconButtonEditStyle,
  inlineFieldStyle,
  inlineSelectStyle,
  inputBaseStyle,
  inputErrorStyle,
  labelStyle,
  linkStyle,
  sectionLabelStyle,
  secondaryButtonStyle,
  subtextStyle,
  switchInputStyle,
  selectStyle,
  textareaStyle,
} from '@/styles/modalStyles';
import DrillDiagramEditor from './DrillDiagramEditor';
import SportChoice from './SportChoice';
import { pointListLabel } from './pointLists';
import type { GameType } from '@/types/game';
import EquipmentEditor from './EquipmentEditor';
import { equipmentForSave, resolveEquipment, syncEquipment } from './equipment';
import TrainingModal from './TrainingModal';
import { AiDetails } from './AiCostInfo';
import { AGE_PRESETS, FOCUS_TAGS_SHOWN, ageKey, ageRangeText, drillAgeRange, focusTagRanking, parseCoachingPoints, type AgeRange } from './drillLibraryLogic';
import { DRILL_SHELVES, categoriesOfShelf, type DrillShelf } from './drillBrowse';
import {
  DRILL_FOCUS_TAGS,
  TRAINING_LIMITS,
  isFixedFocusTag,
  normalizeAgeRange,
  normalizeFocusTags,
  normalizePlayerRange,
  type Drill,
  type DrillCategory,
  type DrillDiagramArea,
  type DrillDiagramDrawing,
  type DrillEquipment,
  withCourt,
} from './types';
import NumericInput from '@/components/NumericInput';
import { sanitizeNumericDraft } from '@/hooks/useNumericDraft';

/**
 * Create or edit one own drill (full screen, over the library): name,
 * category, minutes, the diagram, the instructions (several paragraphs), the
 * Painopisteet and, behind a quiet button each, the separate Tekninen sisältö /
 * Taktinen sisältö lists (O10; one per line), the age range and Helpota /
 * Vaikeuta (#31), equipment and favourite. Save
 * needs a name. Leaving with unsaved changes asks first. Back / Escape = cancel.
 */

/**
 * An AI draft from a sketch ("Luonnostele (AI)", Treenit #35): the editor opens
 * it unsaved, says so, and keeps the coach's own strokes as a faint overlay to
 * compare with (never saved). Closing it asks first, like unsaved changes.
 */
export interface AiDrillDraftInfo {
  /** The coach's sketch, on the area it was drawn on. */
  overlay: DrillDiagramDrawing[];
  overlayArea: DrillDiagramArea;
  /** Items of the answer left out as invalid. */
  dropped: number;
  model: string;
  /** 'photo': made from a cropped photo (no overlay). Default the pen sketch. */
  source?: 'sketch' | 'photo';
  /** The model's short note for the coach (e.g. other drills in the photo). */
  note?: string;
}

interface DrillEditorProps {
  drill: Drill;
  isNew: boolean;
  aiDraft?: AiDrillDraftInfo;
  /** Resolves false when the save failed (the editor stays open). */
  onSave: (drill: Drill) => Promise<boolean>;
  onClose: () => void;
  /** The coach's drills (and the starter drills): the most used themes show first (P). */
  library?: readonly Pick<Drill, 'focusTags'>[];
  /**
   * Opened from a practice's row (r25): "Poista treenistä" at the end of the form takes the
   * harjoite out of the practice (the editor closes without saving; the practice's toast offers
   * Undo). The drill itself stays in the library.
   */
  onRemoveFromPractice?: () => void;
}

const MINUTES_STEP = 5;
const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11!`;
/** The minutes stepper's well: the house field's inset look (X1). */
const STEPPER_WELL =
  'flex h-11 items-center gap-0.5 rounded-full bg-[#0b1222] px-0.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]';
/** A stepper's − / + and its number (the Välineet stepper's look). */
const STEP_BTN =
  'flex h-10 w-10 flex-none items-center justify-center rounded-full text-ink-2 hover:text-ink disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const STEP_INPUT =
  'h-10 w-11 bg-transparent text-center font-display text-[19px] font-extrabold tabular-nums text-ink focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none';
/** One fact of the drill: the label left, its control right. */
const META_ROW = 'flex min-h-[60px] items-center justify-between gap-3 py-2';
const META_LABEL = 'text-[15px] font-medium text-ink-2';
const META_DIVIDER = 'border-t border-hairline';
/** A player count the stepper starts from (an open end). */
const PLAYERS_START = 4;

/**
 * A player-count end one step on: an open end ('') starts at the other end's
 * value or PLAYERS_START; below 1 it opens again; never above PLAYERS_MAX.
 */
export function stepCount(text: string, dir: -1 | 1, from = ''): string {
  if (text === '') return dir > 0 ? String(Number(from) || PLAYERS_START) : '';
  const next = Number(text) + dir;
  if (next < 1) return '';
  return String(Math.min(TRAINING_LIMITS.PLAYERS_MAX, next));
}

/** A textarea that grows with its text (D3): the page scrolls, never the field inside it. */
function useAutoGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return ref;
}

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

/** "6–9 v" / "6–9 yrs" (also "13+ v") for an age range (#31); '' for none. */
export const ageLabel = (t: ReturnType<typeof useTranslation>['t'], range: AgeRange | null | undefined): string => {
  const text = ageRangeText(range);
  // Kept on one line (L2): a no-break space before "v" and word joiners round the dash.
  return text ? t('training.starter.ageGroup', '{{range}} yrs', { range: text.replace('\u2013', '\u2060\u2013\u2060') }).replace(/ /g, '\u00a0') : '';
};

/** A drill's age range as shown ("6–9 v"), '' when it has none. */
export const drillAgeLabel = (t: ReturnType<typeof useTranslation>['t'], drill: Pick<Drill, 'ageMin' | 'ageMax'>): string => ageLabel(t, drillAgeRange(drill));

/** A browse category's name (#14). */
export const shelfLabel = (t: ReturnType<typeof useTranslation>['t'], shelf: DrillShelf): string =>
  t(`training.shelf.${shelf}`, SHELF_FALLBACK[shelf]);

/** A focus tag as shown: a fixed id translated, an own tag as typed. */
export const focusTagLabel = (t: ReturnType<typeof useTranslation>['t'], tag: string): string =>
  isFixedFocusTag(tag) ? t(`training.focus.${tag}`, FOCUS_FALLBACK[tag]) : tag;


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

/**
 * "+ Helpota", "+ Vaikeuta", "+ Tekninen sisältö", "+ Taktinen sisältö" (r33 T2): one pill each that
 * opens its field. One component, so the four look the same; a row wraps on a narrow screen.
 */
function AddFieldButton({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} className={`${secondaryButtonStyle} min-h-11! px-4! text-sm!`} data-testid={testId}>
      <HiPlus className="h-5 w-5" aria-hidden="true" />
      {label}
    </button>
  );
}

/**
 * "Helpota" / "Vaikeuta" (#31): how to make the harjoite easier or harder, shown
 * where the drill is read (drill views, the Practice Card). Nothing when both
 * are empty. `compact`: one "Helpota: ..." line each, for the card's list.
 */
export function DrillAdaptations({
  t,
  easier,
  harder,
  compact = false,
  testId,
}: {
  t: ReturnType<typeof useTranslation>['t'];
  easier?: string;
  harder?: string;
  compact?: boolean;
  testId?: string;
}) {
  const rows = [
    { key: 'easier', label: t('training.drills.easier', 'Easier'), text: easier?.trim() },
    { key: 'harder', label: t('training.drills.harder', 'Harder'), text: harder?.trim() },
  ].filter((r): r is { key: string; label: string; text: string } => !!r.text);
  if (rows.length === 0) return null;
  if (compact) {
    return (
      <dl className="flex flex-col gap-0.5 text-[15px] leading-snug" data-testid={testId}>
        {rows.map((r) => (
          <div key={r.key} className="flex gap-1.5" data-testid={`adapt-${r.key}`}>
            <dt className="flex-shrink-0 font-semibold text-ink-2">{r.label}:</dt>
            <dd className="min-w-0 whitespace-pre-line text-ink-2">{r.text}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      {rows.map((r) => (
        <section key={r.key} className="flex flex-col gap-1" data-testid={`adapt-${r.key}`}>
          <h3 className={sectionLabelStyle}>{r.label}</h3>
          <p className="whitespace-pre-line text-[16px] leading-snug text-ink">{r.text}</p>
        </section>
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
  /** The drill's sport ("Laji", owner r18); its drawing is on that court. */
  gameType: GameType;
  /** The number inputs' text ('' = open end). */
  playersMin: string;
  playersMax: string;
  focusTags: string[];
  /** "Tekninen sisältö" / "Taktinen sisältö" (O10), one point per line. */
  technicalText: string;
  tacticalText: string;
  /** The age range's select values ('' = open end) (#31). */
  ageMin: string;
  ageMax: string;
  easier: string;
  harder: string;
}

const toDraft = (d: Drill): Draft => ({
  name: d.name,
  category: d.category,
  durationMinutes: d.durationMinutes,
  description: d.description,
  coachingPointsText: d.coachingPoints.join('\n'),
  // The drawing's things as rows from the start (P), so opening a drill is not a change.
  equipment: syncEquipment(d.equipment.map(resolveEquipment), d.diagram),
  isFavorite: d.isFavorite,
  diagram: d.diagram,
  gameType: d.gameType,
  playersMin: d.playersMin === undefined ? '' : String(d.playersMin),
  playersMax: d.playersMax === undefined ? '' : String(d.playersMax),
  focusTags: d.focusTags ?? [],
  technicalText: (d.technicalPoints ?? []).join('\n'),
  tacticalText: (d.tacticalPoints ?? []).join('\n'),
  ageMin: d.ageMin === undefined ? '' : String(d.ageMin),
  ageMax: d.ageMax === undefined ? '' : String(d.ageMax),
  easier: d.easier ?? '',
  harder: d.harder ?? '',
});

/** The ages the custom range offers (TRAINING_LIMITS.AGE_MIN..AGE_MAX). */
const AGE_OPTIONS = Array.from({ length: TRAINING_LIMITS.AGE_MAX - TRAINING_LIMITS.AGE_MIN + 1 }, (_, i) => TRAINING_LIMITS.AGE_MIN + i);

/** The preset the draft's range is, or null (none set, or a range of its own). */
const presetOf = (min: string, max: string): string | null =>
  AGE_PRESETS.map((p) => ageKey(p)).find((k) => k === `${min}-${max}`) ?? null;

const countOrUndefined = (text: string): number | undefined => {
  const n = Number(text);
  return text.trim() === '' || !Number.isFinite(n) || n < 1 ? undefined : n;
};

export default function DrillEditor({ drill, isNew, aiDraft, onSave, onClose, library, onRemoveFromPractice }: DrillEditorProps) {
  const { t } = useTranslation();
  const initial = useMemo(() => toDraft(drill), [drill]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [nameError, setNameError] = useState(false);
  const [ownTag, setOwnTag] = useState('');
  // The custom age selects show for a range that is not a preset, or once "Muu" is tapped (#31).
  const [ageCustom, setAgeCustom] = useState(() => (initial.ageMin !== '' || initial.ageMax !== '') && !presetOf(initial.ageMin, initial.ageMax));
  // Helpota / Vaikeuta stay a button each until used: the form stays short (#31).
  const [adaptOpen, setAdaptOpen] = useState({ easier: !!initial.easier, harder: !!initial.harder });
  // Tekninen / Taktinen sisältö (O10): open when the drill has one, else a quiet button each.
  const [listsOpen, setListsOpen] = useState<Record<'technical' | 'tactical', boolean>>({
    technical: !!initial.technicalText.trim(),
    tactical: !!initial.tacticalText.trim(),
  });

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  // The equipment follows the drawing (P): its things as rows, the coach's own rows untouched.
  const equipment = useMemo(() => syncEquipment(draft.equipment, draft.diagram), [draft.equipment, draft.diagram]);
  // An AI draft is unsaved work from the start: leaving it asks first.
  const dirty = !!aiDraft || JSON.stringify(draft) !== JSON.stringify(initial);
  const [overlayOn, setOverlayOn] = useState(true);
  // The strokes line up only on the area they were drawn on.
  const overlayFits = !!aiDraft && aiDraft.overlay.length > 0 && (draft.diagram?.area ?? 'half') === aiDraft.overlayArea;

  /** X / Escape: answers the open question, asks before dropping changes. */
  const requestClose = useCallback(() => {
    if (confirmDiscard) setConfirmDiscard(false);
    else if (dirty) setConfirmDiscard(true);
    else onClose();
  }, [dirty, confirmDiscard, onClose]);
  // The picture's full screen (#21) owns Escape and back while it is open.
  const [diagramFull, setDiagramFull] = useState(false);
  useEscapeToClose(!confirmDiscard && !diagramFull, requestClose);
  // Device back (Treenit back fix): the editor's own entry only closes a clean
  // editor; with changes, a pre-pushed step asks first (the question then owns
  // its own entry: back = keep editing). Nothing is re-pushed after a back.
  // The safety net (return true) is unreachable while that step holds its entry.
  useModalHardwareBack(true, () => {
    if (dirty) {
      setConfirmDiscard(true);
      return true;
    }
    onClose();
  });
  useHardwareBackSubLevel(dirty && !confirmDiscard && !diagramFull && !saving, () => setConfirmDiscard(true));

  const save = async () => {
    const name = draft.name.trim();
    if (!name) {
      setNameError(true);
      document.getElementById('drill-name')?.focus();
      return;
    }
    setSaving(true);
    // Drop the old count / tags first: an emptied field must not keep the old value.
    const {
      playersMin: _min,
      playersMax: _max,
      focusTags: _tags,
      technicalPoints: _technical,
      tacticalPoints: _tactical,
      ageMin: _ageMin,
      ageMax: _ageMax,
      easier: _easier,
      harder: _harder,
      ...rest
    } = drill;
    const range = normalizePlayerRange(countOrUndefined(draft.playersMin), countOrUndefined(draft.playersMax));
    const ages = normalizeAgeRange(countOrUndefined(draft.ageMin), countOrUndefined(draft.ageMax));
    const easier = draft.easier.trim().slice(0, TRAINING_LIMITS.ADAPT_MAX);
    const harder = draft.harder.trim().slice(0, TRAINING_LIMITS.ADAPT_MAX);
    const focusTags = normalizeFocusTags(draft.focusTags);
    const technicalPoints = parseCoachingPoints(draft.technicalText);
    const tacticalPoints = parseCoachingPoints(draft.tacticalText);
    const ok = await onSave({
      ...rest,
      ...range,
      ...ages,
      ...(easier ? { easier } : {}),
      ...(harder ? { harder } : {}),
      ...(focusTags.length > 0 ? { focusTags } : {}),
      ...(technicalPoints.length > 0 ? { technicalPoints } : {}),
      ...(tacticalPoints.length > 0 ? { tacticalPoints } : {}),
      name: name.slice(0, TRAINING_LIMITS.NAME_MAX),
      category: draft.category,
      durationMinutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(0, Math.round(draft.durationMinutes))),
      description: draft.description.trim().slice(0, TRAINING_LIMITS.TEXT_MAX),
      coachingPoints: parseCoachingPoints(draft.coachingPointsText),
      equipment: equipmentForSave(t, equipment, TRAINING_LIMITS.LIST_MAX),
      isFavorite: draft.isFavorite,
      // The drawing on the drill's sport's court (the editor has moved it there already; this keeps the two the same).
      diagram: draft.diagram ? withCourt(draft.diagram, draft.gameType) : null,
      gameType: draft.gameType,
      source: 'own',
    });
    setSaving(false);
    if (ok) onClose();
  };

  const hasTagIn = (list: string[], tag: string) => list.some((x) => x.toLocaleLowerCase('fi') === tag.toLocaleLowerCase('fi'));
  const toggleTag = (tag: string) =>
    set(
      'focusTags',
      hasTagIn(draft.focusTags, tag)
        ? draft.focusTags.filter((x) => x.toLocaleLowerCase('fi') !== tag.toLocaleLowerCase('fi'))
        : [...draft.focusTags, tag],
    );
  const addOwnTag = () => {
    const tag = ownTag.trim().slice(0, TRAINING_LIMITS.TAG_MAX);
    if (!tag) return;
    if (!hasTagIn(draft.focusTags, tag) && draft.focusTags.length < TRAINING_LIMITS.TAGS_MAX) set('focusTags', [...draft.focusTags, tag]);
    setOwnTag('');
  };
  // Teemat (P): the selected ones and the most used, the rest behind "Näytä kaikki (N)".
  const ranking = useMemo(() => focusTagRanking(library ?? []), [library]);
  const [allTags, setAllTags] = useState(false);
  const tagCandidates = useMemo(() => {
    const list = [...ranking];
    for (const tag of draft.focusTags) if (!hasTagIn(list, tag)) list.push(tag);
    return list;
  }, [ranking, draft.focusTags]);
  const shownTags = allTags
    ? tagCandidates
    : tagCandidates.filter((tag, i) => i < FOCUS_TAGS_SHOWN || hasTagIn(draft.focusTags, tag));
  const tagsFull = draft.focusTags.length >= TRAINING_LIMITS.TAGS_MAX;

  const descriptionRef = useAutoGrow(draft.description);
  const pointsRef = useAutoGrow(draft.coachingPointsText);
  const easierRef = useAutoGrow(draft.easier);
  const harderRef = useAutoGrow(draft.harder);
  const technicalRef = useAutoGrow(draft.technicalText);
  const tacticalRef = useAutoGrow(draft.tacticalText);
  const extraLists = [
    { kind: 'technical' as const, field: 'technicalText' as const, ref: technicalRef },
    { kind: 'tactical' as const, field: 'tacticalText' as const, ref: tacticalRef },
  ];

  const agePreset = presetOf(draft.ageMin, draft.ageMax);
  const noAge = draft.ageMin === '' && draft.ageMax === '';
  const pickAge = (min: string, max: string, custom: boolean) => {
    setDraft((d) => ({ ...d, ageMin: min, ageMax: max }));
    setAgeCustom(custom);
  };
  const adaptFields = [
    {
      key: 'easier' as const,
      label: t('training.drills.easier', 'Easier'),
      placeholder: t('training.drills.easierPlaceholder', 'e.g. a bigger area, free touches'),
      ref: easierRef,
    },
    {
      key: 'harder' as const,
      label: t('training.drills.harder', 'Harder'),
      placeholder: t('training.drills.harderPlaceholder', 'e.g. a smaller area, two touches'),
      ref: harderRef,
    },
  ];

  return (
    <>
      <TrainingModal
        title={
          aiDraft
            ? t('training.ai.draftTitle', 'AI draft – check it')
            : isNew
              ? t('training.drills.newTitle', 'New drill')
              : t('training.drills.editTitle', 'Edit drill')
        }
        onClose={() => void requestClose()}
        closeLabel={t('common.cancel', 'Cancel')}
        closeTestId="drill-editor-cancel"
        zClass={Z_LAYER.modalNested}
        testId="drill-editor"
        covered={confirmDiscard}
        actions={
          <button
            type="button"
            onClick={() => set('isFavorite', !draft.isFavorite)}
            aria-pressed={draft.isFavorite}
            aria-label={t('training.drills.favorite', 'Favourite')}
            data-testid="drill-favorite"
            className={iconButtonEditStyle}
          >
            {draft.isFavorite ? <HiStar className="h-6 w-6 text-action" aria-hidden="true" /> : <HiOutlineStar className="h-6 w-6" aria-hidden="true" />}
          </button>
        }
        footer={
          <ModalStickyPrimary onClick={() => void save()} disabled={saving} dataTestId="drill-save">
            {t('training.drills.save', 'Save drill')}
          </ModalStickyPrimary>
        }
      >
        {/* The picture first, the whole width: a tap opens the full-screen editor (r5 design 5) */}
        <section aria-label={t('training.drills.diagram', 'Picture')} className="-mx-4 -mt-3 flex flex-col gap-2 sm:mx-0 sm:mt-0" data-testid="drill-editor-diagram">
          <DrillDiagramEditor
            value={draft.diagram}
            gameType={draft.gameType}
            onChange={(d) => set('diagram', d)}
            onFullscreenChange={setDiagramFull}
            overlay={overlayFits && overlayOn ? aiDraft?.overlay : undefined}
          />
          {overlayFits && (
            <label className="flex min-h-11 items-center justify-between gap-3 px-5 sm:px-1">
              <span className="text-[15px] text-ink-2">{t('training.ai.showSketch', 'Show my sketch')}</span>
              <input
                type="checkbox"
                role="switch"
                checked={overlayOn}
                onChange={(e) => setOverlayOn(e.target.checked)}
                className={switchInputStyle}
                data-testid="drill-ai-overlay-toggle"
              />
            </label>
          )}
        </section>

        {aiDraft && (
          <div className={`${cardStyle} flex flex-col gap-2`} data-testid="drill-ai-draft-note">
            <p className="text-[15px] leading-snug text-ink">
              {aiDraft.source === 'photo'
                ? t('training.ai.draftNotePhoto', 'Made by AI from your photo. Check everything: nothing is saved until you press Save drill.')
                : t('training.ai.draftNote', 'Made by AI from your sketch. Check everything: nothing is saved until you press Save drill.')}
            </p>
            {aiDraft.note && (
              <p className="text-[15px] leading-snug text-ink" data-testid="drill-ai-note">
                {t('training.ai.note', 'AI: {{note}}', { note: aiDraft.note })}
              </p>
            )}
            {aiDraft.dropped > 0 && (
              <p className={subtextStyle} data-testid="drill-ai-dropped">
                {t('training.ai.dropped', '{{count}} invalid items in the answer were left out.', { count: aiDraft.dropped })}
              </p>
            )}
            {/* Polish #9: the model id only behind "Tiedot". */}
            <AiDetails t={t} testId="drill-ai-details">
              {t('training.ai.model', 'Model: {{model}}', { model: aiDraft.model })}
            </AiDetails>
          </div>
        )}

        {/* The name, big */}
        <div className="flex flex-col">
          <label htmlFor="drill-name" className={labelStyle}>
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
            className={`${inputBaseStyle} font-display! text-[22px]! font-extrabold! ${nameError ? inputErrorStyle : ''}`}
            data-testid="drill-name"
          />
          {nameError && (
            <p id="drill-name-error" role="alert" className={fieldErrorStyle}>
              {t('training.drills.nameRequired', 'Give the drill a name.')}
            </p>
          )}
        </div>

        {/* The facts as compact rows: minutes, players, type, ages */}
        <div className="s1-list flex flex-col px-4 py-1" data-testid="drill-meta">
          {/* "Laji" (owner r18; r19: every coach sees it, in view on the form) - the drawing's court follows it. */}
          <div className={`${META_ROW} ${META_DIVIDER} first:border-t-0`} data-testid="drill-sport-row">
            <span id="drill-sport-label" className={META_LABEL}>
              {t('training.sport.label', 'Sport')}
            </span>
            <SportChoice
              t={t}
              value={draft.gameType}
              onPick={(v) => set('gameType', v)}
              labelledBy="drill-sport-label"
              testId="drill-sport"
              className="w-[218px] flex-shrink-0"
            />
          </div>
          {/* With large text the stepper wraps under its label instead of running past the card. */}
          <div className={`${META_ROW} flex-wrap ${META_DIVIDER}`}>
            <span id="drill-minutes-label" className={META_LABEL}>
              {t('training.drills.minutes', 'Minutes')}
            </span>
            <div role="group" aria-labelledby="drill-minutes-label" className={`${STEPPER_WELL} ml-auto`}>
              <button
                type="button"
                onClick={() => set('durationMinutes', Math.max(0, draft.durationMinutes - MINUTES_STEP))}
                aria-label={t('training.drills.minutesLess', 'Fewer minutes')}
                className={STEP_BTN}
              >
                <HiMinus className="h-5 w-5" aria-hidden="true" />
              </button>
              <NumericInput
                min={0}
                max={TRAINING_LIMITS.MINUTES_MAX}
                value={draft.durationMinutes}
                onValueChange={(minutes) => {
                  if (minutes !== undefined) set('durationMinutes', minutes);
                }}
                aria-labelledby="drill-minutes-label"
                className={STEP_INPUT}
                data-testid="drill-minutes"
              />
              <button
                type="button"
                onClick={() => set('durationMinutes', Math.min(TRAINING_LIMITS.MINUTES_MAX, draft.durationMinutes + MINUTES_STEP))}
                aria-label={t('training.drills.minutesMore', 'More minutes')}
                className={STEP_BTN}
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* The label on its own line, the two steppers side by side under it at full width:
              in one row they ran past the card's edge on a 412 px phone (owner 2026-12-11). */}
          <div className={`flex flex-col gap-2 py-3 ${META_DIVIDER}`} data-testid="drill-players-row">
            <span id="drill-players-label" className={META_LABEL}>
              {t('training.drills.players', 'Players')}
            </span>
            {/* Final review S14: with large text the two fields shrank to nothing: below 16 rem of room (a
                container query, so it follows the text size) min and max take a row each, the dash hidden. */}
            <div className="@container w-full min-w-0">
            <div role="group" aria-labelledby="drill-players-label" className="flex w-full min-w-0 flex-col gap-2 @min-[16rem]:flex-row @min-[16rem]:items-center">
              {(['playersMin', 'playersMax'] as const).map((key, i) => (
                <React.Fragment key={key}>
                  {i === 1 && (
                    <span aria-hidden="true" className="hidden text-ink-3 @min-[16rem]:inline">
                      –
                    </span>
                  )}
                  <div className={`${STEPPER_WELL} min-w-0 flex-1 justify-between`}>
                    <button
                      type="button"
                      onClick={() => set(key, stepCount(draft[key], -1))}
                      disabled={draft[key] === ''}
                      aria-label={key === 'playersMin' ? t('training.drills.playersMinLess', 'Fewer players, fewest') : t('training.drills.playersMaxLess', 'Fewer players, most')}
                      className={STEP_BTN}
                      data-testid={`${key === 'playersMin' ? 'drill-players-min' : 'drill-players-max'}-less`}
                    >
                      <HiMinus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={draft[key]}
                      // A text draft (empty = no limit), checked on save; digits only, no leading zeros.
                      onChange={(e) => set(key, sanitizeNumericDraft(e.target.value))}
                      placeholder={key === 'playersMin' ? t('training.drills.playersMin', 'min') : t('training.drills.playersMax', 'max')}
                      aria-label={key === 'playersMin' ? t('training.drills.playersMinLabel', 'Fewest players') : t('training.drills.playersMaxLabel', 'Most players')}
                      className={`${STEP_INPUT} w-auto! min-w-0 flex-1 placeholder:text-[14px] placeholder:font-normal placeholder:text-ink-3`}
                      data-testid={key === 'playersMin' ? 'drill-players-min' : 'drill-players-max'}
                    />
                    <button
                      type="button"
                      onClick={() => set(key, stepCount(draft[key], 1, key === 'playersMax' ? draft.playersMin : ''))}
                      aria-label={key === 'playersMin' ? t('training.drills.playersMinMore', 'More players, fewest') : t('training.drills.playersMaxMore', 'More players, most')}
                      className={STEP_BTN}
                      data-testid={`${key === 'playersMin' ? 'drill-players-min' : 'drill-players-max'}-more`}
                    >
                      <HiPlus className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </React.Fragment>
              ))}
            </div>
            </div>
          </div>

          <div className={`${META_ROW} ${META_DIVIDER}`}>
            <label htmlFor="drill-category" className={META_LABEL}>
              {t('training.drills.category', 'Type')}
            </label>
            <select
              id="drill-category"
              value={draft.category}
              onChange={(e) => set('category', e.target.value as DrillCategory)}
              className={`${inlineSelectStyle} max-w-[60%] rounded-full! font-semibold`}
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

          <div className={`flex flex-col py-3 ${META_DIVIDER}`}>
                      <span id="drill-age-label" className={`${META_LABEL} mb-2`}>
              {t('training.drills.age', 'Ages')}
            </span>
            <div role="group" aria-labelledby="drill-age-label" className="flex flex-wrap gap-2" data-testid="drill-age">
              <button type="button" aria-pressed={noAge && !ageCustom} onClick={() => pickAge('', '', false)} className={chip(noAge && !ageCustom)} data-testid="drill-age-any">
                {t('training.drills.ageAny', 'All ages')}
              </button>
              {AGE_PRESETS.map((p) => {
                const key = ageKey(p);
                const on = !ageCustom && agePreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickAge(String(p.min), p.max === undefined ? '' : String(p.max), false)}
                    className={chip(on)}
                    data-testid={`drill-age-${key}`}
                  >
                    {ageLabel(t, p)}
                  </button>
                );
              })}
              <button type="button" aria-pressed={ageCustom} onClick={() => setAgeCustom(true)} className={chip(ageCustom)} data-testid="drill-age-custom">
                {t('training.drills.ageCustom', 'Other')}
              </button>
            </div>
            {ageCustom && (
              <div className="mt-2 flex items-center gap-2" data-testid="drill-age-range">
                <select
                  value={draft.ageMin}
                  onChange={(e) => set('ageMin', e.target.value)}
                  aria-label={t('training.drills.ageMinLabel', 'Youngest')}
                  className={`${selectStyle} min-w-0 flex-1`}
                  data-testid="drill-age-min"
                >
                  <option value="">{t('training.drills.ageOpen', '–')}</option>
                  {AGE_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {t('training.drills.ageYears', '{{n}} yrs', { n })}
                    </option>
                  ))}
                </select>
                <span aria-hidden="true" className="text-ink-3">
                  –
                </span>
                <select
                  value={draft.ageMax}
                  onChange={(e) => set('ageMax', e.target.value)}
                  aria-label={t('training.drills.ageMaxLabel', 'Oldest')}
                  className={`${selectStyle} min-w-0 flex-1`}
                  data-testid="drill-age-max"
                >
                  <option value="">{t('training.drills.ageOpen', '–')}</option>
                  {AGE_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {t('training.drills.ageYears', '{{n}} yrs', { n })}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Instructions: several paragraphs (#9); the field grows with the text (D3) */}
        <div className={`${cardStyle} flex flex-col`}>
          <label htmlFor="drill-description" className={labelStyle}>
            {t('training.drills.description', 'How it works')}
          </label>
          <textarea
            ref={descriptionRef}
            id="drill-description"
            rows={5}
            value={draft.description}
            maxLength={TRAINING_LIMITS.TEXT_MAX}
            onChange={(e) => set('description', e.target.value)}
            placeholder={t('training.drills.descriptionPlaceholder', 'Organisation, rules, how to score…')}
            aria-describedby="drill-description-hint"
            className={`${textareaStyle} min-h-[140px] overflow-hidden leading-relaxed`}
            data-testid="drill-description"
          />
          <p id="drill-description-hint" className={fieldHintStyle}>
            {t('training.drills.descriptionHint', 'Leave an empty line between paragraphs.')}
          </p>
        </div>

        {/* Painopisteet always; Tekninen / Taktinen sisältö (O10) are lists of their own, each
            behind a quiet button until used (an empty list is shown nowhere). */}
        <div className={`${cardStyle} flex flex-col`} data-testid="drill-point-lists">
          <label htmlFor="drill-points" className={labelStyle}>
            {t('training.drills.coachingPoints', 'Key points')}
          </label>
          <textarea
            ref={pointsRef}
            id="drill-points"
            rows={4}
            value={draft.coachingPointsText}
            onChange={(e) => set('coachingPointsText', e.target.value)}
            placeholder={t('training.drills.coachingPointsPlaceholder', 'One per line')}
            aria-describedby="drill-points-hint"
            className={`${textareaStyle} overflow-hidden leading-relaxed`}
            data-testid="drill-points"
          />
          <p id="drill-points-hint" className={fieldHintStyle}>
            {t('training.drills.coachingPointsHint', 'One point per line.')}
          </p>
          {extraLists.map((l) =>
            listsOpen[l.kind] ? (
              <div key={l.kind} className="mt-4 flex flex-col">
                <label htmlFor={`drill-${l.kind}-points`} className={labelStyle}>
                  {pointListLabel(t, l.kind)}
                </label>
                <textarea
                  ref={l.ref}
                  id={`drill-${l.kind}-points`}
                  rows={3}
                  value={draft[l.field]}
                  onChange={(e) => set(l.field, e.target.value)}
                  placeholder={t('training.drills.coachingPointsPlaceholder', 'One per line')}
                  className={`${textareaStyle} overflow-hidden leading-relaxed`}
                  data-testid={`drill-${l.kind}-points`}
                />
              </div>
            ) : null,
          )}
          {extraLists.some((l) => !listsOpen[l.kind]) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {extraLists
                .filter((l) => !listsOpen[l.kind])
                .map((l) => (
                  <AddFieldButton
                    key={l.kind}
                    label={pointListLabel(t, l.kind)}
                    testId={`drill-${l.kind}-add`}
                    onClick={() => {
                      setListsOpen((o) => ({ ...o, [l.kind]: true }));
                      requestAnimationFrame(() => document.getElementById(`drill-${l.kind}-points`)?.focus());
                    }}
                  />
                ))}
            </div>
          )}
        </div>

        {/* Themes (Teemat, the focus tags): the fixed list + the coach's own */}
        <div className={`${cardStyle} flex flex-col gap-2`}>
          <span id="drill-tags-label" className={`${labelStyle} mb-0!`}>
            {t('training.drills.focus', 'Themes')}
          </span>
          {/* U13: how the focus differs from the type above (some words are in both). */}
          <p id="drill-tags-hint" className="text-[13px] leading-snug text-ink-3" data-testid="drill-tags-hint">
            {t('training.drills.focusHint', 'What the drill works on – these themes find the drill when you make a practice session from a theme.')}
          </p>
          <div role="group" aria-labelledby="drill-tags-label" aria-describedby="drill-tags-hint" className="flex flex-wrap gap-2" data-testid="drill-tags">
            {shownTags.map((tag) => {
              const on = hasTagIn(draft.focusTags, tag);
              // A selected own theme is removed with its X; any other chip toggles.
              return on && !isFixedFocusTag(tag) ? (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  aria-label={t('training.drills.tagRemove', 'Remove theme {{tag}}', { tag })}
                  className={`${chipSelectedStyle} min-h-11! pr-3!`}
                  data-testid="drill-own-tag"
                >
                  {tag}
                  <HiXMark className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && tagsFull}
                  onClick={() => toggleTag(tag)}
                  className={chip(on)}
                  data-testid="drill-tag"
                  data-tag={tag}
                >
                  {focusTagLabel(t, tag)}
                </button>
              );
            })}
            {tagCandidates.length > shownTags.length && (
              <button
                type="button"
                onClick={() => setAllTags(true)}
                aria-expanded={false}
                className={`${linkStyle} min-h-11 px-2 text-[14px]`}
                data-testid="drill-tags-all"
              >
                {t('training.drills.focusShowAll', 'Show all ({{count}})', { count: tagCandidates.length })}
              </button>
            )}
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
              placeholder={t('training.drills.ownTagPlaceholder', 'Own theme, e.g. 1v1')}
              aria-label={t('training.drills.ownTagLabel', 'Own theme')}
              className={`${inlineFieldStyle} min-w-0 flex-1`}
              data-testid="drill-own-tag-input"
            />
            <button
              type="button"
              onClick={addOwnTag}
              disabled={!ownTag.trim() || tagsFull}
              className={`${secondaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`}
              data-testid="drill-own-tag-add"
            >
              <HiPlus className="h-5 w-5" aria-hidden="true" />
              {t('training.drills.ownTagAdd', 'Add')}
            </button>
          </div>
        </div>

        {/* Helpota / Vaikeuta (#31): a button each until used, so the form stays short */}
        <div className={`${cardStyle} flex flex-col gap-3`} data-testid="drill-adapt">
          {adaptFields.map((f) =>
            adaptOpen[f.key] ? (
              <div key={f.key} className="flex flex-col">
                <label htmlFor={`drill-${f.key}`} className={labelStyle}>
                  {f.label}
                </label>
                <textarea
                  ref={f.ref}
                  id={`drill-${f.key}`}
                  rows={2}
                  value={draft[f.key]}
                  maxLength={TRAINING_LIMITS.ADAPT_MAX}
                  onChange={(e) => set(f.key, e.target.value)}
                  placeholder={f.placeholder}
                  className={`${textareaStyle} overflow-hidden leading-relaxed`}
                  data-testid={`drill-${f.key}`}
                />
              </div>
            ) : null,
          )}
          {(!adaptOpen.easier || !adaptOpen.harder) && (
            <div className="flex flex-wrap gap-2">
              {adaptFields
                .filter((f) => !adaptOpen[f.key])
                .map((f) => (
                  <AddFieldButton
                    key={f.key}
                    label={f.label}
                    testId={`drill-${f.key}-add`}
                    onClick={() => {
                      setAdaptOpen((o) => ({ ...o, [f.key]: true }));
                      // Focus the field once it is there.
                      requestAnimationFrame(() => document.getElementById(`drill-${f.key}`)?.focus());
                    }}
                  />
                ))}
            </div>
          )}
        </div>

        {/* Välineet (P): fixed types, the drawing's things, "× ryhmää" and own rows */}
        <EquipmentEditor rows={equipment} diagram={draft.diagram} court={draft.gameType} onChange={(rows) => set('equipment', rows)} />

        {onRemoveFromPractice && (
          <button
            type="button"
            onClick={onRemoveFromPractice}
            className="mx-auto mt-2 inline-flex min-h-12 items-center gap-2 rounded-full px-4 text-[16px] font-semibold text-red-300 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="drill-remove-from-practice"
          >
            <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
            {t('training.drills.removeFromPractice', 'Remove from the practice')}
          </button>
        )}
      </TrainingModal>

      <ConfirmationModal
        isOpen={confirmDiscard}
        hardwareBack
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
