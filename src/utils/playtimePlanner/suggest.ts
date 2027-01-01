/**
 * Playing-Time Planner — fair-share lineup generator (Batch 4).
 *
 * One tap builds a complete rotation for every INCLUDED game. Two styles, the
 * coach's choice on the plan (`plan.rotation`):
 *
 * - `halfTime`, the quiet one: walk the games in order with a running minutes
 *   accumulator, give each game's start to the players with the least
 *   accumulated time, and bring the remaining bench players on as subs: one
 *   round at half time when the bench fits, otherwise as many moments as it
 *   takes for every attending player to get time.
 * - `even`, the default: start from that, and when the minutes are not even
 *   enough (`isEvenEnough`: ten minutes at most, and nobody under 60 % of the
 *   most played), give a game more sub moments (three at most, players may come
 *   back on) - only where it really makes the total more even. A tournament day
 *   is judged as a whole (`dayRotation.ts`), so short games that even out
 *   between themselves keep their one round of changes.
 *
 * A goalkeeper the coach has chosen by hand stays. Otherwise one keeper plays
 * the whole game, and the duty rotates because the accumulator naturally pushes
 * last game's full-time keeper down the pecking order. Two keepers chosen by
 * hand swap halfway through and share the outfield minutes of their other half.
 *
 * Pure and deterministic: same plan in, same plan out. Excluded games are left
 * untouched. The result intentionally overwrites included games' lineups and
 * subs - callers confirm first or offer an undo.
 */

import type { PlaytimePlan, PlanGame, PlanRotation, PlanSlotAssignment, PlanSub } from './types';
import { gameKeepers, getGameSlots, keepersAreSuggested, type FieldSlot } from './lineup';
import { defaultSubTimeSeconds, makeSub } from './subs';
import { gameTotalSeconds } from './types';
import {
  evenestRotation,
  isEvenEnough,
  isLess,
  MAX_SUB_MOMENTS,
  momentChoices,
  partLengths,
  simpleRotation,
  type Rotation,
  type RotationRole,
} from './evenRotation';
import { evenTheDay, type DayGame, type GameShare } from './dayRotation';
import { toEngineGame } from './adapter';
import { computeSlotSegments, type SlotSegment } from './minutes';
import { planSpread, spreadGapSeconds, subMoments } from './spread';
import { getPositionLabelForFormationPosition, getRunningIntensity } from '@/utils/positionLabels';

/**
 * Which positions get relieved first at half time.
 *
 * Owner's order, from coaching a season of it: RIGHT MID, then LEFT MID, then
 * STRIKER. The wide midfielders cover the most ground repeatedly - up and back
 * for ninety minutes - where a striker's work is harder but intermittent, so
 * the wings are where fresh legs buy the most.
 *
 * This is NOT the same question as `getRunningIntensity`, which ranks the
 * striker top and is right to: the striker does run hardest. "Who runs most"
 * and "who should be relieved first" are different judgements, so this is its
 * own ordering rather than a fudge of that table - which is also used to place
 * the starting XI and should not be bent to serve rotation.
 *
 * Anything not named here falls back to running load, which was the previous
 * behaviour for every position.
 */
const SUB_FIRST: readonly string[] = ['RM', 'LM', 'ST'];

/**
 * Higher = subbed earlier. Named positions sit above every other slot; the
 * rest keep their running-load order beneath them.
 */
const subRankOf = (label: string): number => {
  const i = SUB_FIRST.indexOf(label);
  // 100 clears the 0-5 running-load band with room to spare, and reversing the
  // index keeps SUB_FIRST readable in the order a coach would say it.
  return i === -1 ? getRunningIntensity(label) : 100 + (SUB_FIRST.length - i);
};


