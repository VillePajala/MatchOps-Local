'use client';

/**
 * PlanQuickView - the playing-time planner in COMPACT mode for one game
 * (Onboarding v3, "Suunnitelma").
 *
 * The coach lands here right after naming the next game. It is the planner
 * reduced to one game: no Pelit / Tasapaino / Asetukset tabs, just the facts,
 * the pitch first, as in the full planner, with tap-to-swap (PlanFieldView, the same
 * pitch), the planned minutes, the keeper line, how the changes are made
 * (even minutes, or half time only), "Sekoita uudelleen", and
 * "muuta" for the date and the length. "Tarkempi muokkaus" opens the FULL
 * planner for the same plan as a layer; closing it returns here with the
 * changes. Every edit is saved to the plan and re-applied to its (unplayed)
 * game straight away, so leaving at any moment leaves the two in step.
 *
 * Whatever makes the whole lineup again (a shuffle, the style of the changes,
 * the second keeper) offers "Kumoa", which puts back exactly what was there.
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
import { HiCheck, HiOutlineChevronDown, HiOutlineChevronRight } from 'react-icons/hi2';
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
import { planSpread, subMoments } from '@/utils/playtimePlanner/spread';
import { defaultSubTimeSeconds } from '@/utils/playtimePlanner/subs';
import { NO_TEAM } from '@/utils/playtimePlanner/plannedMinutes';
import type { PlaytimePlan, PlanGame, PlanRotation } from '@/utils/playtimePlanner/types';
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
import KickoffAndSideFields from '@/components/KickoffAndSideFields';
import type { AppState } from '@/types';
import PlanFieldView, { type PlanPlayerMinutes } from '@/components/PlanFieldView';
import { fairnessCell } from '@/utils/playtimePlanner/colors';
import BottomSheet from '@/components/BottomSheet';
import ConfirmationModal from '@/components/ConfirmationModal';
import PlannedMinutesModal, { plannedGamesText } from '@/components/PlannedMinutesModal';
import { usePlannedMinutesCount } from '@/hooks/usePlannedMinutes';
import { lineupMatchesPlan } from '@/services/attendance';
import {
  giveRefusal,
  moveRefusal,
  refusalText,
  type StintRefusal,
} from '@/utils/playtimePlanner/editSub';
import { isGamePlayed } from '@/utils/playtimePlanner/reapply';
import { lazyModal } from '@/components/lazyModal';
import logger from '@/utils/logger';
import {
  CollapsibleModalHeader,
  subtextStyle,
  sectionLabelStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  inputBaseStyle,
  selectStyle,
  segmentTrackStyle,
  segmentStyle,
  segmentSelectedStyle,
  chipStyle,
  chipSelectedStyle,
  labelStyle,
  groupedListStyle,
  listRowStyle,
} from '@/styles/modalStyles';

const PlaytimePlannerModal = lazyModal(() => import('@/components/PlaytimePlannerModal'));

/** An inline "muuta" link: ink, underlined, 44px tall target. */
const changeLinkStyle =
  'inline-flex min-h-11 -my-2.5 items-center px-1 font-ui text-sm font-semibold text-ink underline decoration-ink-3 underline-offset-[3px] hover:decoration-ink rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-action';

/** A secondary action drawn as a quiet underlined link (44px target). */
const quietActionStyle =
  'inline-flex min-h-11 items-center px-2 font-ui text-sm font-semibold text-ink-2 hover:text-ink underline decoration-ink-3/70 underline-offset-[3px] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-action';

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

/** The two ways to make the changes, in the order the sheet shows them. */
const ROTATIONS: readonly PlanRotation[] = ['even', 'halfTime'];

/** One game's plan in numbers: how many sub moments, and the outfield players' minutes. */
const planNumbers = (plan: PlaytimePlan, game: PlanGame) => {
  const { outfield } = planSpread({ players: plan.players, games: [{ ...game, included: true }] });
  return {
    moments: subMoments(game).length,
    min: Math.round((outfield?.minSeconds ?? 0) / 60),
    max: Math.round((outfield?.maxSeconds ?? 0) / 60),
  };
};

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

