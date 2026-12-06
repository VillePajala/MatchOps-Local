'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineLightBulb, HiOutlineTrash, HiOutlineUserGroup, HiPlus, HiXMark } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import { usePersonnel } from '@/hooks/usePersonnel';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import DrillEditor from './DrillEditor';
import DrillPicker from './DrillPicker';
import GroupsEditor from './GroupsEditor';
import ThemePracticeSheet from './ThemePracticeSheet';
import { BlockCard, FIELD, LABEL, Stepper, minutesText, type HarjoiteTarget } from './SessionBlocks';
import {
  activityFromDrill,
  addPartDrill,
  applyPracticeSave,
  blocksTotalMinutes,
  drillForEditing,
  effectiveGroups,
  groupPool,
  moveBlock,
  newGroupsBlock,
  saveChoicesFor,
  sessionPlaceOptions,
  sessionThemeOptions,
  setPartDrillCopy,
  updatePartDrill,
  type PracticeItem,
  type PracticeSaveChoice,
} from './sessionBuilder';
import { getStarterDrills } from './starterDrills';
import { newDrill } from './drillLibrary';
import { useDrills } from './useDrills';
import { useTrainingRoster, useTrainingSettings } from './useTrainingSettings';
import { useTrainingSessions } from './useTrainingSessions';
import { TRAINING_GROUPS_ENABLED } from './feature';
import {
  DRILL_FOCUS_TAGS,
  TRAINING_LIMITS,
  type Drill,
  type GroupsBlock,
  type TrainingBlock,
  type TrainingSession,
} from './types';

/**
 * Build one training session (harjoitus), full screen. A practice is for the
 * whole age group (plan section 13 #2: no team choice). Date, time, place and
 * theme as chips (#4 / #5); the planned length; the harjoitteet in order
 * (#7) - "Suggest drills from the theme" first (#19), or one at a time from
 * the library or designed here ("New drill" opens the drill editor in place
 * and saves it to the library too, #16); the first one opens the picker on
 * the warm-up shelf (#18: the warm-up is an ordinary harjoite) - moved with
 * up / down buttons (never drag), with the total shown against the planned
 * length. "Ryhmissä" parts (models A / B / C, named groups, coaches, levels,
 * #10 / #12 / #13) and the expected count (#3, it sized the groups) are
 * offered only with TRAINING_GROUPS_ENABLED (hidden for now, #20); a session
 * that already has a groups part still shows it, its harjoitteet stay
 * editable and the part can be removed. Editing a harjoite asks where the
 * change goes: the library, a new version, or only this practice (#16).
 *
 * Saves through useTrainingSessions (local-first). Leaving with unsaved
 * changes asks first; an existing session can be deleted (asks first).
 */

export interface SessionEditorProps {
  session: TrainingSession;
  isNew: boolean;
  /** Resolves false when the save failed (the editor stays open). */
  onSave: (session: TrainingSession) => Promise<boolean>;
  /** Existing sessions only. Resolves false when the delete failed. */
  onDelete?: (id: string) => Promise<boolean>;
  onClose: () => void;
}

/** Chips shown at most (the rest are reached by typing). */
const PLACE_CHIPS_MAX = 8;
/** Theme chips shown before "Show all" (owner 2026-12-06): the 8 most used. */
const THEME_CHIPS_MAX = 8;

const chip = (on: boolean) =>
  `min-h-[40px] max-w-full truncate rounded-full px-4 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
    on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2 hover:text-ink'
  }`;
const sameText = (a?: string, b?: string) => !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Where a library drill picked in the picker goes. */
type PickTarget = { kind: 'block' } | { kind: 'part'; blockId: string; itemId: string | null };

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