/**
 * Times of the sub moments when the bench needs `k` rounds (k >= 2).
 *
 * The even split comes first: k + 1 equal parts, and in a two-period game half
 * time is always one of the moments (even k would straddle it, so k + 2 parts
 * and the first k are kept). Those exact times (12:30, 37:30 ...) are awkward
 * to coach by, so they are then rounded to times a coach can read off the
 * clock:
 *
 *  1. A moment that falls exactly on a period break (half time, the breaks of
 *     a three-period game) stays there.
 *  2. The other moments go to the 5-minute grid point closest to their even
 *     time - but only when every moment lands within a quarter of the even
 *     spacing (otherwise the grid would skew the windows, e.g. 2 x 8 min).
 *     Equal distance goes AWAY from the middle of the game, so 2 x 25 with
 *     k = 3 is the symmetric 10:00 / 25:00 / 40:00.
 *  3. Otherwise whole minutes, closest to the even time (same tie rule):
 *     2 x 15, k = 3 -> 7:00 / 15:00 / 23:00.
 *  4. Only a game too short for k distinct whole minutes keeps the exact
 *     seconds (2 x 1 min -> 0:30, 1:00).
 *
 * The moments are always strictly increasing and inside the game. The rounding
 * can make a window a minute or two longer or shorter than the even split; the
 * minutes accumulator in `oneRoundLineup` sees the real windows, so the
 * balancing across games still evens it out.
 *
 * Examples: 2 x 20 k = 3 -> 10:00, 20:00, 30:00; 2 x 25 k = 2 -> 10:00, 25:00;
 * 1 x 25 k = 2 -> 10:00, 15:00.
 *
 * Returns null only when the game is shorter than k + 2 seconds (a 0-minute
 * game). The caller then keeps the one-round path; such a game has no minutes
 * to share.
 */
function subWindowTimes(game: PlanGame, k: number): number[] | null {
  const total = gameTotalSeconds(game);
  const parts = game.numberOfPeriods === 2 && k % 2 === 0 ? k + 2 : k + 1;
  const ideal = Array.from({ length: k }, (_, j) => (total * (j + 1)) / parts);

  const periodSec = Math.max(0, game.periodMinutes) * 60;
  const isBreak = (t: number) =>
    game.numberOfPeriods > 1 && periodSec > 0 && Number.isInteger(t / periodSec) && t > 0 && t < total;
  const pinned = ideal.map((t) => (isBreak(t) ? t : null));
  const mid = total / 2;
  const spacing = total / parts;

  const fiveMin = snapToGrid(ideal, pinned, total, mid, 300);
  if (fiveMin && fiveMin.every((t, j) => Math.abs(t - ideal[j]) <= spacing / 4)) return fiveMin;
  const minutes = snapToGrid(ideal, pinned, total, mid, 60);
  if (minutes) return minutes;

  const times = ideal.map((t) => Math.round(t));
  const distinct = times.every((t, i) => t > 0 && t < total && (i === 0 || t > times[i - 1]));
  return distinct ? times : null;
}

/**
 * Pick k strictly increasing times, each a multiple of `grid` seconds inside
 * the game (pinned moments stay where they are), minimising the total distance
 * to the ideal times; equal distance prefers the point farther from `mid`.
 * Small DP over (moment, grid point) - k and the grid are tiny. Null when k
 * distinct points do not fit.
 */
function snapToGrid(
  ideal: number[],
  pinned: (number | null)[],
  total: number,
  mid: number,
  grid: number,
): number[] | null {
  const gridPoints: number[] = [];
  for (let t = grid; t < total; t += grid) gridPoints.push(t);
  type Cost = { dev: number; inward: number };
  const better = (a: Cost, b: Cost) => a.dev < b.dev - 1e-9 || (Math.abs(a.dev - b.dev) <= 1e-9 && a.inward < b.inward);
  const candidatesOf = (j: number): number[] => (pinned[j] !== null ? [pinned[j] as number] : gridPoints);
  const costOf = (j: number, t: number): Cost => {
    const dev = Math.abs(t - ideal[j]);
    // "Inward" = this point is closer to the middle of the game than the ideal.
    const inward = Math.abs(t - mid) < Math.abs(ideal[j] - mid) ? 1 : 0;
    return { dev, inward };
  };

  // best[j]: map candidate time -> { cost, prev } for sequences ending at moment j.
  let prevLayer = new Map<number, { cost: Cost; path: number[] }>();
  for (const t of candidatesOf(0)) prevLayer.set(t, { cost: costOf(0, t), path: [t] });
  for (let j = 1; j < ideal.length; j++) {
    const layer = new Map<number, { cost: Cost; path: number[] }>();
    for (const t of candidatesOf(j)) {
      let best: { cost: Cost; path: number[] } | null = null;
      for (const [pt, entry] of prevLayer) {
        if (pt >= t) continue;
        const c = costOf(j, t);
        const cost = { dev: entry.cost.dev + c.dev, inward: entry.cost.inward + c.inward };
        if (!best || better(cost, best.cost)) best = { cost, path: [...entry.path, t] };
      }
      if (best) layer.set(t, best);
    }
    prevLayer = layer;
  }
  let result: { cost: Cost; path: number[] } | null = null;
  for (const entry of prevLayer.values()) {
    if (!result || better(entry.cost, result.cost)) result = entry;
  }
  return result ? result.path : null;
}

