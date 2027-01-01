/**
 * Playing-Time Planner — evening out a DAY of several games with few stops.
 *
 * `evenRotation.ts` answers one game exactly, with players who all start from
 * nothing. In a day they do not: each game's keeper has a whole match behind
 * (or ahead of) them, and the others have what the earlier games gave. So here
 * one game at a time is shared out again, looking at everybody's minutes in all
 * the OTHER games: whoever has less gets more, and a player who keeps goal for
 * a whole match plays less outfield in the other matches. Everybody who attends
 * a game still plays in it.
 *
 * Every step takes the one game and the sub moments that help the day most, and
 * stops as soon as the day is even enough (`isEvenEnough`). Who is in goal is
 * decided before this and never changed here.
 *
 * The work is bounded by a COUNT of tried sharings (never by a clock), so the
 * same plan always gives the same result, on any phone.
 *
 * Pure and deterministic.
 */

import { entriesOf, isEvenEnough, isLess, MIN_STINT_SECONDS, partLengths, secondsOf } from './evenRotation';

/** Who is on when in one game. Arrays go by the player's index in the squad. */
export interface GameShare {
  /** Sub moments in seconds from kick-off, ascending. */
  times: number[];
  /** Bit j set = on the pitch outside the goal in part j. */
  field: number[];
  /** Planned seconds, goal included. */
  seconds: number[];
}

export interface DayGame {
  /** Squad indexes of the players who attend. */
  attending: number[];
  totalSeconds: number;
  /** Places on the pitch outside the goal. */
  outfieldSeats: number;
  /** The keeper, or the two who swap at `keeperChange`. Empty: nobody in goal. */
  keepers: number[];
  keeperChange: number;
  /** A two-period game: somebody always comes on at half time. */
  halfTime: number | null;
  /** The sub moments this game may have; empty = the game stays as it is. */
  choices: number[][];
  now: GameShare;
}

/** Sharings tried for one day at most: a long tournament takes the best so far. */
const MOST_TRIES = 2500;
/** The gap or the typical distance from an even share must shrink by this to be worth a step. */
const WORTH_A_STEP_SECONDS = 60;
/** In squared minutes: how much more even it must get to be worth one more substitution. */
const COST_OF_A_CHANGE = 10;

interface DayState {
  enough: boolean;
  /** How many times somebody gets less of a game than they should (`atLeast`). */
  thin: number;
  gap: number;
  /** Typical distance from an even share, in seconds. */
  rms: number;
  stops: number;
  changes: number;
  score: number[];
}

/** `entriesOf` for every mask of up to four parts: asked for all the time. */
const ENTRIES = Array.from({ length: 16 }, (_, mask) => entriesOf(mask));
const entries = (mask: number): number => ENTRIES[mask] ?? entriesOf(mask);
const changesIn = (share: GameShare): number => share.field.reduce((n, mask) => n + entries(mask), 0);
/** The squared lengths of the parts: the smaller, the more evenly the moments are spaced. */
const spacingOf = (share: GameShare, total: number): number =>
  partLengths(share.times, total).reduce((n, d) => n + (d / 60) ** 2, 0);

/** Goal bits per keeper for these moments. */
function goalMasks(game: DayGame, times: readonly number[]): Map<number, number> | null {
  const all = (1 << (times.length + 1)) - 1;
  if (game.keepers.length < 2) return new Map(game.keepers.map((id) => [id, all]));
  const change = times.indexOf(game.keeperChange);
  if (change < 0) return null;
  const first = (1 << (change + 1)) - 1;
  return new Map([[game.keepers[0], first], [game.keepers[1], all & ~first]]);
}

/** Somebody comes on at every moment; the ones where nobody does are no stops and go away. */
function tidy(game: DayGame, share: GameShare): GameShare | null {
  let { times, field } = share;
  for (let j = times.length; j >= 1; j--) {
    const comesOn = field.some((mask) => (mask & (1 << j)) !== 0 && (mask & (1 << (j - 1))) === 0);
    if (comesOn || (game.keepers.length > 1 && times[j - 1] === game.keeperChange)) continue;
    if (times[j - 1] === game.halfTime) return null;
    const low = (1 << j) - 1;
    field = field.map((mask) => (mask & low) | ((mask >> (j + 1)) << j));
    times = times.filter((_, i) => i !== j - 1);
  }
  return times === share.times ? share : { ...share, times, field };
}

