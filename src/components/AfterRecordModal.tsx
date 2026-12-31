'use client';

/**
 * AfterRecordModal - "Kirjaa tulos": the finish screen ("Viimeistele ottelu")
 * for a match that was played without the app's clock.
 *
 * Its own component, not a mode of GameStatsModal: that screen's current-game
 * side reads and writes the LIVE match session, and recording a past match
 * must never load it into the session (closing returns to wherever this was
 * opened - Kaikki ottelut or Home). This screen reads the game by id from
 * storage and writes it back whole (full save, CLAUDE.md Rule 11) after every
 * edit, so nothing is lost if the app is closed half-way. What a save writes
 * is decided in utils/afterRecord.ts: a draft stays notStarted and unplayed
 * with no score; "Valmis" records it.
 *
 * Built from the finish screen's pieces: the same title and s1 surfaces, the
 * report editor (GameNotesEditor) and the squad picker (PlayerSelectionSection).
 * Goals are entered with a two-step sheet (scorer, then assist) instead of the
 * live goal list's inline form: there is no time to enter, and the sheet is
 * limited to the players who were there.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronDown, HiOutlineEllipsisVertical, HiOutlinePencil, HiOutlineTrash, HiMinus, HiPlus } from 'react-icons/hi2';
import type { AppState, GameEvent, Player } from '@/types';
import { useToast } from '@/contexts/ToastProvider';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { getGame, saveGame } from '@/utils/savedGames';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { getPlanLink } from '@/utils/playtimePlanner/planLinks';
import { getPlan } from '@/utils/playtimePlanner/storage';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { PlanLink } from '@/utils/playtimePlanner/planLinks';
import { toEngineGame } from '@/utils/playtimePlanner/adapter';
import { playerSecondsInGame } from '@/utils/playtimePlanner/minutes';
import { sortPlayersByLastName } from '@/utils/gamePlayerList';
import { generateId } from '@/utils/idGenerator';
import { appLocale } from '@/utils/localeFormat';
import { orderEventsByTime } from '@/utils/goalTiming';
import {
  addUntimedGoal,
  buildAfterRecordGame,
  lockedPlayerIds,
  opponentGoalBounds,
  prepareAfterRecordEvents,
  removeEvent,
  scoreFromGoals,
  stepOpponentGoals,
  updateGoal,
} from '@/utils/afterRecord';
import logger from '@/utils/logger';
import ConfirmationModal from './ConfirmationModal';
import PlayerSelectionSection from './PlayerSelectionSection';
import { GameNotesEditor } from './GameStatsModal/components/GameNotesEditor';
import {
  CollapsibleModalHeader,
  MODAL_BACKDROP,
  Z_LAYER,
  dialogTitleStyle,
  iconButtonEditStyle,
  modalContainerStyle,
  popoverItemStyle,
  popoverMenuStyle,
  primaryButtonStandardStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  subtextStyle,
  useCollapsingHeader,
} from '@/styles/modalStyles';

export interface AfterRecordDeps {
  getGame: (gameId: string) => Promise<AppState | null>;
  saveGame: (gameId: string, game: AppState) => Promise<AppState>;
  getMasterRoster: () => Promise<Player[]>;
  getPlanLink: (gameId: string) => Promise<PlanLink | null>;
  getPlan: (planId: string) => Promise<PlaytimePlan | null>;
}

export interface AfterRecordModalProps {
  gameId: string;
  userId: string | undefined;
  onClose: () => void;
  /** After any save: refresh what lists the game (and a live match showing it). */
  onSaved?: (gameId: string) => void;
  /** After "Valmis": the game is recorded (Home refreshes its card). */
  onRecorded?: (gameId: string) => void;
  /** Injected in tests; the real storage otherwise. */
  deps?: AfterRecordDeps;
}

/** What a chip or a goal row shows: the nickname, else the name. */
const playerLabel = (p: Pick<Player, 'name' | 'nickname'>): string => p.nickname?.trim() || p.name;