/** A game's places: the goal, and the outfield ordered LAST-TO-BE-SUBBED first. */
interface GamePlaces {
  gkSlot: FieldSlot | undefined;
  outfield: FieldSlot[];
}

function gamePlaces(game: PlanGame): GamePlaces {
  const slots = getGameSlots(game.formationId);
  // Reversed for the substitution targets, so this one ordering drives both
  // halves of the decision and they cannot drift apart. Ties keep preset order
  // for determinism.
  const outfield = slots
    .filter((s) => !s.isGoalie)
    .map((slot, presetIndex) => ({
      slot,
      presetIndex,
      subRank: subRankOf(getPositionLabelForFormationPosition(slot.relX, slot.relY).label),
    }))
    .sort((a, b) => a.subRank - b.subRank || a.presetIndex - b.presetIndex)
    .map(({ slot }) => slot);
  return { gkSlot: slots.find((s) => s.isGoalie), outfield };
}

type Lineup = Pick<PlanGame, 'startingSlots' | 'subs'>;
type Credit = (playerId: string, seconds: number) => void;

/**
 * The quiet plan for one game: as few sub moments as get everybody on, each
 * player on once. `ordered` is every attending player, least-played first.
 */
function oneRoundLineup(game: PlanGame, ordered: string[], credit: Credit): Lineup {
  const { gkSlot, outfield: outfieldSlots } = gamePlaces(game);
  const slotCount = outfieldSlots.length + (gkSlot ? 1 : 0);
  const total = gameTotalSeconds(game);
  const half = defaultSubTimeSeconds(game);
  const secondHalf = Math.max(0, total - half);

  // XI = the least-played ATTENDING players (`ordered`).
  const xi = ordered.slice(0, Math.min(slotCount, ordered.length));
  const bench = ordered.slice(xi.length);

  // The MOST under-played starter takes goal: the GK is the one guaranteed
  // full game (never subbed), so the biggest deficit gets the biggest slice -
  // and next game the accumulator hands the gloves to someone else.
  // A keeper the coach chose is first in `ordered` for the same reason.
  // Least-played starters take the LOW-running slots (they stay the whole
  // game); the best-served of the XI take the high-running roles, which are
  // exactly the slots the half-time rotation targets below - so the legs
  // that tire first are also the ones that get relieved.
  let startingSlots: PlanSlotAssignment[] = [];
  let cursor = 0;
  if (gkSlot) startingSlots.push({ slotId: gkSlot.slotId, playerId: xi[cursor++] ?? null });
  for (const slot of outfieldSlots) {
    startingSlots.push({ slotId: slot.slotId, playerId: xi[cursor++] ?? null });
  }

  // Sub targets: the filled outfield slots, HIGHEST-running positions first
  // (wingers/striker before midfield before defence) - fresh legs go where
  // the running is. In the one-round case this also hands over the
  // best-served starters first (they were placed into those slots above).
  // GK is never a sub target.
  const filledBySlotId = new Map(startingSlots.map((a) => [a.slotId, a.playerId]));
  const subs: PlanSub[] = [];
  const subTargets = [...outfieldSlots]
    .reverse()
    .filter((slot) => filledBySlotId.get(slot.slotId) !== null && filledBySlotId.get(slot.slotId) !== undefined);
  const windowTimes =
    bench.length > subTargets.length && subTargets.length > 0
      ? subWindowTimes(game, Math.ceil(bench.length / subTargets.length))
      : null;

  if (!windowTimes) {
    // The bench fits into one round: every bench player comes on at half time.
    bench.slice(0, subTargets.length).forEach((playerId, i) => {
      subs.push(makeSub(subTargets[i].slotId, playerId, half));
    });

    // Update the accumulator with this game's outcome.
    const subbedSlotIds = new Set(subs.map((s) => s.slotId));
    for (const a of startingSlots) {
      if (!a.playerId) continue;
      credit(a.playerId, subbedSlotIds.has(a.slotId) ? half : total);
    }
    for (const sub of subs) {
      if (sub.inPlayerId) credit(sub.inPlayerId, secondHalf);
    }
  } else {
    // The bench is bigger than one round: spread it over several sub moments
    // so every attending player gets time. The later moments each take a full
    // round and the remainder comes on at the first one - that keeps minutes
    // closest together (16 in 8v8, 2 x 25: one sub at 10:00, seven at half
    // time, every outfield player 10:00-25:00). Each sub replaces whoever has
    // played most in this game so far, higher-running positions first on a
    // tie; the GK is never a target.
    //
    // Here starting is not automatically the best deal (a half-time sub can
    // outplay a starter), so the schedule is built from ROLES first and the
    // roles with the most minutes then go to the least-played players - the
    // GK's full game to the most under-played, as above.
    const k = windowTimes.length;
    const sizes = windowTimes.map((_, j) =>
      j === 0 ? bench.length - (k - 1) * subTargets.length : subTargets.length,
    );
    const roleSeconds = new Map<string, number>();
    const creditRole = (role: string, secs: number) => roleSeconds.set(role, (roleSeconds.get(role) ?? 0) + secs);
    const startRole = (slotId: string) => `start:${slotId}`;
    const onPitch = new Map(subTargets.map((slot) => [slot.slotId, { role: startRole(slot.slotId), since: 0 }]));
    const subRoles: { role: string; slotId: string; timeSeconds: number }[] = [];
    windowTimes.forEach((t, j) => {
      const ranked = subTargets
        .map((slot, rank) => {
          const occ = onPitch.get(slot.slotId)!;
          return { slotId: slot.slotId, rank, occ, soFar: (roleSeconds.get(occ.role) ?? 0) + (t - occ.since) };
        })
        .sort((x, y) => y.soFar - x.soFar || x.rank - y.rank);
      for (const { slotId, occ } of ranked.slice(0, sizes[j])) {
        const role = `sub:${subRoles.length}`;
        creditRole(occ.role, t - occ.since);
        onPitch.set(slotId, { role, since: t });
        subRoles.push({ role, slotId, timeSeconds: t });
      }
    });
    for (const occ of onPitch.values()) creditRole(occ.role, total - occ.since);
    // Starters outside the rotation (the GK) play the whole game.
    for (const a of startingSlots) {
      if (!roleSeconds.has(startRole(a.slotId))) creditRole(startRole(a.slotId), total);
    }

    // Most minutes first; ties keep role order (GK, then starters, then subs).
    const roles = [...startingSlots.map((a) => startRole(a.slotId)), ...subRoles.map((r) => r.role)];
    const byMinutes = roles
      .map((role, i) => ({ role, i }))
      .sort((x, y) => (roleSeconds.get(y.role) ?? 0) - (roleSeconds.get(x.role) ?? 0) || x.i - y.i);
    // `ordered` is every attending player, least-played first, and there is
    // exactly one role per attending player (the XI is full, the bench all comes on).
    const playerOf = new Map(byMinutes.map(({ role }, i) => [role, ordered[i]]));

    startingSlots = startingSlots.map((a) => ({ slotId: a.slotId, playerId: playerOf.get(startRole(a.slotId)) ?? null }));
    for (const r of subRoles) subs.push(makeSub(r.slotId, playerOf.get(r.role)!, r.timeSeconds));
    for (const role of roles) {
      const id = playerOf.get(role);
      if (id) credit(id, roleSeconds.get(role) ?? 0);
    }
  }

  return { startingSlots, subs };
}