/**
 * Share one game's places out: everybody plays, and after it everybody is as
 * close to `behind` = 0 as it goes (seconds each player is over their even share
 * in the other games, this game's own share taken off).
 */
function shareOut(
  game: DayGame,
  times: readonly number[],
  behind: readonly number[],
  atLeast: readonly number[],
): GameShare | null {
  const goal = goalMasks(game, times);
  if (!goal) return null;
  const parts = partLengths(times, game.totalSeconds);
  const { attending, outfieldSeats: seats } = game;
  const goals = behind.map((_, p) => goal.get(p) ?? 0);
  const goalOf = (p: number) => goals[p];
  const field = behind.map(() => 0);
  const seconds = Array.from({ length: 1 << parts.length }, (_, mask) => secondsOf(mask, parts));
  const secondsIn = (p: number, mask: number) => seconds[mask | goals[p]];
  const cost = (p: number, mask: number): number => {
    const played = secondsIn(p, mask);
    const away = (behind[p] + played) / 60;
    const short = Math.max(0, atLeast[p] - played) / 60;
    return away * away + 50 * short * short + COST_OF_A_CHANGE * entries(mask);
  };

  // A first sharing: in every part the ones furthest behind are on, and those
  // who have not played yet in time for everybody to get on.
  const waiting = new Set(attending.filter((p) => goalOf(p) === 0));
  for (let j = 0; j < parts.length; j++) {
    const bit = 1 << j;
    const free = attending.filter((p) => !(goalOf(p) & bit));
    if (free.length < seats) return null;
    const mustCome = Math.max(0, waiting.size - seats * (parts.length - 1 - j));
    if (mustCome > seats) return null;
    const so = new Map(free.map((p) => [p, behind[p] + secondsIn(p, field[p])]));
    const order = [...free].sort((a, b) => so.get(a)! - so.get(b)! || a - b);
    const on = order.filter((p) => waiting.has(p)).slice(0, mustCome);
    for (const p of order) {
      if (on.length === seats) break;
      if (!on.includes(p)) on.push(p);
    }
    for (const p of on) {
      field[p] |= bit;
      waiting.delete(p);
    }
  }

  // Then any two players share their parts between them again while it helps.
  const costs = field.map((mask, p) => cost(p, mask));
  for (let round = 0, moved = true; moved && round < 8; round++) {
    moved = false;
    for (let x = 0; x < attending.length; x++) {
      const a = attending[x];
      for (let y = x + 1; y < attending.length; y++) {
        const b = attending[y];
        const open = (field[a] ^ field[b]) & ~(goalOf(a) | goalOf(b));
        if (open === 0) continue;
        const keepA = field[a] & ~open;
        const keepB = field[b] & ~open;
        let least = costs[a] + costs[b] - 1e-6;
        let forA = -1;
        for (let s = open; ; s = (s - 1) & open) {
          const toA = keepA | s;
          const toB = keepB | (open & ~s);
          if (toA !== field[a] && (toA | goalOf(a)) !== 0 && (toB | goalOf(b)) !== 0) {
            const after = cost(a, toA) + cost(b, toB);
            if (after < least) {
              least = after - 1e-6;
              forA = toA;
            }
          }
          if (s === 0) break;
        }
        if (forA < 0) continue;
        field[b] = keepB | (open & ~forA);
        field[a] = forA;
        costs[a] = cost(a, field[a]);
        costs[b] = cost(b, field[b]);
        moved = true;
      }
    }
  }
  return tidy(game, {
    times: [...times],
    field,
    seconds: field.map((mask, p) => secondsIn(p, mask)),
  });
}

/**
 * The games of a day shared out again until the day is even enough, or as even
 * as it gets. Returns one entry per game: the new sharing, or null for a game
 * that stays as it is.
 */
