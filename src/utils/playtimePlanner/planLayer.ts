/**
 * What has become of a match's planned changes: which are made, which are late
 * and which come next. THE one reading of it - the boxes on the match field,
 * the timer's change card and the colour of the big clock are all drawn from
 * the same result (buildPlanLayer), so they can never disagree.
 *
 * A change stops showing when
 *  - it was made: its player stands at the position (or a later change of the
 *    position was made, which leaves the earlier ones behind),
 *  - its player was brought on somewhere else,
 *  - the next change of the same position is due,
 *  - the coach skipped its moment in the timer view ("Ohita"),
 *  - it is half of a position swap whose other half is gone, or
 *  - its player is not in the match squad.
 * Until then it is LATE from its planned second on, NEXT during the last
 * minute before it (only the first group ahead), and otherwise just PLANNED.
 * In extra time nothing shows: the plan covers regulation time only.
 *
 * WHY THERE IS A MEMORY (PlanProgress). The discs alone cannot tell "Noel has
 * not come on yet" from "Noel came on and has gone off again": both have Noel
 * on the bench. Without it, making the second change of a position brought the
 * first one back as late. The memory holds what was made, and is corrected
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
import type { PlannedPair } from '@/utils/fieldSubstitution';
import type { Player, Point } from '@/types';

/**
 * How far ahead of a planned change it is highlighted, on the field and by the
 * clock's colour - the same minute the interval sub timer warns ahead of its
 * reminder (useGameSessionReducer).
 */
export const PLANNED_WARNING_SECONDS = 60;

/**
 * Where a change stands against the clock. Before kick-off every change is
 * `planned`; `next` is the first group ahead, in the last minute before it;
 * `late` has come (its own second included) and is not made.
 */
export type PlanTurnStatus = 'planned' | 'next' | 'late';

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

/** One open change as the timer's card lists it and "Make the sub" carries it out. */
export interface PlanGroupChange {
  id: string;
  inPlayerId: string;
  /** Who goes off for them, as things stand now; null when nobody does. */
  outPlayerId: string | null;
  pair: PlannedPair;
}

/** A move made together with a moment's own changes so that nobody leaves a hole behind. */
export interface PlanMoveAlong {
  /** The earlier planned change it carries out; null when it is none. */
  id: string | null;
  inPlayerId: string;
  outPlayerId: string;
}

/** The open changes of one planned moment. */
export interface PlanGroup {
  timeSeconds: number;
  status: PlanTurnStatus;
  changes: PlanGroupChange[];
  /** What has to move with them (see closeHoles); usually nothing. */
  along: PlanMoveAlong[];
  /** Everything "Make the sub" carries out: the changes that can be made, and `along`. */
  pairs: PlannedPair[];
}