export default function SessionEditor({ session, isNew, onSave, onDelete, onClose }: SessionEditorProps) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const [draft, setDraft] = useState<TrainingSession>(session);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null);
  const [picking, setPicking] = useState<PickTarget | null>(null);
  const [drillEdit, setDrillEdit] = useState<DrillEdit | null>(null);
  const [question, setQuestion] = useState<SaveQuestion | null>(null);
  const [groupsOf, setGroupsOf] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);

  const { drills, save: saveDrill } = useDrills();
  const starterDrills = useMemo(() => getStarterDrills(i18n?.language), [i18n?.language]);
  const library = useMemo(() => [...drills, ...starterDrills], [drills, starterDrills]);
  const { data: teams = [] } = useTeamsQuery();
  // The whole age group (#2): the master roster.
  const roster = useTrainingRoster();
  const { attendanceEnabled, levels, playerLevels } = useTrainingSettings();
  const { data: personnel = [] } = usePersonnel();
  const venues = useKnownVenues(null);
  const { sessions } = useTrainingSessions();
  const others = useMemo(() => sessions.filter((s) => s.id !== session.id), [sessions, session.id]);
  const placeOptions = useMemo(
    () => sessionPlaceOptions(others, venues.map((v) => v.name)).slice(0, PLACE_CHIPS_MAX),
    [others, venues],
  );
  const themeOptions = useMemo(
    () => sessionThemeOptions(others, DRILL_FOCUS_TAGS.map((tag) => t(`training.focus.${tag}`, tag))),
    [others, t],
  );
  const [allThemes, setAllThemes] = useState(false);
  // Collapsed: the 8 most used, plus the selected theme when it is further down the list.
  const shownThemes = allThemes
    ? themeOptions
    : [
        ...themeOptions.slice(0, THEME_CHIPS_MAX),
        ...themeOptions.slice(THEME_CHIPS_MAX).filter((x) => sameText(x, draft.theme)),
      ];
  // "+ New" place: the text field. Open from the start when the stored place is not a chip.
  const [newPlace, setNewPlace] = useState(() => !!session.location?.trim() && !placeOptions.some((p) => sameText(p, session.location)));

  // The session's team is no longer chosen (#2); an older session's team still sets the pitch drawing.
  const gameType = teams.find((x) => x.id === draft.teamId)?.gameType ?? 'soccer';
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster]);
  const pool = useMemo(() => groupPool(rosterIds, draft.attendance, attendanceEnabled), [rosterIds, draft.attendance, attendanceEnabled]);
  const sizingPlayers = draft.expectedCount ?? pool.length;
  const names = useMemo(() => new Map(roster.map((p) => [p.id, p.nickname || p.name])), [roster]);
  const playerName = useCallback((id: string) => names.get(id) ?? '?', [names]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(session);
  const covered = !!confirm || !!picking || !!groupsOf || !!drillEdit || suggesting;

  const set = <K extends keyof TrainingSession>(key: K, value: TrainingSession[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setBlocks = (update: (blocks: TrainingBlock[]) => TrainingBlock[]) => setDraft((d) => ({ ...d, blocks: update(d.blocks) }));
  const replaceBlock = (block: TrainingBlock) => setBlocks((bs) => bs.map((b) => (b.id === block.id ? block : b)));
  const changePart = (blockId: string, change: (b: GroupsBlock) => GroupsBlock) =>
    setBlocks((bs) => bs.map((b) => (b.id === blockId && b.type === 'groups' ? change(b) : b)));

  const requestClose = useCallback(() => {
    if (confirm) {
      setConfirm(null);
      return true;
    }
    if (dirty) {
      setConfirm('discard');
      return true;
    }
    onClose();
    return false;
  }, [confirm, dirty, onClose]);
  useEscapeToClose(!covered, () => void requestClose());
  useModalHardwareBack(true, requestClose);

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
    changePart(target.blockId, (b) =>
      target.itemId === null
        ? addPartDrill(b, drill)
        : updatePartDrill(b, setPartDrillCopy(b.drills.find((d) => d.id === target.itemId) ?? b.drills[0], drill)),
    );
  };

  const pick = (drill: Drill) => {
    const target = picking;
    setPicking(null);
    if (target) place(target, drill);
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

  const save = async () => {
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
    setSaving(false);
    if (ok) onClose();
  };

  const confirmDelete = async () => {
    setConfirm(null);
    if (!onDelete) return;
    if (await onDelete(draft.id)) onClose();
  };

  const balance =
    planned === undefined || planned === total
      ? null
      : total < planned
        ? t('training.session.minutesLeft', '{{n}} min unplanned', { n: planned - total })
        : t('training.session.minutesOver', '{{n}} min over', { n: total - planned });

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-editor-title"
        data-testid="session-editor"
        className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
        aria-hidden={covered ? true : undefined}
      >
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-5 px-4 pb-28 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">{t('startScreen.tabTraining', 'Training')}</p>
              <h2 id="session-editor-title" className="font-display text-[clamp(28px,7vw,36px)] font-extrabold leading-none">
                {isNew ? t('training.session.newTitle', 'New session') : t('training.session.editTitle', 'Edit session')}
              </h2>
            </div>
            {!isNew && onDelete && (
              <button
                type="button"
                onClick={() => setConfirm('delete')}
                aria-label={t('training.session.delete', 'Delete session')}
                className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="session-delete"
              >
                <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void requestClose()}
              aria-label={t('common.cancel', 'Cancel')}
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="session-cancel"
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Date + time */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="session-date" className={LABEL}>
                {t('training.session.date', 'Date')}
              </label>
              <input
                id="session-date"
                type="date"
                required
                value={draft.date}
                onChange={(e) => e.target.value && set('date', e.target.value)}
                className={`${FIELD} h-12`}
                data-testid="session-date"
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="session-time" className={LABEL}>
                {t('training.session.time', 'Time')}
              </label>
              <input
                id="session-time"
                type="time"
                value={draft.startTime}
                onChange={(e) => set('startTime', e.target.value)}
                className={`${FIELD} h-12`}
                data-testid="session-time"
              />
            </div>
          </div>

          {/* Expected count (#3): how many are coming, for the group sizes (only with Ryhmissä, #20). */}
          {TRAINING_GROUPS_ENABLED && (
          <div className="flex items-center gap-3" data-testid="session-expected">
            <div className="min-w-0 flex-1">
              <span id="session-expected-label" className={LABEL}>
                {t('training.session.expected', 'Expected players')}
              </span>
              <p className="text-[13px] leading-snug text-ink-3">
                {t('training.session.expectedHint', 'Roughly how many are coming. Sizes the groups.')}
              </p>
            </div>
            <Stepper
              value={draft.expectedCount ?? 0}
              onChange={(n) =>
                setDraft((d) => {
                  const { expectedCount: _e, ...rest } = d;
                  return n > 0 ? { ...rest, expectedCount: n } : rest;
                })
              }
              label={t('training.session.expected', 'Expected players')}
              step={1}
              max={TRAINING_LIMITS.EXPECTED_MAX}
              testId="session-expected-count"
            />
          </div>
          )}

          {/* Place: chips (earlier sessions + the venue book) and "+ New" */}
          <div className="flex flex-col gap-1.5">
            <span id="session-place-label" className={LABEL}>
              {t('training.session.place', 'Place')}
            </span>
            <div role="group" aria-labelledby="session-place-label" className="flex flex-wrap gap-2" data-testid="session-place-chips">
              {placeOptions.map((p) => {
                const on = !newPlace && sameText(p, draft.location);
                return (
                  <button
                    key={p}
                    type="button"
                    className={chip(on)}
                    aria-pressed={on}
                    onClick={() => {
                      setNewPlace(false);
                      set('location', on ? '' : p);
                    }}
                    data-testid="session-place-chip"
                  >
                    {p}
                  </button>
                );
              })}
              <button
                type="button"
                className={chip(newPlace)}
                aria-pressed={newPlace}
                aria-expanded={newPlace}
                onClick={() => {
                  if (!newPlace) {
                    set('location', '');
                    requestAnimationFrame(() => document.getElementById('session-place')?.focus());
                  }
                  setNewPlace(!newPlace);
                }}
                data-testid="session-place-new"
              >
                {t('training.session.placeNew', '+ New')}
              </button>
            </div>
            {newPlace && (
              <>
                <input
                  id="session-place"
                  type="text"
                  list="session-place-venues"
                  value={draft.location ?? ''}
                  maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
                  onChange={(e) => set('location', e.target.value)}
                  placeholder={t('training.session.placePlaceholder', 'e.g. the club pitch')}
                  aria-label={t('training.session.placeNewLabel', 'New place')}
                  className={`${FIELD} h-12`}
                  data-testid="session-place"
                />
                <datalist id="session-place-venues">
                  {venues.map((v) => (
                    <option key={v.name} value={v.name} />
                  ))}
                </datalist>
              </>
            )}
          </div>

          {/* Theme: chips (used before + the focus tags); typing still works */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="session-theme" className={LABEL}>
              {t('training.session.theme', 'Theme')}
            </label>
            <input
              id="session-theme"
              type="text"
              value={draft.theme ?? ''}
              maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
              onChange={(e) => set('theme', e.target.value)}
              placeholder={t('training.session.themePlaceholder', 'e.g. Passing and moving')}
              className={`${FIELD} h-12`}
              data-testid="session-theme"
            />
            <div
              role="group"
              aria-label={t('training.session.themeChips', 'Themes')}
              className="flex flex-wrap gap-2 pt-1"
              data-testid="session-theme-chips"
            >
              {shownThemes.map((theme) => {
                const on = sameText(theme, draft.theme);
                return (
                  <button
                    key={theme}
                    type="button"
                    className={chip(on)}
                    aria-pressed={on}
                    onClick={() => set('theme', on ? '' : theme)}
                    data-testid="session-theme-chip"
                  >
                    {theme}
                  </button>
                );
              })}
              {themeOptions.length > THEME_CHIPS_MAX && (
                <button
                  type="button"
                  className={`${chip(false)} border-dashed`}
                  aria-expanded={allThemes}
                  onClick={() => setAllThemes((v) => !v)}
                  data-testid="session-theme-more"
                >
                  {allThemes ? t('training.session.themesFewer', 'Show fewer') : t('training.session.themesAll', 'Show all')}
                </button>
              )}
            </div>
          </div>

          {/* Planned length vs the blocks' total */}
          <div className="s1-list flex items-center gap-3 p-3" data-testid="session-total">
            <div className="min-w-0 flex-1">
              <p className={LABEL}>{t('training.session.total', 'Drills / planned')}</p>
              <p className="font-display text-[26px] font-extrabold leading-tight tabular-nums text-ink" data-testid="session-total-minutes">
                {planned === undefined
                  ? minutesText(t, total)
                  : t('training.session.totalOfPlanned', '{{total}} / {{planned}} min', { total, planned })}
              </p>
              {balance && (
                <p className={`text-[14px] font-semibold ${total > (planned ?? 0) ? 'text-loss' : 'text-ink-3'}`} data-testid="session-balance">
                  {balance}
                </p>
              )}
            </div>
            <Stepper
              value={planned ?? total}
              onChange={(n) => set('durationMinutes', n)}
              label={t('training.session.planned', 'Planned length')}
              testId="session-planned"
            />
          </div>

          {/* Harjoitteet (#7): in order, single ones and "Ryhmissä" parts */}
          <section aria-labelledby="session-blocks-title" className="flex flex-col gap-3">
            <h3 id="session-blocks-title" className={LABEL}>
              {t('training.session.blocks', 'Drills')}
            </h3>
            {/* #19: the whole set from the theme comes first; the empty state is one line. */}
            {draft.blocks.length === 0 && (
              <>
                <p className="text-[15px] leading-snug text-ink-2" data-testid="session-no-blocks">
                  {t('training.session.noBlocks', 'Start from the theme or add drills one at a time.')}
                </p>
                <button
                  type="button"
                  onClick={() => setSuggesting(true)}
                  className="s1-primary flex min-h-[56px] items-center justify-center gap-2 rounded-[16px] px-4 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  data-testid="session-suggest"
                >
                  <HiOutlineLightBulb className="h-5 w-5" aria-hidden="true" />
                  {t('training.suggest.fromTheme', 'Suggest drills from the theme')}
                </button>
              </>
            )}
            {draft.blocks.length > 0 && (
              <ol className="flex flex-col gap-3">
                {draft.blocks.map((b, i) => (
                  <BlockCard
                    key={b.id}
                    block={b}
                    index={i}
                    count={draft.blocks.length}
                    gameType={gameType}
                    personnel={personnel}
                    levels={TRAINING_GROUPS_ENABLED ? levels : []}
                    groups={b.type === 'groups' ? effectiveGroups(b, pool) : undefined}
                    sizingPlayers={sizingPlayers}
                    playerName={playerName}
                    onChange={replaceBlock}
                    onMove={(dir) => setBlocks((bs) => moveBlock(bs, i, dir))}
                    onRemove={() => setBlocks((bs) => bs.filter((x) => x.id !== b.id))}
                    onPickPartDrill={(blockId, itemId) => setPicking({ kind: 'part', blockId, itemId })}
                    onNewPartDrill={(blockId) => startNewDrill({ kind: 'part', blockId, itemId: null })}
                    onEdit={startEdit}
                    onEditGroups={TRAINING_GROUPS_ENABLED ? () => setGroupsOf(b.id) : undefined}
                  />
                ))}
              </ol>
            )}
            {/* #18 / #20: one at a time (the first opens on the warm-up shelf); "Ryhmissä" only when switched on. */}
            <div className={`grid gap-2 ${TRAINING_GROUPS_ENABLED ? 'grid-cols-2' : 'grid-cols-1'}`} role="group" aria-label={t('training.session.addBlock', 'Add a drill')}>
              {[
                { id: 'drill', icon: HiPlus, label: t('training.session.addDrill', 'Add a drill'), onClick: () => setPicking({ kind: 'block' }) },
                ...(TRAINING_GROUPS_ENABLED
                  ? [{ id: 'groups', icon: HiOutlineUserGroup, label: t('training.session.addGroups', 'In groups'), onClick: addGroupsPart }]
                  : []),
              ].map(({ id, icon: Icon, label, onClick }) => (
                <button
                  key={id}
                  type="button"
                  onClick={onClick}
                  disabled={full}
                  className="s1-ghost flex min-h-[56px] items-center justify-center gap-2 rounded-[16px] px-3 py-2 text-[16px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35"
                  data-testid={`add-${id}`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Save bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-[60] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] font-ui text-ink backdrop-blur-sm"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        aria-hidden={covered ? true : undefined}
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
            data-testid="session-save"
          >
            {t('training.session.save', 'Save session')}
          </button>
        </div>
      </div>

      {picking && (
        <DrillPicker
          drills={drills}
          starterDrills={starterDrills}
          sessions={sessions}
          theme={draft.theme}
          sessionId={draft.id}
          title={picking.kind === 'block' ? t('training.session.pickTitle', 'Add a drill') : t('training.session.pickStationTitle', 'Drill for the group part')}
          // #18: the warm-up is an ordinary harjoite - an empty practice starts on its shelf.
          initialShelf={picking.kind === 'block' && draft.blocks.length === 0 ? 'warmup' : undefined}
          onPick={pick}
          onNew={() => startNewDrill(picking)}
          onClose={() => setPicking(null)}
        />
      )}

      {suggesting && (
        <ThemePracticeSheet
          sessions={sessions}
          drills={drills}
          starterDrills={starterDrills}
          initialTheme={draft.theme}
          initialMinutes={planned ?? 75}
          players={draft.expectedCount}
          sessionId={draft.id}
          gameType={gameType}
          onApply={({ theme, minutes, blocks }) => {
            setDraft((d) => ({ ...d, theme, durationMinutes: minutes, blocks }));
            setSuggesting(false);
          }}
          onClose={() => setSuggesting(false)}
        />
      )}

      {drillEdit && (
        <DrillEditor
          drill={drillEdit.drill}
          isNew={drillEdit.mode === 'new'}
          onSave={saveFromDrillEditor}
          onClose={() => setDrillEdit(null)}
        />
      )}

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
        title={t('training.drills.discardTitle', 'Discard changes?')}
        message={t('training.session.discardBody', 'Your changes to this session are not saved.')}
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
        title={t('training.session.deleteTitle', 'Delete session?')}
        message={t('training.session.deleteBody', 'The session is removed. Your drills stay in the library.')}
        confirmLabel={t('training.drills.delete', 'Delete')}
        variant="danger"
        onConfirm={() => void confirmDelete()}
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
  useEscapeToClose(true, () => onAnswer(null));
  const label: Record<PracticeSaveChoice, { title: string; body: string }> = {
    library: {
      title: t('training.saveChoice.library', 'Update the library'),
      body: t('training.saveChoice.libraryBody', 'The drill changes in your library too. Earlier practices keep their own copy.'),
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
      title: t('training.saveChoice.only', 'Only this practice'),
      body: t('training.saveChoice.onlyBody', 'The library stays as it was.'),
    },
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 font-ui text-ink sm:items-center" data-testid="save-choice">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-choice-title"
        className="s1-canvas flex w-full max-w-[480px] flex-col gap-2 rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <h2 id="save-choice-title" className="font-display text-[22px] font-extrabold leading-tight">
          {t('training.saveChoice.title', 'Where does the change go?')}
        </h2>
        {options.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onAnswer(c)}
            className="s1-raised flex min-h-[56px] w-full flex-col items-start rounded-[16px] px-4 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid={`save-choice-${c}`}
          >
            <span className="text-[16px] font-bold text-ink">{label[c].title}</span>
            <span className="text-[13px] leading-snug text-ink-3">{label[c].body}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => onAnswer(null)}
          className="s1-ghost mt-1 h-12 rounded-full px-5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="save-choice-cancel"
        >
          {t('common.cancel', 'Cancel')}
        </button>
      </div>
    </div>
  );
}
