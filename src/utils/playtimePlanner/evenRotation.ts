/**
 * Playing-Time Planner — the evenest rotation of ONE game with few stops.
 *
 * Given how many players share the outfield places and how long the game is,
 * this finds who is on in which part of the game. A "part" is the stretch
 * between two sub moments; a player's ROLE is the set of parts they are on.
 * Which real player gets which role, and which position, is decided by the
 * caller (`suggest.ts`): the roles with the most minutes go to the players who
 * have played least so far.
 *
 * For a given number of sub moments the answer is the fewest substitutions that
 * make the minutes even enough (`isEvenEnough`); when that many moments cannot,
 * the smallest gap between the most and the least planned minutes, and among
 * those the fewest substitutions.
 * It is found by going through every way to share the places (players are
 * interchangeable, so only the COUNTS matter), not by a rule of thumb: a player
 * may come back on, and that is often what makes few stops enough.
 *
 * Half time is always a sub moment in a two-period game, moments are whole
 * minutes a coach can read off the clock, and no part is shorter than five
 * minutes, so nobody is on for less than that.
 *
 * Pure and deterministic.
 */

import { gameTotalSeconds, type PlanGame } from './types';

/** Nobody is sent on for less than this (unless the game is too short for it). */
export const MIN_STINT_SECONDS = 5 * 60;
/** More stops than this in one game buy next to nothing. */
export const MAX_SUB_MOMENTS = 3;

/** At most ten minutes between the most and the least played ... */
export const EVEN_ENOUGH_SECONDS = 10 * 60;
/** ... and nobody gets less than this share of the most played one's minutes. */
export const EVEN_ENOUGH_SHARE = 0.6;

/** The most somebody may play when the least played gets `min` seconds. */
const mostAllowed = (min: number): number => Math.min(min + EVEN_ENOUGH_SECONDS, min / EVEN_ENOUGH_SHARE);

/** Even enough: 20 and 30 minutes are, 10 and 20 are not (half of the others). */
export const isEvenEnough = (min: number, max: number): boolean => max <= mostAllowed(min) + 1e-6;

/** One player's part in the game, without saying who it is or where they play. */
export interface RotationRole {
  /** Bit j set = on the pitch OUTSIDE the goal in part j. */
  field: number;
  /** Bit j set = in goal in part j. */
  goal: number;
  /** Planned seconds, goal included. */
  seconds: number;
}

export interface Rotation {
  /** Sub moments in seconds from kick-off, ascending. */
  times: number[];
  /**
   * The keeper's role first (two keepers: the first half's, then the second
   * half's), then the other players' roles. One role per attending player.
   */
  roles: RotationRole[];
}

/** Seconds of each part of the game. */
export const partLengths = (times: readonly number[], total: number): number[] =>
  [...times, total].map((t, i) => t - (i === 0 ? 0 : times[i - 1]));

export const secondsOf = (mask: number, parts: readonly number[]): number =>
  parts.reduce((sum, d, j) => (mask & (1 << j) ? sum + d : sum), 0);

/** Times somebody comes on after kick-off in this role. */
export const entriesOf = (mask: number): number => {
  let n = 0;
  for (let j = 1; mask >> j; j++) if (mask & (1 << j) && !(mask & (1 << (j - 1)))) n += 1;
  return n;
};

// ── When: the readable sub moments ──────────────────────────────────────────

/**
 * Every way to place `count` sub moments: half time always among them (two
 * periods), no part under five minutes. On the 5-minute grid when the period
 * is a multiple of five (`step` makes it coarser), plus the middle of a half where that grid misses it by
 * much (2 x 15). Any other length uses the whole minutes nearest to the halves,
 * thirds and quarters of a half. When the goalkeeper changes in the middle of a
 * one-period game, that moment is always one of them too.
 */