const startsOnField = (role: RotationRole): boolean => (role.field & 1) === 1;

/** Who is on when: bit j of `field` = outside the goal in part j. */
interface CastMember {
  playerId: string;
  field: number;
}

/** Fill one game from a rotation: the roles with the most minutes go to the least-played players. */
function rotationLineup(
  game: PlanGame,
  ordered: string[],
  lockedKeepers: string[],
  rotation: Rotation,
): Lineup {
  const keeperRoles = rotation.roles.filter((r) => r.goal > 0);
  const fieldRoles = rotation.roles
    .filter((r) => r.goal === 0)
    .map((role, i) => ({ role, i }))
    .sort(
      (a, b) =>
        b.role.seconds - a.role.seconds ||
        Number(startsOnField(b.role)) - Number(startsOnField(a.role)) ||
        a.role.field - b.role.field ||
        a.i - b.i,
    )
    .map(({ role }) => role);

  const keepers = lockedKeepers.length > 0 ? lockedKeepers : ordered.slice(0, 1);
  const others = ordered.filter((id) => !keepers.includes(id));
  const cast = [
    ...keeperRoles.map((role, i) => ({ field: role.field, playerId: keepers[i] })),
    ...fieldRoles.map((role, i) => ({ field: role.field, playerId: others[i] })),
  ];
  return placeCast(game, cast, rotation.times, keepers);
}

/**
 * Where everybody plays. A player who stays on keeps their position, and one who
 * comes back returns to the old one when it is changing hands at that moment.
 * The positions that change most are the ones to relieve first (RM, LM, ST, then
 * the most running).
 */
