'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiCheck,
  HiOutlineEllipsisVertical,
  HiOutlineCalendarDays,
  HiOutlineCheckCircle,
  HiOutlineMagnifyingGlass,
  HiOutlineChatBubbleBottomCenterText,
  HiOutlineLightBulb,
  HiOutlinePencil,
  HiOutlineScale,
  HiOutlineSquares2X2,
  HiOutlineShare,
  HiOutlineTrash,
  HiOutlineUserGroup,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { EmptyCard } from '@/components/StateCards';
import { lazyModal } from '@/components/lazyModal';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import BottomSheet from '@/components/BottomSheet';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { usePracticeTeams } from './usePracticeTeams';
import { usePersonnel } from '@/hooks/usePersonnel';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import DrillEditor, { categoryLabel } from './DrillEditor';
import DrillPicker from './DrillPicker';
import GroupsEditor from './GroupsEditor';
import ThemePracticeSheet from './ThemePracticeSheet';
import {
  Z_LAYER,
  cardStyle,
  subtextStyle,
  chipSelectedStyle,
  chipStyle,
  dialogBodyStyle,
  groupedListStyle,
  iconButtonEditStyle,
  inputBaseStyle,
  linkStyle,
  modalStickyBarStyle,
  popoverItemStyle,
  popoverMenuStyle,
  primaryButtonLargeFixedStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
} from '@/styles/modalStyles';
import { BlockCard, DropIcon, SELECT_FADE, Stepper, blockName, minutesText, type HarjoiteTarget } from './SessionBlocks';
import { SelectionBar, SelectionHead, useLongPress, useSelection } from './useLongPressSelection';
import SessionSettingsSheet, { sameText } from './SessionSettingsSheet';
import { slotText } from './PracticeSlotsSection';
import { discardQuestion, type PracticeDraft } from './practiceDraft';
import { clockToMinutes, minutesToClock, sessionTimeline } from './practiceCardLogic';
import TrainingModal from './TrainingModal';
import { AiDetails } from './AiCostInfo';
import { RowFunnelControls, useAiRowFunnel } from './AiRowFunnel';
import type { PlanPhotoMemory } from './aiFunnel';
import {
  activityFromDrill,
  addPartDrill,
  applyPracticeSave,
  blocksTotalMinutes,
  drillForEditing,
  freeBlock,
  effectiveGroups,
  groupPool,
  newGroupsBlock,
  saveChoicesFor,
  sessionDrawings,
  sessionPlaceOptions,
  sessionThemeOptions,
  setPartDrillCopy,
  splitBlocksEvenly,
  canSplitEvenly,
  updatePartDrill,
  type PracticeItem,
  type PracticeSaveChoice,
} from './sessionBuilder';
import { getStarterDrills } from './starterDrills';
import { sessionDrillIds } from './drillBrowse';
import { newDrill, practiceAgeLabel, practiceAgeOf, practiceSport, practiceTeamName, starterDrillsFor } from './drillLibraryLogic';
import { useCoachSports, useDrills } from './useDrills';
import type { GameType } from '@/types/game';
import { useDragReorder } from './useDragReorder';
import {
  endedSets,
  isRastiEligible,
  markSelection,
  movePlan,
  rastiSections,
  remarkRastit,
  replaceKeepingPlace,
  restoreRemoved,
  setName,
  setsChanged,
  tidyRastit,
  unmarkRastit,
  withRastiMinutes,
  withSetMinutes,
  type PlanMove,
} from './rasti';
import { useTrainingRoster, useTrainingSettings } from './useTrainingSettings';
import { useTrainingSessions } from './useTrainingSessions';
import { TRAINING_GROUPS_ENABLED } from './feature';
import { matchingSlot, slotFromSession, upsertSlot } from './calendar';
import { newTrainingId } from './drillLibraryLogic';
import {
  DRILL_FOCUS_TAGS,
  TRAINING_LIMITS,
  type Drill,
  type GroupsBlock,
  type TrainingBlock,
  type TrainingSession,
} from './types';

/**
 * Build one training session (harjoitustapahtuma), full screen. r5 (owner
 * 2026-12-11): a summary card on top ("Ti 15.12. · 17:30-18:55", the theme as
 * chips with "+ teema", the drills' minutes against the length as a bar; the
 * pencil opens SessionSettingsSheet for date, time, length, team, place and
 * "Treeniaika toistuu viikoittain"), then the harjoitteet as a timeline: one compact row
 * each with its clock time and a minutes stepper, reordered by the ⋮⋮ handle;
 * a break is blue; a row with no drill is amber with "Luo harjoite (AI)" (AI
 * connected only) and "Kirjastosta". "+ Harjoite", "Tauko" and the theme list
 * add rows; the sticky bar shows "85 / 90 min · 5 min vapaana" and Save.
 * "Jaa aika tasan" sits under the total (r25; always while a split is
 * possible, r28 O6), with "Valitse" beside it (T28 "D"): a long press on a row,
 * or Valitse, starts one selection whose bar removes the ticked rows or makes
 * them rastit. The ⋯ menu holds the delete; the share button shares the
 * practice as it stands. "Ryhmissä" parts (#10-#13) only
 * with TRAINING_GROUPS_ENABLED (hidden for now, #20). Editing a harjoite asks
 * where the change goes: the library, a new version, or only this practice
 * (#16).
 */

/**
 * A practice drafted by AI from a photo of a written plan ("Harjoitustapahtuma kuvasta
 * (AI)", Treenit #35): the editor says so, shows the model's note and how the
 * blocks were read, and leaving asks first (the draft is unsaved work).
 */
export interface AiPracticeDraftInfo {
  model: string;
  note?: string;
  /** Blocks matched to a drill the coach has / made as new practice-only harjoitteet. */
  matched: number;
  created: number;
  /** Parts of the answer left out (unknown drill references, unusable blocks). */
  leftOut: number;
  /** The breaks the photo showed (drinks, a talk): the AI funnel does not offer a drill for them. */
  breakIds?: string[];
}

export interface SessionEditorProps {
  session: TrainingSession;
  isNew: boolean;
  aiDraft?: AiPracticeDraftInfo;
  /**
   * The plan photo of a from-photo import, in memory while this editor is open
   * (the AI funnel crops each row's part from it). The opener releases it.
   */
  planPhoto?: PlanPhotoMemory;
  /** Continuing a practice left half-made (practiceDraft.ts): its content, unsaved. */
  resumed?: Pick<PracticeDraft, 'draft' | 'repeat'>;
  /** The unsaved work after every change, null while there is none: the opener keeps it on the device. */
  onDraftChange?: (work: Pick<PracticeDraft, 'draft' | 'repeat'> | null) => void;
  /** Resolves false when the save failed (the editor stays open). */
  onSave: (session: TrainingSession) => Promise<boolean>;
  /** Existing sessions only. Resolves false when the delete failed. */
  onDelete?: (id: string) => Promise<boolean>;
  onClose: () => void;
}

/** Chips shown at most (the rest are reached by typing). */
const PLACE_CHIPS_MAX = 8;
/**
 * Theme chips in the summary card's scrolling row before "Lisää teemoja…" opens them all (owner r24:
 * the r5 two chips read as if only two themes existed; the row scrolls sideways, a cut chip at the
 * edge shows there are more).
 */
const THEME_CHIPS_COMPACT = 8;