export function momentChoices(
  game: Pick<PlanGame, 'numberOfPeriods' | 'periodMinutes'>,
  count: number,
  keeperChange?: number,
  step = 300,
): number[][] {
  const total = gameTotalSeconds(game);
  const pinned = game.numberOfPeriods === 2 ? [total / 2] : [];
  const fixed = keeperChange === undefined || pinned.includes(keeperChange) ? pinned : [...pinned, keeperChange];
  const free = count - fixed.length;
  if (free < 0 || total <= 0) return [];
  const stretch = total / (pinned.length + 1);
  if (stretch % 60 !== 0) return [];

  const points = new Set<number>();
  const add = (start: number, into: number, of: number) => {
    const exact = start + (stretch * into) / of;
    points.add(Math.floor(exact / 60) * 60);
    points.add(Math.ceil(exact / 60) * 60);
  };
  const onGrid = stretch % 300 === 0;
  if (onGrid) for (let t = step; t < total; t += step) points.add(t);
  for (let start = 0; start < total; start += stretch) {
    if (!onGrid) for (let of = 2; of <= 4; of++) for (let into = 1; into < of; into++) add(start, into, of);
    const middle = start + stretch / 2;
    if (Math.abs(middle - Math.round(middle / 300) * 300) > stretch / 8) add(start, 1, 2);
  }
  fixed.forEach((t) => points.delete(t));
  const grid = [...points].filter((t) => t > 0 && t < total).sort((a, b) => a - b);

  const out: number[][] = [];
  const pick = (from: number, chosen: number[]) => {
    if (chosen.length === free) {
      const times = [...chosen, ...fixed].sort((a, b) => a - b);
      if (partLengths(times, total).every((d) => d >= MIN_STINT_SECONDS)) out.push(times);
      return;
    }
    for (let i = from; i < grid.length; i++) pick(i + 1, [...chosen, grid[i]]);
  };
  pick(0, []);
  return out;
}

// ── Who: sharing the places ─────────────────────────────────────────────────

/** Players who have been on in the same parts so far. */
interface Group {
  mask: number;
  count: number;
  seconds: number;
}

/** On the pitch in the part before this one. */
const wasOn = (g: Group, part: number): boolean => part > 0 && (g.mask & (1 << (part - 1))) !== 0;

/**
 * Goes through every way to fill the parts before the last one, as groups of
 * interchangeable players. `hopeless` cuts a branch early.
 */
function eachSharing(
  players: number,
  parts: readonly number[],
  seats: readonly number[],
  keeperComesOn: readonly boolean[],
  hopeless: (group: Group, secondsLeft: number) => boolean,
  visit: (groups: readonly Group[], entries: number) => void,
  mostEntries: () => number = () => Infinity,
): void {
  const last = parts.length - 1;
  const fill = (part: number, groups: readonly Group[], entries: number, before = -1) => {
    // A moment at which nobody comes on is no sub moment.
    if (entries === before || entries > mostEntries()) return;
    if (part === last) {
      visit(groups, entries);
      return;
    }
    const left = parts.slice(part + 1).reduce((a, b) => a + b, 0);
    const split = (i: number, need: number, next: readonly Group[], came: number) => {
      if (i === groups.length) {
        if (need === 0) fill(part + 1, next, came, part === 0 || keeperComesOn[part] ? -1 : entries);
        return;
      }
      const g = groups[i];
      let after = 0;
      for (let k = i + 1; k < groups.length; k++) after += groups[k].count;
      const cameOn = part > 0 && !wasOn(g, part);
      for (let on = Math.min(g.count, need); on >= Math.max(0, need - after); on--) {
        const grown = [...next];
        if (on > 0) grown.push({ mask: g.mask | (1 << part), count: on, seconds: g.seconds + parts[part] });
        if (on < g.count) grown.push({ mask: g.mask, count: g.count - on, seconds: g.seconds });
        if (grown.slice(next.length).some((x) => hopeless(x, left))) continue;
        split(i + 1, need - on, grown, came + (cameOn ? on : 0));
      }
    };
    split(0, seats[part], [], entries);
  };
  if (players > 0) fill(0, [{ mask: 0, count: players, seconds: 0 }], 0);
  else if (seats.every((s) => s === 0)) visit([], 0);
}