function placeCast(
  game: PlanGame,
  cast: readonly CastMember[],
  times: readonly number[],
  keepers: readonly string[],
  /** Starters who keep a position the coach has given them (by player id). */
  startsAt: ReadonlyMap<string, string> = new Map(),
): Lineup {
  const { gkSlot, outfield } = gamePlaces(game);
  // First the chains (who follows whom), without saying where on the pitch.
  const chains: { from: number; playerId: string }[][] = outfield.map(() => []);
  const holder: (string | null)[] = outfield.map(() => null);
  const oldChain = new Map<string, number>();
  for (let part = 0; part <= times.length; part++) {
    const on = cast.filter(({ field }) => field & (1 << part)).map(({ playerId }) => playerId);
    const isOn = new Set(on);
    const open = holder.flatMap((id, c) => (id === null || !isOn.has(id) ? [c] : []));
    const coming = on.filter((id) => !holder.includes(id));
    const take = (playerId: string, chain: number) => {
      open.splice(open.indexOf(chain), 1);
      holder[chain] = playerId;
      oldChain.set(playerId, chain);
      chains[chain].push({ from: part === 0 ? 0 : times[part - 1], playerId });
    };
    const rest = coming.filter((id) => {
      const old = oldChain.get(id);
      if (old === undefined || !open.includes(old)) return true;
      take(id, old);
      return false;
    });
    rest.forEach((id) => {
      if (open.length > 0) take(id, open[0]);
    });
    open.forEach((c) => {
      holder[c] = null;
    });
  }

  // Then the positions: the busiest chain goes where fresh legs matter most.
  const slotOfChain = new Map<number, string>();
  const reliefFirst = [...outfield].reverse();
  const slotKeptBy = (chain: { from: number; playerId: string }[]) =>
    chain[0]?.from === 0 ? startsAt.get(chain[0].playerId) : undefined;
  chains.forEach((chain, c) => {
    const slotId = slotKeptBy(chain);
    if (slotId) slotOfChain.set(c, slotId);
  });
  const taken = new Set(slotOfChain.values());
  const openSlots = reliefFirst.filter((s) => !taken.has(s.slotId));
  chains
    .map((chain, c) => ({ c, changes: chain.length - 1, first: chain[1]?.from ?? Infinity }))
    .filter(({ c }) => !slotOfChain.has(c))
    .sort((a, b) => b.changes - a.changes || (a.first === b.first ? 0 : a.first - b.first) || a.c - b.c)
    .forEach(({ c }, i) => slotOfChain.set(c, openSlots[i].slotId));

  const starters = new Map<string, string>();
  const subs: PlanSub[] = [];
  const rank = new Map(reliefFirst.map((s, i) => [s.slotId, i]));
  chains.forEach((chain, c) => {
    const slotId = slotOfChain.get(c)!;
    chain.forEach(({ from, playerId }) => {
      if (from === 0) starters.set(slotId, playerId);
      else subs.push(makeSub(slotId, playerId, from));
    });
  });
  if (gkSlot && keepers[0]) starters.set(gkSlot.slotId, keepers[0]);
  if (gkSlot && keepers.length > 1) {
    const change = defaultSubTimeSeconds(game);
    subs.push(makeSub(gkSlot.slotId, keepers[1], change));
  }
  subs.sort((a, b) => a.timeSeconds - b.timeSeconds || (rank.get(a.slotId) ?? -1) - (rank.get(b.slotId) ?? -1));
  return {
    startingSlots: [...(gkSlot ? [gkSlot] : []), ...outfield].map(({ slotId }) => ({
      slotId,
      playerId: starters.get(slotId) ?? null,
    })),
    subs,
  };
}

/**
 * `k` sub moments, one of them the keeper's change in the middle: the others
 * split the time after and before it evenly, in whole minutes.
 */
function momentsAround(change: number, k: number, total: number): number[] {
  const after = Math.ceil((k - 1) / 2);
  const before = k - 1 - after;
  const split = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => Math.round((from + ((to - from) * (i + 1)) / (n + 1)) / 60) * 60);
  return [...split(0, change, before), change, ...split(change, total, after)];
}

