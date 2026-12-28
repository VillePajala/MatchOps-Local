/**
 * The plan on the match field: which planned changes are still to be shown,
 * and where ("Plan on the field", round 3).
 *
 * The field keeps its own discs and names. This module works out the one thing
 * the plan adds: the CHANGES of each position ("12' Noel"), every one of them,
 * earliest first, and what has become of them once the clock runs.
 *
 * A change stops showing when
 *  - it was made: its player stands at the position (or a later change of the
 *    position was made, which leaves the earlier ones behind),
 *  - its player was brought on somewhere else,
 *  - the next change of the same position is due,
 *  - the coach confirmed its moment in the timer view, or
 *  - its player is not in the match squad.
 * Until then a change whose time has passed is MISSED, and the first group
 * still ahead of the clock is NEXT. In extra time nothing shows: the plan
 * covers regulation time only.
 *
 * WHY THERE IS A MEMORY (PlanProgress). The discs alone cannot tell "Noel has
 * not come on yet" from "Noel came on and has gone off again": both have Noel
 * on the bench. Without it, making the second change of a position brought the
 * first one back as missed. The memory holds what was made, and is corrected
 * when the coach takes a change back.
 *
 * Pure: no storage, no canvas.
 *
 * @module planLayer
 * @category Utils
 */

import { occupantsByPosition, type PositionOccupant } from './plannedChains';
import { isSidelinePosition } from '@/utils/positionLabels';
import type { PlannedGameSub } from './gameSubs';
import type { Player, Point } from '@/types';

/**
 * Where a change stands against the clock. Before kick-off every change is
 * `planned`; `next` is the first group ahead; `missed` has passed unmade.
 */
export type PlanTurnStatus = 'planned' | 'next' | 'missed';

/** One planned change at a position, as the field shows it. */
export interface PlanLayerTurn {
  /** The planned sub it came from. */
  id: string;
  /** Whole minutes from kick-off ("10'"). */
  minute: number;
  timeSeconds: number;
  inPlayerId: string;
  /** The incoming player's disc name (nickname first). */
  name: string;
  status: PlanTurnStatus;
}

/** One field position and the changes listed under it. */
export interface PlanLayerPosition {
  positionLabel: string;
  relX: number;
  relY: number;
  /** The disc standing on the position now; null when it is empty. */
  occupantId: string | null;
  /** Changes still to show, earliest first. */
  turns: PlanLayerTurn[];
}

export interface PlanLayer {
  positions: PlanLayerPosition[];
  /** Players whose turn it is to come on (next or missed); empty before kick-off. */
  comingInIds: ReadonlySet<string>;
  /** The match has kicked off: the disc at a position may no longer be its starter. */
  started: boolean;
}

/**
 * What has happened to the plan so far. Every entry carries the match clock
 * (seconds) it was noted at, and counts only from then on, so resetting the
 * clock voids it.
 */
export interface PlanProgress {
  /** Sub id -> when it was made at its own position. */
  made: Readonly<Record<string, number>>;
  /** Sub id -> when, already missed, its player was found on somewhere else. */
  broughtOn: Readonly<Record<string, number>>;
  /** Planned time (seconds) -> when the coach confirmed it in the timer view. */
  confirmed: Readonly<Record<string, number>>;
}

export const NO_PROGRESS: PlanProgress = { made: {}, broughtOn: {}, confirmed: {} };

export interface PlanLayerInput {
  subs: readonly PlannedGameSub[];
  /** Every disc of our team: the field AND the sideline. */
  players: readonly Player[];
  formationSnapPoints: readonly Point[];
  /** The match squad. Changes for anyone else are dropped; empty = unknown, nobody is. */
  squadIds: readonly string[];
  elapsedSeconds: number;
  /** The match has kicked off (the clock has run). */
  started: boolean;
  inExtraTime: boolean;
  /** Names for players not on a disc (a bench player planned to come on). */
  roster?: readonly Player[];
  progress?: PlanProgress;
}

/**
 * A player brought on by mistake and taken straight off again (within this
 * much match clock) has not cleared the change they missed.
 */