/** Every total these parts can add up to (nobody is left without minutes). */
const totalsOf = (parts: readonly number[]): number[] => {
  const sums = new Set<number>();
  for (let mask = 1; mask < 1 << parts.length; mask++) sums.add(secondsOf(mask, parts));
  return [...sums];
};

/**
 * A gap nothing can beat: of the players who share the places, somebody is at
 * or below their average and somebody at or above it, and the keepers' minutes
 * are what they are. Cheap, and it rules out most of the choices.
 */
function bestPossibleGap(
  players: number,
  parts: readonly number[],
  seats: readonly number[],
  fixed: readonly number[],
): number {
  if (players === 0) return 0;
  const average = parts.reduce((sum, d, j) => sum + d * seats[j], 0) / players;
  const totals = totalsOf(parts);
  const below = Math.max(...totals.filter((t) => t <= average + 1e-6));
  const above = Math.min(...totals.filter((t) => t >= average - 1e-6));
  return Math.max(above, ...fixed) - Math.min(below, ...fixed);
}

/**
 * The smallest gap these parts allow (Infinity when somebody would be left
 * without minutes, or nothing smaller than `below` exists). In the last part the
 * least-played come on; any other choice only widens the range.
 */
function smallestGap(
  players: number,
  parts: readonly number[],
  seats: readonly number[],
  keeperComesOn: readonly boolean[],
  fixed: readonly number[],
  mean: number,
  below: number,
): number {
  const last = parts.length - 1;
  let best = below;
  if (bestPossibleGap(players, parts, seats, fixed) >= best) return Infinity;
  // Somebody is always at or below the mean and somebody at or above it.
  const hopeless = (g: Group, left: number) => g.seconds - mean >= best || mean - (g.seconds + left) >= best;
  eachSharing(players, parts, seats, keeperComesOn, hopeless, (groups) => {
    const order = [...groups].sort((a, b) => a.seconds - b.seconds || Number(wasOn(a, last)) - Number(wasOn(b, last)));
    let need = seats[last];
    let changes = last === 0 || keeperComesOn[last];
    const on = order.map((g) => {
      const n = Math.min(g.count, need);
      need -= n;
      if (n > 0 && !wasOn(g, last)) changes = true;
      return n;
    });
    if (!changes) {
      // Nobody would come on: the least-played of the resting takes the place of
      // the most-played on the pitch.
      const rests = order.findIndex((g, i) => on[i] < g.count && !wasOn(g, last));
      const plays = on.reduce((found, n, i) => (n > 0 ? i : found), -1);
      if (rests < 0 || plays < 0) return;
      on[rests] += 1;
      on[plays] -= 1;
    }
    let lo = Infinity;
    let hi = 0;
    const meet = (s: number) => {
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    };
    fixed.forEach(meet);
    order.forEach((g, i) => {
      if (on[i] > 0) meet(g.seconds + parts[last]);
      if (on[i] < g.count) meet(g.seconds);
    });
    if (need === 0 && lo > 0 && hi - lo < best) best = hi - lo;
  });
  return best < below ? best : Infinity;
}

interface Sharing {
  masks: number[];
  entries: number;
  /** Sum of squared minutes: the smaller, the fewer players at the extremes. */
  unevenness: number;
}

/**
 * The fewest substitutions that keep everybody within `gap` of each other, and
 * below `most(least played)` when that is given.
 */