/** Two keepers with as few sub moments as get everybody on. */
function fewestStopsForTwoKeepers(
  game: PlanGame,
  attending: number,
  outfieldSeats: number,
  secondKeeperStarts?: boolean,
): Rotation | null {
  for (let moments = 1; moments <= MAX_SUB_MOMENTS; moments++) {
    const even = evenestRotation({ game, attending, outfieldSeats, keepers: 2, moments, secondKeeperStarts });
    if (even) return even;
  }
  const total = gameTotalSeconds(game);
  const half = defaultSubTimeSeconds(game);
  let found: Rotation | null = null;
  for (let k = 1; k <= 2 * Math.ceil(attending / Math.max(1, outfieldSeats)); k++) {
    const times = momentsAround(half, k, total);
    // Too short a game for that many whole-minute moments.
    if (partLengths(times, total).some((d) => d <= 0)) break;
    const rotation = simpleRotation(times, half, total, attending, outfieldSeats);
    if (!rotation) break;
    found = rotation;
    if (rotation.roles.every((r) => r.seconds > 0)) break;
  }
  return found;
}

// ── The goalkeepers ─────────────────────────────────────────────────────────

/**
 * The keepers a new suggestion must keep: the ones in goal now, unless the last
 * suggestion put them there itself. A plan made before the suggestion marked
 * its own keepers does not say who chose them: they stay.
 */
function keepersChosenByHand(plan: PlaytimePlan, game: PlanGame): string[] {
  if (keepersAreSuggested(game)) return [];
  const absent = new Set(game.absentIds ?? []);
  const squad = new Set(plan.players.map((p) => p.id));
  const coming = gameKeepers(game).filter((id) => squad.has(id) && !absent.has(id));
  // The suggestion changes the keeper once at most, at half time.
  return coming.length > 2 ? [coming[0], coming[coming.length - 1]] : coming;
}

// ── The whole plan ──────────────────────────────────────────────────────────

/** A smaller improvement than this is not worth another stop. */
const WORTH_A_STOP_SECONDS = 60;

/**
 * Generate lineups + planned substitutions for all included games.
 * Returns a NEW plan; the input is never mutated.
 */
export function suggestFairShareLineup(plan: PlaytimePlan): PlaytimePlan {
  return suggestion(plan);
}

/** @param secondKeeperStarts one game with two keepers: the second one's place at kick-off, when it is given */
function suggestion(plan: PlaytimePlan, secondKeeperStarts?: boolean): PlaytimePlan {
  // Nothing to generate: return the SAME reference so callers (history, the
  // debounced autosave) treat it as a no-op rather than a phantom edit.
  if (!plan.games.some((g) => g.included) || plan.players.length === 0) return plan;
  const style: PlanRotation = plan.rotation ?? 'even';
  const locked = plan.games.map((g) => (g.included ? keepersChosenByHand(plan, g) : []));
  const quiet = quietPlan({ ...plan, rotation: style }, locked, secondKeeperStarts);
  if (style === 'halfTime' || isPlanEvenEnough(quiet)) return quiet;
  return plan.games.filter((g) => g.included).length === 1
    ? evenGame(quiet, locked, secondKeeperStarts) ?? evenDay(quiet)
    : evenDay(quiet);
}

/** Every included game with as few stops as get everybody on, least-played first from game to game. */
function quietPlan(plan: PlaytimePlan, locked: readonly string[][], secondKeeperStarts?: boolean): PlaytimePlan {
  // Stable pecking order for ties: roster order (coach-entered), not names.
  const rosterIndex = new Map<string, number>(plan.players.map((p, i) => [p.id, i]));
  // Accumulated planned seconds per player across the generated schedule.
  const acc = new Map<string, number>(plan.players.map((p) => [p.id, 0]));
  const credit: Credit = (id, seconds) => acc.set(id, (acc.get(id) ?? 0) + seconds);
  const games = plan.games.map((game, i): PlanGame => {
    if (!game.included) return game;
    const absent = new Set(game.absentIds ?? []);
    const byHand = locked[i];
    const ordered = plan.players
      .map((p) => p.id)
      .filter((id) => !absent.has(id))
      .sort(
        (a, b) => (acc.get(a) ?? 0) - (acc.get(b) ?? 0) || (rosterIndex.get(a) ?? 0) - (rosterIndex.get(b) ?? 0),
      );
    const rotation = byHand.length === 2 ? fewestStopsForTwoKeepers(game, ordered.length, outfieldSeatsOf(game), secondKeeperStarts) : null;
    let lineup: Lineup;
    if (rotation) {
      lineup = rotationLineup(game, ordered, byHand, rotation);
      for (const [id, seconds] of secondsInGame({ ...game, ...lineup })) credit(id, seconds);
    } else {
      lineup = oneRoundLineup(game, [...byHand, ...ordered.filter((id) => !byHand.includes(id))], credit);
    }
    const next = { ...game, ...lineup };
    // A hand-picked keeper stays hand-picked in the next suggestion too.
    return { ...next, suggestedKeepers: byHand.length > 0 ? [] : gameKeepers(next) };
  });
  return { ...plan, games };
}

