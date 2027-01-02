'use client';

/**
 * PlanQuickView - the playing-time planner in COMPACT mode for one game
 * (Onboarding v3, "Suunnitelma").
 *
 * The planner for ONE game: no Pelit / Tasapaino / Asetukset tabs, just the
 * pitch with tap-to-swap (PlanFieldView, the same pitch the full planner uses),
 * the planned minutes, and one row per fact that folds its editor out: the day,
 * the length, the formation, who is in the match, the keeper and every planned
 * change. A plan for several games opens in the full planner
 * (PlaytimePlannerModal) instead. Every edit is saved to the plan and re-applied
 * to its (unplayed) game straight away, so leaving at any moment leaves the two
 * in step.
 *
 * Whatever changes more than the one tap shows (a shuffle, a player away, a
 * planned change, the second keeper) offers "Kumoa", which puts back exactly
 * what was there.
 *
 * Copy rule: facts only (who starts, minutes, changes) - never a claim about
 * fairness or that everyone plays. The totals chips and the pitch carry the
 * planner's own fairness colours (the same cumulative read the full planner
 * shows), so the two screens read alike; the colour is the only signal.
 *
 * Reusable on purpose: Home's "Näytä suunnitelma" will open this same screen.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppLanguage } from '@/hooks/useAppLanguage';
import { useQueryClient } from '@tanstack/react-query';
import { HiCheck, HiOutlineChevronDown, HiOutlineChevronRight, HiPlus } from 'react-icons/hi2';
import { queryKeys } from '@/config/queryKeys';
import { useToast } from '@/contexts/ToastProvider';
import { getPlan, savePlan } from '@/utils/playtimePlanner/storage';
import { getPlanLink } from '@/utils/playtimePlanner/planLinks';
import { getGameSubs, setGameSubs } from '@/utils/playtimePlanner/gameSubs';
import {
  moveStintToSlot,
  placePlayerInSlot,
  promoteSubToStarter,
  swapPlayersInGame,
  tryGiveStintToPlayer,
} from '@/utils/playtimePlanner/swap';
import { computePlanMinutes } from '@/utils/playtimePlanner/minutes';
import { toEnginePlan } from '@/utils/playtimePlanner/adapter';
import { ensureStartingSlots, gameKeepers, keepersAreSuggested, noteKeeperPick } from '@/utils/playtimePlanner/lineup';
import { evenOutOffer, outfieldMinutes } from '@/utils/playtimePlanner/evenOut';
import { subMoments } from '@/utils/playtimePlanner/spread';
import { addOrReplaceSub, defaultSubTimeSeconds } from '@/utils/playtimePlanner/subs';
import { NO_TEAM } from '@/utils/playtimePlanner/plannedMinutes';
import type { PlaytimePlan, PlanGame, PlanPlayer, PlanRotation } from '@/utils/playtimePlanner/types';
import { getGame, saveGame, updateGameDetails } from '@/utils/savedGames';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { getPresetById } from '@/config/formationPresets';
import {
  changePlanFormation,
  changePlanGameLength,
  changePlanKeepers,
  changePlanRotation,
  readPairedGameLineup,
  reshufflePlan,
  restorePairedGame,
  syncPairedGame,
  type PairedGameLineup,
} from '@/services/nextGamePair';
import { formatShortGameDay } from '@/utils/nextGameDates';
import { formatTeams, gameSide, type GameSide } from '@/utils/gameResult';
import PlanFormationFields from '@/components/PlanFormationFields';
import GameLengthFields, { type GameLength } from '@/components/GameLengthFields';
import KickoffAndSideFields from '@/components/KickoffAndSideFields';
import type { AppState, Player } from '@/types';
import PlanFieldView, { type PlanPlayerMinutes } from '@/components/PlanFieldView';
import { fairnessCell } from '@/utils/playtimePlanner/colors';
import AddPlanPlayerSheet from '@/components/AddPlanPlayerSheet';
import PlanSubSheet from '@/components/PlanSubSheet';
import PlanSubsEditor from '@/components/PlanSubsEditor';
import ConfirmationModal from '@/components/ConfirmationModal';
import PlannedMinutesModal, { plannedGamesText } from '@/components/PlannedMinutesModal';
import { usePlannedMinutesCount } from '@/hooks/usePlannedMinutes';
import { lineupMatchesPlan, planWithAbsences, planWithNewPlayer } from '@/services/attendance';
import {
  editPlannedSub,
  giveRefusal,
  moveRefusal,
  refusalText,
  removePlannedSub,
  type StintRefusal,
} from '@/utils/playtimePlanner/editSub';
import { isGamePlayed } from '@/utils/playtimePlanner/reapply';
import logger from '@/utils/logger';
import {
  CollapsibleModalHeader,
  subtextStyle,
  sectionLabelStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  inputBaseStyle,
  segmentTrackStyle,
  segmentStyle,
  segmentSelectedStyle,
  chipStyle,
  chipSelectedStyle,
  labelStyle,
  groupedListStyle,
  listRowStyle,
} from '@/styles/modalStyles';
import { formatClock } from '@/utils/localeFormat';

/** A secondary action drawn as a quiet underlined link (44px target). */
const quietActionStyle =
  'inline-flex min-h-11 items-center px-2 font-ui text-sm font-semibold text-ink-2 hover:text-ink underline decoration-ink-3/70 underline-offset-[3px] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-action';

/** "Lisää ..." inside an editor: a chip-sized button with its plus. */
const addButtonStyle = `${chipStyle} min-h-11! font-semibold! text-ink!`;