function fewestEntries(
  players: number,
  parts: readonly number[],
  seats: readonly number[],
  keeperComesOn: readonly boolean[],
  fixed: readonly number[],
  mean: number,
  gap: number,
  atMost: number,
  most: (lo: number) => number = (lo) => lo + gap,
): Sharing | null {
  const last = parts.length - 1;
  const floors = totalsOf(parts)
    .filter((lo) => lo <= mean && most(lo) >= mean && fixed.every((f) => f >= lo && f <= most(lo)))
    .sort((a, b) => b - a);
  let best: Sharing | null = null;
  const hopeless = (g: Group, left: number) => g.seconds - mean > gap || mean - (g.seconds + left) > gap;
  eachSharing(players, parts, seats, keeperComesOn, hopeless, (groups, entriesSoFar) => {
    for (const lo of floors) {
      const hi = most(lo);
      let need = seats[last];
      const on = new Map<Group, number>();
      const free: Group[] = [];
      let possible = true;
      for (const g of groups) {
        const played = g.seconds + parts[last];
        const mayRest = g.seconds >= lo && g.seconds <= hi;
        const mayPlay = played >= lo && played <= hi;
        if (mayRest && mayPlay) free.push(g);
        else if (mayPlay) {
          on.set(g, g.count);
          need -= g.count;
        } else if (!mayRest) possible = false;
      }
      if (!possible || need < 0) continue;
      // Whoever is on already stays on first: that is no substitution.
      free.sort(
        (a, b) => Number(wasOn(b, last)) - Number(wasOn(a, last)) || a.seconds - b.seconds || a.mask - b.mask,
      );
      for (const g of free) {
        const take = Math.min(g.count, need);
        if (take > 0) on.set(g, take);
        need -= take;
      }
      if (need !== 0) continue;
      if (last > 0 && !keeperComesOn[last] && ![...on.keys()].some((g) => !wasOn(g, last))) {
        // Nobody would come on: one of those who may rest gives their place.
        const comes = free.find((g) => !wasOn(g, last));
        const goes = [...free].reverse().find((g) => wasOn(g, last) && (on.get(g) ?? 0) > 0);
        if (!comes || !goes) continue;
        on.set(comes, 1);
        on.set(goes, (on.get(goes) ?? 0) - 1);
      }
      let entries = entriesSoFar;
      let unevenness = 0;
      const masks: number[] = [];
      for (const g of groups) {
        const n = on.get(g) ?? 0;
        if (last > 0 && !wasOn(g, last)) entries += n;
        for (let i = 0; i < g.count; i++) {
          const plays = i < n;
          masks.push(plays ? g.mask | (1 << last) : g.mask);
          unevenness += ((g.seconds + (plays ? parts[last] : 0)) / 60) ** 2;
        }
      }
      if (!best || entries < best.entries || (entries === best.entries && unevenness < best.unevenness)) {
        best = { masks, entries, unevenness };
      }
    }
  }, () => best?.entries ?? atMost);
  return best;
}

// ── One game ────────────────────────────────────────────────────────────────

export interface RotationInput {
  game: Pick<PlanGame, 'numberOfPeriods' | 'periodMinutes'>;
  /** Attending players, the keeper(s) included. */
  attending: number;
  /** Places on the pitch outside the goal. */
  outfieldSeats: number;
  /** 2 = the goal changes hands halfway through and both also play outfield. */
  keepers: 1 | 2;
  /** Exactly this many sub moments. */
  moments: number;
  /** Two keepers: whether the second one starts outside the goal. Left out = whatever is evenest. */
  secondKeeperStarts?: boolean;
}

/** What the keepers do outside the goal, one entry per keeper. */
interface KeeperRoles {
  goal: number[];
  field: number[];
}