export interface PlanLayer {
  positions: PlanLayerPosition[];
  /** Every change still open, by moment, earliest first. */
  groups: PlanGroup[];
  /** Players whose turn it is to come on (next or late); empty before kick-off. */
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
  /** Sub id -> when, already late, its player was found on somewhere else. */
  broughtOn: Readonly<Record<string, number>>;
  /**
   * The changes the coach skipped in the timer view (skipKey) -> when. The name
   * is older than the skip and stays: it is what phones have stored, and there a
   * plain planned time (seconds) as the key covers every change of that moment.
   */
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
  /**
   * The position on the field; null when the changes have none there (stored
   * without a position, or the formation was changed since). The timer still
   * lists those.
   */
  occupant: PositionOccupant | null;
  /** Who plays the position now; null when nobody does or it cannot be told. */
  standingId: string | null;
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
 * Changes with no position on the field get a chain of their own per slot.
 */
function chainsFor(
  subs: readonly PlannedGameSub[],
  occupants: readonly PositionOccupant[],
  onField: ReadonlySet<string>,
  clock: number,
): PositionChain[] {
  const byLabel = new Map<string, PlannedGameSub[]>();
  const loose: PlannedGameSub[] = [];
  for (const s of [...subs].sort((a, b) => a.timeSeconds - b.timeSeconds)) {
    if (!s.positionLabel) loose.push(s);
    else byLabel.set(s.positionLabel, [...(byLabel.get(s.positionLabel) ?? []), s]);
  }
  const mine = new Map<PositionOccupant, PlannedGameSub[]>();
  for (const [label, list] of byLabel) {
    const spots = occupants.filter((o) => o.positionLabel === label);
    if (spots.length === 0) {
      loose.push(...list);
      continue;
    }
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
    runs.filter((run) => !placed.has(run)).forEach((run) => loose.push(...run));
  }
  const onPositions = occupants.map<PositionChain>((occupant) => {
    const list = mine.get(occupant) ?? [];
    return {
      occupant,
      standingId: occupant.player?.id ?? null,
      starterId: list[0]?.outPlayerId ?? null,
      subs: list,
    };
  });
  const offPositions = [...new Set(loose.map((s) => s.slotId))].map<PositionChain>((slotId) => {
    const list = loose.filter((s) => s.slotId === slotId).sort((a, b) => a.timeSeconds - b.timeSeconds);
    const starterId = list[0].outPlayerId;
    // No place to look at: whoever of its players is on the pitch, when it is just one.
    const on = [...new Set([starterId, ...list.map((s) => s.inPlayerId)])].filter((id) => id !== null && onField.has(id));
    return { occupant: null, standingId: on.length === 1 ? on[0] : null, starterId, subs: list };
  });
  return [...onPositions, ...offPositions];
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
 * Position swaps: changes of one moment whose players only trade places among
 * themselves (LB <-> RB, or three in a ring), each as the list of its changes.
 */
function swapRings(chains: readonly PositionChain[]): PlannedGameSub[][] {
  const byMoment = new Map<number, PlannedGameSub[]>();
  for (const s of chains.flatMap((c) => c.subs)) {
    byMoment.set(s.timeSeconds, [...(byMoment.get(s.timeSeconds) ?? []), s]);
  }
  const rings: PlannedGameSub[][] = [];
  for (const subs of byMoment.values()) {
    const seen = new Set<PlannedGameSub>();
    for (const first of subs) {
      const ring: PlannedGameSub[] = [];
      let at: PlannedGameSub | undefined = first;
      while (at && !seen.has(at)) {
        seen.add(at);
        ring.push(at);
        const inPlayerId: string = at.inPlayerId;
        at = subs.find((s) => s.outPlayerId === inPlayerId);
      }
      if (at === first && ring.length > 1) rings.push(ring);
    }
  }
  return rings;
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
  /** Made, and over without being made. */
  const made = new Set<PlannedGameSub>();
  const over = new Set<PlannedGameSub>();
  for (const chain of chains) {
    const reached = started ? reachedStep(chain, progress, clock) : 0;
    chain.subs.forEach((sub, i) => {
      if (i < reached) {
        (counts(progress.made[sub.id], clock) ? made : over).add(sub);
        return;
      }
      const turn: OpenTurn = { sub, chain, offIds: [playerAtStep(chain, i), sub.outPlayerId] };
      if (started) {
        const nextIsDue = chain.subs.slice(i + 1).some((later) => later.timeSeconds <= clock);
        const skipped = counts(progress.confirmed[skipKey(sub)] ?? progress.confirmed[sub.timeSeconds], clock);
        if (skipped || nextIsDue || counts(progress.broughtOn[sub.id], clock)) {
          over.add(sub);
          return;
        }
      }
      open.push(turn);
    });
  }
  // Half a swap is nothing to carry out: its player has no place to go to.
  for (const ring of swapRings(chains)) {
    if (!ring.some((s) => over.has(s) || (ring.length === 2 && made.has(s)))) continue;
    open = open.filter((t) => !ring.includes(t.sub));
  }
  // A player already on the field has nothing to come on for - unless another
  // open change takes them off first (a planned rest) or at the same moment (a
  // position swap; also when they were already put in the wrong one of the
  // moment's places).
  // Nor does it count as "already on" when the player still stands where the plan
  // has them until this change (LM's own player, due to move to RM).
  // Dropping one change can strand another, so repeat.
  const onField = onFieldIds(input.players);
  const takesOffFirst = (o: OpenTurn, t: OpenTurn) =>
    o !== t &&
    ((o.sub.timeSeconds <= t.sub.timeSeconds && o.offIds.includes(t.sub.inPlayerId)) ||
      (o.sub.timeSeconds === t.sub.timeSeconds && o.chain.standingId === t.sub.inPlayerId));
  const waitsInOwnPlace = (t: OpenTurn) =>
    chains.some(
      (c) =>
        c !== t.chain &&
        c.standingId === t.sub.inPlayerId &&
        (c.starterId === t.sub.inPlayerId ||
          c.subs.some((s) => s.inPlayerId === t.sub.inPlayerId && s.timeSeconds < t.sub.timeSeconds)),
    );
  const clearedElsewhere: OpenTurn[] = [];
  for (;;) {
    const stranded = open.filter(
      (t) =>
        onField.has(t.sub.inPlayerId) &&
        !waitsInOwnPlace(t) &&
        !open.some((o) => takesOffFirst(o, t)),
    );
    if (stranded.length === 0) return { open, clearedElsewhere };
    clearedElsewhere.push(...stranded);
    open = open.filter((t) => !stranded.includes(t));
  }
}

/**
 * Who goes off for an open change, and how "Make the sub" carries it out.
 *
 * The plan names who it expected there; after a skipped change or one made in
 * its own way somebody else may stand at the position, and they are the one who
 * goes off. Only while an earlier change of the position is still to come is the
 * plan's own name the right one to show.
 */
function changeAsItStands(
  turn: OpenTurn,
  open: readonly OpenTurn[],
  chains: readonly PositionChain[],
  onField: ReadonlySet<string>,
): PlanGroupChange {
  const { sub, chain } = turn;
  const { id, inPlayerId, outPlayerId: plannedOut } = sub;
  const spot = chain.occupant?.point;
  // Nobody at the position: the planned player may stand beside it (a disc
  // moved by hand), but not when they play another position by now. Where the
  // position itself is not on the field, the plan's name is all there is.
  const nearby =
    plannedOut !== null &&
    onField.has(plannedOut) &&
    (!chain.occupant || !chains.some((c) => c.occupant && c.standingId === plannedOut))
      ? plannedOut
      : null;
  const outNow = chain.standingId ?? nearby;
  const goesOff = outNow === inPlayerId ? null : outNow;
  const earlier = (t: OpenTurn) => t.chain === chain && t.sub.timeSeconds < sub.timeSeconds;
  const planSpeaks = open.some(earlier);
  return {
    id,
    inPlayerId,
    outPlayerId: planSpeaks ? plannedOut : goesOff,
    pair: { inPlayerId, outPlayerId: goesOff, ...(spot && !goesOff && outNow === null ? { spot } : {}) },
  };
}

/**
 * The moves that keep every position filled when a moment is carried out.
 *
 * A player coming on may still stand at another position: the change that took
 * them off it is late, or was skipped. Sending them on alone would leave that position empty and the team one short. So
 *  1. the earlier change is made in the same go: its player takes the place;
 *  2. when that player cannot (not in the squad, made and gone since, placed
 *     somewhere else by hand), the player who would go off takes the place;
 *  3. when nobody goes off either (an empty position would be filled by
 *     emptying another), the move is left out.
 */
function closeHoles(
  changes: readonly PlanGroupChange[],
  chains: readonly PositionChain[],
  input: PlanLayerInput,
  onField: ReadonlySet<string>,
  until: number,
): Pick<PlanGroup, 'along' | 'pairs'> {
  const { elapsedSeconds: clock, progress = NO_PROGRESS } = input;
  const chainOf = (id: string) => chains.find((c) => c.occupant && c.standingId === id);
  type Move = PlannedPair & { along?: PlanMoveAlong };
  const moves: Move[] = [];
  // The ones that move somebody, each player once - as applyPlannedPairs reads them.
  for (const { pair } of changes) {
    const { inPlayerId: on, outPlayerId: off, spot } = pair;
    if (on === off || (off === null && !spot)) continue;
    if (moves.some((m) => m.inPlayerId === on || (off !== null && m.outPlayerId === off))) continue;
    moves.push(pair);
  }

  /** The earlier changes that fill the place `leaving` leaves, or null when they cannot. */
  const earlierChanges = (leaving: string): Move[] | null => {
    const found: Move[] = [];
    const moving = (id: string) => [...moves, ...found].some((m) => m.inPlayerId === id);
    const replaced = (id: string) => [...moves, ...found].some((m) => m.outPlayerId === id);
    for (let off = leaving; ; ) {
      const chain = chainOf(off);
      const sub = chain?.subs.filter((s) => s.timeSeconds <= until).at(-1);
      if (!chain || !sub || counts(progress.made[sub.id], clock) || moving(sub.inPlayerId)) return null;
      const on = sub.inPlayerId;
      found.push({ inPlayerId: on, outPlayerId: off, along: { id: sub.id, inPlayerId: on, outPlayerId: off } });
      if (!onField.has(on) || replaced(on)) return found;
      // On the field already: only to be moved from where the plan had them until now.
      const own = chainOf(on);
      if (!own || (own.starterId !== on && !own.subs.some((s) => s.inPlayerId === on))) return null;
      off = on;
    }
  };

  for (;;) {
    /** The end of the line of moves `from` starts: the one that sends somebody off, or fills an empty place. */
    const last = (from: Move): Move => {
      const next = moves.find((m) => m.inPlayerId === from.outPlayerId);
      return next ? last(next) : from;
    };
    // Someone leaves a place nobody takes: a position, or any place on the pitch if it costs a player.
    const hole = moves.find(
      (m) =>
        onField.has(m.inPlayerId) &&
        !moves.some((o) => o.outPlayerId === m.inPlayerId) &&
        (chainOf(m.inPlayerId) !== undefined || last(m).outPlayerId !== null),
    );
    if (!hole) break;
    const leaving = hole.inPlayerId;
    const earlier = earlierChanges(leaving);
    if (earlier) {
      moves.push(...earlier);
      continue;
    }
    const end = last(hole);
    if (end.outPlayerId === null) {
      moves.splice(moves.indexOf(end), 1);
      continue;
    }
    const off = end.outPlayerId;
    moves.push({ inPlayerId: off, outPlayerId: leaving, along: { id: null, inPlayerId: off, outPlayerId: leaving } });
  }
  return {
    along: moves.flatMap((m) => (m.along ? [m.along] : [])),
    pairs: moves.map(({ along: _along, ...pair }) => pair),
  };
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
  const onField = onFieldIds(players);
  const chains = chainsFor(usableSubs(input, namesOf(input)), occupants, onField, clock);

  const made: Record<string, number> = { ...progress.made };
  const broughtOn: Record<string, number> = { ...progress.broughtOn };
  const confirmed: Record<string, number> = { ...progress.confirmed };
  let changed = false;
  // Noted later than the clock now stands: the clock was reset since. Dropped
  // for good, or it would count again once the clock runs past it.
  for (const notes of [made, broughtOn, confirmed]) {
    for (const [key, at] of Object.entries(notes)) {
      if (at <= clock) continue;
      delete notes[key];
      changed = true;
    }
  }

  for (const chain of chains) {
    const standing = chain.standingId;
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
      // The step stood on now may itself have been passed over before.
      if (back > 0) made[chain.subs[back - 1].id] ??= clock;
      changed = true;
    }
  }

  for (const sub of input.subs) {
    const at = progress.broughtOn[sub.id];
    if (counts(at, clock) && !onField.has(sub.inPlayerId) && clock - at < BROUGHT_ON_UNDO_SECONDS) {
      delete broughtOn[sub.id];
      changed = true;
    }
  }
  for (const { sub } of openTurns(chains, { ...input, progress: { made, broughtOn, confirmed } }).clearedElsewhere) {
    if (sub.timeSeconds > clock) continue;
    broughtOn[sub.id] = clock;
    changed = true;
  }
  return changed ? { made, broughtOn, confirmed } : progress;
}

/**
 * When, and who for whom. Not the position (it follows the players on the
 * field) nor the plan's own id (it can change when the plan is carried to the
 * match again). Another player planned for the same minute after the skip is a
 * new change.
 */
const skipKey = ({ timeSeconds, inPlayerId, outPlayerId }: PlannedGameSub): string =>
  `${timeSeconds}|${inPlayerId}|${outPlayerId ?? ''}`;

/** "Ohita" in the timer view: the changes now planned for one moment are not made. */
export function skipPlannedTime(
  progress: PlanProgress,
  subs: readonly PlannedGameSub[],
  timeSeconds: number,
  elapsedSeconds: number,
): PlanProgress {
  const confirmed = { ...progress.confirmed };
  for (const sub of subs) if (sub.timeSeconds === timeSeconds) confirmed[skipKey(sub)] = elapsedSeconds;
  return { ...progress, confirmed };
}

/** "Kumoa" on its message: the moment is open again. */
export function unskipPlannedTime(progress: PlanProgress, timeSeconds: number): PlanProgress {
  const confirmed = Object.entries(progress.confirmed).filter(([key]) => Number(key.split('|')[0]) !== timeSeconds);
  return { ...progress, confirmed: Object.fromEntries(confirmed) };
}

/**
 * Notes the changes "Make the sub" has just carried out. The discs alone could
 * leave it open: a player coming on for the second time looks the same as after
 * the first.
 */
export function noteMade(progress: PlanProgress, subIds: readonly string[], elapsedSeconds: number): PlanProgress {
  return { ...progress, made: { ...progress.made, ...Object.fromEntries(subIds.map((id) => [id, elapsedSeconds])) } };
}

/** The undo of "Make the sub": its changes are not made (the discs move back with it). */
export function forgetMade(progress: PlanProgress, subIds: readonly string[]): PlanProgress {
  const made: Record<string, number> = { ...progress.made };
  subIds.forEach((id) => delete made[id]);
  return { ...progress, made };
}

/** Builds the whole layer. See the module comment for the rules. */
export function buildPlanLayer(input: PlanLayerInput): PlanLayer {
  const { players, formationSnapPoints, elapsedSeconds: clock, started, inExtraTime } = input;
  const occupants = occupantsByPosition(formationSnapPoints, players);
  const names = namesOf(input);
  const onField = onFieldIds(players);
  const chains = chainsFor(inExtraTime ? [] : usableSubs(input, names), occupants, onField, started ? clock : 0);
  const { open } = openTurns(chains, input);

  const times = [...new Set(open.map((t) => t.sub.timeSeconds))].sort((a, b) => a - b);
  const firstAhead = times.find((time) => time > clock);
  const statusOf = (time: number): PlanTurnStatus => {
    if (!started) return 'planned';
    if (time <= clock) return 'late';
    return time === firstAhead && time - clock <= PLANNED_WARNING_SECONDS ? 'next' : 'planned';
  };
  const groups = times.map<PlanGroup>((timeSeconds) => {
    const changes = open
      .filter((t) => t.sub.timeSeconds === timeSeconds)
      .map((t) => changeAsItStands(t, open, chains, onField));
    const until = started ? Math.max(timeSeconds, clock) : timeSeconds;
    return {
      timeSeconds,
      status: statusOf(timeSeconds),
      changes,
      ...closeHoles(changes, chains, input, onField, until),
    };
  });
  const comingInIds = new Set(
    groups.filter((g) => g.status !== 'planned').flatMap((g) => g.changes.map((c) => c.inPlayerId)),
  );

  const positions = chains.flatMap<PlanLayerPosition>((chain) => {
    if (!chain.occupant) return [];
    return {
      positionLabel: chain.occupant.positionLabel,
      relX: chain.occupant.point.relX,
      relY: chain.occupant.point.relY,
      occupantId: chain.standingId,
      turns: open
        .filter((t) => t.chain === chain)
        .map(({ sub }) => ({
          id: sub.id,
          minute: Math.round(sub.timeSeconds / 60),
          timeSeconds: sub.timeSeconds,
          inPlayerId: sub.inPlayerId,
          name: names.get(sub.inPlayerId)!,
          status: statusOf(sub.timeSeconds),
        })),
    };
  });
  return { positions, groups, comingInIds, started };
}

/** Whether there is any change left to show. */
export const hasTurnsLeft = (layer: PlanLayer | undefined): layer is PlanLayer =>
  layer !== undefined && layer.positions.some((p) => p.turns.length > 0);