const MINUTE_OPTIONS = [5, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45];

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
  const [editing, setEditing] = useState<null | 'date' | 'length' | 'formation' | 'keeper'>(null);
  // The keeper picker's second row ("who takes over at half time").
  const [secondKeeperOpen, setSecondKeeperOpen] = useState(false);
  const [rotationSheetOpen, setRotationSheetOpen] = useState(false);
  const [fullPlannerOpen, setFullPlannerOpen] = useState(false);
  // "Suunnitellut peliajat": the team's earlier matches, for who has had the least.
  const [plannedMinutesOpen, setPlannedMinutesOpen] = useState(false);
  const gameTeamId = game?.teamId || NO_TEAM;
  const teamCount = usePlannedMinutesCount(userId, gameTeamId);
  // This match's own team only: without matches to count there is no row.
  const earlier = teamCount?.teamId === gameTeamId && teamCount.matchCount > 0 ? teamCount : null;
  // Draft values for the inline editors.
  const [whenDraft, setWhenDraft] = useState<MatchWhen>({ gameDate: '', gameTime: '', homeOrAway: 'home' });
  const [periodsDraft, setPeriodsDraft] = useState<1 | 2>(2);
  const [minutesDraft, setMinutesDraft] = useState(15);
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
  // still what the suggestion left: the next edit, opening the full planner
  // (it edits and stores the plan itself) or leaving takes it down.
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
    if (!offer || (plan === offer.after && !fullPlannerOpen)) return;
    undoOfferRef.current = null;
    if (offer.toastId) dismissToast(offer.toastId);
  }, [plan, fullPlannerOpen, dismissToast]);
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
    if (!plan || fullPlannerOpen) return;
    const timer = setTimeout(() => setRotations(rotationChoicesFor(plan)), 0);
    return () => clearTimeout(timer);
  }, [plan, fullPlannerOpen]);
  const rotationChoices = rotations?.plan === plan ? rotations?.list ?? [] : [];
  const pickRotation = (choice: RotationChoice) => {
    setRotationSheetOpen(false);
    if (!plan || !planGame) return;
    // Already so, in numbers too: nothing to make again.
    const now = planNumbers(plan, planGame);
    const same = now.moments === choice.numbers.moments && now.min === choice.numbers.min && now.max === choice.numbers.max;
    if (plan.rotation === choice.rotation && same) return;
    applyNewLineup(choice.suggested);
  };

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
    setPeriodsDraft(planGame.numberOfPeriods === 1 ? 1 : 2);
    setMinutesDraft(planGame.periodMinutes);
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
    const next = changePlanGameLength(plan, planGame.id, periodsDraft, minutesDraft);
    const nextGame = next.games.find((g) => g.id === planGame.id);
    const subsMoved =
      !!nextGame &&
      planGame.subs.length > 0 &&
      nextGame.subs.some((s, i) => s.timeSeconds !== planGame.subs[i]?.timeSeconds);
    setEditing(null);
    guardedEdit(() => {
      setPlan(next);
      setGame({ ...game, numberOfPeriods: periodsDraft, periodDurationMinutes: minutesDraft });
      void persist(next, { numberOfPeriods: periodsDraft, periodDurationMinutes: minutesDraft });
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
  const openKeeperEditor = () => {
    setSecondKeeperOpen(secondKeeperId !== null);
    setEditing((e) => (e === 'keeper' ? null : 'keeper'));
  };
  const pickKeeper = (playerId: string) => {
    setEditing(null);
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
    setEditing(null);
    if (!plan || !planGame || !keeperId || playerId === secondKeeperId) return;
    applyNewLineup(changePlanKeepers(plan, planGame.id, playerId ? [keeperId, playerId] : [keeperId]));
  };

  // ── Full planner as a layer ─────────────────────────────────────────────
  const latestFromFullRef = useRef<PlaytimePlan | null>(null);
  const handleFullPlannerChange = useCallback(
    (p: PlaytimePlan) => {
      if (p.id === planId) latestFromFullRef.current = p;
    },
    [planId],
  );
  const closeFullPlanner = useCallback(() => {
    setFullPlannerOpen(false);
    const edited = latestFromFullRef.current;
    latestFromFullRef.current = null;
    if (!edited || edited.games.length === 0) return;
    // The full planner already stored the plan: show it either way. Bringing
    // the game in line is what may replace hand-moved players, so that waits
    // for the coach's answer.
    setPlan(edited);
    const g0 = edited.games[0];
    const lengthChanged =
      game && (game.numberOfPeriods !== g0.numberOfPeriods || game.periodDurationMinutes !== g0.periodMinutes);
    guardedEdit(() => {
      if (game && lengthChanged) {
        const periods: 1 | 2 = g0.numberOfPeriods === 1 ? 1 : 2;
        setGame({ ...game, numberOfPeriods: periods, periodDurationMinutes: g0.periodMinutes });
        void persist(edited, { numberOfPeriods: periods, periodDurationMinutes: g0.periodMinutes });
      } else {
        void persist(edited);
      }
    });
  }, [game, persist, guardedEdit]);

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
  const playerCount = plan.players.length - (planGame.absentIds?.length ?? 0);
  const comingPlayers = plan.players.filter((p) => !(planGame.absentIds ?? []).includes(p.id));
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
  const whenText = [formatShortGameDay(game.gameDate, language), game.gameTime].filter(Boolean).join(' · ');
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
          <div className="s1-hero s1-hero-quiet px-[18px] pb-4 pt-4">
            <p className={sectionLabelStyle} data-testid="plan-quick-date">{whenText}</p>
            <h2 className="mt-1.5 break-words font-display text-2xl font-bold leading-tight text-ink" data-testid="plan-quick-teams">
              {formatTeams(game.teamName, game.opponentName, game.homeOrAway)}
            </h2>
            <p className={`${subtextStyle} mt-1.5`} data-testid="plan-quick-facts">
              {t('firstPlan.facts', '{{players}} players · {{format}} · {{periods}} × {{minutes}} min', {
                players: playerCount,
                format: fieldSize,
                periods: planGame.numberOfPeriods,
                minutes: planGame.periodMinutes,
              })}
            </p>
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
          selectionResetKey={[editing, rotationSheetOpen, fullPlannerOpen, lineupVersion].join()}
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
          {earlier && (
            <div className="border-t border-hairline">
              <PlanRow
                testId="plan-quick-planned-minutes"
                label={t('plannedMinutes.title', 'Planned playing time')}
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
            <div className={segmentTrackStyle} role="group" aria-label={t('firstPlan.periodsLabel', 'Periods')}>
              {([1, 2] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={periodsDraft === n}
                  onClick={() => setPeriodsDraft(n)}
                  className={periodsDraft === n ? segmentSelectedStyle : segmentStyle}
                >
                  {n === 1 ? t('firstPlan.periodsOne', '1 period') : t('firstPlan.periodsTwo', '2 periods')}
                </button>
              ))}
            </div>
            <label htmlFor="plan-quick-minutes" className={labelStyle}>
              {t('firstPlan.minutesLabel', 'Minutes per period')}
            </label>
            <select
              id="plan-quick-minutes"
              value={minutesDraft}
              onChange={(e) => setMinutesDraft(Number(e.target.value))}
              className={selectStyle}
            >
              {[...new Set([...MINUTE_OPTIONS, planGame.periodMinutes])]
                .sort((a, b) => a - b)
                .map((m) => (
                  <option key={m} value={m}>
                    {t('firstPlan.minutesOption', '{{m}} min', { m })}
                  </option>
                ))}
            </select>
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
            <li className={`${listRowStyle} block! p-0!`} data-testid="plan-quick-keeper">
              <PlanRow
                label={t('firstPlan.rowKeeper', 'In goal')}
                value={keeperLine}
                onClick={keeperId ? openKeeperEditor : undefined}
                open={editing === 'keeper'}
              />
          {editing === 'keeper' && keeperId && (
            <div className="space-y-3 px-4 pb-4 pt-1">
              <div role="group" aria-label={t('firstPlan.pickKeeper', 'Who goes in goal?')} className="flex flex-wrap gap-2">
                {comingPlayers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={p.id === keeperId}
                    onClick={() => pickKeeper(p.id)}
                    className={p.id === keeperId ? chipSelectedStyle : chipStyle}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              {halfTime !== null && comingPlayers.length > 1 && !secondKeeperOpen && (
                <button type="button" onClick={() => setSecondKeeperOpen(true)} className={changeLinkStyle}>
                  {t('firstPlan.changeKeeperAtHalfTime', 'Change the keeper at half time')}
                </button>
              )}
              {halfTime !== null && secondKeeperOpen && (
                <div role="group" aria-labelledby="plan-quick-second-keeper" data-testid="plan-quick-second-keeper">
                  <p id="plan-quick-second-keeper" className={`${labelStyle} mb-2`}>
                    {t('firstPlan.pickSecondKeeper', 'Who goes in goal at half time?')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {secondKeeperId && (
                      <button type="button" onClick={() => pickSecondKeeper(null)} className={chipStyle}>
                        {t('firstPlan.noKeeperChange', 'No change')}
                      </button>
                    )}
                    {comingPlayers
                      .filter((p) => p.id !== keeperId)
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={p.id === secondKeeperId}
                          onClick={() => pickSecondKeeper(p.id)}
                          className={p.id === secondKeeperId ? chipSelectedStyle : chipStyle}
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
            {subTimes.length > 0 && (
              <li className={`${listRowStyle} block! p-0!`} data-testid="plan-quick-subs">
                {/* Both ways give the same minutes and stops: nothing to choose. */}
                <PlanRow
                  label={t('firstPlan.rotationTitle', 'Changes')}
                  value={subTimes
                    .map(([sec, count]) => t('firstPlan.subsAt', '{{time}} ({{n}})', { time: formatMoment(sec), n: count }))
                    .join(', ')}
                  onClick={rotations?.differ ? () => setRotationSheetOpen(true) : undefined}
                  opensDialog
                  ariaLabel={t('firstPlan.changeRotationAria', 'Choose how the changes are made')}
                />
              </li>
            )}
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
          {/* Two quiet links, not buttons: "Valmis" is the one action. */}
          <div className="flex flex-wrap justify-center gap-x-4">
            <button
              type="button"
              data-testid="plan-quick-reshuffle"
              onClick={handleReshuffle}
              className={quietActionStyle}
            >
              {t('firstPlan.reshuffle', 'Shuffle again')}
            </button>
            <button
              type="button"
              data-testid="plan-quick-full"
              onClick={() => setFullPlannerOpen(true)}
              className={quietActionStyle}
            >
              {t('firstPlan.moreEditing', 'Detailed editing')}
            </button>
          </div>
        </div>
      </div>

      {rotationSheetOpen && (
        <BottomSheet
          title={t('firstPlan.rotationTitle', 'Changes')}
          subtitle={
            <p className={subtextStyle}>{t('firstPlan.rotationHint', 'The lineup is made again when you choose. Playing times without the goalkeeper.')}</p>
          }
          onClose={() => setRotationSheetOpen(false)}
          layer="modal"
          phoneBack="modal"
          initialFocus="sheet"
          returnFocus
          trapFocus
          testId="plan-quick-rotation"
        >
          {rotationChoices.length === 0 && (
            <p className={`${subtextStyle} py-4`} role="status">
              {t('common.loading', 'Loading...')}
            </p>
          )}
          <ul className={`${groupedListStyle} mb-2`}>
            {rotationChoices.map((choice) => {
              const { moments, min, max } = choice.numbers;
              const chosen = plan.rotation === choice.rotation;
              return (
                <li key={choice.rotation} className={`${listRowStyle} p-0!`}>
                  <button
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => pickRotation(choice)}
                    className="flex min-h-14 w-full items-center gap-3 py-2.5 pl-[18px] pr-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold text-ink">
                        {rotationLabel(choice.rotation, moments)}
                      </span>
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
                    {chosen && <HiCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-action" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </BottomSheet>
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

      {fullPlannerOpen && (
        <PlaytimePlannerModal
          isOpen
          onClose={closeFullPlanner}
          initialTarget={{ planId, planGameId: planGame.id }}
          onActivePlanChange={handleFullPlannerChange}
          singlePlanLayer
        />
      )}
    </div>
  );
};

export default PlanQuickView;