/** The house choice chip (X1). */
const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-10 flex-shrink-0 whitespace-nowrap`;
/** "+ Tauko" (r5): a drinks break's minutes. */
const BREAK_MINUTES = 5;
/** T28 "D": "⚖ Jaa tasan" and "Valitse" as two small links under the total. */
const LIST_LINK =
  `${linkStyle} inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap text-[15px]`;
/** How long a Kumoa toast stays (the default 3 s is too short to reach the button). */
const UNDO_TOAST_MS = 6000;
const PracticeShareSheet = lazyModal(() => import('./PracticeShareSheet'), { warm: false });

/** Where a library drill picked in the picker goes. */
type PickTarget =
  | { kind: 'block' }
  | { kind: 'part'; blockId: string; itemId: string | null }
  /** "Kirjastosta" on a row with no drill (r5): the drill takes the row's place and keeps its minutes. */
  | { kind: 'replace'; blockId: string };

/** The drill editor open over the session: a new harjoite for a target, or an existing one being edited. */
type DrillEdit =
  | { mode: 'new'; drill: Drill; target: PickTarget }
  | { mode: 'edit'; drill: Drill; target: HarjoiteTarget };

/** The "where does the change go" question (#16), answered before the drill editor closes. */
interface SaveQuestion {
  edited: Drill;
  target: HarjoiteTarget;
  options: PracticeSaveChoice[];
  resolve: (ok: boolean) => void;
}

export default function SessionEditor({ session, isNew, aiDraft, planPhoto, resumed, onDraftChange, onSave, onDelete, onClose }: SessionEditorProps) {
  const { t, i18n } = useTranslation();
  const { showToast: showAnyToast, dismissToast } = useToast();
  // The editor's Kumoa toasts belong to this draft: they go when the editor closes (save, cancel,
  // delete), so a stale Kumoa never stays up doing nothing (verifier S2).
  const undoToastIds = useRef(new Set<string>());
  const showToast = useCallback<typeof showAnyToast>(
    (message, type, options) => {
      const id = showAnyToast(message, type, options);
      if (id && options?.action) undoToastIds.current.add(id);
      return id;
    },
    [showAnyToast],
  );
  useEffect(() => {
    const ids = undoToastIds.current;
    return () => {
      for (const id of ids) dismissToast?.(id);
      ids.clear();
    };
  }, [dismissToast]);
  const [draft, setDraft] = useState<TrainingSession>(resumed?.draft ?? session);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<'discard' | 'delete' | 'empty' | null>(null);
  const [picking, setPicking] = useState<PickTarget | null>(null);
  const [drillEdit, setDrillEdit] = useState<DrillEdit | null>(null);
  const [question, setQuestion] = useState<SaveQuestion | null>(null);
  const [groupsOf, setGroupsOf] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  // r5: the time and place sheet, the ⋯ menu (r25: only "Poista harjoitustapahtuma"), the share sheet.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /**
   * T28 "D" (owner 2026-12-19): ONE selection mode, started by a long press on a row (that row
   * ticked) or by "Valitse"; its bar removes the ticked rows or makes them rastit. It replaced the
   * r28 delete mode and the r35 "Valitse rasteiksi" mode.
   */
  const selection = useSelection();
  const selecting = selection.active;
  /** The rasti set whose ⋯ menu ("Pura rastit") is open. */
  const [setMenuOf, setSetMenuOf] = useState<string | null>(null);
  const setMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [setMenuPlaced, setSetMenuPlaced] = useState<{ of: string; place: SetMenuPlace } | null>(null);
  const setMenuPlace = setMenuPlaced && setMenuPlaced.of === setMenuOf ? setMenuPlaced.place : null;
  // T30 (owner 2026-12-19): the set's ⋯ can sit at the left (the header wraps at large text), so the
  // menu is placed by measuring when it mounts: right-aligned to ⋯, clamped inside the screen, above ⋯
  // when the scroll area has no room below. It stays invisible until placed (no flash at a wrong place).
  const setMenuRef = useCallback(
    (menu: HTMLDivElement | null) => {
      const button = setMenuButtonRef.current;
      if (!menu || !button || !setMenuOf) return;
      setSetMenuPlaced({ of: setMenuOf, place: placeSetMenu(button, menu) });
    },
    [setMenuOf],
  );
  const [sharing, setSharing] = useState(false);

  const { drills, save: saveDrill } = useDrills();
  const starterDrills = useMemo(() => getStarterDrills(i18n?.language), [i18n?.language]);
  const library = useMemo(() => [...drills, ...starterDrills], [drills, starterDrills]);
  // U12: each harjoite row names its drill's own type ("Pienpeli", "Rondo"), not a bare "Harjoite".
  const categoryOf = useMemo(() => new Map(library.map((d) => [d.id, d.category])), [library]);
  const kindLabelOf = (b: TrainingBlock): string | undefined => {
    const c = b.type === 'activity' && b.drillId ? categoryOf.get(b.drillId) : undefined;
    return c && c !== 'other' ? categoryLabel(t, c) : undefined;
  };
  const teams = usePracticeTeams();
  // The practice's age group (#31): the age filters of the picker and the theme list start on it.
  const practiceAge = useMemo(() => practiceAgeOf(teams, draft.teamId, i18n?.language), [teams, draft.teamId, i18n?.language]);
  // The whole age group (#2): the master roster.
  const roster = useTrainingRoster();
  const { attendanceEnabled, levels, playerLevels, schedule, update: updateTrainingSettings } = useTrainingSettings();
  const { data: personnel = [] } = usePersonnel();
  const venues = useKnownVenues(null);
  const { sessions } = useTrainingSessions();
  const others = useMemo(() => sessions.filter((s) => s.id !== session.id), [sessions, session.id]);
  // The places of the practice slots (#26) are chips too: a practice planned from a slot shows its place selected.
  const placeOptions = useMemo(
    () =>
      sessionPlaceOptions(others, [
        ...schedule.slots.flatMap((x) => (x.location ? [x.location] : [])),
        ...venues.map((v) => v.name),
      ]).slice(0, PLACE_CHIPS_MAX),
    [others, venues, schedule.slots],
  );
  const themeOptions = useMemo(
    () => sessionThemeOptions(others, DRILL_FOCUS_TAGS.map((tag) => t(`training.focus.${tag}`, tag))),
    [others, t],
  );
  // The summary card's themes (owner r24): the chosen theme first, then the most used up to
  // THEME_CHIPS_COMPACT in one row that scrolls sideways; "Lisää teemoja…" opens every theme chip,
  // wrapped, with the field to type a new one.
  const [themesOpen, setThemesOpen] = useState(false);
  const chosenTheme = draft.theme?.trim() ?? '';
  const shownThemes = themesOpen
    ? [...(chosenTheme && !themeOptions.some((x) => sameText(x, chosenTheme)) ? [chosenTheme] : []), ...themeOptions]
    : [...(chosenTheme ? [chosenTheme] : []), ...themeOptions.filter((x) => !sameText(x, chosenTheme))].slice(0, THEME_CHIPS_COMPACT);
  // "+ New" place: the text field. Open from the start when the stored place is not a chip.
  const [newPlace, setNewPlace] = useState(() => !!draft.location?.trim() && !placeOptions.some((p) => sameText(p, draft.location)));

  // The practice's sport (owner r18): the coach's "Laji" pick while the practice is open, else its team's,
  // else the sport most of its drawings are on, else the coach's main sport (a coach whose only team is
  // a futsal team gets futsal practices). Not stored (training_sessions has no column for it): the
  // drills carry their own sport, and this is only the default for new drills, the picker and the AI.
  const sports = useCoachSports();
  const [sportPick, setSportPick] = useState<GameType | null>(null);
  const gameType: GameType = sportPick ?? practiceSport(teams, draft.teamId, sessionDrawings(draft.blocks), sports.main);
  // The theme list offers the practice's sport's starter drills (futsal: the indoor ones on the futsal floor).
  const sportStarters = useMemo(() => starterDrillsFor(i18n?.language, gameType), [i18n?.language, gameType]);
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster]);
  const pool = useMemo(() => groupPool(rosterIds, draft.attendance, attendanceEnabled), [rosterIds, draft.attendance, attendanceEnabled]);
  const sizingPlayers = draft.expectedCount ?? pool.length;
  const names = useMemo(() => new Map(roster.map((p) => [p.id, p.nickname || p.name])), [roster]);
  const playerName = useCallback((id: string) => names.get(id) ?? '?', [names]);

  /**
   * "Treeniaika toistuu viikoittain" (#26): on when the practice is on a slot (same
   * weekday and start). Turned on by the coach, saving the practice also saves
   * its weekday, time, length and place as a slot (or updates the slot it is
   * on); turned off, the slot it was on goes. Untouched, no slot changes.
   */
  const initialSlot = useMemo(() => matchingSlot(schedule.slots, session), [schedule.slots, session]);
  const [repeatChoice, setRepeatChoice] = useState<boolean | null>(resumed?.repeat ?? null);
  // r5: a NEW practice starts with the switch off, also on a slot day (it used to show on there,
  // so a practice planned from a slot read as if this one practice made the slot). An existing
  // practice on a slot shows on.
  const draftSlot = matchingSlot(schedule.slots, draft);
  const repeat = repeatChoice ?? (!isNew && !!draftSlot);

  const set = <K extends keyof TrainingSession>(key: K, value: TrainingSession[K]) => setDraft((d) => ({ ...d, [key]: value }));
  // Every change of the order keeps the rasti sections whole (a section is adjacent rastit, tidyRastit).
  const setBlocks = useCallback(
    (update: (blocks: TrainingBlock[]) => TrainingBlock[]) => setDraft((d) => ({ ...d, blocks: tidyRastit(update(d.blocks)) })),
    [],
  );
  // P: the rows reorder by their drag handle (⋮⋮).
  const { listRef: reorderListRef, handle: reorderHandle } = useDragReorder<HTMLOListElement>({
    count: draft.blocks.length,
    onMove: (from, to) => movePlanRows({ kind: 'drag', from, to }),
  });
  // Round 2: "Järjestä vetämällä tästä" once on this device, by the first row's handle; the first
  // drag (or a tap on a handle or on the hint) puts it away for good.
  const [dragHintOpen, dismissDragHint] = useDragHint();
  const dragHandle = useMemo(
    () =>
      dragHintOpen
        ? {
            ...reorderHandle,
            onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
              dismissDragHint();
              reorderHandle.onPointerDown(e);
            },
          }
        : reorderHandle,
    [dragHintOpen, dismissDragHint, reorderHandle],
  );

  // The AI funnel (phase 1 "A"): "Ei harjoitetta" rows, "Luo harjoite (AI)", "Luo kaikki (AI)".
  const funnel = useAiRowFunnel({
    blocks: draft.blocks,
    setBlocks,
    photo: planPhoto,
    breaks: aiDraft?.breakIds,
    theme: draft.theme,
    age: practiceAge?.range.max,
    gameType,
    saveDrill,
  });

  // A new practice that opens with harjoitteet in it (from a theme, a photo, the library) is work already.
  const dirty = JSON.stringify(draft) !== JSON.stringify(session) || repeatChoice !== null || (isNew && (!!aiDraft || session.blocks.length > 0)) || !!resumed;
  // Written at every change, not on leaving: a phone that ends the app gives no last moment to save.
  useEffect(() => {
    onDraftChange?.(dirty ? { draft, repeat: repeatChoice } : null);
  }, [dirty, draft, repeatChoice, onDraftChange]);
  const covered = !!confirm || !!picking || !!groupsOf || !!drillEdit || suggesting || funnel.asking || settingsOpen || sharing;
  const endSelecting = selection.end;
  // A rasti's minutes change every rasti of its section (they rotate on one signal).
  const replaceBlock = (block: TrainingBlock) =>
    setBlocks((bs) => {
      const index = bs.findIndex((b) => b.id === block.id);
      const old = bs[index];
      const replaced = bs.map((b) => (b.id === block.id ? block : b));
      return old && old.type === 'activity' && old.rasti && old.minutes !== block.minutes ? withRastiMinutes(replaced, index, block.minutes) : replaced;
    });

  // Rastit (r35 T20): the coach picks them (the selection's "Rasteiksi"); there is no automatic suggestion.
  const sections = useMemo(() => rastiSections(draft.blocks), [draft.blocks]);
  /**
   * Kumoa after an edit that changed a set (rules 6, 9e, 9f): the whole plan from before the edit
   * comes back when nothing has changed since; otherwise `fallback` (or nothing).
   */
  const restoreIfUnchanged = (before: TrainingBlock[], after: TrainingBlock[], fallback?: (bs: TrainingBlock[]) => TrainingBlock[]) =>
    setDraft((d) =>
      JSON.stringify(d.blocks) === JSON.stringify(after) ? { ...d, blocks: before } : fallback ? { ...d, blocks: tidyRastit(fallback(d.blocks)) } : d,
    );
  const showSetEnded = (before: TrainingBlock[], after: TrainingBlock[]) =>
    showToast(t('training.rasti.ended', 'Stations removed: only one was left.'), 'info', {
      action: { label: t('training.session.undoRemove', 'Undo'), onClick: () => restoreIfUnchanged(before, after) },
    });
  /** A drag or ↑ / ↓ (rule 9 a-c): no row lands inside a set; a set left with one rasti ends, with Kumoa. */
  const movePlanRows = (move: PlanMove) => {
    const before = draft.blocks;
    const after = movePlan(before, move);
    if (after === before) return;
    setDraft((d) => ({ ...d, blocks: after }));
    if (endedSets(before, after).length > 0) showSetEnded(before, after);
    // r38 A27: a drag can carry a row further than meant (the list scrolls along): Kumoa puts it back.
    else if (move.kind === 'drag')
      showToast(t('training.session.movedRow', 'Moved: {{name}}', { name: blockName(t, before[move.from]) }), 'info', {
        durationMs: UNDO_TOAST_MS,
        action: { label: t('training.session.undoRemove', 'Undo'), onClick: () => restoreIfUnchanged(before, after) },
      });
  };
  /** The ticked rows still in the plan, in plan order (an id that left the plan never counts). */
  const pickedBlocks = draft.blocks.filter((b) => selection.picked.includes(b.id));
  const pickedIds = pickedBlocks.map((b) => b.id);
  /**
   * Why "Rasteiksi" is off (T28 "D"): 2-6 rows, none a break or an empty row. Null when it is on.
   * With nothing ticked yet ("Valitse"), the line says what to do.
   */
  const rastiReason =
    pickedBlocks.length === 0
      ? t('training.select.reasonNone', 'Press the drills you want to select.')
      : pickedBlocks.some((b) => b.type === 'activity' && b.phase === 'break')
        ? t('training.select.reasonBreak', "A break can't be a station.")
        : pickedBlocks.some((b) => !isRastiEligible(b))
          ? t('training.select.reasonEmpty', "An empty row can't be a station.")
          : pickedBlocks.length < TRAINING_LIMITS.STATIONS_MIN
            ? t('training.select.reasonMin', 'Stations need at least 2.')
            : pickedBlocks.length > TRAINING_LIMITS.STATIONS_MAX
              ? t('training.rasti.selectMax', '6 stations at most.')
              : null;
  const canMark = rastiReason === null;
  /** "Rasteiksi" (rules 4-6): one new set; Kumoa puts the plan back, or only removes the marks. */
  const markPicked = () => {
    if (!canMark) {
      // T36: the reason as a short note, only when the coach presses the button that is off.
      if (rastiReason) showToast(rastiReason, 'info');
      return;
    }
    const before = draft.blocks;
    const after = markSelection(before, pickedIds);
    endSelecting();
    if (after === before) return;
    const first = after.find((b) => pickedIds.includes(b.id));
    const newId = first?.type === 'activity' ? first.rasti?.section : undefined;
    setDraft((d) => ({ ...d, blocks: after }));
    // A set the marking took apart (some of its rastit picked, the rest left alone) is named in the toast.
    const pickedSet = new Set(pickedIds);
    const dissolved = endedSets(before, after).some((id) =>
      before.some((b) => b.type === 'activity' && b.rasti?.section === id && !pickedSet.has(b.id)),
    );
    // r38 A16: the toast says the set's rounds, and any minute the even split had to round away.
    const marked = after.filter((b) => b.type === 'activity' && newId && b.rasti?.section === newId);
    const roundMin = marked[0]?.minutes ?? 0;
    const diff = marked.length * roundMin - pickedBlocks.reduce((sum, b) => sum + b.minutes, 0);
    const rounds = diff === 0
      ? t('training.rasti.markedRounds', 'Stations: {{n}} × {{min}} min.', { n: marked.length, min: roundMin })
      : t('training.rasti.markedRoundsDiff', 'Stations: {{n}} × {{min}} min. Length changed by {{diff}} min.', {
          n: marked.length,
          min: roundMin,
          diff: diff > 0 ? `+${diff}` : `\u2212${-diff}`,
        });
    const message = dissolved ? `${rounds} ${t('training.rasti.markedEndedTail', 'The earlier stations were taken apart.')}` : rounds;
    showToast(message, 'info', {
      durationMs: UNDO_TOAST_MS,
      action: {
        label: t('training.session.undoRemove', 'Undo'),
        onClick: () => restoreIfUnchanged(before, after, newId ? (bs) => unmarkRastit(bs, newId) : undefined),
      },
    });
  };
  /**
   * "Poista" (T28 "D"): the ticked rows leave the plan; "Poistettu: <name>" with Kumoa, which puts
   * the plan back while nothing changed since, otherwise each removed row back in its place.
   */
  const deletePicked = () => {
    if (pickedBlocks.length === 0) return;
    const before = draft.blocks;
    const ids = new Set(pickedIds);
    const names = pickedBlocks.map((b) => blockName(t, b));
    const after = tidyRastit(before.filter((b) => !ids.has(b.id)));
    setDraft((d) => ({ ...d, blocks: after }));
    endSelecting();
    const removed =
      names.length === 1
        ? t('training.select.removedOne', 'Removed: {{name}}', { name: names[0] })
        : names.length === 2
          ? t('training.select.removedTwo', 'Removed: {{a}} and {{b}}', { a: names[0], b: names[1] })
          : t('training.select.removedMany', 'Removed: {{name}} and {{n}} more', { name: names[0], n: names.length - 1 });
    // A set left with one rasti ended: said in the same toast, and the same Kumoa brings it back.
    const message = endedSets(before, after).length > 0 ? `${removed}. ${t('training.rasti.ended', 'Stations removed: only one was left.')}` : removed;
    showToast(message, 'info', {
      durationMs: UNDO_TOAST_MS,
      action: {
        label: t('training.session.undoRemove', 'Undo'),
        onClick: () => restoreIfUnchanged(before, after, (bs) => restoreRemoved(bs, before, ids)),
      },
    });
  };
  /** "Pura rastit" (behind the set's ⋯): the rows stay as ordinary harjoitteet; Kumoa marks them again. */
  const unmarkSet = (sectionId: string) => {
    setSetMenuOf(null);
    const before = draft.blocks;
    const after = tidyRastit(unmarkRastit(before, sectionId));
    setDraft((d) => ({ ...d, blocks: after }));
    showToast(t('training.rasti.unmarked', 'Stations unmarked.'), 'info', {
      durationMs: UNDO_TOAST_MS,
      action: {
        label: t('training.session.undoRemove', 'Undo'),
        onClick: () => restoreIfUnchanged(before, after, (bs) => remarkRastit(bs, before, sectionId)),
      },
    });
  };
  /** A long press on a row's picture or name (500 ms) starts the selection with that row ticked. */
  const longPress = useLongPress({
    enabled: !selecting && !covered && !menuOpen && !setMenuOf,
    itemSelector: '[data-block-id]',
    idAttr: 'data-block-id',
    pressSelector: '[data-press-area]',
    onLongPress: (id) => selection.start(id),
  });
  const changePart = (blockId: string, change: (b: GroupsBlock) => GroupsBlock) =>
    setBlocks((bs) => bs.map((b) => (b.id === blockId && b.type === 'groups' ? change(b) : b)));

  /** X / Escape: closes a menu, the selection or a question first, asks before dropping changes. */
  const requestClose = useCallback(() => {
    if (setMenuOf) setSetMenuOf(null);
    else if (menuOpen) setMenuOpen(false);
    else if (selecting) endSelecting();
    else if (confirm) setConfirm(null);
    else if (dirty) setConfirm('discard');
    else onClose();
  }, [confirm, dirty, menuOpen, onClose, selecting, endSelecting, setMenuOf]);
  useEscapeToClose(!covered, requestClose);
  // Device back (Treenit back fix): every internal step owns a history entry
  // pushed when it opens, so a back never has to re-push one (some Android
  // WebViews drop that, and the next back left the app). The editor's own entry
  // only ever closes a clean editor; the safety net below is unreachable while
  // the unsaved-changes step holds its entry.
  useModalHardwareBack(true, () => {
    if (dirty) {
      setConfirm('discard');
      return true;
    }
    onClose();
  });
  // Unsaved changes: back asks "Hylätäänkö muutokset?" first. Only while nothing
  // is on top, so the question never jumps ahead of an open sheet or step.
  useHardwareBackSubLevel(dirty && !covered && !menuOpen && !setMenuOf && !question, () => setConfirm('discard'));
  // The ⋯ menu (above the unsaved-changes step): back closes it first.
  useHardwareBackSubLevel(menuOpen, () => setMenuOpen(false));
  // A rasti set's ⋯ menu (logic review D): back closes it before anything else.
  useHardwareBackSubLevel(!!setMenuOf, () => setSetMenuOf(null));
  // The selection (T28 "D", above the unsaved-changes step): back ends it with no change.
  useHardwareBackSubLevel(selecting && !covered, endSelecting);

  const total = blocksTotalMinutes(draft.blocks);
  const planned = draft.durationMinutes;
  const full = draft.blocks.length >= TRAINING_LIMITS.BLOCKS_MAX;

  const addBlock = (block: TrainingBlock) => setBlocks((bs) => (bs.length >= TRAINING_LIMITS.BLOCKS_MAX ? bs : [...bs, block]));

  /** A drill (picked, or just designed and saved to the library) into its place in the practice. */
  const place = (target: PickTarget, drill: Drill) => {
    if (target.kind === 'block') {
      addBlock(activityFromDrill(drill));
      return;
    }
    if (target.kind === 'replace') {
      // r35 rule 9d: the new drill keeps the row's id, minutes and rasti mark.
      setBlocks((bs) => bs.map((b) => (b.id === target.blockId && b.type === 'activity' ? replaceKeepingPlace(b, activityFromDrill(drill)) : b)));
      return;
    }
    changePart(target.blockId, (b) =>
      target.itemId === null
        ? addPartDrill(b, drill)
        : updatePartDrill(b, setPartDrillCopy(b.drills.find((d) => d.id === target.itemId) ?? b.drills[0], drill)),
    );
  };

  // r38 B1: adding drills keeps the picker open; each one added in this visit can be taken out again.
  const pickedBlockIds = useRef(new Map<string, string>());
  const pick = (drill: Drill) => {
    const target = picking;
    if (target?.kind === 'block') {
      if (draft.blocks.length >= TRAINING_LIMITS.BLOCKS_MAX) return;
      const block = activityFromDrill(drill);
      pickedBlockIds.current.set(drill.id, block.id);
      addBlock(block);
      return;
    }
    setPicking(null);
    if (target) place(target, drill);
  };
  const unpick = (drill: Drill) => {
    const id = pickedBlockIds.current.get(drill.id);
    if (!id) return;
    pickedBlockIds.current.delete(drill.id);
    setBlocks((bs) => tidyRastit(bs.filter((b) => b.id !== id)));
  };

  /** "New drill" (#16): the drill editor in place; saving puts it in the library and here. */
  const startNewDrill = (target: PickTarget) => {
    setPicking(null);
    setDrillEdit({ mode: 'new', drill: newDrill(gameType), target });
  };

  /** The harjoite a target points at (for editing). */
  const itemOf = (target: HarjoiteTarget): PracticeItem | null => {
    const block = draft.blocks.find((b) => b.id === target.blockId);
    if (!block) return null;
    if (target.kind === 'block') return block.type === 'activity' ? block : null;
    return block.type === 'groups' ? (block.drills.find((d) => d.id === target.itemId) ?? null) : null;
  };

  const startEdit = (target: HarjoiteTarget) => {
    const item = itemOf(target);
    if (item) setDrillEdit({ mode: 'edit', drill: drillForEditing(item, library, gameType), target });
  };

  /** Put an edited harjoite back in its place. */
  const putItem = (target: HarjoiteTarget, item: PracticeItem) => {
    if (target.kind === 'block') {
      setBlocks((bs) => bs.map((b) => (b.id === target.blockId && b.type === 'activity' ? { ...b, ...item } : b)));
      return;
    }
    changePart(target.blockId, (b) => {
      const current = b.drills.find((d) => d.id === target.itemId);
      return current ? updatePartDrill(b, { ...current, ...item }) : b;
    });
  };

  const saveFromDrillEditor = async (drill: Drill): Promise<boolean> => {
    const edit = drillEdit;
    if (!edit) return false;
    if (edit.mode === 'new') {
      const saved = await saveDrill(drill);
      if (!saved) {
        showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
        return false;
      }
      place(edit.target, saved);
      return true;
    }
    const item = itemOf(edit.target);
    if (!item) return false;
    // The editor stays open until the coach answers where the change goes.
    return new Promise<boolean>((resolve) =>
      setQuestion({ edited: drill, target: edit.target, options: saveChoicesFor(item, drills), resolve }),
    );
  };

  const answer = async (choice: PracticeSaveChoice | null) => {
    const q = question;
    setQuestion(null);
    if (!q) return;
    const item = choice ? itemOf(q.target) : null;
    if (!choice || !item) {
      q.resolve(false);
      return;
    }
    const result = applyPracticeSave(item, q.edited, choice);
    if (result.libraryDrill && !(await saveDrill(result.libraryDrill))) {
      showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
      q.resolve(false);
      return;
    }
    putItem(q.target, result.item);
    q.resolve(true);
  };

  /** A new groups part reuses the previous part's groups (names, coaches, players): made once per practice. */
  const addGroupsPart = () => {
    const previous = [...draft.blocks].reverse().find((b): b is GroupsBlock => b.type === 'groups');
    addBlock(newGroupsBlock('same', 3, undefined, previous?.groups));
  };

  const groupsBlock = draft.blocks.find((b): b is GroupsBlock => b.id === groupsOf && b.type === 'groups');
  const saveGroups = (edited: GroupsBlock) => {
    const block = groupsBlock;
    setGroupsOf(null);
    if (!block) return;
    // Players away today keep their place in the stored groups for next time.
    const here = new Set(pool);
    const away = (i: number) => (block.groups[i]?.playerIds ?? []).filter((id) => !here.has(id) && rosterIds.includes(id));
    replaceBlock({ ...edited, groups: edited.groups.map((g, i) => ({ ...g, playerIds: [...g.playerIds, ...away(i)] })) });
  };

  /**
   * A drill removed by mistake comes back with Undo (E3): the toast puts it back
   * at its place. Saving is still the coach's, so nothing is lost before Save.
   * r25: removed from the harjoite's own editor ("Poista treenistä") or a break's bin.
   */
  const removeBlock = (id: string) => {
    const index = draft.blocks.findIndex((b) => b.id === id);
    const removed = draft.blocks[index];
    if (!removed) return;
    const before = draft.blocks;
    const after = tidyRastit(before.filter((b) => b.id !== id));
    setDraft((d) => ({ ...d, blocks: after }));
    const text =
      removed.type === 'activity' && removed.phase === 'break'
        ? t('training.session.removedBreak', 'Break removed')
        : t('training.session.removedDrill', 'Drill removed');
    const reinsert = (bs: TrainingBlock[]) => restoreRemoved(bs, before, [removed.id]);
    // r35 rule 9f: a removal that changed a set comes back whole (the snapshot) while nothing changed since.
    const changedSet = setsChanged(before, after);
    const ended = endedSets(before, after).length > 0;
    showToast(ended ? t('training.rasti.ended', 'Stations removed: only one was left.') : text, 'info', {
      durationMs: UNDO_TOAST_MS,
      action: {
        label: t('training.session.undoRemove', 'Undo'),
        onClick: () => (changedSet ? restoreIfUnchanged(before, after, reinsert) : setBlocks(reinsert)),
      },
    });
  };

  /**
   * "Jaa aika tasan" (#29b): the practice's length over its harjoitteet in
   * whole 5-minute steps (`splitBlocksEvenly`); only this practice changes,
   * and Undo in the toast puts the minutes back.
   */
  /** The library drills already in the practice: the theme list shows them as "jo harjoitustapahtumassa". */
  const inPracticeIds = useMemo(() => new Set(sessionDrillIds(draft.blocks)), [draft.blocks]);

  // r35 rule 10: only when every split row gets at least a minute.
  const canSplit = canSplitEvenly(draft.blocks, planned);
  /**
   * "Jaa aika tasan" by the total (r25: not in ⋯). r28 O6 (owner 2026-12-17): ALWAYS while a split is
   * possible - also when the total already matches the length, to even out 25/20/20/25 = 90/90.
   */
  const offerSplit = canSplit;
  /** r25: another practice (not cancelled) on the same day at the same start time - allowed, with a quiet note. */
  const sameTime = useMemo(
    () => !!draft.startTime && others.some((x) => x.date === draft.date && x.startTime === draft.startTime && x.status !== 'cancelled'),
    [others, draft.date, draft.startTime],
  );
  const splitTime = () => {
    const before = new Map(draft.blocks.map((b) => [b.id, b]));
    // A split that changes nothing shows no toast: an identical Kumoa toast would replace the
    // earlier one, and its Kumoa would then restore these same minutes (verifier S1).
    const next = splitBlocksEvenly(draft.blocks, planned ?? 0);
    if (next.every((b, i) => b.minutes === draft.blocks[i]?.minutes) && next.length === draft.blocks.length) return;
    setBlocks((bs) => splitBlocksEvenly(bs, planned ?? 0));
    showToast(t('training.session.splitDone', 'Time split evenly.'), 'info', {
      action: {
        label: t('training.session.undoRemove', 'Undo'),
        // Only the minutes go back: a harjoite added or removed since stays as it is.
        onClick: () =>
          setBlocks((bs) =>
            bs.map((b) => {
              const old = before.get(b.id);
              return old && b.type === 'activity' && old.type === 'activity' ? { ...b, minutes: old.minutes } : b;
            }),
          ),
      },
    });
  };

  /** A practice with no drills asks first (E7): it used to be saved silently as "0 drills". */
  const requestSave = () => {
    if (draft.blocks.length === 0) setConfirm('empty');
    else void save();
  };

  const save = async () => {
    setConfirm(null);
    endSelecting();
    setSaving(true);
    const clean = (s?: string) => s?.trim() || undefined;
    const { location: _l, theme: _t, ...rest } = draft;
    const location = clean(draft.location);
    const theme = clean(draft.theme);
    const ok = await onSave({
      ...rest,
      ...(location ? { location: location.slice(0, TRAINING_LIMITS.SHORT_TEXT_MAX) } : {}),
      ...(theme ? { theme: theme.slice(0, TRAINING_LIMITS.SHORT_TEXT_MAX) } : {}),
      blocks: draft.blocks.map((b) => (b.type === 'activity' && !b.drillId ? { ...b, title: b.title?.trim() || undefined } : b)),
    });
    if (ok && repeatChoice !== null) await saveRepeat({ ...draft, location: location ?? '' });
    setSaving(false);
    if (ok) onClose();
  };

  /** The slot change the "Treeniaika toistuu viikoittain" switch asked for, after the practice saved. */
  const saveRepeat = async (saved: TrainingSession) => {
    let slots = schedule.slots;
    if (repeatChoice) {
      const slot = slotFromSession(saved, matchingSlot(slots, saved)?.id ?? initialSlot?.id ?? newTrainingId('slot'));
      if (!slot) return;
      slots = upsertSlot(slots, slot);
    } else {
      // Off: only a switch that showed on when opened removes a slot; a new practice turned on and
      // back off leaves the slot it happens to be on alone.
      if (isNew) return;
      // The slot the switch showed (the practice's own now, else the one it was on when opened).
      const shown = matchingSlot(slots, saved) ?? initialSlot;
      if (!shown) return;
      slots = slots.filter((x) => x.id !== shown.id);
    }
    if (!(await updateTrainingSettings({ slots: slots.length > 0 ? slots : undefined }))) {
      showToast(t('training.slots.repeatFailed', 'The practice session was saved, but its practice slot was not. Try again in the training settings.'), 'error');
    }
  };

  const confirmDelete = async () => {
    setConfirm(null);
    if (!onDelete) return;
    if (await onDelete(draft.id)) onClose();
  };

  const free = planned !== undefined ? planned - total : 0;
  const balance =
    planned === undefined || planned === total
      ? null
      : total < planned
        ? t('training.session.minutesFree', '{{n}} min free', { n: planned - total })
        : t('training.session.minutesOver', '{{n}} min over', { n: total - planned });

  const totalText =
    planned === undefined
      ? minutesText(t, total)
      : t('training.session.totalOfPlanned', '{{total}} / {{planned}} min', { total, planned });

  // r5: each row's clock time; the free-time row starts where the drills end.
  const timeline = useMemo(() => sessionTimeline(draft.blocks, draft.startTime), [draft.blocks, draft.startTime]);
  const startMinute = clockToMinutes(draft.startTime);
  const whenText = (() => {
    const day = new Intl.DateTimeFormat(i18n?.language || undefined, { weekday: 'short', day: 'numeric', month: 'numeric' }).format(
      new Date(`${draft.date}T12:00:00`),
    );
    const date = day.charAt(0).toLocaleUpperCase() + day.slice(1);
    // Final review S10: the date and the time range each stay whole (the range broke after its dash).
    if (startMinute === null) return <span className="whitespace-nowrap">{date}</span>;
    return (
      <>
        <span className="whitespace-nowrap">{date} ·</span>{' '}
        <span className="whitespace-nowrap">{`${minutesToClock(startMinute)}–${minutesToClock(startMinute + (planned ?? total))}`}</span>
      </>
    );
  })();
  const teamName = practiceTeamName(teams, draft.teamId);
  /** "Viimeksi: …" (r5): the "Mitä seuraavaksi?" note of the latest practice before this one. */
  const lastNote = useMemo(() => {
    const key = (x: Pick<TrainingSession, 'date' | 'startTime'>) => `${x.date} ${x.startTime || '99:99'}`;
    const mine = key(draft);
    return others
      .filter((x) => x.nextNote?.trim() && key(x) < mine)
      .sort((x, y) => key(y).localeCompare(key(x)))[0]?.nextNote?.trim();
  }, [others, draft]);

  // Theme chips (r5): the chosen theme first when it is not one of the chips; "+ Teema" types a new one.

  const coachName = useCallback((id: string) => personnel.find((p) => p.id === id)?.name, [personnel]);

  /** "+ Tauko" (r5): a 5-minute drinks break at the end. */
  const addBreak = () => addBlock({ ...freeBlock('', BREAK_MINUTES), phase: 'break' });

  return (
    <>
      <TrainingModal
        title={t('training.session.editorTitle', 'Practice session')}
        onClose={requestClose}
        // Fix A (r5 mockup 3a): "<" before the title; it asks before leaving unsaved changes, like back.
        back
        closeLabel={t('common.back', 'Back')}
        closeTestId="session-cancel"
        zClass={Z_LAYER.modal}
        testId="session-editor"
        covered={covered}
        actions={
          // T28 "D": the share and ⋯ step aside while the selection is on (one thing at a time). T31: they
          // fade but keep their room, so the title does not rewrap and the list below does not move.
          <div
            className={`relative flex items-center ${SELECT_FADE} ${selecting ? 'opacity-0' : ''}`}
            aria-hidden={selecting || undefined}
            inert={selecting || undefined}
            data-testid="session-actions"
          >
            {draft.blocks.length > 0 && (
              <button
                type="button"
                onClick={() => setSharing(true)}
                aria-label={t('training.session.share', 'Share')}
                className={`${iconButtonEditStyle} s1-raised mr-2 h-11 w-11 text-ink!`}
                data-testid="session-share"
              >
                <HiOutlineShare className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            {/* r25: "Jaa aika tasan" sits by the total and a harjoite is removed from its own editor
                (a break by its bin), so ⋯ holds only the rare "Poista harjoitustapahtuma"; a new
                practice has nothing to delete, so no ⋯. */}
            {!isNew && onDelete && (
              <>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label={t('training.session.menu', 'More')}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className={`${iconButtonEditStyle} s1-raised h-11 w-11 text-ink!`}
                  data-testid="session-menu"
                >
                  <HiOutlineEllipsisVertical className="h-6 w-6" aria-hidden="true" />
                </button>
                {menuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setMenuOpen(false)} />
                    <div role="menu" className={`${popoverMenuStyle} top-12 w-[min(300px,calc(100vw-32px))]`} data-testid="session-menu-list">
                      <button
                        type="button"
                        role="menuitem"
                        className={`${popoverItemStyle} min-h-14! py-2 text-loss!`}
                        onClick={() => {
                          setMenuOpen(false);
                          setConfirm('delete');
                        }}
                        data-testid="session-delete"
                      >
                        <HiOutlineTrash className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block">{t('training.session.delete', 'Delete practice session')}</span>
                          <span className="block text-[13px] font-normal leading-snug text-ink-3">{t('training.session.menuDeleteHint', 'Asks you first')}</span>
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        }
        footer={
          selecting ? (
            // T28 "D": the selection's own bar replaces Save while the mode is on. T36 (owner 2026-12-20): ONE
            // row, the same height as the Save bar (56 px buttons); "✕ N valittu" sits in the time card.
            <SelectionBar className={modalStickyBarStyle} reason={rastiReason} reasonId="session-select-reason">
              <button
                type="button"
                onClick={deletePicked}
                disabled={pickedBlocks.length === 0}
                className={`${secondaryButtonStyle} min-h-14 min-w-0 flex-1 gap-[6px]! px-[14px]! whitespace-nowrap`}
                data-testid="selection-delete"
              >
                <HiOutlineTrash className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                {t('training.select.delete', 'Remove')}
              </button>
              {/* Off = aria-disabled (still focusable), never a dead grey button: a press says why in a short
                  note (T36: no standing hint line), and screen readers get the reason as its description. */}
              <button
                type="button"
                onClick={markPicked}
                aria-disabled={!canMark}
                aria-describedby={canMark ? undefined : 'session-select-reason'}
                className={`${primaryButtonStyle} min-h-14 min-w-0 flex-1 gap-[6px]! px-[14px]! whitespace-nowrap`}
                data-testid="selection-rasti"
              >
                <HiOutlineSquares2X2 className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                {t('training.select.toStations', 'Make stations')}
              </button>
            </SelectionBar>
          ) : (
          // r5: the drills' total against the length, and the one orange action.
          <div className={`${modalStickyBarStyle} flex items-center gap-3`} data-testid="session-total">
            <div className="min-w-0 flex-1">
              <p className="font-display font-bold leading-none tabular-nums" data-testid="session-total-minutes">
                {planned === undefined ? (
                  <span className="text-[24px] text-ink">{totalText}</span>
                ) : (
                  <>
                    <span className="text-[30px] text-ink">{total}</span>
                    <span className="text-[19px] text-ink-3">{` / ${t('training.drills.minutesShort', '{{n}} min', { n: planned })}`}</span>
                  </>
                )}
              </p>
              {balance && (
                <p className={`mt-1 text-[15px] font-medium leading-none ${free < 0 ? 'text-loss' : 'text-action'}`} data-testid="session-balance">
                  {balance}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={requestSave}
              disabled={saving}
              className={`${primaryButtonLargeFixedStyle} min-w-[46%]`}
              data-testid="session-save"
            >
              <HiCheck className="h-6 w-6" aria-hidden="true" />
              {t('training.session.saveShort', 'Save')}
            </button>
          </div>
          )
        }
      >
        {aiDraft && (
          <div className={`${cardStyle} flex flex-col gap-2`} data-testid="session-ai-draft-note">
            <p className="text-[15px] leading-snug text-ink">
              {t('training.aiPlan.draftNote', 'Made by AI from your photo. Check everything: nothing is saved until you press Save practice session.')}
            </p>
            <p className={subtextStyle} data-testid="session-ai-counts">
              {t('training.aiPlan.counts', 'Drills you have: {{matched}} · new for this practice session: {{created}}', {
                matched: aiDraft.matched,
                created: aiDraft.created,
              })}
              {aiDraft.leftOut > 0 && ` · ${t('training.aiPlan.leftOut', '{{count}} unclear parts were left out', { count: aiDraft.leftOut })}`}
            </p>
            {aiDraft.note && (
              <p className="text-[15px] leading-snug text-ink" data-testid="session-ai-note">
                {t('training.ai.note', 'AI: {{note}}', { note: aiDraft.note })}
              </p>
            )}
            {/* Polish #9: the model id only behind "Tiedot". */}
            <AiDetails t={t} testId="session-ai-details">
              {t('training.ai.model', 'Model: {{model}}', { model: aiDraft.model })}
            </AiDetails>
          </div>
        )}

        {/* r5 summary card: when (the pencil opens the time and place sheet), the theme, the minutes. */}
        <div className={`${cardStyle} flex flex-col gap-3`} data-testid="session-summary">
          {lastNote && (
            <p className="flex items-start gap-2 rounded-[12px] bg-white/[0.04] px-3 py-2 text-[14px] leading-snug text-ink-2" data-testid="session-last-note">
              <HiOutlineChatBubbleBottomCenterText className="mt-0.5 h-4 w-4 flex-shrink-0 text-action" aria-hidden="true" />
              <span className="min-w-0">
                <span className="font-semibold text-ink">{t('training.session.lastNote', 'Last time:')}</span> {lastNote}
              </span>
            </p>
          )}
          {/* The date and time (owner r24): one row, the calendar icon, the text and the pencil on one centre line. */}
          <div className="flex min-h-12 items-center gap-3" data-testid="session-when-row">
            <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-full bg-action/[0.12] text-action" aria-hidden="true">
              <HiOutlineCalendarDays className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              {/* The day is tapped to change it, as the pencil beside it. */}
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="block min-h-11 w-full rounded text-left font-display text-[22px] font-bold leading-tight tabular-nums text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="session-when"
              >
                {whenText}
              </button>
              {/* r25: two practices at the same time are allowed; the date row says so, quietly. */}
              {sameTime && (
                <p className="mt-0.5 text-[14px] font-medium leading-snug text-ink-3" data-testid="session-same-time">
                  {t('training.session.sameTime', 'Another practice at the same time')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label={t('training.session.settingsOpen', 'Change the time and place')}
              className={`${iconButtonEditStyle} s1-raised h-12 w-12 flex-shrink-0 text-action!`}
              data-testid="session-settings-open"
            >
              <HiOutlinePencil className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div
            role="group"
            aria-label={t('training.session.themeChips', 'Themes')}
            className={
              themesOpen
                ? 'flex flex-wrap items-center gap-2'
                : // One row that scrolls sideways to the card's edges; the far edge fades so a cut chip reads as "more".
                  '-mx-4 flex items-center gap-2 overflow-x-auto px-4 pr-10 no-scrollbar [mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]'
            }
            data-testid="session-theme-chips"
            data-scrolls={themesOpen ? undefined : 'true'}
          >
            {shownThemes.map((theme) => {
              const on = sameText(theme, draft.theme);
              return (
                <button
                  key={theme}
                  type="button"
                  className={`${chip(on)} ${themesOpen ? 'max-w-full truncate' : ''}`}
                  aria-pressed={on}
                  onClick={() => set('theme', on ? '' : theme)}
                  data-testid="session-theme-chip"
                >
                  {theme}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={`${linkStyle} -my-1 inline-flex min-h-11 items-center self-start whitespace-nowrap px-1 text-[15px]`}
            aria-expanded={themesOpen}
            onClick={() => {
              if (!themesOpen) requestAnimationFrame(() => document.getElementById('session-theme')?.focus());
              setThemesOpen((v) => !v);
            }}
            data-testid="session-theme-new"
          >
            {themesOpen ? t('training.session.settingsDone', 'Done') : t('training.session.themeMore', 'More themes…')}
          </button>
          {themesOpen && (
            <input
              id="session-theme"
              type="text"
              value={draft.theme ?? ''}
              maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
              onChange={(e) => set('theme', e.target.value)}
              placeholder={t('training.session.themePlaceholder', 'e.g. Passing and moving')}
              aria-label={t('training.session.theme', 'Theme')}
              className={inputBaseStyle}
              data-testid="session-theme"
            />
          )}

          {/* #29c: the drills' total against the length - orange while filling, red when over. */}
          <div className="flex items-center gap-3">
            {planned !== undefined && planned > 0 && (
              <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden="true">
                <div
                  className={`h-full rounded-full ${total > planned ? 'bg-loss' : 'bg-gradient-to-r from-action to-action-hot'}`}
                  style={{ width: `${Math.min(100, (total / planned) * 100)}%` }}
                />
              </div>
            )}
            {draft.blocks.length > 0 && (
            <span
              className={`ml-auto font-ui text-[16px] font-semibold tabular-nums whitespace-nowrap ${planned !== undefined && total > planned ? 'text-loss' : 'text-ink'}`}
              data-testid="session-blocks-total"
              data-balanced={planned === undefined || total === planned}
            >
              {totalText}
            </span>
            )}
          </div>
          {/* T28 "D" (owner 2026-12-19): "⚖ Jaa tasan" and "Valitse" as two small links under the total. Valitse
              starts the same selection as a long press on a row (the visible way in, also for the keyboard
              and screen readers). T36 (owner 2026-12-20): while the selection is on, "✕ N valittu" takes this
              row's place - both are laid in the same grid cell, so the card keeps its exact height. */}
          {draft.blocks.length > 0 && (
            <div className="-my-1 grid" data-testid="session-list-row">
              <div
                className={`col-start-1 row-start-1 flex flex-wrap items-center justify-between gap-x-3 ${SELECT_FADE} ${selecting ? 'opacity-0' : ''}`}
                aria-hidden={selecting || undefined}
                inert={selecting || undefined}
                data-testid="session-list-actions"
              >
                {offerSplit ? (
                  <button type="button" onClick={splitTime} className={LIST_LINK} data-testid="session-split">
                    <HiOutlineScale className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                    {t('training.session.splitEvenly', 'Split evenly')}
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => selection.start()}
                  aria-label={t('training.select.startLabel', 'Select drills to remove or make stations')}
                  className={LIST_LINK}
                  data-testid="session-select"
                >
                  <HiOutlineCheckCircle className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                  {t('common.select', 'Select')}
                </button>
              </div>
              {selecting && (
                <div className="col-start-1 row-start-1 flex min-w-0 items-center">
                  <SelectionHead
                    countText={t('training.select.count', '{{n}} selected', { n: pickedBlocks.length })}
                    onEnd={endSelecting}
                    endLabel={t('training.select.end', 'End the selection')}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* The selection's live regions stay mounted (empty while it is off), so the first count and the
            first reason are read out too (a region added together with its text is not). */}
        <p className="sr-only" aria-live="polite" data-testid="selection-live-count">
          {selecting ? t('training.select.count', '{{n}} selected', { n: pickedBlocks.length }) : ''}
        </p>
        <p className="sr-only" aria-live="polite" data-testid="selection-live-reason">
          {selecting && pickedBlocks.length > 0 ? (rastiReason ?? '') : ''}
        </p>

        {/* Harjoitteet (#7) as a timeline (r5): one compact row each, breaks blue, empty rows amber. */}
        <section aria-labelledby="session-blocks-title" className="flex flex-col gap-2">
          <h3 id="session-blocks-title" className="sr-only">
            {t('training.session.blocks', 'Drills')}
          </h3>
          {/* The empty state is one line (#19); its actions are right below. */}
          {draft.blocks.length === 0 && (
            <EmptyCard quiet title={t('training.session.noBlocks', 'Start from the theme or add drills one at a time.')} testId="session-no-blocks" />
          )}
          {funnel.band}
          {/* r29 O13: the harjoite list is a drill card (5 px), not the shared 22 px list. */}
          <div className={`${groupedListStyle} drill-card`} data-testid="session-list" {...longPress}>
          {draft.blocks.length > 0 && (
            <ol ref={reorderListRef} aria-describedby="session-drag-hint">
              {draft.blocks.map((b, i) => {
                const rowFunnel = funnel.rowProps(b);
                const noDrill = funnel.isNoDrill(b.id);
                const pickHere = () => setPicking({ kind: 'replace', blockId: b.id });
                const libraryButton = (
                  <button type="button" className={`${secondaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`} onClick={pickHere} data-testid="block-pick-drill">
                    <HiOutlineMagnifyingGlass className="h-4 w-4" aria-hidden="true" />
                    {t('training.session.fromLibrary', 'From the library')}
                  </button>
                );
                const section = sections.find((sec) => i >= sec.first && i <= sec.last);
                const sectionTimes =
                  section && timeline[section.first]?.startClock && timeline[section.last]?.endClock
                    ? `${timeline[section.first].startClock}–${timeline[section.last].endClock}`
                    : null;
                const sectionName = section ? setName(t, draft.blocks, section.id) : '';
                // T29 "H2" (owner 2026-12-19): ONE line - "▦ Rastit 17:40–18:10 [− 10 +] min ⋯"; at large
                // text the stepper wraps to a second line. "Pura rastit" is behind the set's own ⋯.
                const sectionHead =
                  section && section.first === i ? (
                    <li
                      key={`rasti-${section.id}`}
                      className="relative flex flex-wrap items-center gap-x-2 gap-y-0 bg-action/[0.06] py-1 pl-4 pr-1.5 before:absolute before:top-0 before:left-3 before:right-0 before:h-px before:bg-hairline first:before:hidden"
                      data-testid="rasti-section"
                    >
                      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[4px] bg-action" />
                      <span className="flex min-h-11 min-w-max flex-1 items-center gap-2">
                        <HiOutlineSquares2X2 className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
                        <span className="whitespace-nowrap text-[15px] font-bold text-action" data-testid="rasti-section-title">
                          {sectionName}
                        </span>
                        {sectionTimes && (
                          <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums text-ink-3" data-testid="rasti-section-times">
                            {sectionTimes}
                          </span>
                        )}
                      </span>
                      {/* T31: the stepper, "min" and ⋯ keep their room in the selection (the header never changes
                          height or wraps differently); they fade, and the minutes show as text in their place. */}
                      <span className="relative flex items-center">
                        <span
                          className={`flex items-center gap-1 ${SELECT_FADE} ${selecting ? 'opacity-0' : ''}`}
                          aria-hidden={selecting || undefined}
                          inert={selecting || undefined}
                          data-testid="rasti-section-controls"
                        >
                          {/* r38 A17: "3 × [5] min" says the minutes are per round; D8: one press = 1 min per round. */}
                          <span aria-hidden="true" className="whitespace-nowrap text-[14px] font-semibold tabular-nums text-ink-2" data-testid="rasti-rounds-prefix">
                            {t('training.rasti.roundsPrefix', '{{n}} ×', { n: section.last - section.first + 1 })}
                          </span>
                          <Stepper
                            value={b.minutes}
                            onChange={(n) => setBlocks((bs) => withSetMinutes(bs, section.id, n))}
                            label={t('training.rasti.perRound', 'min / round')}
                            min={1}
                            step={1}
                            testId="rasti-minutes"
                            compact
                          />
                          <span aria-hidden="true" className="whitespace-nowrap text-[14px] font-semibold text-ink-2">
                            {t('training.rasti.minShort', 'min')}
                          </span>
                          <span className="relative flex-shrink-0">
                            <button
                              ref={setMenuOf === section.id ? setMenuButtonRef : undefined}
                              type="button"
                              onClick={() => setSetMenuOf((v) => (v === section.id ? null : section.id))}
                              aria-label={
                                sectionTimes
                                  ? t('training.rasti.setMenu', '{{name}} {{times}}: more', { name: sectionName, times: sectionTimes })
                                  : t('training.rasti.setMenuNoTime', '{{name}}: more', { name: sectionName })
                              }
                              aria-haspopup="menu"
                              aria-expanded={setMenuOf === section.id}
                              className="flex h-11 w-11 items-center justify-center rounded-full text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                              data-testid="rasti-set-menu"
                            >
                              <HiOutlineEllipsisVertical className="h-6 w-6" aria-hidden="true" />
                            </button>
                            {setMenuOf === section.id && (
                              <>
                                <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setSetMenuOf(null)} />
                                {/* T30: right-aligned under ⋯ but clamped inside the screen (and above ⋯ when
                                    there is no room below); hidden for the one frame before it is placed. */}
                                <div
                                  ref={setMenuRef}
                                  role="menu"
                                  className={`${popoverMenuStyle} ${setMenuPlace?.above ? 'bottom-11' : 'top-11'} w-[min(280px,calc(100vw-32px))] ${setMenuPlace ? '' : 'invisible'}`}
                                  style={setMenuPlace ? { right: 'auto', left: setMenuPlace.left } : undefined}
                                  data-testid="rasti-set-menu-list"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className={`${popoverItemStyle} min-h-14! py-2`}
                                    onClick={() => unmarkSet(section.id)}
                                    data-testid="rasti-unmark"
                                  >
                                    <HiXMark className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                                    <span className="min-w-0">
                                      <span className="block">{t('training.rasti.unmark', 'Unmark stations')}</span>
                                      <span className="block text-[13px] font-normal leading-snug text-ink-3">
                                        {t('training.rasti.unmarkHint', 'The drills stay in the practice')}
                                      </span>
                                    </span>
                                  </button>
                                </div>
                              </>
                            )}
                          </span>
                        </span>
                        {selecting && (
                          <span
                            className="absolute inset-y-0 left-1 flex items-center whitespace-nowrap text-[14px] font-semibold text-ink-2"
                            data-testid="rasti-section-minutes"
                          >
                            {t('training.rasti.perRoundValue', '{{n}} min / round', { n: b.minutes })}
                          </span>
                        )}
                      </span>
                    </li>
                  ) : null;
                return (
                  <React.Fragment key={b.id}>
                  {sectionHead}
                  <BlockCard
                    rastiNumber={section ? i - section.first + 1 : undefined}
                    block={b}
                    index={i}
                    count={draft.blocks.length}
                    personnel={personnel}
                    levels={TRAINING_GROUPS_ENABLED ? levels : []}
                    groups={b.type === 'groups' ? effectiveGroups(b, pool) : undefined}
                    sizingPlayers={sizingPlayers}
                    kindLabel={kindLabelOf(b)}
                    playerName={playerName}
                    startClock={timeline[i]?.startClock}
                    onChange={replaceBlock}
                    onMove={(dir) => movePlanRows({ kind: 'step', index: i, direction: dir })}
                    dragHandle={draft.blocks.length > 1 ? dragHandle : undefined}
                    dragHint={dragHintOpen && !selecting && i === 0 && draft.blocks.length > 1 ? dismissDragHint : undefined}
                    onRemove={() => removeBlock(b.id)}
                    onOpen={b.type === 'activity' && b.phase !== 'break' ? () => startEdit({ kind: 'block', blockId: b.id }) : undefined}
                    removing={b.type === 'activity' && b.phase === 'break'}
                    select={
                      selecting
                        ? b.type === 'activity'
                          ? { picked: selection.picked.includes(b.id), onToggle: () => selection.toggle(b.id) }
                          : 'none'
                        : undefined
                    }
                    onPickDrill={noDrill ? pickHere : undefined}
                    onPickPartDrill={(blockId, itemId) => setPicking({ kind: 'part', blockId, itemId })}
                    onNewPartDrill={(blockId) => startNewDrill({ kind: 'part', blockId, itemId: null })}
                    onEdit={startEdit}
                    onEditGroups={TRAINING_GROUPS_ENABLED ? () => setGroupsOf(b.id) : undefined}
                    noDrill={noDrill}
                    funnel={
                      rowFunnel && (
                        <RowFunnelControls funnel={rowFunnel} failureText={funnel.failureText} extra={rowFunnel.noDrill ? libraryButton : undefined} />
                      )
                    }
                  />
                  </React.Fragment>
                );
              })}
            </ol>
          )}
          {/*
            The add row (r5), inside the list: "+ Harjoite" (the picker; #18: the first opens on the
            warm-up shelf) and "Tauko" (a 5-minute break, blue); "Ryhmissä" only when switched on (#20).
          */}
          <div
            className={`grid gap-2 p-3 ${draft.blocks.length > 0 ? 'border-t border-hairline' : ''} ${TRAINING_GROUPS_ENABLED ? 'grid-cols-3' : 'grid-cols-2'}`}
            role="group"
            aria-label={t('training.session.addBlock', 'Add a drill')}
          >
            <button type="button" onClick={() => setPicking({ kind: 'block' })} disabled={full} className={`${secondaryButtonStyle} min-h-12 w-full`} data-testid="add-drill">
              <HiPlus className="h-5 w-5" aria-hidden="true" />
              {t('training.session.addDrillShort', 'Drill')}
            </button>
            <button type="button" onClick={addBreak} disabled={full} className={`${secondaryButtonStyle} min-h-12 w-full text-sky-300!`} data-testid="add-break">
              <DropIcon className="h-5 w-5" />
              {t('training.session.addBreak', 'Break')}
            </button>
            {TRAINING_GROUPS_ENABLED && (
              <button type="button" onClick={addGroupsPart} disabled={full} className={`${secondaryButtonStyle} min-h-12 w-full`} data-testid="add-groups">
                <HiOutlineUserGroup className="h-5 w-5" aria-hidden="true" />
                {t('training.session.addGroups', 'In groups')}
              </button>
            )}
          </div>
          </div>
          <p id="session-drag-hint" className="sr-only">
            {t('training.session.dragHint', 'Drag a drill by its handle to change the order, or use the arrow keys on the handle.')}
          </p>
          {/* The theme list stays (#19; always, owner 2026-12-07: it adds to the end and skips the ones already here). */}
          <button
            type="button"
            onClick={() => setSuggesting(true)}
            disabled={full}
            className={`${linkStyle} mx-auto inline-flex min-h-11 items-center gap-2 text-[15px]`}
            data-testid="session-suggest"
          >
            <HiOutlineLightBulb className="h-5 w-5" aria-hidden="true" />
            {t('training.suggest.fromTheme', 'Pick drills for the theme')}
          </button>
        </section>
      </TrainingModal>

      {settingsOpen && (
        <SessionSettingsSheet
          draft={draft}
          set={set}
          setExpected={(n) =>
            setDraft((d) => {
              const { expectedCount: _e, ...rest } = d;
              return n > 0 ? { ...rest, expectedCount: n } : rest;
            })
          }
          length={planned ?? total}
          teams={teams}
          sport={gameType}
          onSport={setSportPick}
          placeOptions={placeOptions}
          venues={venues}
          newPlace={newPlace}
          setNewPlace={setNewPlace}
          repeat={repeat}
          onToggleRepeat={() => setRepeatChoice(!repeat)}
          onSlot={draftSlot && repeatChoice === null ? slotText(draftSlot, i18n?.language) : null}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {sharing && (
        <PracticeShareSheet
          session={draft}
          ageGroup={practiceAgeLabel(teams, draft.teamId, i18n?.language)}
          teamName={teamName}
          playerName={playerName}
          coachName={coachName}
          poolIds={pool}
          onClose={() => setSharing(false)}
        />
      )}

      {picking && (
        <DrillPicker
          drills={drills}
          starterDrills={starterDrills}
          sessions={sessions}
          theme={draft.theme}
          sessionId={draft.id}
          title={picking.kind !== 'part' ? t('training.session.pickTitle', 'Add a drill') : t('training.session.pickStationTitle', 'Drill for the group part')}
          // r38 A23: the picker always opens on "Kaikki" (it opened on the warm-up shelf for an empty
          // practice, and a first-time coach took that shelf for all the drills).
          practiceAge={practiceAge}
          sport={gameType}
          keepOpen={picking.kind === 'block'}
          onPick={pick}
          onUnpick={unpick}
          onNew={() => startNewDrill(picking)}
          onClose={() => {
            pickedBlockIds.current.clear();
            setPicking(null);
          }}
        />
      )}

      {suggesting && (
        <ThemePracticeSheet
          sessions={sessions}
          drills={drills}
          starterDrills={sportStarters}
          initialTheme={draft.theme}
          initialMinutes={planned ?? 75}
          inPractice={inPracticeIds}
          usedMinutes={total}
          sessionId={draft.id}
          title={t('training.suggest.fromTheme', 'Pick drills for the theme')}
          practiceAge={practiceAge}
          onApply={({ theme, minutes, blocks }) => {
            // #28: the ticked ones are added after any already there; the coach orders them here.
            setDraft((d) => ({ ...d, theme, durationMinutes: minutes, blocks: [...d.blocks, ...blocks].slice(0, TRAINING_LIMITS.BLOCKS_MAX) }));
            setSuggesting(false);
          }}
          onClose={() => setSuggesting(false)}
        />
      )}

      {drillEdit && (
        <DrillEditor
          drill={drillEdit.drill}
          isNew={drillEdit.mode === 'new'}
          library={library}
          onSave={saveFromDrillEditor}
          onClose={() => setDrillEdit(null)}
          onRemoveFromPractice={(() => {
            if (drillEdit.mode !== 'edit' || drillEdit.target.kind !== 'block') return undefined;
            const blockId = drillEdit.target.blockId;
            return () => {
              setDrillEdit(null);
              removeBlock(blockId);
            };
          })()}
        />
      )}

      {funnel.confirm}

      {question && <SaveChoiceDialog t={t} options={question.options} onAnswer={(c) => void answer(c)} />}

      {TRAINING_GROUPS_ENABLED && groupsBlock && (
        <GroupsEditor
          block={groupsBlock}
          initialPlayers={effectiveGroups(groupsBlock, pool)}
          poolIds={pool}
          playerName={playerName}
          personnel={personnel}
          levels={levels}
          playerLevels={playerLevels}
          sizingPlayers={sizingPlayers}
          onDone={saveGroups}
          onClose={() => setGroupsOf(null)}
        />
      )}

      <ConfirmationModal
        isOpen={confirm === 'discard'}
        hardwareBack
        {...discardQuestion(t, isNew)}
        confirmLabel={t('training.drills.discard', 'Discard')}
        cancelLabel={t('training.drills.keepEditing', 'Keep editing')}
        variant="danger"
        onConfirm={() => {
          setConfirm(null);
          onClose();
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmationModal
        isOpen={confirm === 'delete'}
        hardwareBack
        title={t('training.session.deleteTitle', 'Delete practice session?')}
        message={t('training.session.deleteBody', 'The practice session is removed. Your drills stay in the library.')}
        confirmLabel={t('training.drills.delete', 'Delete')}
        variant="danger"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmationModal
        isOpen={confirm === 'empty'}
        hardwareBack
        title={t('training.session.emptyTitle', 'Save without drills?')}
        message={t('training.session.emptyBody', 'This practice session has no drills yet. You can add them later.')}
        confirmLabel={t('training.session.emptySave', 'Save anyway')}
        cancelLabel={t('training.drills.keepEditing', 'Keep editing')}
        onConfirm={() => void save()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}

/**
 * Where an edit of a harjoite inside the practice goes (#16): the library
 * drill, a new version in the library, or only this practice. Over the drill
 * editor; cancel keeps the editor open.
 */
function SaveChoiceDialog({
  t,
  options,
  onAnswer,
}: {
  t: ReturnType<typeof useTranslation>['t'];
  options: PracticeSaveChoice[];
  onAnswer: (choice: PracticeSaveChoice | null) => void;
}) {
  const label: Record<PracticeSaveChoice, { title: string; body: string }> = {
    library: {
      title: t('training.saveChoice.library', 'Update the library'),
      body: t('training.saveChoice.libraryBody', 'The drill changes in your library too. Earlier practice sessions keep their own copy.'),
    },
    version: {
      title: options.includes('library')
        ? t('training.saveChoice.version', 'Save as a new version')
        : t('training.saveChoice.toLibrary', 'Save to the library'),
      body: options.includes('library')
        ? t('training.saveChoice.versionBody', 'A new drill in your library; the original stays as it was.')
        : t('training.saveChoice.toLibraryBody', 'The drill is added to your library as your own.'),
    },
    only: {
      title: t('training.saveChoice.only', 'Only this practice session'),
      body: t('training.saveChoice.onlyBody', 'The library stays as it was.'),
    },
  };
  return (
    <BottomSheet
      title={t('training.saveChoice.title', 'Where does the change go?')}
      // Closing = cancel (resolves the pending save as "not saved"; the drill editor stays open).
      onClose={() => onAnswer(null)}
      layer="takeover"
      phoneBack="subLevel"
      // A question about unsaved work: a stray tap beside it does not answer it.
      closeOnTapOutside={false}
      noCloseToday
      testId="save-choice"
      closeTestId="save-choice-close"
      bodyClassName="gap-2 px-4"
      footer={
        <button
          type="button"
          onClick={() => onAnswer(null)}
          className={`${secondaryButtonStyle} min-h-12 w-full`}
          data-testid="save-choice-cancel"
        >
          {t('common.cancel', 'Cancel')}
        </button>
      }
    >
      {options.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onAnswer(c)}
          className="s1-raised flex min-h-[56px] w-full flex-col items-start rounded-[16px] px-4 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid={`save-choice-${c}`}
        >
          <span className="text-[16px] font-semibold text-ink">{label[c].title}</span>
          <span className={`${dialogBodyStyle} text-[13px]! leading-snug!`}>{label[c].body}</span>
        </button>
      ))}
    </BottomSheet>
  );
}

/** Where a rasti set's ⋯ menu opens (T30): `left` in px from ⋯'s own box; `above` = over ⋯. */
export interface SetMenuPlace {
  left: number;
  above: boolean;
}

/** The screen margin the set's ⋯ menu keeps (T30). */
const MENU_EDGE = 8;

/**
 * T30: right-align the menu to ⋯ and clamp it inside the viewport (MENU_EDGE from each side); open it
 * above ⋯ when the nearest scroll area (or the screen) has no room below and there is more above.
 */
export function placeSetMenu(button: HTMLElement, menu: HTMLElement): SetMenuPlace {
  const b = button.getBoundingClientRect();
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const wanted = b.right - width;
  const left = Math.max(MENU_EDGE, Math.min(wanted, viewportWidth - MENU_EDGE - width));
  let bottomLimit = window.innerHeight;
  let topLimit = 0;
  for (let el = button.parentElement; el; el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if (oy === 'auto' || oy === 'scroll') {
      const r = el.getBoundingClientRect();
      bottomLimit = Math.min(bottomLimit, r.bottom);
      topLimit = Math.max(topLimit, r.top);
      break;
    }
  }
  const roomBelow = bottomLimit - b.bottom;
  const roomAbove = b.top - topLimit;
  return { left: left - b.left, above: roomBelow < height + MENU_EDGE && roomAbove > roomBelow };
}

const DRAG_HINT_KEY = 'matchops.training.dragHintSeen';

/**
 * The drag handle's one-time hint (owner round 2): open until the coach first
 * drags (or taps a handle or the hint) on this device. Storage unavailable:
 * shown, and put away for this view only.
 */
export function useDragHint(): [boolean, () => void] {
  const [open, setOpen] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(DRAG_HINT_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const dismiss = useCallback(() => {
    setOpen(false);
    try {
      window.localStorage.setItem(DRAG_HINT_KEY, '1');
    } catch {
      // Storage unavailable: put away for this view.
    }
  }, []);
  return [open, dismiss];
}