const BROUGHT_ON_UNDO_SECONDS = 60;

/** One position's planned run of players: the starter, then each change. */
interface PositionChain {
  occupant: PositionOccupant;
  /** Who the plan starts here (null when unknown). */
  starterId: string | null;
  subs: PlannedGameSub[];
}

const discName = (p: Player): string => p.nickname?.trim() || p.name;

/** The player at step `i` of a chain: 0 = the starter, 1 = the first change's. */
const playerAtStep = (chain: PositionChain, i: number): string | null =>
  i === 0 ? chain.starterId : chain.subs[i - 1].inPlayerId;

/** How far a player is from the step the clock says the position is at. */
function stepDistance(subs: readonly PlannedGameSub[], playerId: string | null, clock: number): number {
  if (!playerId) return Infinity;
  const expected = subs.filter((s) => s.timeSeconds <= clock).length;
  let best = Infinity;
  if (subs[0].outPlayerId === playerId) best = expected;
  subs.forEach((s, i) => {
    if (s.inPlayerId === playerId) best = Math.min(best, Math.abs(i + 1 - expected));
  });
  return best;
}

/**
 * Hands each position its own changes. A label that occurs once takes every
 * change with that label. A repeated one (two CBs) does not say which of the
 * two is meant, but its changes still carry their planned slot: each slot's run
 * goes to the disc that belongs to it, and what is left over in formation order.
 */
function chainsFor(
  subs: readonly PlannedGameSub[],
  occupants: readonly PositionOccupant[],
  clock: number,
): PositionChain[] {
  const byLabel = new Map<string, PlannedGameSub[]>();
  for (const s of [...subs].sort((a, b) => a.timeSeconds - b.timeSeconds)) {
    if (!s.positionLabel) continue;
    byLabel.set(s.positionLabel, [...(byLabel.get(s.positionLabel) ?? []), s]);
  }
  const mine = new Map<PositionOccupant, PlannedGameSub[]>();
  for (const [label, list] of byLabel) {
    const spots = occupants.filter((o) => o.positionLabel === label);
    if (spots.length === 0) continue;
    if (spots.length === 1) {
      mine.set(spots[0], list);
      continue;
    }
    const runs = [...new Set(list.map((s) => s.slotId))].map((slotId) => list.filter((s) => s.slotId === slotId));
    const pairs = runs
      .flatMap((run) => spots.map((spot) => ({ run, spot, d: stepDistance(run, spot.player?.id ?? null, clock) })))
      .sort((a, b) => a.d - b.d); // stable: ties keep formation order
    const placed = new Set<PlannedGameSub[]>();
    for (const { run, spot } of pairs) {
      if (placed.has(run) || mine.has(spot)) continue;
      mine.set(spot, run);
      placed.add(run);
    }
  }
  return occupants.map((occupant) => {
    const list = mine.get(occupant) ?? [];
    return { occupant, starterId: list[0]?.outPlayerId ?? null, subs: list };
  });
}

/** The changes that can show at all: a position, a name, and a place in the squad. */
function usableSubs(input: PlanLayerInput, names: ReadonlyMap<string, string>): PlannedGameSub[] {
  const squad = new Set(input.squadIds);
  return input.subs.filter((s) => names.has(s.inPlayerId) && (squad.size === 0 || squad.has(s.inPlayerId)));
}

const namesOf = (input: PlanLayerInput): Map<string, string> =>
  new Map([...(input.roster ?? []), ...input.players].map((p) => [p.id, discName(p)]));

const onFieldIds = (players: readonly Player[]): Set<string> =>
  new Set(
    players
      .filter((p) => typeof p.relX === 'number' && typeof p.relY === 'number' && !isSidelinePosition(p.relX))
      .map((p) => p.id),
  );

/** An entry noted at `at` counts once the clock has reached it (a reset clock has not). */
const counts = (at: number | undefined, clock: number): at is number => at !== undefined && at <= clock;

/** The step the position has reached: the latest change known to be made, else 0. */
function reachedStep(chain: PositionChain, progress: PlanProgress, clock: number): number {
  for (let i = chain.subs.length; i > 0; i--) {
    if (counts(progress.made[chain.subs[i - 1].id], clock)) return i;
  }
  return 0;
}