function keeperChoices(
  keepers: 1 | 2,
  times: readonly number[],
  total: number,
  secondKeeperStarts?: boolean,
): KeeperRoles[] {
  const all = (1 << (times.length + 1)) - 1;
  if (keepers === 1) return [{ goal: [all], field: [0] }];
  const firstHalf = (1 << (times.indexOf(total / 2) + 1)) - 1;
  const secondHalf = all & ~firstHalf;
  const out: KeeperRoles[] = [];
  for (let a = 0; a <= all; a++) {
    if (a & firstHalf) continue;
    for (let b = 0; b <= firstHalf; b++) {
      if (secondKeeperStarts !== undefined && ((b & 1) === 1) !== secondKeeperStarts) continue;
      out.push({ goal: [firstHalf, secondHalf], field: [a, b] });
    }
  }
  return out;
}

/**
 * The evenest rotation with exactly `moments` sub moments, or null when that
 * many do not fit the game or would leave somebody without minutes. A keeper
 * who is in goal the whole game is not part of the comparison; two keepers who
 * share the goal are.
 */
export function evenestRotation(input: RotationInput): Rotation | null {
  const { game, attending, outfieldSeats, keepers, moments, secondKeeperStarts } = input;
  const key = [game.numberOfPeriods, game.periodMinutes, attending, outfieldSeats, keepers, moments, secondKeeperStarts].join();
  const known = found.get(key);
  if (known !== undefined) return known;
  const rotation = search(input);
  if (found.size >= 200) found.clear();
  found.set(key, rotation);
  return rotation;
}

/** The same few questions come again and again (every game of a day, both styles). */
const found = new Map<string, Rotation | null>();

function search(input: RotationInput): Rotation | null {
  const { game, attending, outfieldSeats, keepers, moments, secondKeeperStarts } = input;
  const total = gameTotalSeconds(game);
  const pool = attending - keepers;
  if (moments > MAX_SUB_MOMENTS || pool < 0) return null;
  // The breaks of a game of three or more periods are not placed here.
  if (game.numberOfPeriods !== 1 && game.numberOfPeriods !== 2) return null;

  const mean = keepers === 1 ? (outfieldSeats * total) / Math.max(1, pool) : ((outfieldSeats + 1) * total) / attending;
  // A long match with a big squad: every ten minutes is enough to choose from, and every five would
  // keep a phone busy for seconds.
  const step = total >= 70 * 60 && attending >= 19 ? 600 : 300;
  const options = momentChoices(game, moments, keepers === 2 ? total / 2 : undefined, step).flatMap((times) => {
    const parts = partLengths(times, total);
    return keeperChoices(keepers, times, total, secondKeeperStarts).flatMap((keeper) => {
      const seats = parts.map((_, j) => outfieldSeats - keeper.field.filter((mask) => mask & (1 << j)).length);
      if (seats.some((s) => s < 0 || s > pool)) return [];
      // A keeper coming out of the goal to play counts as somebody coming on.
      const keeperComesOn = parts.map((_, j) =>
        keeper.field.some((mask) => j > 0 && mask & (1 << j) && !(mask & (1 << (j - 1)))),
      );
      const changesGoal = keepers === 2 ? times.indexOf(total / 2) + 1 : -1;
      if (changesGoal > 0) keeperComesOn[changesGoal] = true;
      const fixed = keepers === 1 ? [] : keeper.goal.map((g, i) => secondsOf(g | keeper.field[i], parts));
      return [{ times, parts, keeper, seats, keeperComesOn, fixed }];
    });
  });

  // The fewest substitutions, then the fewest players at the extremes, and the
  // most even spacing of the moments.
  type Option = (typeof options)[number];
  const fewestChanges = (candidates: readonly Option[], gap: number, most?: (lo: number) => number): Rotation | null => {
    let best: { rotation: Rotation; score: number[] } | null = null;
    // Everybody who does not start comes on at least once: the promising ones first.
    const ranked = candidates
      .map((o) => {
        const keeperEntries = o.keeper.field.reduce((n, mask) => n + entriesOf(mask), 0);
        return { o, keeperEntries, atLeast: keeperEntries + pool - o.seats[0] };
      })
      .sort((a, b) => a.atLeast - b.atLeast);
    for (const { o, keeperEntries, atLeast } of ranked) {
      const atMost = (best ? best.score[0] : Infinity) - keeperEntries;
      if (best && atLeast > best.score[0]) break;
      const sharing = fewestEntries(pool, o.parts, o.seats, o.keeperComesOn, o.fixed, mean, gap, atMost, most);
      if (!sharing) continue;
      const score = [
        sharing.entries + keeperEntries,
        // The two keepers' own minutes count too, or the others would even out without them.
        Math.round((sharing.unevenness + o.fixed.reduce((sum, seconds) => sum + (seconds / 60) ** 2, 0)) * 1000),
        o.parts.reduce((sum, d) => sum + d * d, 0),
        o.times.filter((t) => t % 300 !== 0).length,
      ];
      if (best && !isLess(score, best.score)) continue;
      const roles = [
        ...o.keeper.goal.map((goal, i) => ({ goal, field: o.keeper.field[i] })),
        ...sharing.masks.map((field) => ({ goal: 0, field })),
      ].map((r) => ({ ...r, seconds: secondsOf(r.goal | r.field, o.parts) }));
      best = { rotation: { times: o.times, roles }, score };
    }
    return best?.rotation ?? null;
  };

  // The most promising first: a small gap early cuts the rest short.
  const promise = new Map(options.map((o) => [o, bestPossibleGap(pool, o.parts, o.seats, o.fixed)]));
  const enough = fewestChanges(options.filter((o) => promise.get(o)! <= EVEN_ENOUGH_SECONDS), EVEN_ENOUGH_SECONDS, mostAllowed);
  if (enough) return enough;

  // Not even enough with these moments: the smallest gap. Halves that mirror
  // each other come up many times.
  const known = new Map<string, number>();
  const keyOf = (o: Option) =>
    [o.parts.join(), o.seats.join(), o.keeperComesOn.join(), [...o.fixed].sort().join()].join('|');
  let gap = Infinity;
  for (const o of [...options].sort((a, b) => promise.get(a)! - promise.get(b)!)) {
    const key = keyOf(o);
    if (known.has(key)) continue;
    const smallest = smallestGap(pool, o.parts, o.seats, o.keeperComesOn, o.fixed, mean, Number.isFinite(gap) ? gap + 1 : Infinity);
    known.set(key, smallest);
    gap = Math.min(gap, smallest);
  }
  if (!Number.isFinite(gap)) return null;

  return fewestChanges(options.filter((o) => known.get(keyOf(o)) === gap), gap);
}