/** One row of the plan's lists: what it is, what it is now, and the way to change it. */
const PlanRow: React.FC<{
  label: string;
  value: string;
  /** Omit where there is nothing to choose: the row then only tells. */
  onClick?: () => void;
  /** The row folds its editor out under itself; omit when it opens another view. */
  open?: boolean;
  opensDialog?: boolean;
  /** The value always under the label: for a longer text. */
  stacked?: boolean;
  ariaLabel?: string;
  testId?: string;
}> = ({ label, value, onClick, open, opensDialog, stacked, ariaLabel, testId }) => {
  const Chevron = open === undefined ? HiOutlineChevronRight : HiOutlineChevronDown;
  const content = (
    <>
      {/* Side by side; a value that does not fit goes under its label (large text). */}
      <span className={`min-w-0 flex-1 ${stacked ? '' : 'flex flex-wrap items-center justify-between gap-x-3'}`}>
        <span className="block text-base font-semibold leading-snug text-ink">{label}</span>
        <span className={stacked ? `${subtextStyle} block` : 'text-base leading-snug text-ink-2 tabular-nums'}>{value}</span>
      </span>
      {onClick && (
        <Chevron className={`h-4 w-4 flex-none text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      )}
    </>
  );
  const rowStyle = 'flex min-h-14 w-full items-center gap-3 py-2.5 pl-[18px] pr-4 text-left';
  return onClick ? (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-expanded={open}
      aria-haspopup={opensDialog ? 'dialog' : undefined}
      aria-label={ariaLabel && `${ariaLabel}: ${value}`}
      className={`${rowStyle} focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
    >
      {content}
    </button>
  ) : (
    <div className={rowStyle} data-testid={testId}>{content}</div>
  );
};

/** How long "Kumoa" stays after the whole lineup was made again (as in the full planner). */
const UNDO_TOAST_MS = 10_000;

/** The two ways to make the changes, in the order they are shown. */
const ROTATIONS: readonly PlanRotation[] = ['even', 'halfTime'];

/** One game's plan in numbers: how many sub moments, and the outfield players' minutes. */
const planNumbers = (plan: PlaytimePlan, game: PlanGame) => ({
  moments: subMoments(game).length,
  ...outfieldMinutes(plan, game),
});

/** Every stop and everybody's minutes in the plan, names aside: equal = the same choice for the coach. */
const planShape = (plan: PlaytimePlan): string =>
  JSON.stringify([
    plan.games.filter((g) => g.included).map(subMoments),
    computePlanMinutes(toEnginePlan(plan)).players.map((p) => p.totalSeconds).sort((a, b) => a - b),
  ]);

interface RotationChoice {
  rotation: PlanRotation;
  suggested: PlaytimePlan;
  numbers: ReturnType<typeof planNumbers>;
}

/** What each way of making the changes would give; `differ` is false when there is nothing to choose. */
const rotationChoicesFor = (plan: PlaytimePlan): { plan: PlaytimePlan; list: RotationChoice[]; differ: boolean } => {
  const list = ROTATIONS.map((rotation) => {
    const suggested = changePlanRotation(plan, rotation);
    return { rotation, suggested, numbers: planNumbers(suggested, suggested.games[0]) };
  });
  return { plan, list, differ: new Set(list.map((c) => planShape(c.suggested))).size > 1 };
};

/** What "muuta" beside the day edits. */
type MatchWhen = { gameDate: string; gameTime: string; homeOrAway: GameSide };

export interface PlanQuickViewProps {
  planId: string;
  gameId: string;
  userId: string | undefined;
  /** "Näyttää hyvältä": the coach is done here. */
  onDone: () => void;
}

const PlanQuickView: React.FC<PlanQuickViewProps> = ({ planId, gameId, userId, onDone }) => {
  const { t } = useTranslation();
  const [language] = useAppLanguage();
  const { showToast, dismissToast } = useToast();
  const queryClient = useQueryClient();

  const [plan, setPlan] = useState<PlaytimePlan | null>(null);
  const [game, setGame] = useState<AppState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState<null | 'date' | 'length' | 'formation' | 'players' | 'keeper' | 'subs'>(null);
  // The keeper picker shows both halves ("who takes over at half time").
  const [secondKeeperOpen, setSecondKeeperOpen] = useState(false);
  const [addPlayerOpen, setAddPlayerOpen] = useState(false);
  // "Lisää vaihto": first who comes off (their position), then the change sheet.
  const [pickingOut, setPickingOut] = useState(false);
  const [subSheet, setSubSheet] = useState<{ slotId: string; subId?: string } | null>(null);
  // "Suunnitellut peliajat": the team's earlier matches, for who has had the least.
  const [plannedMinutesOpen, setPlannedMinutesOpen] = useState(false);
  const gameTeamId = game?.teamId || NO_TEAM;
  const teamCount = usePlannedMinutesCount(userId, gameTeamId);
  // This match's own team only: without matches to count there is no row.
  const earlier = teamCount?.isAsked && teamCount.matchCount > 0 ? teamCount : null;
  // Draft values for the inline editors.
  const [whenDraft, setWhenDraft] = useState<MatchWhen>({ gameDate: '', gameTime: '', homeOrAway: 'home' });
  const [lengthDraft, setLengthDraft] = useState<GameLength>({ numberOfPeriods: 2, periodMinutes: 15 });
  const [formationDraft, setFormationDraft] = useState('');
  // The coach moved players on the game's pitch by hand since the plan was
  // applied (the attendance sheet's same check). A plan edit re-applies the
  // plan to the pitch, so the first one asks first (review R13).
  const handEditedRef = useRef(false);
  const [pendingEdit, setPendingEdit] = useState<(() => void) | null>(null);

  // ── Load ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [p, g] = await Promise.all([getPlan(planId), getGame(gameId, userId)]);
        if (cancelled) return;
        if (!p || !g || p.games.length === 0) {
          setLoadFailed(true);
          return;
        }
        if (!isGamePlayed(g)) {
          const link = await getPlanLink(gameId);
          const linked = link?.planId === p.id ? p.games.find((pg) => pg.id === link.planGameId) : undefined;
          if (linked) {
            const roster = await getMasterRoster(userId);
            if (cancelled) return;
            handEditedRef.current = !lineupMatchesPlan(g, p, linked, roster);
          }
        }
        setPlan(p);
        setGame(g);
      } catch (error) {
        logger.error('[PlanQuickView] load failed:', error);
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [planId, gameId, userId]);

  // ── Save + re-apply, one at a time and in order ─────────────────────────
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const persist = useCallback(
    (next: PlaytimePlan, gamePatch?: Parameters<typeof syncPairedGame>[3]) => {
      chainRef.current = chainRef.current.then(async () => {
        try {
          await syncPairedGame(
            {
              savePlan,
              getGame: (id) => getGame(id, userId),
              saveGame: (id, g) => saveGame(id, g, userId),
              getPlanLink,
              getMasterRoster: () => getMasterRoster(userId),
              setGameSubs,
            },
            next,
            gameId,
            gamePatch,
          );
          await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
        } catch (error) {
          logger.error('[PlanQuickView] save failed:', error);
          showToast(t('firstPlan.saveError', 'Could not save the change. Please try again.'), 'error');
        }
      });
      return chainRef.current;
    },
    [gameId, userId, queryClient, showToast, t],
  );

  /** Run a plan edit, asking first when it would replace hand-moved players. */
  const guardedEdit = useCallback((apply: () => void) => {
    if (handEditedRef.current) setPendingEdit(() => apply);
    else apply();
  }, []);
  const confirmPendingEdit = useCallback(() => {
    handEditedRef.current = false; // asked once: the coach chose the plan
    pendingEdit?.();
    setPendingEdit(null);
  }, [pendingEdit]);

  /** Day, time and side touch only the game: no reason to redo its line-up. */
  const whenEditRef = useRef(0);
  const persistGameWhen = useCallback(
    (when: MatchWhen) => {
      const edit = ++whenEditRef.current;
      chainRef.current = chainRef.current.then(async () => {
        try {
          const stored = await getGame(gameId, userId);
          if (!stored) throw new Error('game missing');
          // updateGameDetails turns the score round with the side, so the side
          // goes along only when it differs from the stored match (an old match
          // without one is a home match).
          const { homeOrAway, ...dayAndTime } = when;
          const patch = homeOrAway === gameSide(stored.homeOrAway) ? dayAndTime : when;
          if (!(await updateGameDetails(gameId, patch, userId))) throw new Error('game missing');
          await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
        } catch (error) {
          logger.error('[PlanQuickView] date save failed:', error);
          // Show the match as it is stored, not the change that was not saved.
          const stored = await getGame(gameId, userId).catch(() => null);
          if (stored && edit === whenEditRef.current) {
            const { gameDate, gameTime, homeOrAway } = stored;
            setGame((current) => current && { ...current, gameDate, gameTime, homeOrAway });
          }
          showToast(t('firstPlan.saveError', 'Could not save the change. Please try again.'), 'error');
        }
      });
      return chainRef.current;
    },
    [gameId, userId, queryClient, showToast, t],
  );

  /** A change the game's line-up does not show: only the plan is stored. */
  const persistPlanOnly = useCallback(
    (next: PlaytimePlan) => {
      setPlan(next);
      chainRef.current = chainRef.current.then(async () => {
        try {
          if (!(await savePlan(next))) throw new Error('plan not saved');
        } catch (error) {
          logger.error('[PlanQuickView] plan save failed:', error);
          showToast(t('firstPlan.saveError', 'Could not save the change. Please try again.'), 'error');
        }
      });
    },
    [showToast, t],
  );

  const planGame: PlanGame | null = plan?.games[0] ?? null;

  const updatePlanGame = useCallback(
    (mutate: (g: PlanGame) => PlanGame) => {
      if (!plan || !planGame) return;
      const next: PlaytimePlan = {
        ...plan,
        // A keeper the coach puts in goal is theirs from then on.
        games: plan.games.map((g) => (g.id === planGame.id ? noteKeeperPick(g, mutate(g)) : g)),
      };
      guardedEdit(() => {
        setPlan(next);
        void persist(next);
      });
    },
    [plan, planGame, persist, guardedEdit],
  );

  // ── Pitch interactions ──────────────────────────────────────────────────
  const handleSwap = useCallback(
    (a: string, b: string) => updatePlanGame((g) => swapPlayersInGame(g, a, b)),
    [updatePlanGame],
  );
  // A bench player tapped onto a position takes that player's WHOLE game (a
  // swap), so a substitute never ends up in two places; an empty spot is filled
  // (the full planner's same rule, placePlayerInSlot).
  // A stint edit the planner's rules refuse says why, in the full planner's words.
  const showStintBlocked = useCallback(
    (refusal: StintRefusal) => {
      const nameOf = (id: string | null) => plan?.players.find((p) => p.id === id)?.name ?? id ?? '?';
      showToast(refusalText(t, refusal, nameOf), 'info');
    },
    [plan, showToast, t],
  );
  // One stint edit: applied when allowed, else the reason.
  const applyStintEdit = useCallback(
    (edit: (g: PlanGame) => PlanGame | null, refusalIn: (g: PlanGame) => StintRefusal) => {
      if (!planGame) return;
      if (edit(planGame) === null) {
        showStintBlocked(refusalIn(planGame));
        return;
      }
      updatePlanGame((g) => edit(g) ?? g);
    },
    [planGame, updatePlanGame, showStintBlocked],
  );
  // A selected stint handed to any player (bench or already in the game), or a
  // "?" stint filled from the field.
  const handleSetSubPlayer = useCallback(
    (subId: string, playerId: string) =>
      applyStintEdit(
        (g) => tryGiveStintToPlayer(g, subId, playerId),
        (g) => {
          const stint = g.subs.find((s) => s.id === subId);
          return stint ? giveRefusal(g, stint, playerId) : { reason: 'playsElsewhere', playerId };
        },
      ),
    [applyStintEdit],
  );
  // A stint onto another position's empty kickoff spot moves the change there;
  // onto its own position's spot the incomer starts (the full planner's rules).
  const handleMoveSub = useCallback(
    (subId: string, slotId: string) =>
      applyStintEdit((g) => moveStintToSlot(g, subId, slotId), (g) => moveRefusal(g, subId, slotId)),
    [applyStintEdit],
  );
  const handlePromoteSub = useCallback(
    (subId: string) => 
      applyStintEdit(
        (g) => promoteSubToStarter(g, subId),
        (g) => ({ reason: 'playsElsewhere', playerId: g.subs.find((s) => s.id === subId)?.inPlayerId ?? null }),
      ),
    [applyStintEdit],
  );
  const handleAssign = useCallback(
    (slotId: string, playerId: string | null) => updatePlanGame((g) => placePlayerInSlot(g, slotId, playerId)),
    [updatePlanGame],
  );

  // ── A whole new lineup, with "Kumoa" ────────────────────────────────────
  // The undo puts back the plan AND the game's own line-up (players moved by
  // hand, planned changes) as they were. It is offered only while the plan is
  // still what the edit left: the next edit or leaving takes it down.
  const undoOfferRef = useRef<{ after: PlaytimePlan; toastId: string | undefined } | null>(null);
  const [lineupVersion, setLineupVersion] = useState(0);
  const applyNewLineup = useCallback(
    (next: PlaytimePlan, message = t('firstPlan.newLineup', 'New lineup made')) => {
      if (!plan || next === plan) return;
      const before = plan;
      const wasHandEdited = handEditedRef.current;
      guardedEdit(() => {
        const read: { lineup: PairedGameLineup | null } = { lineup: null };
        chainRef.current = chainRef.current.then(async () => {
          try {
            read.lineup = await readPairedGameLineup({ getGame: (id) => getGame(id, userId), getGameSubs }, gameId);
          } catch (error) {
            logger.warn('[PlanQuickView] line-up not read before the edit:', error);
          }
        });
        setPlan(next);
        setLineupVersion((v) => v + 1);
        void persist(next);

        const offer: { after: PlaytimePlan; toastId: string | undefined } = { after: next, toastId: undefined };
        const replaced = undoOfferRef.current;
        if (replaced?.toastId) dismissToast(replaced.toastId);
        undoOfferRef.current = offer;
        offer.toastId = showToast(message, 'success', {
          durationMs: UNDO_TOAST_MS,
          action: {
            label: t('controlBar.undo', 'Undo'),
            onClick: () => {
              if (undoOfferRef.current !== offer) return;
              undoOfferRef.current = null;
              handEditedRef.current = wasHandEdited;
              setPlan(before);
              setLineupVersion((v) => v + 1);
              chainRef.current = chainRef.current.then(async () => {
                try {
                  if (!read.lineup) throw new Error('no line-up to put back');
                  await restorePairedGame(
                    { savePlan, getGame: (id) => getGame(id, userId), saveGame: (id, g) => saveGame(id, g, userId), setGameSubs },
                    before,
                    gameId,
                    read.lineup,
                  );
                  await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
                } catch (error) {
                  logger.error('[PlanQuickView] undo failed:', error);
                  showToast(t('firstPlan.saveError', 'Could not save the change. Please try again.'), 'error');
                }
              });
            },
          },
        });
      });
    },
    [plan, guardedEdit, persist, showToast, dismissToast, t, gameId, userId, queryClient],
  );
  useEffect(() => {
    const offer = undoOfferRef.current;
    if (!offer || plan === offer.after) return;
    undoOfferRef.current = null;
    if (offer.toastId) dismissToast(offer.toastId);
  }, [plan, dismissToast]);
  useEffect(
    () => () => {
      const offer = undoOfferRef.current;
      undoOfferRef.current = null;
      if (offer?.toastId) dismissToast(offer.toastId);
    },
    [dismissToast],
  );

  const handleReshuffle = useCallback(() => {
    if (plan) applyNewLineup(reshufflePlan(plan));
  }, [plan, applyNewLineup]);

  // What each way of making the changes would give. Counted after the screen has
  // been drawn (a big squad takes a moment on a phone), so neither the plan nor
  // the sheet waits for it. The coach gets exactly the one whose numbers they read.
  const [rotations, setRotations] = useState<ReturnType<typeof rotationChoicesFor> | null>(null);
  useEffect(() => {
    if (!plan) return;
    const timer = setTimeout(() => setRotations(rotationChoicesFor(plan)), 0);
    return () => clearTimeout(timer);
  }, [plan]);
  const rotationChoices = rotations?.plan === plan ? rotations?.list ?? [] : [];
  /** The plan is already so, in numbers too: nothing to make again. */
  const isCurrent = (choice: RotationChoice): boolean => {
    if (!plan || !planGame || plan.rotation !== choice.rotation) return false;
    const now = planNumbers(plan, planGame);
    return now.moments === choice.numbers.moments && now.min === choice.numbers.min && now.max === choice.numbers.max;
  };
  // A player away, a new one or a change made by hand can leave the minutes far apart.
  const sameStyle = rotationChoices.find((c) => c.rotation === (plan?.rotation ?? 'even'));
  const evenOut = plan && sameStyle ? evenOutOffer(plan, sameStyle.suggested) : null;
  /** Both ways the same: one is enough, and none when the plan is already so. */
  const shownChoices = rotations?.differ ? rotationChoices : rotationChoices.filter((c) => c.rotation === 'even' && !isCurrent(c));
  const pickRotation = (choice: RotationChoice) => {
    if (!isCurrent(choice)) applyNewLineup(choice.suggested);
  };

  // ── Who is in the match ─────────────────────────────────────────────────
  // A player away: their stretches go to the others, everything else stays (the
  // attendance sheet's same rule). Back again: a share of the game.
  const toggleAway = (player: PlanPlayer) => {
    if (!plan || !planGame) return;
    const absent = planGame.absentIds ?? [];
    const away = !absent.includes(player.id);
    applyNewLineup(
      planWithAbsences(plan, planGame.id, away ? [...absent, player.id] : absent.filter((id) => id !== player.id)),
      away
        ? t('firstPlan.playerAway', '{{name}} away', { name: player.name })
        : t('firstPlan.playerIn', '{{name}} in', { name: player.name }),
    );
  };
  const addToMatch = (player: Player) => {
    if (!plan || !planGame) return;
    applyNewLineup(
      planWithNewPlayer(plan, planGame.id, { id: player.id, name: player.name }),
      t('firstPlan.playerAdded', '{{name}} added', { name: player.name }),
    );
  };

  // ── Single planned changes, by the full planner's own rules ─────────────
  const applySubEdit = (edit: (g: PlanGame) => PlanGame, message: string) => {
    if (!plan || !planGame) return;
    const edited = edit(planGame);
    if (edited === planGame) return;
    applyNewLineup(
      { ...plan, games: plan.games.map((g) => (g.id === planGame.id ? noteKeeperPick(g, edited) : g)) },
      message,
    );
  };
  const removeSub = (subId: string) => {
    if (!planGame) return;
    const { game: without, removed } = removePlannedSub(planGame, subId);
    if (removed.length === 0) return;
    applySubEdit(
      () => without,
      removed.length === 1
        ? t('playtimePlanner.subs.removed', 'Substitution removed')
        : t('playtimePlanner.subs.removedMany', 'Removed: {{changes}}', {
            changes: removed.map((s) => `${formatMoment(s.timeSeconds)} ${nameById.get(s.inPlayerId ?? '') ?? '?'}`).join(', '),
          }),
    );
  };
  const openSub = (subId: string) => {
    const sub = planGame?.subs.find((s) => s.id === subId);
    if (sub) setSubSheet({ slotId: sub.slotId, subId });
  };
  // "Kumoa" over an open sheet can take away the very change it edits: it closes.
  const subGone = !!subSheet?.subId && !planGame?.subs.some((s) => s.id === subSheet.subId);
  useEffect(() => {
    if (subGone) setSubSheet(null);
  }, [subGone]);

  // ── Derived facts ───────────────────────────────────────────────────────
  const nameById = useMemo(() => new Map((plan?.players ?? []).map((p) => [p.id, p.name])), [plan]);
  // Who is in goal: the starter, then everybody who takes over, with the moment.
  const { keeperId, laterKeepers } = useMemo(() => {
    const starter = planGame ? ensureStartingSlots(planGame).find((s) => s.slotId === 'gk')?.playerId ?? null : null;
    const later = (planGame?.subs ?? [])
      .filter((s) => s.slotId === 'gk' && s.inPlayerId !== null)
      .sort((a, b) => a.timeSeconds - b.timeSeconds);
    return { keeperId: starter, laterKeepers: later };
  }, [planGame]);
  const secondKeeperId = planGame ? gameKeepers(planGame).find((id) => id !== keeperId) ?? null : null;
  // Also after an undo has brought the second one back.
  const showsSecondKeeper = secondKeeperOpen || secondKeeperId !== null;

  // The planner's own fairness read (cumulative planned minutes across the
  // whole plan + fair-share ratio): one engine run colours both the totals
  // chips and the pitch discs, exactly as the full planner does.
  const { minutesRows, minutesByPlayer } = useMemo(() => {
    const byPlayer: Record<string, PlanPlayerMinutes> = {};
    if (!plan) return { minutesRows: [], minutesByPlayer: byPlayer };
    const engine = computePlanMinutes(toEnginePlan(plan));
    const absent = new Set(planGame?.absentIds ?? []);
    for (const m of engine.players) byPlayer[m.playerId] = { minutes: Math.round(m.totalSeconds / 60), ratio: m.ratio };
    const rows = engine.players
      .filter((m) => !absent.has(m.playerId))
      .map((m) => ({
        id: m.playerId,
        name: nameById.get(m.playerId) ?? m.playerId,
        ...byPlayer[m.playerId],
      }))
      // Fewest minutes first, like the season list and Tasapaino: who gets too
      // little is the first thing seen (owner 2027-01-01).
      .sort((a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name, 'fi'));
    return { minutesRows: rows, minutesByPlayer: byPlayer };
  }, [plan, planGame, nameById]);

  const subTimes = useMemo(() => {
    if (!planGame) return [];
    const counts = new Map<number, number>();
    for (const s of planGame.subs) {
      if (!s.inPlayerId) continue;
      counts.set(s.timeSeconds, (counts.get(s.timeSeconds) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0] - b[0]);
  }, [planGame]);

  /** A planned moment, as the pitch writes it ("20'"). */
  const formatMoment = (seconds: number): string => `${Math.round(seconds / 60)}'`;

  // ── Inline editors ──────────────────────────────────────────────────────
  const openDateEditor = () => {
    setWhenDraft({
      gameDate: game?.gameDate ?? '',
      gameTime: game?.gameTime ?? '',
      homeOrAway: gameSide(game?.homeOrAway),
    });
    setEditing((e) => (e === 'date' ? null : 'date'));
  };
  const openLengthEditor = () => {
    if (!planGame) return;
    setLengthDraft({ numberOfPeriods: planGame.numberOfPeriods === 1 ? 1 : 2, periodMinutes: planGame.periodMinutes });
    setEditing((e) => (e === 'length' ? null : 'length'));
  };
  const applyDate = () => {
    if (!plan || !game || !/^\d{4}-\d{2}-\d{2}$/.test(whenDraft.gameDate)) return;
    setGame({ ...game, ...whenDraft });
    setEditing(null);
    void persistGameWhen(whenDraft);
  };
  const applyLength = () => {
    if (!plan || !planGame || !game) return;
    const { numberOfPeriods, periodMinutes } = lengthDraft;
    const next = changePlanGameLength(plan, planGame.id, numberOfPeriods, periodMinutes);
    const nextGame = next.games.find((g) => g.id === planGame.id);
    const subsMoved =
      !!nextGame &&
      planGame.subs.length > 0 &&
      nextGame.subs.some((s, i) => s.timeSeconds !== planGame.subs[i]?.timeSeconds);
    setEditing(null);
    guardedEdit(() => {
      setPlan(next);
      setGame({ ...game, numberOfPeriods, periodDurationMinutes: periodMinutes });
      void persist(next, { numberOfPeriods, periodDurationMinutes: periodMinutes });
      if (subsMoved) {
        showToast(
          t('playtimePlanner.overview.subTimesAdjusted', 'Substitution times were adjusted to the new game length.'),
          'info',
        );
      }
    });
  };
  const openFormationEditor = () => {
    if (!planGame) return;
    setFormationDraft(planGame.formationId);
    setEditing((e) => (e === 'formation' ? null : 'formation'));
  };
  const applyFormation = () => {
    setEditing(null);
    if (!plan || !planGame) return;
    const sameFormat = getPresetById(formationDraft)?.fieldSize === getPresetById(planGame.formationId)?.fieldSize;
    applyNewLineup(
      changePlanFormation(plan, planGame.id, formationDraft),
      sameFormat ? t('firstPlan.formationChanged', 'Formation changed') : undefined,
    );
  };
  const openSubsEditor = () => {
    setPickingOut(false);
    setEditing((e) => (e === 'subs' ? null : 'subs'));
  };
  const openKeeperEditor = () => {
    setSecondKeeperOpen(secondKeeperId !== null);
    setEditing((e) => (e === 'keeper' ? null : 'keeper'));
  };
  // The picker stays open: the other half's keeper is often the next choice.
  const pickKeeper = (playerId: string) => {
    if (!plan || !planGame || !keeperId) return;
    if (playerId === keeperId) {
      // The suggestion's own keeper picked by the coach: nothing moves, but the
      // next suggestion must keep them. Only the plan is stored.
      if (keepersAreSuggested(planGame)) persistPlanOnly({
        ...plan,
        games: plan.games.map((g) => (g.id === planGame.id ? { ...g, suggestedKeepers: [] } : g)),
      });
      return;
    }
    // One keeper: the two trade their whole games, nobody else's minutes change.
    if (!secondKeeperId) handleSwap(keeperId, playerId);
    // The second keeper to start: the two change halves.
    else applyNewLineup(changePlanKeepers(plan, planGame.id, [playerId, playerId === secondKeeperId ? keeperId : secondKeeperId]));
  };
  /** Who takes over at half time; null = the same keeper the whole game. */
  const pickSecondKeeper = (playerId: string | null) => {
    if (!plan || !planGame || !keeperId || playerId === secondKeeperId) return;
    applyNewLineup(changePlanKeepers(plan, planGame.id, playerId ? [keeperId, playerId] : [keeperId]));
  };

  const handleDone = useCallback(async () => {
    await chainRef.current; // the last edit is written before leaving
    // Every edit was already saved as it was made; the toast says so on the
    // way out, so "Valmis" never reads as "nothing happened" (review: after-plan).
    showToast(t('firstPlan.planSaved', 'Plan saved'), 'success');
    onDone();
  }, [onDone, showToast, t]);

  // ── Render ──────────────────────────────────────────────────────────────
  if (loadFailed) {
    return (
      <div className="s1-canvas min-h-screen min-h-[100dvh] font-ui text-ink flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className={subtextStyle}>{t('firstPlan.loadError', 'The plan could not be opened.')}</p>
        <button type="button" onClick={onDone} className={`${primaryButtonStyle} w-full max-w-sm min-h-12`}>
          {t('firstPlan.toHome', 'Go to Home')}
        </button>
      </div>
    );
  }
  if (!plan || !planGame || !game) {
    return (
      <div
        className="s1-canvas min-h-screen min-h-[100dvh] font-ui text-ink-3 flex items-center justify-center"
        role="status"
      >
        {t('common.loading', 'Loading...')}
      </div>
    );
  }

  const fieldSize = getPresetById(planGame.formationId)?.fieldSize ?? '';
  const awayIds = planGame.absentIds ?? [];
  const comingPlayers = plan.players.filter((p) => !awayIds.includes(p.id));
  const halfTime = planGame.numberOfPeriods === 2 ? defaultSubTimeSeconds(planGame) : null;
  const keeperLine = keeperId
    ? [
        nameById.get(keeperId) ?? '',
        ...laterKeepers.map((s) => {
          const name = nameById.get(s.inPlayerId ?? '') ?? '';
          return s.timeSeconds === halfTime
            ? t('firstPlan.keeperFromHalfTime', 'from half time {{name}}', { name })
            : t('firstPlan.keeperFrom', 'from {{time}} {{name}}', { time: formatMoment(s.timeSeconds), name });
        }),
      ].join(', ')
    : t('firstPlan.noKeeper', 'No keeper yet');
  const whenText = [formatShortGameDay(game.gameDate, language), game.gameTime && formatClock(game.gameTime, language)].filter(Boolean).join(' · ');
  const rotationLabel = (rotation: PlanRotation, moments: number): string => {
    if (rotation === 'even') return t('firstPlan.rotationEven', 'Even minutes');
    // A bench too big for one round needs more moments: then it is not "half time only".
    if (moments > 1) return t('firstPlan.rotationFewest', 'As few changes as possible');
    return halfTime !== null
      ? t('firstPlan.rotationHalfTime', 'At half time only')
      : t('firstPlan.rotationMiddle', 'Once, in the middle of the match');
  };

  return (
    <div
      data-testid="plan-quick-view"
      className="s1-canvas relative h-screen h-[100dvh] overflow-y-auto font-ui text-ink"
    >
      <div className="w-full max-w-md mx-auto px-4 pt-[env(safe-area-inset-top)] pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
        <header>
          <div className="-mx-4">
            <CollapsibleModalHeader title={t('firstPlan.title', 'Plan')} headingLevel={1} />
          </div>
          {/* Two small lines, no card: the pitch is what the coach came for, and the
              length and format are in the rows below (owner 2027-01-01). */}
          <div className="-mt-1 text-center">
            <h2 className="break-words text-base font-semibold leading-snug text-ink" data-testid="plan-quick-teams">
              {formatTeams(game.teamName, game.opponentName, game.homeOrAway)}
            </h2>
            <p className={`${subtextStyle} mt-0.5 tabular-nums`} data-testid="plan-quick-date">{whenText}</p>
          </div>
        </header>

        <div className="space-y-2">
        <PlanFieldView
          game={planGame}
          comingOnStrip={false}
          players={plan.players}
          minutesByPlayer={minutesByPlayer}
          onAssign={handleAssign}
          onSwapPlayers={handleSwap}
          onSetSubPlayer={handleSetSubPlayer}
          onMoveSub={handleMoveSub}
          onPromoteSub={handlePromoteSub}
          selectionResetKey={[editing, addPlayerOpen, subSheet !== null, lineupVersion].join()}
        />
          <p className={`${subtextStyle} px-1`}>
            {t('firstPlan.swapHint', 'Swap two players\' places: tap one and then the other.')}
          </p>
        </div>

        <section aria-labelledby="plan-quick-minutes-heading" className={groupedListStyle}>
          <h2 id="plan-quick-minutes-heading" className={`${sectionLabelStyle} px-[18px] pb-2.5 pt-3.5`}>
            {t('firstPlan.plannedMinutes', 'Planned playing time')}
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1.5 px-3 pb-3" data-testid="plan-quick-minutes">
            {minutesRows.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-1 px-2.5 min-h-10 rounded-[14px] text-[13px] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]"
                style={{ backgroundColor: fairnessCell(row.ratio), textShadow: '0 1px 2px rgba(0,0,0,0.45)' }}
              >
                <span className="truncate font-semibold">{row.name}</span>
                <span className="shrink-0 tabular-nums text-white/90">{row.minutes}&#39;</span>
              </li>
            ))}
          </ul>
          {evenOut && (
            <div
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-hairline py-3 pl-[18px] pr-3"
              data-testid="plan-quick-uneven"
            >
              <p className="min-w-0 flex-1 basis-40 text-base leading-snug text-ink">
                {t('firstPlan.uneven', 'Playing times vary: {{min}}–{{max}} min.', { min: evenOut.min, max: evenOut.max })}
              </p>
              <button
                type="button"
                onClick={() => applyNewLineup(evenOut.suggested, t('firstPlan.evenedOut', 'Playing times evened out'))}
                className={`${secondaryButtonStyle} shrink-0`}
              >
                {t('firstPlan.evenOut', 'Even them out')}
              </button>
            </div>
          )}
          {earlier && (
            <div className="border-t border-hairline">
              <PlanRow
                testId="plan-quick-planned-minutes"
                label={t('firstPlan.seasonMinutes', 'Planned playing time this season')}
                value={plannedGamesText(earlier, t)}
                stacked
                onClick={() => setPlannedMinutesOpen(true)}
              />
            </div>
          )}
        </section>

        <div className={groupedListStyle}>
          <ul>
            <li className={`${listRowStyle} block! p-0!`}>
              <PlanRow
                label={t('firstPlan.rowWhen', 'Time')}
                value={whenText}
                onClick={openDateEditor}
                open={editing === 'date'}
                ariaLabel={t('firstPlan.changeDateAria', 'Change the date, time or home/away')}
              />
        {editing === 'date' && (
          <div className="space-y-3 px-4 pb-4 pt-1">
            <label htmlFor="plan-quick-date-input" className={labelStyle}>
              {t('nextGameStep.dateLabel', 'Date')}
            </label>
            <input
              id="plan-quick-date-input"
              type="date"
              value={whenDraft.gameDate}
              onChange={(e) => setWhenDraft((d) => ({ ...d, gameDate: e.target.value }))}
              className={`${inputBaseStyle} [color-scheme:dark]`}
            />
            <KickoffAndSideFields
              gameTime={whenDraft.gameTime}
              onGameTimeChange={(gameTime) => setWhenDraft((d) => ({ ...d, gameTime }))}
              homeOrAway={whenDraft.homeOrAway}
              onHomeOrAwayChange={(homeOrAway) => setWhenDraft((d) => ({ ...d, homeOrAway }))}
            />
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(null)} className={`${secondaryButtonStyle} flex-1`}>
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={applyDate}
                disabled={!whenDraft.gameDate}
                className={`${primaryButtonStyle} flex-1`}
              >
                {t('common.save', 'Save')}
              </button>
            </div>
          </div>
        )}
            </li>
            <li className={`${listRowStyle} block! p-0!`}>
              <PlanRow
                label={t('firstPlan.rowLength', 'Length')}
                value={t('firstPlan.lengthValue', '{{periods}} × {{minutes}} min', {
                  periods: planGame.numberOfPeriods,
                  minutes: planGame.periodMinutes,
                })}
                onClick={openLengthEditor}
                open={editing === 'length'}
                ariaLabel={t('firstPlan.changeLengthAria', 'Change the length')}
              />
        {editing === 'length' && (
          <div className="space-y-3 px-4 pb-4 pt-1" data-testid="plan-quick-length-editor">
            <GameLengthFields value={lengthDraft} onChange={setLengthDraft} />
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(null)} className={`${secondaryButtonStyle} flex-1`}>
                {t('common.cancel', 'Cancel')}
              </button>
              <button type="button" onClick={applyLength} className={`${primaryButtonStyle} flex-1`}>
                {t('common.save', 'Save')}
              </button>
            </div>
          </div>
        )}
            </li>
            <li className={`${listRowStyle} block! p-0!`}>
              <PlanRow
                testId="plan-quick-formation"
                label={t('newGameSetupModal.formationLabel', 'Formation')}
                value={`${fieldSize} · ${getPresetById(planGame.formationId)?.name ?? ''}`}
                onClick={openFormationEditor}
                open={editing === 'formation'}
                ariaLabel={t('firstPlan.changeFormationAria', 'Change the formation')}
              />
              {editing === 'formation' && (
                <div className="space-y-3 px-4 pb-4 pt-1" data-testid="plan-quick-formation-editor">
                  <PlanFormationFields value={formationDraft} onChange={setFormationDraft} />
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setEditing(null)} className={`${secondaryButtonStyle} flex-1`}>
                      {t('common.cancel', 'Cancel')}
                    </button>
                    <button type="button" onClick={applyFormation} className={`${primaryButtonStyle} flex-1`}>
                      {t('common.save', 'Save')}
                    </button>
                  </div>
                </div>
              )}
            </li>
            <li className={`${listRowStyle} block! p-0!`}>
              <PlanRow
                testId="plan-quick-players"
                label={t('firstPlan.rowPlayers', 'Players')}
                value={
                  awayIds.length > 0
                    ? t('firstPlan.playersInAndAway', '{{in}} in, {{away}} away', { in: comingPlayers.length, away: awayIds.length })
                    : t('firstPlan.playersIn', '{{in}} in', { in: comingPlayers.length })
                }
                onClick={() => setEditing((e) => (e === 'players' ? null : 'players'))}
                open={editing === 'players'}
                ariaLabel={t('firstPlan.changePlayersAria', 'Choose who is in the match')}
              />
              {editing === 'players' && (
                <div className="space-y-3 px-[18px] pb-4 pt-1" data-testid="plan-quick-players-editor">
                  <p className={subtextStyle}>{t('firstPlan.tapAway', 'Tap a player who cannot come.')}</p>
                  <div className="flex flex-wrap gap-2">
                    {plan.players.map((p) => {
                      const away = awayIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={!away}
                          onClick={() => toggleAway(p)}
                          className={`${chipStyle} min-h-11! max-w-full ${
                            away ? 'bg-transparent! text-ink-3! shadow-none! border border-dashed border-white/25' : 'text-ink!'
                          }`}
                        >
                          <span className={`min-w-0 truncate ${away ? 'line-through' : ''}`}>{p.name}</span>
                          {away && <span>{t('firstPlan.away', 'away')}</span>}
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" onClick={() => setAddPlayerOpen(true)} className={addButtonStyle}>
                    <HiPlus className="h-4 w-4" aria-hidden="true" />
                    {t('firstPlan.addPlayer', 'Add a player')}
                  </button>
                </div>
              )}
            </li>
            <li className={`${listRowStyle} block! p-0!`} data-testid="plan-quick-keeper">
              <PlanRow
                label={t('firstPlan.rowKeeper', 'In goal')}
                value={keeperLine}
                onClick={keeperId ? openKeeperEditor : undefined}
                open={editing === 'keeper'}
              />
          {editing === 'keeper' && keeperId && (
            <div className="space-y-3 px-4 pb-4 pt-1">
              {/* First whether the goal changes hands at all: a link under the
                  names was missed by half the test coaches. */}
              {halfTime !== null && comingPlayers.length > 1 && (
                <div className={segmentTrackStyle} role="group" aria-label={t('firstPlan.rowKeeper', 'In goal')}>
                  <button
                    type="button"
                    aria-pressed={!showsSecondKeeper}
                    onClick={() => {
                      setSecondKeeperOpen(false);
                      pickSecondKeeper(null);
                    }}
                    className={showsSecondKeeper ? segmentStyle : segmentSelectedStyle}
                  >
                    {t('firstPlan.keeperWholeGame', 'Whole match')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={showsSecondKeeper}
                    onClick={() => setSecondKeeperOpen(true)}
                    className={showsSecondKeeper ? segmentSelectedStyle : segmentStyle}
                  >
                    {t('firstPlan.keeperChanges', 'Change at half time')}
                  </button>
                </div>
              )}
              <div role="group" aria-label={t('firstPlan.pickKeeper', 'Who goes in goal?')}>
                {halfTime !== null && showsSecondKeeper && (
                  <p className={`${labelStyle} mb-2`}>{t('firstPlan.keeperFirstHalf', 'First half')}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {comingPlayers.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={p.id === keeperId}
                      onClick={() => pickKeeper(p.id)}
                      className={`${p.id === keeperId ? chipSelectedStyle : chipStyle} min-h-11!`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
              {halfTime !== null && showsSecondKeeper && (
                <div role="group" aria-labelledby="plan-quick-second-keeper" data-testid="plan-quick-second-keeper">
                  <p id="plan-quick-second-keeper" className={`${labelStyle} mb-2`}>
                    {t('firstPlan.keeperSecondHalf', 'Second half')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {comingPlayers
                      .filter((p) => p.id !== keeperId)
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={p.id === secondKeeperId}
                          onClick={() => pickSecondKeeper(p.id)}
                          className={`${p.id === secondKeeperId ? chipSelectedStyle : chipStyle} min-h-11!`}
                        >
                          {p.name}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
            </li>
            <li className={`${listRowStyle} block! p-0!`} data-testid="plan-quick-subs">
              <PlanRow
                label={t('firstPlan.rotationTitle', 'Changes')}
                value={
                  subTimes.length > 0
                    ? subTimes
                        .map(([sec, count]) => t('firstPlan.subsAt', '{{time}} ({{n}})', { time: formatMoment(sec), n: count }))
                        .join(', ')
                    : t('firstPlan.noSubs', 'None')
                }
                onClick={openSubsEditor}
                open={editing === 'subs'}
                ariaLabel={t('firstPlan.changeSubsAria', 'Edit the changes')}
              />
              {editing === 'subs' && (
                <div className="pb-4" data-testid="plan-quick-subs-editor">
                  {planGame.subs.length > 0 && <PlanSubsEditor bare game={planGame} players={plan.players} onEdit={openSub} />}
                  <div className="space-y-3 px-[18px] pt-2">
                    <button
                      type="button"
                      aria-expanded={pickingOut}
                      onClick={() => setPickingOut((open) => !open)}
                      className={addButtonStyle}
                    >
                      <HiPlus className="h-4 w-4" aria-hidden="true" />
                      {t('firstPlan.addSub', 'Add a change')}
                    </button>
                    {pickingOut && (
                      <div role="group" aria-labelledby="plan-quick-who-off">
                        <p id="plan-quick-who-off" className="mb-2 text-sm font-medium text-ink-2">
                          {t('firstPlan.whoComesOff', 'Who comes off?')}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {ensureStartingSlots(planGame).map(
                            ({ slotId, playerId }) =>
                              playerId && (
                                <button
                                  key={slotId}
                                  type="button"
                                  onClick={() => {
                                    setPickingOut(false);
                                    setSubSheet({ slotId });
                                  }}
                                  className={`${chipStyle} min-h-11! text-ink!`}
                                >
                                  {nameById.get(playerId) ?? playerId}
                                </button>
                              ),
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  {rotations && (rotationChoices.length === 0 ? rotations.differ : shownChoices.length > 0) && (
                    <div className="mt-4 border-t border-hairline pt-4" role="group" aria-labelledby="plan-quick-rotation">
                      <p id="plan-quick-rotation" className="px-[18px] text-base font-semibold text-ink">
                        {t('firstPlan.redoSubs', 'Make all the changes again')}
                      </p>
                      <p className={`${subtextStyle} px-[18px]`}>
                        {t('firstPlan.rotationHint', "Choose how to substitute. The minutes are outfield players' playing times.")}
                      </p>
                      {rotationChoices.length === 0 && (
                        <p className={`${subtextStyle} px-[18px] py-4`} role="status">
                          {t('common.loading', 'Loading...')}
                        </p>
                      )}
                      {shownChoices.map((choice) => {
                        const { moments, min, max } = choice.numbers;
                        return (
                          <button
                            key={choice.rotation}
                            type="button"
                            onClick={() => pickRotation(choice)}
                            className="flex min-h-14 w-full items-center gap-3 py-2 pl-[18px] pr-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-base font-medium text-ink">{rotationLabel(choice.rotation, moments)}</span>
                              <span className={`${subtextStyle} block tabular-nums`}>
                                {t('firstPlan.rotationMoments', '{{count}} moments', { count: moments })}
                                {' · '}
                                <span className="whitespace-nowrap">
                                  {min === max
                                    ? t('firstPlan.minutesOption', '{{m}} min', { m: min })
                                    : t('firstPlan.rotationRange', '{{min}}–{{max}} min', { min, max })}
                                </span>
                              </span>
                            </span>
                            {isCurrent(choice) && <HiCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-action" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </li>
          </ul>
        </div>

        <div className="space-y-2 pt-2">
          <button
            type="button"
            data-testid="plan-quick-done"
            onClick={() => void handleDone()}
            className={`${primaryButtonStyle} w-full min-h-12`}
          >
            {t('firstPlan.looksGood', 'Done')}
          </button>
          {/* A quiet link, not a button: "Valmis" is the one action. */}
          <div className="flex justify-center">
            <button
              type="button"
              data-testid="plan-quick-reshuffle"
              onClick={handleReshuffle}
              className={quietActionStyle}
            >
              {t('firstPlan.reshuffle', 'Shuffle again')}
            </button>
          </div>
        </div>
      </div>

      {addPlayerOpen && (
        <AddPlanPlayerSheet
          userId={userId}
          planPlayerIds={plan.players.map((p) => p.id)}
          onAdd={addToMatch}
          onClose={() => setAddPlayerOpen(false)}
        />
      )}

      {subSheet && !subGone && (
        <PlanSubSheet
          key={subSheet.subId ?? 'add'}
          ownsBack
          game={planGame}
          slotId={subSheet.slotId}
          players={plan.players}
          minutesByPlayer={minutesByPlayer}
          editSubId={subSheet.subId}
          onEdit={openSub}
          onAdd={(sub) =>
            applySubEdit(
              (g) => ({ ...g, subs: addOrReplaceSub(g.subs, sub) }),
              t('playtimePlanner.subs.added', 'Substitution added'),
            )
          }
          onSave={(subId, edit) =>
            applySubEdit(
              (g) => editPlannedSub(g, subId, edit)?.game ?? g,
              t('playtimePlanner.lineup.subPlayerChanged', 'Substitution updated'),
            )
          }
          onRemove={removeSub}
          onClose={() => setSubSheet(null)}
        />
      )}

      <ConfirmationModal
        isOpen={pendingEdit !== null}
        title={t('firstPlan.handEditedTitle', 'Moved by hand')}
        message={t('attendance.redoWarning', 'The line-up will be made again from the plan. Changes made by hand on the pitch are replaced.')}
        confirmLabel={t('firstPlan.handEditedConfirm', 'Use the plan')}
        cancelLabel={t('common.cancel', 'Cancel')}
        onConfirm={confirmPendingEdit}
        onCancel={() => setPendingEdit(null)}
        variant="primary"
      />

      {plannedMinutesOpen && (
        <PlannedMinutesModal userId={userId} teamId={gameTeamId} onClose={() => setPlannedMinutesOpen(false)} />
      )}
    </div>
  );
};

export default PlanQuickView;
