'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineFire, HiOutlineSquares2X2, HiOutlineTrash, HiPencil, HiPlus, HiXMark } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useTeamRosterQuery, useTeamsQuery } from '@/hooks/useTeamQueries';
import { usePersonnel } from '@/hooks/usePersonnel';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import { useWarmupPlan } from '@/hooks/useWarmupPlan';
import DrillPicker from './DrillPicker';
import StationGroupsEditor from './StationGroupsEditor';
import { BlockCard, FIELD, LABEL, Stepper, minutesText } from './SessionBlocks';
import {
  activityFromDrill,
  attendingPlayerIds,
  blocksTotalMinutes,
  effectiveGroups,
  freeBlock,
  moveBlock,
  newStationsBlock,
  sessionPlaceOptions,
  sessionThemeOptions,
  setStationDrill,
  warmupBlockFromPlan,
} from './sessionBuilder';
import { getStarterDrills } from './starterDrills';
import { useDrills } from './useDrills';
import { useTrainingSessions } from './useTrainingSessions';
import { DRILL_FOCUS_TAGS, TRAINING_LIMITS, type Drill, type StationsBlock, type TrainingBlock, type TrainingSession } from './types';

/**
 * Build one training session (harjoitus), full screen: team, date, time,
 * place and theme as chips (owner 2026-12-06, plan section 13 #4 / #5: the
 * places of earlier sessions + the venue book, "+ New" for a new one; themes
 * used before + the drill focus tags, free typing kept); the planned length; the blocks in
 * order - a library drill (own or a MatchOps starter drill), a free block, a
 * stations block or the coach's warm-up plan (a copy) - moved with up /
 * down buttons (never drag), with the blocks' total shown against the planned
 * length. A stations block has 2-4 stations, a rotation length, the players
 * split into groups (select-and-place) and the rotation schedule.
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

type PickTarget = { kind: 'block' } | { kind: 'station'; blockId: string; stationId: string };

export default function SessionEditor({ session, isNew, onSave, onDelete, onClose }: SessionEditorProps) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState<TrainingSession>(session);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null);
  const [picking, setPicking] = useState<PickTarget | null>(null);
  const [groupsOf, setGroupsOf] = useState<string | null>(null);
  const [teamError, setTeamError] = useState(false);

  const { drills } = useDrills();
  const starterDrills = useMemo(() => getStarterDrills(i18n?.language), [i18n?.language]);
  // The coach's one warm-up plan (the same one the match view opens): a block copies it.
  const { plan: warmupPlan } = useWarmupPlan();
  const { data: teams = [] } = useTeamsQuery();
  const { data: roster = [] } = useTeamRosterQuery(draft.teamId || null);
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

  const team = teams.find((x) => x.id === draft.teamId);
  const gameType = team?.gameType ?? 'soccer';
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster]);
  const attending = useMemo(() => attendingPlayerIds(rosterIds, draft.attendance), [rosterIds, draft.attendance]);
  const names = useMemo(() => new Map(roster.map((p) => [p.id, p.nickname || p.name])), [roster]);
  const playerName = useCallback((id: string) => names.get(id) ?? '?', [names]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(session);
  const covered = !!confirm || !!picking || !!groupsOf;

  const set = <K extends keyof TrainingSession>(key: K, value: TrainingSession[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setBlocks = (update: (blocks: TrainingBlock[]) => TrainingBlock[]) => setDraft((d) => ({ ...d, blocks: update(d.blocks) }));
  const replaceBlock = (block: TrainingBlock) => setBlocks((bs) => bs.map((b) => (b.id === block.id ? block : b)));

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

  const pick = (drill: Drill) => {
    const target = picking;
    setPicking(null);
    if (!target) return;
    if (target.kind === 'block') {
      addBlock(activityFromDrill(drill));
      return;
    }
    setBlocks((bs) =>
      bs.map((b) =>
        b.id === target.blockId && b.type === 'stations'
          ? { ...b, stations: b.stations.map((s) => (s.id === target.stationId ? setStationDrill(s, drill) : s)) }
          : b,
      ),
    );
  };

  const groupsBlock = draft.blocks.find((b): b is StationsBlock => b.id === groupsOf && b.type === 'stations');
  const saveGroups = (edited: string[][]) => {
    const block = groupsBlock;
    setGroupsOf(null);
    if (!block) return;
    // Players away today keep their place in the stored groups for next time.
    const here = new Set(attending);
    const away = (i: number) => (block.groups?.[i] ?? []).filter((id) => !here.has(id) && rosterIds.includes(id));
    replaceBlock({ ...block, groups: edited.map((g, i) => [...g, ...away(i)]) });
  };

  const save = async () => {
    if (!draft.teamId) {
      setTeamError(true);
      document.getElementById('session-team')?.focus();
      return;
    }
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

          {/* Team */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="session-team" className={LABEL}>
              {t('training.session.team', 'Team')}
            </label>
            <select
              id="session-team"
              value={draft.teamId}
              onChange={(e) => {
                set('teamId', e.target.value);
                if (e.target.value) setTeamError(false);
              }}
              aria-invalid={teamError || undefined}
              aria-describedby={teamError ? 'session-team-error' : undefined}
              className={`${FIELD} h-12`}
              data-testid="session-team"
            >
              <option value="">{t('training.session.chooseTeam', 'Choose a team')}</option>
              {teams.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            {teamError && (
              <p id="session-team-error" role="alert" className="text-[14px] text-loss">
                {t('training.session.teamRequired', 'Choose the team the session is for.')}
              </p>
            )}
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
              <p className={LABEL}>{t('training.session.total', 'Blocks / planned')}</p>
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

          {/* Blocks */}
          <section aria-labelledby="session-blocks-title" className="flex flex-col gap-3">
            <h3 id="session-blocks-title" className={LABEL}>
              {t('training.session.blocks', 'Blocks')}
            </h3>
            {draft.blocks.length === 0 ? (
              <p className="rounded-2xl bg-surface px-4 py-5 text-center text-[15px] leading-relaxed text-ink-2" data-testid="session-no-blocks">
                {t('training.session.noBlocks', 'Add the blocks in order: a drill, a free block, stations or your warm-up.')}
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {draft.blocks.map((b, i) => (
                  <BlockCard
                    key={b.id}
                    block={b}
                    index={i}
                    count={draft.blocks.length}
                    gameType={gameType}
                    personnel={personnel}
                    groups={b.type === 'stations' ? effectiveGroups(b, attending) : undefined}
                    playerName={playerName}
                    onChange={replaceBlock}
                    onMove={(dir) => setBlocks((bs) => moveBlock(bs, i, dir))}
                    onRemove={() => setBlocks((bs) => bs.filter((x) => x.id !== b.id))}
                    onPickStationDrill={(stationId) => setPicking({ kind: 'station', blockId: b.id, stationId })}
                    onEditGroups={() => setGroupsOf(b.id)}
                  />
                ))}
              </ol>
            )}
            <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('training.session.addBlock', 'Add a block')}>
              {[
                { id: 'drill', icon: HiPlus, label: t('training.session.addDrill', 'Drill'), onClick: () => setPicking({ kind: 'block' }) },
                { id: 'free', icon: HiPencil, label: t('training.session.addFree', 'Free block'), onClick: () => addBlock(freeBlock()) },
                { id: 'stations', icon: HiOutlineSquares2X2, label: t('training.session.addStations', 'Stations'), onClick: () => addBlock(newStationsBlock()) },
                {
                  id: 'warmup',
                  icon: HiOutlineFire,
                  label: t('training.session.addWarmup', 'Warm-up'),
                  onClick: () => warmupPlan && addBlock(warmupBlockFromPlan(warmupPlan.sections)),
                  disabled: !warmupPlan,
                },
              ].map(({ id, icon: Icon, label, onClick, disabled }) => (
                <button
                  key={id}
                  type="button"
                  onClick={onClick}
                  disabled={full || disabled}
                  className="s1-ghost flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-[16px] px-2 py-2 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35"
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
          title={picking.kind === 'block' ? t('training.session.pickTitle', 'Add a drill') : t('training.session.pickStationTitle', 'Drill for the station')}
          onPick={pick}
          onClose={() => setPicking(null)}
        />
      )}

      {groupsBlock && (
        <StationGroupsEditor
          initialGroups={effectiveGroups(groupsBlock, attending)}
          playerIds={attending}
          playerName={playerName}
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
        message={t('training.session.deleteBody', 'The session and its blocks are removed. Your drills stay in the library.')}
        confirmLabel={t('training.drills.delete', 'Delete')}
        variant="danger"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