/** A change not yet made, with the player it takes off. */
interface OpenTurn {
  sub: PlannedGameSub;
  chain: PositionChain;
  offIds: Array<string | null>;
}

/**
 * The changes still to show, given what is known to be made. `clearedElsewhere`
 * are those dropped only because their player is already on the field.
 */
function openTurns(
  chains: readonly PositionChain[],
  input: PlanLayerInput,
): { open: OpenTurn[]; clearedElsewhere: OpenTurn[] } {
  const { elapsedSeconds: clock, started, progress = NO_PROGRESS } = input;
  let open: OpenTurn[] = [];
  const confirmed: OpenTurn[] = [];
  for (const chain of chains) {
    const reached = started ? reachedStep(chain, progress, clock) : 0;
    chain.subs.forEach((sub, i) => {
      if (i < reached) return;
      const turn: OpenTurn = { sub, chain, offIds: [playerAtStep(chain, i), sub.outPlayerId] };
      if (started) {
        if (counts(progress.confirmed[sub.timeSeconds], clock)) {
          confirmed.push(turn);
          return;
        }
        const nextIsDue = chain.subs.slice(i + 1).some((later) => later.timeSeconds <= clock);
        if (nextIsDue || counts(progress.broughtOn[sub.id], clock)) return;
      }
      open.push(turn);
    });
  }
  // A player already on the field has nothing to come on for - unless another
  // open change takes them off first (a planned rest) or at the same moment (a
  // position swap). A coach who confirms changes in the timer view without
  // moving the discs has made them all the same: whoever such a change took off
  // is really on the bench, so their return ahead still shows.
  // Nor does it count as "already on" when the player still stands where the plan
  // has them until this change (LM's own player, due to move to RM).
  // Dropping one change can strand another, so repeat.
  const onField = onFieldIds(input.players);
  const takesOffFirst = (o: OpenTurn, t: OpenTurn) =>
    o !== t && o.sub.timeSeconds <= t.sub.timeSeconds && o.offIds.includes(t.sub.inPlayerId);
  const waitsInOwnPlace = (t: OpenTurn) =>
    chains.some(
      (c) =>
        c !== t.chain &&
        c.occupant.player?.id === t.sub.inPlayerId &&
        (c.starterId === t.sub.inPlayerId ||
          c.subs.some((s) => s.inPlayerId === t.sub.inPlayerId && s.timeSeconds < t.sub.timeSeconds)),
    );
  const clearedElsewhere: OpenTurn[] = [];
  for (;;) {
    const stranded = open.filter(
      (t) =>
        onField.has(t.sub.inPlayerId) &&
        !waitsInOwnPlace(t) &&
        !open.some((o) => takesOffFirst(o, t)) &&
        !(t.sub.timeSeconds > clock && confirmed.some((o) => takesOffFirst(o, t))),
    );
    if (stranded.length === 0) return { open, clearedElsewhere };
    clearedElsewhere.push(...stranded);
    open = open.filter((t) => !stranded.includes(t));
  }
}

/**
 * Notes what the discs show to have happened since `progress`. Returns the same
 * object when nothing did, so it is safe to run on every render.
 *
 * The disc at a position moves its run FORWARD to that player's change, or BACK
 * when the player belongs to an earlier step (the coach took the change back).
 * A starter who also returns later can mean either; the nearer moment decides:
 * shortly after the change it is an undo, close to the return it is the return.
 */