/**
 * One game's changes made again around the line-up the coach has: whoever starts
 * keeps starting, in the same position, and whoever is in goal stays there. Only
 * who comes on, when and for whom is new. Without a line-up to keep (or with
 * several games to balance) it is the plain suggestion.
 */
export function suggestAroundLineup(plan: PlaytimePlan): PlaytimePlan {
  const included = plan.games.filter((g) => g.included);
  const game = included[0];
  const keepers = game ? gameKeepers(game) : [];
  const outfield = game ? gamePlaces(game).outfield : [];
  const startsAt = new Map(
    (game?.startingSlots ?? []).flatMap(({ slotId, playerId }) =>
      playerId && outfield.some((s) => s.slotId === slotId) ? [[playerId, slotId] as const] : [],
    ),
  );
  if (included.length !== 1 || keepers.length === 0 || keepers.length > 2 || startsAt.size === 0) {
    return suggestFairShareLineup(plan);
  }
  const only = (next: PlanGame): PlaytimePlan => ({ ...plan, games: plan.games.map((g) => (g.id === game.id ? next : g)) });
  const secondKeeperStarts = keepers.length === 2 ? startsAt.has(keepers[1]) : undefined;
  const suggested = suggestion(only({ ...game, suggestedKeepers: [] }), secondKeeperStarts).games.find((g) => g.id === game.id)!;

  // Who the suggestion put where is its own choice; what it found is the shares.
  const index = new Map(plan.players.map((p, i) => [p.id, i]));
  const share = shareOf(suggested, index);
  const absent = new Set(game.absentIds ?? []);
  const cast: CastMember[] = keepers.map((playerId) => ({ playerId, field: share.field[index.get(playerId) ?? -1] ?? 0 }));
  const others = plan.players.map((p) => p.id).filter((id) => !absent.has(id) && !keepers.includes(id));
  const roles = others
    .map((id) => ({ field: share.field[index.get(id)!], seconds: share.seconds[index.get(id)!] }))
    .sort((a, b) => b.seconds - a.seconds || a.field - b.field);
  // The longest shares go to the positions that are relieved last, and the
  // bench keeps its order.
  const starters = outfield.flatMap(({ slotId }) => others.filter((id) => startsAt.get(id) === slotId));
  const bench = others.filter((id) => !startsAt.has(id));
  const starting = roles.filter((role) => role.field & 1);
  const coming = roles.filter((role) => !(role.field & 1));
  // A bench too big for the search may still give the second keeper another place at
  // kick-off: then one player changes sides (`evenOutOffer` offers no such plan).
  const order = [...starters, ...bench];
  [...starting, ...coming].forEach((role, i) => cast.push({ playerId: order[i], field: role.field }));
  const lineup = placeCast(suggested, cast, share.times, keepers, startsAt);
  return { ...only({ ...game, ...lineup }), rotation: plan.rotation ?? 'even' };
}

const outfieldSeatsOf = (game: PlanGame): number => getGameSlots(game.formationId).filter((s) => !s.isGoalie).length;

const isPlanEvenEnough = (plan: PlaytimePlan): boolean => {
  const { outfield } = planSpread(plan, 'fullAttendance');
  return outfield === null || isEvenEnough(outfield.minSeconds, outfield.maxSeconds);
};

/**
 * One game: the fewest sub moments that make it even enough, else the smallest
 * gap. Null when this kind of game has no even rotation to try.
 */
function evenGame(quiet: PlaytimePlan, locked: readonly string[][], secondKeeperStarts?: boolean): PlaytimePlan | null {
  const i = quiet.games.findIndex((g) => g.included);
  const game = quiet.games[i];
  const absent = new Set(game.absentIds ?? []);
  const attending = quiet.players.map((p) => p.id).filter((id) => !absent.has(id));
  const keepers = locked[i].length === 2 ? 2 : 1;
  const read = (plan: PlaytimePlan) => {
    const gap = spreadGapSeconds(planSpread(plan, 'fullAttendance'));
    const stops = subMoments(plan.games[i]).length;
    const changes = plan.games[i].subs.length;
    return { plan, gap, score: isPlanEvenEnough(plan) ? [0, stops, changes, gap] : [1, gap, stops, changes] };
  };
  let best = read(quiet);
  let tried = false;
  for (let moments = 1; moments <= MAX_SUB_MOMENTS; moments++) {
    const rotation = evenestRotation({ game, attending: attending.length, outfieldSeats: outfieldSeatsOf(game), keepers, moments, secondKeeperStarts });
    if (!rotation) continue;
    tried = true;
    const lineup = rotationLineup(game, attending, locked[i], rotation);
    const next = read({ ...quiet, games: quiet.games.map((g, x) => (x === i ? { ...g, ...lineup } : g)) });
    const worthIt = next.score[0] === 0 || best.gap - next.gap >= WORTH_A_STOP_SECONDS;
    if (worthIt && isLess(next.score, best.score)) best = next;
    if (best.score[0] === 0) break;
  }
  return tried ? best.plan : null;
}