/** Lexicographic "better than". */
export const isLess = (a: readonly number[], b: readonly number[]): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

/**
 * The same at given moments without the search, for a bench so big that three
 * moments do not get everybody on: in every part the least-played are on.
 */
export function simpleRotation(
  times: readonly number[],
  keeperChange: number,
  total: number,
  attending: number,
  outfieldSeats: number,
): Rotation | null {
  const parts = partLengths(times, total);
  const half = times.indexOf(keeperChange);
  if (half < 0) return null;
  const all = (1 << parts.length) - 1;
  const first = (1 << (half + 1)) - 1;
  const roles = Array.from({ length: attending }, (_, i) => ({ goal: i === 0 ? first : i === 1 ? all & ~first : 0, field: 0 }));
  parts.forEach((_, j) => {
    const bit = 1 << j;
    roles
      .map((r, i) => ({ r, i, seconds: secondsOf(r.goal | r.field, parts), on: j > 0 && !!(r.field & (1 << (j - 1))) }))
      .filter(({ r }) => !(r.goal & bit))
      .sort((a, b) => a.seconds - b.seconds || Number(b.on) - Number(a.on) || a.i - b.i)
      .slice(0, outfieldSeats)
      .forEach(({ r }) => {
        r.field |= bit;
      });
  });
  return { times: [...times], roles: roles.map((r) => ({ ...r, seconds: secondsOf(r.goal | r.field, parts) })) };
}