export function evenTheDay(squadSize: number, games: readonly DayGame[]): (GameShare | null)[] {
  const squad = Array.from({ length: squadSize }, (_, p) => p);
  const shares = games.map((g) => g.now);
  const changed = games.map(() => false);

  // Who is compared: not the ones in goal all the time they are there, and
  // those who miss a game have less for that reason (see spread.ts).
  const attended = squad.map((p) => games.filter((g) => g.attending.includes(p)).length);
  const length = squad.map((p) => games.reduce((n, g) => n + (g.attending.includes(p) ? g.totalSeconds : 0), 0));
  const inGoal = squad.map((p) =>
    games.reduce((n, g) => {
      const at = g.keepers.indexOf(p);
      if (at < 0) return n;
      if (g.keepers.length < 2) return n + g.totalSeconds;
      return n + (at === 0 ? g.keeperChange : g.totalSeconds - g.keeperChange);
    }, 0),
  );
  const compared = squad.filter((p) => attended[p] > 0 && inGoal[p] < length[p]);
  const everyGame = compared.filter((p) => attended[p] === games.length);
  const low = everyGame.length > 0 ? everyGame : compared;

  // An even share of each game, for the ones who are compared.
  const isCompared = new Set(compared);
  const evenShare = games.map((g) => {
    const sharing = g.attending.filter((p) => isCompared.has(p));
    const handedOut = sharing.reduce((n, p) => n + g.now.seconds[p], 0);
    return sharing.length > 0 ? handedOut / sharing.length : 0;
  });
  const target = squad.map((p) => games.reduce((n, g, i) => n + (g.attending.includes(p) ? evenShare[i] : 0), 0));
  const totals = squad.map((p) => shares.reduce((n, s) => n + s.seconds[p], 0));

  /**
   * What everybody should at least get of each game: half of an even share, so
   * the day is not evened out with one-sided matches. Who keeps goal for a whole
   * match may be on for less in another one, but a fifth of it all the same.
   */
  const keepsAll = new Set(games.flatMap((g) => (g.keepers.length === 1 ? g.keepers : [])));
  const atLeast = games.map((g, i) =>
    squad.map((p) => Math.max(MIN_STINT_SECONDS, keepsAll.has(p) ? g.totalSeconds / 5 : evenShare[i] / 2)),
  );
  const thinIn = (i: number, share: GameShare): number =>
    games[i].attending.filter((p) => share.seconds[p] < atLeast[i][p] - 1e-6).length;

  const stateWith = (i: number, share: GameShare): DayState => {
    const of = (p: number) => totals[p] - shares[i].seconds[p] + share.seconds[p];
    let min = Infinity;
    let max = 0;
    let squares = 0;
    for (const p of low) min = Math.min(min, of(p));
    for (const p of compared) {
      max = Math.max(max, of(p));
      squares += (of(p) - target[p]) ** 2;
    }
    const gap = max - min;
    const rms = Math.sqrt(squares / Math.max(1, compared.length));
    const stops = state.stops - shares[i].times.length + share.times.length;
    const changes = state.changes - changesIn(shares[i]) + changesIn(share);
    const thin = state.thin - thinIn(i, shares[i]) + thinIn(i, share);
    const spacing = spacingOf(share, games[i].totalSeconds);
    const enough = isEvenEnough(min, max);
    const score = enough
      ? [0, thin, stops, changes, spacing, Math.round(gap), Math.round(rms)]
      : [1, Math.round(gap), Math.round(rms / 60), thin, stops, changes, spacing];
    return { enough, thin, gap, rms, stops, changes, score };
  };

  if (compared.length < 2) return games.map(() => null);
  let state: DayState = {
    enough: false,
    thin: shares.reduce((n, s, i) => n + thinIn(i, s), 0),
    gap: 0,
    rms: 0,
    stops: shares.reduce((n, s) => n + s.times.length, 0),
    changes: shares.reduce((n, s) => n + changesIn(s), 0),
    score: [],
  };
  state = stateWith(0, shares[0]);
  let tries = MOST_TRIES;
  const take = (i: number, share: GameShare, next: DayState) => {
    squad.forEach((p) => {
      totals[p] += share.seconds[p] - shares[i].seconds[p];
    });
    shares[i] = share;
    changed[i] = true;
    state = next;
  };
  /** The best way to share one of the games again that `isBetter` accepts. */
  const step = (allowed: (i: number, times: readonly number[]) => boolean, isBetter: (next: DayState) => boolean): boolean => {
    let best: { i: number; share: GameShare; state: DayState } | null = null;
    for (let i = 0; i < games.length; i++) {
      const behind = squad.map((p) => totals[p] - shares[i].seconds[p] - target[p]);
      for (const times of games[i].choices) {
        if (!allowed(i, times)) continue;
        if (tries <= 0) break;
        tries -= 1;
        const share = shareOut(games[i], times, behind, atLeast[i]);
        if (!share) continue;
        const next = stateWith(i, share);
        if (isBetter(next) && (!best || isLess(next.score, best.state.score))) best = { i, share, state: next };
      }
    }
    if (!best) return false;
    take(best.i, best.share, best.state);
    return true;
  };

  while (!state.enough) {
    const from = state;
    const helps = (next: DayState) =>
      next.enough ||
      (next.gap <= from.gap + 1e-6 &&
        (from.gap - next.gap >= WORTH_A_STEP_SECONDS || from.rms - next.rms >= WORTH_A_STEP_SECONDS));
    if (!step(() => true, helps)) break;
  }

  // The steps went one game at a time: what a later one made needless (a stop,
  // a change, a very short turn) goes away again.
  tries = Math.max(tries, MOST_TRIES / 4);
  for (;;) {
    const from = state;
    const lighter = (next: DayState) =>
      (from.enough ? next.enough : next.gap <= from.gap + 1e-6 && next.rms <= from.rms + 1e-6) &&
      isLess([next.thin, next.stops, next.changes], [from.thin, from.stops, from.changes]);
    if (!step((i) => changed[i], lighter)) break;
  }

  // So do substitutions the day is even enough without.
  games.forEach((game, i) => {
    if (changed[i]) calm(game, i);
  });
  return shares.map((share, i) => (changed[i] ? share : null));

  function calm(game: DayGame, i: number): void {
    for (let again = true; again; ) {
      again = false;
      const share = shares[i];
      const goal = goalMasks(game, share.times)!;
      const parts = partLengths(share.times, game.totalSeconds);
      let best: { share: GameShare; state: DayState } | null = null;
      for (const a of game.attending) {
        for (const b of game.attending) {
          if (b <= a) continue;
          const goalA = goal.get(a) ?? 0;
          const goalB = goal.get(b) ?? 0;
          const open = (share.field[a] ^ share.field[b]) & ~(goalA | goalB);
          const now = entries(share.field[a]) + entries(share.field[b]);
          for (let s = open; s >= 0; s = s === 0 ? -1 : (s - 1) & open) {
            const toA = (share.field[a] & ~open) | s;
            const toB = (share.field[b] & ~open) | (open & ~s);
            if (entries(toA) + entries(toB) >= now) continue;
            const secondsA = secondsOf(toA | goalA, parts);
            const secondsB = secondsOf(toB | goalB, parts);
            if (secondsA < Math.min(share.seconds[a], atLeast[i][a]) || secondsB < Math.min(share.seconds[b], atLeast[i][b])) continue;
            const field = [...share.field];
            const seconds = [...share.seconds];
            field[a] = toA;
            field[b] = toB;
            seconds[a] = secondsA;
            seconds[b] = secondsB;
            const next = stateWith(i, { times: share.times, field, seconds });
            const asEven = state.enough
              ? next.enough
              : next.gap <= state.gap + 1e-6 && next.rms <= state.rms + WORTH_A_STEP_SECONDS / 4;
            if (!asEven || (best && !isLess(next.score, best.state.score))) continue;
            const clean = tidy(game, { times: share.times, field, seconds });
            if (clean) best = { share: clean, state: stateWith(i, clean) };
          }
        }
      }
      if (best) {
        take(i, best.share, best.state);
        again = true;
      }
    }
  }
}