/** Several games: each shared out with everybody's minutes in the others in mind (`dayRotation.ts`). */
function evenDay(quiet: PlaytimePlan): PlaytimePlan {
  const index = new Map(quiet.players.map((p, i) => [p.id, i]));
  const places = quiet.games.flatMap((g, i) => (g.included ? [i] : []));
  // A long tournament has many games to even things out in: fewer moments to try in each.
  const few = places.length > MANY_GAMES;
  const day = places.map((i): DayGame => {
    const game = quiet.games[i];
    const total = gameTotalSeconds(game);
    const absent = new Set(game.absentIds ?? []);
    const attending = quiet.players.flatMap((p, x) => (absent.has(p.id) ? [] : [x]));
    const outfieldSeats = outfieldSeatsOf(game);
    const keepers = gameKeepers(game).map((id) => index.get(id) ?? -1);
    const keeperChange = defaultSubTimeSeconds(game);
    const fits =
      (game.numberOfPeriods === 1 || game.numberOfPeriods === 2) &&
      attending.length - Math.max(1, keepers.length) >= outfieldSeats - (keepers.length > 1 ? 1 : 0);
    const choices = !fits
      ? []
      : Array.from({ length: MAX_SUB_MOMENTS }, (_, k) => k + 1)
          .flatMap((k) => momentChoices(game, k, keepers.length > 1 ? keeperChange : undefined))
          .filter((times) => partLengths(times, total).every((d) => d >= total / SHORTEST_PART))
          .filter((times) => !few || isSymmetric(times, total));
    return {
      attending,
      totalSeconds: total,
      outfieldSeats,
      keepers,
      keeperChange,
      halfTime: game.numberOfPeriods === 2 ? total / 2 : null,
      choices,
      now: shareOf(game, index),
    };
  });
  const shares = evenTheDay(quiet.players.length, day);
  return {
    ...quiet,
    games: quiet.games.map((game, i) => {
      const share = shares[places.indexOf(i)];
      if (!share) return game;
      const cast = quiet.players.map((p, x) => ({ playerId: p.id, field: share.field[x] }));
      return { ...game, ...placeCast(game, cast, share.times, gameKeepers(game)) };
    }),
  };
}

/** With other games to even things out in, no change comes right after another one (an eighth of the game). */
const SHORTEST_PART = 8;
/** More games than this in one day, and only the symmetric sub moments are tried. */
const MANY_GAMES = 6;

const isSymmetric = (times: readonly number[], total: number): boolean =>
  times.every((t, i) => t + times[times.length - 1 - i] === total);

/** Every stretch somebody is on in this game. */
function stretchesOf(game: PlanGame): SlotSegment[] {
  const engineGame = toEngineGame(game);
  return engineGame.slots.flatMap(({ slotId }) => computeSlotSegments(engineGame, slotId));
}

function secondsInGame(game: PlanGame): Map<string, number> {
  const seconds = new Map<string, number>();
  for (const { playerId, startSeconds, endSeconds } of stretchesOf(game)) {
    if (playerId !== null) seconds.set(playerId, (seconds.get(playerId) ?? 0) + endSeconds - startSeconds);
  }
  return seconds;
}

/** A planned game as who is on in which part. */
function shareOf(game: PlanGame, index: ReadonlyMap<string, number>): GameShare {
  const times = subMoments(game);
  const starts = [0, ...times];
  const field = Array.from(index, () => 0);
  const seconds = Array.from(index, () => 0);
  for (const { slotId, playerId, startSeconds, endSeconds } of stretchesOf(game)) {
    const p = playerId === null ? undefined : index.get(playerId);
    if (p === undefined) continue;
    seconds[p] += endSeconds - startSeconds;
    if (slotId === 'gk') continue;
    starts.forEach((start, j) => {
      if (start >= startSeconds && start < endSeconds) field[p] |= 1 << j;
    });
  }
  return { times, field, seconds };
}