type GoalSheet = { step: 'scorer' } | { step: 'assist'; scorerId: string } | null;

const AfterRecordModal: React.FC<AfterRecordModalProps> = ({ gameId, userId, onClose, onSaved, onRecorded, deps: injectedDeps }) => {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const headerCollapse = useCollapsingHeader();

  const deps = useMemo<AfterRecordDeps>(
    () =>
      injectedDeps ?? {
        getGame: (id) => getGame(id, userId),
        saveGame: (id, g) => saveGame(id, g, userId),
        getMasterRoster: () => getMasterRoster(userId),
        getPlanLink,
        getPlan,
      },
    [injectedDeps, userId],
  );

  // The game as last saved (or loaded), and the editable parts on top of it.
  const gameRef = useRef<AppState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [squadIds, setSquadIds] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [roster, setRoster] = useState<Player[]>([]);
  // The game's own player copies (also players no longer in the roster).
  const [gamePlayers, setGamePlayers] = useState<Player[]>([]);
  const [plannedSeconds, setPlannedSeconds] = useState<Array<{ id: string; seconds: number }>>([]);
  const [alreadyRecorded, setAlreadyRecorded] = useState(false);

  const [goalSheet, setGoalSheet] = useState<GoalSheet>(null);
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [squadSheetOpen, setSquadSheetOpen] = useState(false);
  const [squadDraft, setSquadDraft] = useState<string[]>([]);
  const [menuGoalId, setMenuGoalId] = useState<string | null>(null);
  const [deleteGoalId, setDeleteGoalId] = useState<string | null>(null);
  const [plannedOpen, setPlannedOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [editNotes, setEditNotes] = useState('');
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Saves run one after another, each on the result of the last.
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [game, masterRoster, link] = await Promise.all([
          deps.getGame(gameId),
          deps.getMasterRoster().catch((error) => {
            logger.warn('[AfterRecordModal] roster read failed', { error });
            return [] as Player[];
          }),
          deps.getPlanLink(gameId).catch(() => null),
        ]);
        if (cancelled) return;
        if (!game) {
          setLoadFailed(true);
          return;
        }
        const plan = link ? await deps.getPlan(link.planId).catch(() => null) : null;
        if (cancelled) return;
        gameRef.current = game;
        setEvents(prepareAfterRecordEvents(game, (type) => generateId(type === 'goal' ? 'goal' : 'oppGoal')));
        const selected = game.selectedPlayerIds?.length ? game.selectedPlayerIds : (game.availablePlayers ?? []).map((p) => p.id);
        setSquadIds(selected);
        setNotes(game.gameNotes ?? '');
        setRoster(masterRoster);
        setGamePlayers(game.availablePlayers ?? []);
        setAlreadyRecorded(game.gameStatus === 'gameEnd');
        // Planned minutes only (never measured): the plan's own numbers for this game.
        const planGame = plan?.games.find((g) => g.id === link?.planGameId);
        if (plan && planGame) {
          const engine = toEngineGame(planGame);
          setPlannedSeconds(
            plan.players
              .map((p) => ({ id: p.id, seconds: playerSecondsInGame(engine, p.id) }))
              .filter((p) => p.seconds > 0),
          );
        }
        setLoaded(true);
      } catch (error) {
        logger.error('[AfterRecordModal] load failed:', error);
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deps, gameId]);

  /** Everyone who could be in the squad: the roster plus the game's own copies. */
  const pool = useMemo(() => {
    const byId = new Map<string, Player>();
    roster.forEach((p) => byId.set(p.id, p));
    gamePlayers.forEach((p) => {
      if (!byId.has(p.id)) byId.set(p.id, p);
    });
    return sortPlayersByLastName(Array.from(byId.values()));
  }, [roster, gamePlayers]);
  const byId = useMemo(() => new Map(pool.map((p) => [p.id, p])), [pool]);
  const squadPlayers = useMemo(() => pool.filter((p) => squadIds.includes(p.id)), [pool, squadIds]);
  const locked = useMemo(() => lockedPlayerIds(events), [events]);

  const persist = useCallback(
    (next: { events?: GameEvent[]; squadIds?: string[]; notes?: string; final?: boolean }) => {
      const run = async (): Promise<boolean> => {
        const current = gameRef.current;
        if (!current) return false;
        const game = buildAfterRecordGame(
          { ...current, gameNotes: next.notes ?? current.gameNotes },
          {
            events: next.events ?? current.gameEvents,
            squadIds: next.squadIds ?? current.selectedPlayerIds,
            roster,
            final: next.final ?? false,
          },
        );
        try {
          const saved = await deps.saveGame(gameId, game);
          gameRef.current = saved ?? game;
          onSaved?.(gameId);
          return true;
        } catch (error) {
          logger.error('[AfterRecordModal] save failed:', error);
          showToast(t('afterRecord.saveError', 'Could not save. Please try again.'), 'error');
          return false;
        }
      };
      const result = saveChainRef.current.then(run, run);
      saveChainRef.current = result;
      return result;
    },
    [deps, gameId, onSaved, roster, showToast, t],
  );

  const commitEvents = useCallback(
    (nextEvents: GameEvent[]) => {
      setEvents(nextEvents);
      void persist({ events: nextEvents, squadIds });
    },
    [persist, squadIds],
  );

  // The report: saved like the finish screen's, and never lost by closing.
  const saveNotesIfEditing = useCallback(() => {
    if (isEditingNotes && editNotes !== notes) {
      setNotes(editNotes);
      void persist({ events, squadIds, notes: editNotes });
    }
    setIsEditingNotes(false);
  }, [isEditingNotes, editNotes, notes, persist, events, squadIds]);

  const handleClose = useCallback(() => {
    saveNotesIfEditing();
    onClose();
  }, [saveNotesIfEditing, onClose]);

  const closeGoalSheet = useCallback(() => {
    setGoalSheet(null);
    setEditingGoalId(null);
  }, []);
  useModalHardwareBack(true, handleClose);
  useModalHardwareBack(goalSheet !== null, closeGoalSheet);
  useModalHardwareBack(squadSheetOpen, () => setSquadSheetOpen(false));

  // A row's menu closes on a tap anywhere else.
  useEffect(() => {
    if (!menuGoalId) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuGoalId(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuGoalId]);

  const saveGoal = useCallback(
    (people: { scorerId?: string; assisterId?: string }) => {
      const next = editingGoalId
        ? updateGoal(events, editingGoalId, people)
        : addUntimedGoal(events, people, generateId('goal'));
      closeGoalSheet();
      commitEvents(next);
    },
    [editingGoalId, events, closeGoalSheet, commitEvents],
  );

  const handleFinish = useCallback(async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      const notesNow = isEditingNotes ? editNotes : notes;
      const ok = await persist({ events, squadIds, notes: notesNow, final: true });
      if (!ok) return;
      setIsEditingNotes(false);
      onRecorded?.(gameId);
      showToast(t('gameStatsModal.savedToast', 'Match saved'), 'success');
      onClose();
    } finally {
      setFinishing(false);
    }
  }, [finishing, isEditingNotes, editNotes, notes, persist, events, squadIds, onRecorded, gameId, showToast, t, onClose]);

  const game = gameRef.current;
  const teamName = game?.teamName ?? '';
  const opponentName = game?.opponentName ?? '';
  const homeOrAway = game?.homeOrAway ?? 'home';
  const score = scoreFromGoals(events, homeOrAway);
  const us = homeOrAway === 'away' ? score.awayScore : score.homeScore;
  const them = homeOrAway === 'away' ? score.homeScore : score.awayScore;
  // Win colour only for a win; a draw or a loss stays neutral.
  const won = us > them;
  const ourGoals = orderEventsByTime(events.filter((e) => e.type === 'goal'));
  const opponent = opponentGoalBounds(events);

  const dateLine = useMemo(() => {
    if (!game?.gameDate) return '';
    const d = new Date(`${game.gameDate}T12:00:00`);
    const date = Number.isNaN(d.getTime())
      ? game.gameDate
      : new Intl.DateTimeFormat(appLocale(i18n.language), { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' }).format(d);
    return `${date} · ${game.numberOfPeriods ?? 2} × ${game.periodDurationMinutes ?? 0} min`;
  }, [game, i18n.language]);

  const sheetPeople =
    goalSheet?.step === 'assist' ? squadPlayers.filter((p) => p.id !== goalSheet.scorerId) : squadPlayers;
  const title = t('gameStatsModal.titleCurrentGame', 'Finish this game');

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modal}`} role="dialog" aria-modal="true" aria-label={title} data-testid="after-record-modal">
      <div className={`${modalContainerStyle} h-full w-full relative font-ui`}>
        <CollapsibleModalHeader title={title} onClose={handleClose} closeLabel={t('common.close', 'Close')} collapse={headerCollapse} />

        <div className="flex-1 overflow-y-auto min-h-0" onScroll={headerCollapse.onScroll}>
          <div className="px-4 sm:px-6 pt-3 pb-6 space-y-6">
            {loadFailed ? (
              <p className={subtextStyle} data-testid="after-record-load-error">
                {t('afterRecord.loadError', 'The match could not be opened.')}
              </p>
            ) : !loaded ? (
              <p className={subtextStyle} role="status">{t('common.loading', 'Loading...')}</p>
            ) : (
              <>
                {/* The result, counted from the goals below. */}
                <div className={`s1-hero ${won ? 's1-hero-win' : 's1-hero-quiet'} px-[18px] pt-[18px] pb-4 text-ink`} data-testid="after-record-header">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                    <span className="min-w-0 break-words font-display text-[clamp(16px,5vw,20px)] font-bold leading-[1.05]">
                      {homeOrAway === 'home' ? teamName : opponentName}
                    </span>
                    <span className="flex flex-col items-center">
                      <span
                        data-testid="after-record-score"
                        className={`${won ? 's1-numeral-win' : 's1-numeral'} whitespace-nowrap pl-0.5 pr-2 font-display text-[clamp(40px,14vw,54px)] font-extrabold italic leading-[0.95] tabular-nums`}
                      >
                        {score.homeScore}–{score.awayScore}
                      </span>
                    </span>
                    <span className="min-w-0 break-words text-right font-display text-[clamp(16px,5vw,20px)] font-bold leading-[1.05]">
                      {homeOrAway === 'home' ? opponentName : teamName}
                    </span>
                  </div>
                  <p className="mt-1 text-center text-[14px] text-ink-2">{t('afterRecord.scoreCaption', 'by the goals recorded')}</p>
                  <p className="mt-2 text-center text-[14px] text-ink-3 tabular-nums">{dateLine}</p>
                </div>

                {/* Who was there. */}
                <div className="flex min-h-11 items-center gap-2 px-1 text-[15px] text-ink-2" data-testid="after-record-squad-line">
                  <span>
                    {t('afterRecord.squadCount', {
                      count: squadIds.length,
                      defaultValue_one: '{{count}} player took part',
                      defaultValue_other: '{{count}} players took part',
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSquadDraft(squadIds);
                      setSquadSheetOpen(true);
                    }}
                    data-testid="after-record-squad-change"
                    className="ml-auto min-h-11 px-3 rounded-full font-semibold text-ink underline underline-offset-4 decoration-white/30 hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    {t('gameStatsModal.quickSquadChange', 'Change')}
                  </button>
                </div>

                {/* Our goals: no minutes, scorer and assist only. */}
                <section className="s1-list p-4" data-testid="after-record-goals">
                  <h3 className="text-base font-semibold text-ink">{t('afterRecord.goalsTitle', 'Goals')}</h3>
                  <p className={`${subtextStyle} mt-1 mb-3`}>{t('afterRecord.goalsHint', 'Goals recorded afterwards get no minute.')}</p>
                  <div className="space-y-2">
                    {ourGoals.map((goal) => {
                      const scorer = goal.scorerId ? byId.get(goal.scorerId) : undefined;
                      const assister = goal.assisterId ? byId.get(goal.assisterId) : undefined;
                      return (
                        <div
                          key={goal.id}
                          data-testid="after-record-goal-row"
                          className="flex items-center gap-3 rounded-2xl bg-white/[0.03] px-4 py-3 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-ink">
                              {scorer ? playerLabel(scorer) : t('afterRecord.unknownScorer', 'Scorer not known')}
                            </p>
                            {assister && (
                              <p className="text-sm text-ink-3">{t('afterRecord.assistBy', 'Assist: {{name}}', { name: playerLabel(assister) })}</p>
                            )}
                          </div>
                          <div className="relative" ref={menuGoalId === goal.id ? menuRef : null}>
                            <button
                              type="button"
                              onClick={() => setMenuGoalId(menuGoalId === goal.id ? null : goal.id)}
                              className={iconButtonEditStyle}
                              aria-label={t('afterRecord.goalActions', 'Goal actions')}
                              aria-haspopup="menu"
                              aria-expanded={menuGoalId === goal.id}
                            >
                              <HiOutlineEllipsisVertical className="w-5 h-5" />
                            </button>
                            {menuGoalId === goal.id && (
                              <div role="menu" className={`${popoverMenuStyle} top-full mt-1`}>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={popoverItemStyle}
                                  onClick={() => {
                                    setMenuGoalId(null);
                                    setEditingGoalId(goal.id);
                                    setGoalSheet({ step: 'scorer' });
                                  }}
                                >
                                  <HiOutlinePencil className="w-4 h-4" />
                                  {t('common.edit', 'Edit')}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={`${popoverItemStyle} text-red-400!`}
                                  onClick={() => {
                                    setMenuGoalId(null);
                                    setDeleteGoalId(goal.id);
                                  }}
                                >
                                  <HiOutlineTrash className="w-4 h-4" />
                                  {t('common.delete', 'Delete')}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingGoalId(null);
                      setGoalSheet({ step: 'scorer' });
                    }}
                    data-testid="after-record-add-goal"
                    className={`${secondaryButtonStyle} mt-3 w-full`}
                  >
                    {t('afterRecord.addGoal', '+ Add a goal')}
                  </button>
                </section>

                {/* Their goals: just a count. */}
                <section className="s1-list flex items-center gap-3 p-4" data-testid="after-record-opponent">
                  <h3 className="flex-1 text-base font-semibold text-ink">{t('afterRecord.opponentGoals', 'Opponent goals')}</h3>
                  <button
                    type="button"
                    onClick={() => commitEvents(stepOpponentGoals(events, -1, ''))}
                    disabled={opponent.count <= opponent.min}
                    aria-label={t('afterRecord.opponentGoalMinus', 'Remove an opponent goal')}
                    data-testid="after-record-opponent-minus"
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.06] text-ink disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    <HiMinus className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <span className="min-w-8 text-center font-display text-3xl font-extrabold italic tabular-nums text-ink" data-testid="after-record-opponent-count">
                    {opponent.count}
                  </span>
                  <button
                    type="button"
                    onClick={() => commitEvents(stepOpponentGoals(events, 1, generateId('oppGoal')))}
                    aria-label={t('afterRecord.opponentGoalPlus', 'Add an opponent goal')}
                    data-testid="after-record-opponent-plus"
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.06] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    <HiPlus className="h-5 w-5" aria-hidden="true" />
                  </button>
                </section>

                <GameNotesEditor
                  gameNotes={notes}
                  isEditingNotes={isEditingNotes}
                  editGameNotes={editNotes}
                  notesTextareaRef={notesTextareaRef}
                  onStartEdit={() => {
                    setEditNotes(notes);
                    setIsEditingNotes(true);
                  }}
                  onSaveNotes={saveNotesIfEditing}
                  onCancelEdit={() => {
                    setEditNotes(notes);
                    setIsEditingNotes(false);
                  }}
                  onEditNotesChange={setEditNotes}
                />

                {/* The plan's minutes, labelled as the plan: the app never measures playing time. */}
                {plannedSeconds.length > 0 && (
                  <section className="s1-list" data-testid="after-record-planned">
                    <button
                      type="button"
                      onClick={() => setPlannedOpen((v) => !v)}
                      aria-expanded={plannedOpen}
                      data-testid="after-record-planned-toggle"
                      className="flex w-full items-center gap-3 rounded-[inherit] px-4 py-3.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    >
                      <span className="flex-1">
                        <span className="block text-base font-semibold text-ink">{t('afterRecord.plannedTitle', 'Planned playing time')}</span>
                        <span className="block text-sm text-ink-3">{t('afterRecord.plannedSubtitle', 'from the line-up plan')}</span>
                      </span>
                      <HiChevronDown className={`h-[18px] w-[18px] shrink-0 text-ink-3 transition-transform ${plannedOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                    {plannedOpen && (
                      <ul className="px-4 pb-3.5 space-y-1.5">
                        {plannedSeconds.map(({ id, seconds }) => {
                          const p = byId.get(id);
                          if (!p) return null;
                          const played = squadIds.includes(id);
                          return (
                            <li key={id} className="flex items-center justify-between text-[15px]" data-testid="after-record-planned-row">
                              <span className={played ? 'text-ink' : 'text-ink-3'}>{playerLabel(p)}</span>
                              <span className="tabular-nums text-ink-2">
                                {played
                                  ? t('afterRecord.plannedMinutes', '{{minutes}} min', { minutes: Math.round(seconds / 60) })
                                  : t('afterRecord.didNotPlay', 'not in the squad')}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        </div>

        {loaded && (
          <div className="shrink-0 px-4 sm:px-6 pt-3 pb-4 border-t border-hairline">
            {!alreadyRecorded && (
              <p className="mb-2.5 text-center text-[14px] text-ink-2">{t('afterRecord.finishHint', 'The match is marked as played when you press Done.')}</p>
            )}
            <button
              type="button"
              onClick={() => void handleFinish()}
              disabled={finishing}
              data-testid="after-record-done"
              className={`${primaryButtonStandardStyle} w-full`}
            >
              {t('common.doneButton', 'Done')}
            </button>
          </div>
        )}

        {/* "Lisää maali": who scored, then who assisted. */}
        {goalSheet && (
          <div className={`fixed inset-0 ${Z_LAYER.modalNested} flex items-end justify-center bg-black/60`} onClick={closeGoalSheet}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label={goalSheet.step === 'scorer' ? t('afterRecord.whoScored', 'Who scored?') : t('afterRecord.whoAssisted', 'Who assisted?')}
              data-testid="after-record-goal-sheet"
              className="w-full max-w-md s1-sheet rounded-t-[26px] px-4 pt-3 pb-[max(24px,env(safe-area-inset-bottom))] max-h-[85vh] overflow-y-auto font-ui text-ink"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4" aria-hidden="true" />
              <p className="px-1 text-sm text-ink-3">
                {editingGoalId
                  ? t('afterRecord.editGoalSubtitle', 'Edit goal · {{team}}', { team: teamName })
                  : t('afterRecord.addGoalSubtitle', 'Add a goal · {{team}}', { team: teamName })}
              </p>
              <h2 className={`${dialogTitleStyle} px-1`}>
                {goalSheet.step === 'scorer' ? t('afterRecord.whoScored', 'Who scored?') : t('afterRecord.whoAssisted', 'Who assisted?')}
              </h2>
              <div className="mt-4 grid grid-cols-3 gap-2">
                {sheetPeople.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid="after-record-pick"
                    onClick={() =>
                      goalSheet.step === 'scorer'
                        ? setGoalSheet({ step: 'assist', scorerId: p.id })
                        : saveGoal({ scorerId: goalSheet.scorerId, assisterId: p.id })
                    }
                    className={`${secondaryButtonStyle} min-h-12 px-2! truncate`}
                  >
                    {playerLabel(p)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-testid={goalSheet.step === 'scorer' ? 'after-record-unknown-scorer' : 'after-record-no-assist'}
                onClick={() =>
                  goalSheet.step === 'scorer' ? saveGoal({}) : saveGoal({ scorerId: goalSheet.scorerId })
                }
                className={`${secondaryButtonStyle} mt-2 w-full min-h-12`}
              >
                {goalSheet.step === 'scorer' ? t('afterRecord.notKnown', 'Not known') : t('afterRecord.noAssist', 'No assist')}
              </button>
              {goalSheet.step === 'scorer' && (
                <p className="mt-3 text-center text-sm text-ink-3">{t('afterRecord.nextAssist', 'Next: who assisted?')}</p>
              )}
            </div>
          </div>
        )}

        {/* "Muuta": the squad picker. A scorer or assister stays in. */}
        {squadSheetOpen && (
          <div className={`fixed inset-0 ${Z_LAYER.modalNested} flex items-end justify-center bg-black/60`} onClick={() => setSquadSheetOpen(false)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('gameSettingsModal.selectPlayers', 'Select Players')}
              data-testid="after-record-squad-sheet"
              className="w-full max-w-md s1-sheet rounded-t-[26px] px-4 pt-3 pb-[max(24px,env(safe-area-inset-bottom))] max-h-[85vh] overflow-y-auto font-ui text-ink"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4" aria-hidden="true" />
              <PlayerSelectionSection
                availablePlayers={pool}
                selectedPlayerIds={squadDraft}
                onSelectedPlayersChange={(ids) => setSquadDraft(Array.from(new Set([...ids, ...locked])))}
                title={t('gameSettingsModal.selectPlayers', 'Select Players')}
                playersSelectedText={t('gameSettingsModal.playersSelected', 'selected')}
                selectAllText={t('gameSettingsModal.selectAll', 'Select All')}
                noPlayersText={t('gameSettingsModal.noPlayersInRoster', 'No players in the team yet.')}
              />
              {locked.size > 0 && (
                <p className={`${subtextStyle} mt-2 px-1`}>{t('afterRecord.lockedHint', 'A player who scored or assisted stays in once the goal is recorded.')}</p>
              )}
              <div className="mt-5 flex gap-2.5">
                <button type="button" onClick={() => setSquadSheetOpen(false)} className={`${secondaryButtonStyle} flex-1 min-h-12`}>
                  {t('common.cancel', 'Cancel')}
                </button>
                <button
                  type="button"
                  data-testid="after-record-squad-save"
                  onClick={() => {
                    setSquadSheetOpen(false);
                    setSquadIds(squadDraft);
                    void persist({ events, squadIds: squadDraft });
                  }}
                  className={`${primaryButtonStyle} flex-1 min-h-12`}
                >
                  {t('common.save', 'Save')}
                </button>
              </div>
            </div>
          </div>
        )}

        <ConfirmationModal
          isOpen={deleteGoalId !== null}
          title={t('gameStatsModal.confirmDeleteEventTitle', 'Delete Event')}
          message={t('gameStatsModal.confirmDeleteEvent', 'Are you sure you want to delete this event? This cannot be undone.')}
          onConfirm={() => {
            if (deleteGoalId) commitEvents(removeEvent(events, deleteGoalId));
            setDeleteGoalId(null);
          }}
          onCancel={() => setDeleteGoalId(null)}
          confirmLabel={t('common.delete', 'Delete')}
          variant="danger"
        />
      </div>
    </div>
  );
};

export default AfterRecordModal;