export function advancePlanProgress(progress: PlanProgress, input: PlanLayerInput): PlanProgress {
  const { elapsedSeconds: clock, started, inExtraTime, players } = input;
  if (!started || inExtraTime || input.subs.length === 0) return progress;
  const occupants = occupantsByPosition(input.formationSnapPoints, players);
  const chains = chainsFor(usableSubs(input, namesOf(input)), occupants, clock);

  const made: Record<string, number> = { ...progress.made };
  const broughtOn: Record<string, number> = { ...progress.broughtOn };
  let changed = false;

  for (const chain of chains) {
    const standing = chain.occupant.player?.id;
    if (!standing || chain.subs.length === 0) continue;
    const reached = reachedStep(chain, progress, clock);
    if (playerAtStep(chain, reached) === standing) continue;
    let back = -1;
    let forward = -1;
    for (let i = 0; i <= chain.subs.length; i++) {
      if (playerAtStep(chain, i) !== standing) continue;
      if (i < reached) back = i;
      else if (i > reached && forward < 0) forward = i;
    }
    if (back >= 0 && forward >= 0) {
      const sinceMade = clock - progress.made[chain.subs[reached - 1].id];
      const untilReturn = chain.subs[forward - 1].timeSeconds - clock;
      if (sinceMade < untilReturn) forward = -1;
      else back = -1;
    }
    if (forward >= 0) {
      made[chain.subs[forward - 1].id] = clock;
      changed = true;
    } else if (back >= 0) {
      chain.subs.slice(back).forEach((s) => delete made[s.id]);
      changed = true;
    }
  }

  const onField = onFieldIds(players);
  for (const sub of input.subs) {
    const at = progress.broughtOn[sub.id];
    if (counts(at, clock) && !onField.has(sub.inPlayerId) && clock - at < BROUGHT_ON_UNDO_SECONDS) {
      delete broughtOn[sub.id];
      changed = true;
    }
  }
  for (const { sub } of openTurns(chains, { ...input, progress: { ...progress, made, broughtOn } }).clearedElsewhere) {
    if (sub.timeSeconds > clock) continue;
    broughtOn[sub.id] = clock;
    changed = true;
  }
  return changed ? { ...progress, made, broughtOn } : progress;
}

/** Notes (or, with `confirmed` false, takes back) the coach's confirmation of one planned moment. */
export function confirmPlannedTime(
  progress: PlanProgress,
  timeSeconds: number,
  elapsedSeconds: number,
  confirmed = true,
): PlanProgress {
  const next: Record<string, number> = { ...progress.confirmed };
  if (confirmed) next[timeSeconds] = elapsedSeconds;
  else delete next[timeSeconds];
  return { ...progress, confirmed: next };
}

/** Builds the whole layer. See the module comment for the rules. */
export function buildPlanLayer(input: PlanLayerInput): PlanLayer {
  const { players, formationSnapPoints, elapsedSeconds: clock, started, inExtraTime } = input;
  const occupants = occupantsByPosition(formationSnapPoints, players);
  const names = namesOf(input);
  const chains = chainsFor(inExtraTime ? [] : usableSubs(input, names), occupants, started ? clock : 0);
  const { open } = openTurns(chains, input);

  const ahead = open.map((t) => t.sub.timeSeconds).filter((time) => time >= clock);
  const nextTime = started && ahead.length > 0 ? Math.min(...ahead) : null;
  const statusOf = (time: number): PlanTurnStatus => {
    if (!started) return 'planned';
    if (time < clock) return 'missed';
    return time === nextTime ? 'next' : 'planned';
  };

  const comingInIds = new Set<string>();
  const positions = chains.map<PlanLayerPosition>((chain) => ({
    positionLabel: chain.occupant.positionLabel,
    relX: chain.occupant.point.relX,
    relY: chain.occupant.point.relY,
    occupantId: chain.occupant.player?.id ?? null,
    turns: open
      .filter((t) => t.chain === chain)
      .map(({ sub }) => {
        const status = statusOf(sub.timeSeconds);
        if (status !== 'planned') comingInIds.add(sub.inPlayerId);
        return {
          id: sub.id,
          minute: Math.round(sub.timeSeconds / 60),
          timeSeconds: sub.timeSeconds,
          inPlayerId: sub.inPlayerId,
          name: names.get(sub.inPlayerId)!,
          status,
        };
      }),
  }));
  return { positions, comingInIds, started };
}

/** Whether there is any change left to show. */
export const hasTurnsLeft = (layer: PlanLayer | undefined): layer is PlanLayer =>
  layer !== undefined && layer.positions.some((p) => p.turns.length > 0);
