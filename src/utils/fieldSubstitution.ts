/**
 * Substitutions on the match field: the pure part of the three ways a player
 * comes on - the planned-sub card's "Make the sub" (C5), a bench disc swapped
 * with a field disc (C9) and a player placed from the top bar onto an occupied
 * spot (C10).
 *
 * The bench is the sideline lane (relX beyond the sideline threshold, see
 * isSidelinePosition); a player sent off always goes there, never off the field
 * entirely, so nobody vanishes and a waiting sub is one tap away.
 *
 * Every substitution is described by a FieldSubChange: who came on, who went
 * off, and where each moved player stood before and after. The undo ("Kumoa")
 * reverts exactly those positions and nothing else (revertChange).
 */

import type { TFunction } from 'i18next';
import type { Player } from '@/types';
import type { SubSlot } from '@/utils/formations';
import { isSidelinePosition } from '@/utils/positionLabels';

/** Where a moved player stood before the change, or that they were not on the field. */
export type PriorPosition = { id: string; relX: number; relY: number } | { id: string; absent: true };

export interface FieldSubChange {
  /** Players who came onto the pitch from the bench (or from outside the field), in order. */
  inIds: string[];
  /** Players sent to the bench lane. */
  outIds: string[];
  /** Every moved player's position before the change. */
  before: PriorPosition[];
  /** Every moved player's position after the change. */
  after: Array<{ id: string; relX: number; relY: number }>;
}

/** One planned change to carry out: who comes on for whom. */
export interface PlannedPair {
  inPlayerId: string;
  outPlayerId: string | null;
  /** With nobody to take off: the empty place the player comes to. */
  spot?: { relX: number; relY: number };
}

interface Spot {
  relX: number;
  relY: number;
}

/**
 * How close two stored positions must be to count as the same place. Matches
 * SoccerField's SUB_SLOT_OCCUPATION_THRESHOLD, which decides whether a slot is
 * drawn as taken.
 */
const SAME_SPOT = 0.04;
/** Where the bench lane is stored when every sub slot is taken (generateSubSlots' column). */
const BENCH_X = 0.96;
/** Free places tried down the bench lane, top to bottom, when the slots are full. */
const BENCH_FALLBACK_YS = Array.from({ length: 12 }, (_, i) => 0.1 + i * 0.07);

const spotOf = (p: Player | undefined): Spot | null =>
  p && typeof p.relX === 'number' && typeof p.relY === 'number' ? { relX: p.relX, relY: p.relY } : null;

const onPitch = (p: Player | undefined): boolean => {
  const s = spotOf(p);
  return s !== null && !isSidelinePosition(s.relX);
};

const onBench = (p: Player | undefined): boolean => {
  const s = spotOf(p);
  return s !== null && isSidelinePosition(s.relX);
};

const taken = (players: readonly Player[], spot: Spot): boolean =>
  players.some((p) => {
    const s = spotOf(p);
    return s !== null && Math.abs(s.relX - spot.relX) < SAME_SPOT && Math.abs(s.relY - spot.relY) < SAME_SPOT;
  });

/**
 * "Aino", "Aino ja Veeti", "Aino, Veeti ja Iida" - the list as a sentence, with
 * the language's own word for "and".
 */
export function joinNames(names: readonly string[], and: string): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

/** What the toast says after a planned change: who came on, and who only changed position. */
export function plannedChangeMessage(t: TFunction, cameOn: readonly string[], moved: readonly string[]): string {
  const and = t('fieldTools.listAnd', 'and');
  const names = joinNames(cameOn, and);
  const movedNames = joinNames(moved, and);
  if (!names) return t('timerOverlay.plannedMoveMadeToast', 'Position swap made: {{names}}', { names: movedNames });
  if (!movedNames) return t('timerOverlay.plannedSubMadeToast', 'Sub made: {{names}} on the field', { names });
  return t('timerOverlay.plannedSubAndMoveMadeToast', 'Sub made: {{names}} on the field, {{moved}} to a new position', {
    names,
    moved: movedNames,
  });
}

/**
 * A free place in the bench lane: the first free sub slot from the top, or
 * when every slot is taken (or the formation has none) a free place further
 * down the lane, so a player sent off never lands on another one.
 */
export function freeBenchSpot(players: readonly Player[], subSlots: readonly SubSlot[] | undefined): Spot {
  const slots = [...(subSlots ?? [])].sort((a, b) => a.relY - b.relY);
  for (const slot of slots) {
    if (!taken(players, slot)) return { relX: slot.relX, relY: slot.relY };
  }
  for (const relY of BENCH_FALLBACK_YS) {
    const spot = { relX: BENCH_X, relY };
    if (!taken(players, spot)) return spot;
  }
  return { relX: BENCH_X, relY: 0.5 };
}

/** Moves players to new spots and adds the ones not on the field yet. */
function withPositions(players: readonly Player[], moves: Map<string, Spot>, newcomers: readonly Player[]): Player[] {
  const moved = players.map((p) => {
    const to = moves.get(p.id);
    return to ? { ...p, relX: to.relX, relY: to.relY } : p;
  });
  const added = newcomers
    .filter((p) => moves.has(p.id) && !players.some((q) => q.id === p.id))
    .map((p) => ({ ...p, ...moves.get(p.id)! }));
  return [...moved, ...added];
}

function describeMoves(
  players: readonly Player[],
  moves: Map<string, Spot>,
  inIds: string[],
  outIds: string[],
): FieldSubChange {
  const before: PriorPosition[] = [];
  const after: FieldSubChange['after'] = [];
  for (const [id, to] of moves) {
    const from = spotOf(players.find((p) => p.id === id));
    before.push(from ? { id, ...from } : { id, absent: true });
    after.push({ id, ...to });
  }
  return { inIds, outIds, before, after };
}

/**
 * A tap-tap swap is a substitution when exactly one of the two waits on the
 * bench: the bench player comes on ("in", whichever was tapped first) and the
 * field player goes to the bench player's place. Null for a position swap on
 * the pitch, a swap within the bench, or an unknown player.
 */
export function benchSwapChange(players: readonly Player[], aId: string, bId: string): FieldSubChange | null {
  const a = players.find((p) => p.id === aId);
  const b = players.find((p) => p.id === bId);
  if (!a || !b || aId === bId) return null;
  const [bench, field] = onBench(a) && onPitch(b) ? [a, b] : onBench(b) && onPitch(a) ? [b, a] : [null, null];
  if (!bench || !field) return null;
  const moves = new Map<string, Spot>([
    [bench.id, spotOf(field)!],
    [field.id, spotOf(bench)!],
  ]);
  return describeMoves(players, moves, [bench.id], [field.id]);
}

/**
 * Placing a player from the top bar exactly onto a player on the pitch (the
 * field snaps the drop to that player's spot). The placed player takes the
 * spot; the one standing there goes to the bench - to the placed player's
 * bench place when they came from the bench, else to a free bench place.
 * When the placed player stood elsewhere on the pitch the two simply trade
 * places, which is no substitution (`change` null).
 *
 * Null when nobody else stands on the pitch at that point (an ordinary drop).
 */
export function placeOnOccupiedSpot(
  players: readonly Player[],
  placed: Player,
  point: Spot,
  subSlots: readonly SubSlot[] | undefined,
): { players: Player[]; change: FieldSubChange | null } | null {
  if (isSidelinePosition(point.relX)) return null;
  const occupant = players.find(
    (p) => p.id !== placed.id && onPitch(p) && Math.abs(p.relX! - point.relX) < 1e-6 && Math.abs(p.relY! - point.relY) < 1e-6,
  );
  if (!occupant) return null;
  const current = players.find((p) => p.id === placed.id);
  const target = spotOf(occupant)!;

  if (onPitch(current)) {
    const moves = new Map<string, Spot>([
      [placed.id, target],
      [occupant.id, spotOf(current)!],
    ]);
    return { players: withPositions(players, moves, []), change: null };
  }

  const others = players.filter((p) => p.id !== placed.id && p.id !== occupant.id);
  const benchSpot = onBench(current) ? spotOf(current)! : freeBenchSpot(others, subSlots);
  const moves = new Map<string, Spot>([
    [placed.id, target],
    [occupant.id, benchSpot],
  ]);
  return {
    players: withPositions(players, moves, [placed]),
    change: describeMoves(players, moves, [placed.id], [occupant.id]),
  };
}

/**
 * Carries out one planned moment ("Make the sub", C5): each planned in-player
 * takes their out-player's spot (or the empty spot the pair names) and every
 * out-player who does not move on within the same moment goes to the bench
 * lane. A moment in which nobody comes on - a planned position swap - is
 * carried out the same way.
 *
 * The caller passes only the changes still to be made, with the players as they
 * stand now (planLayer's groups). A pair is skipped when its in-player is
 * absent (not in the match line-up `lineupIds`), or when its out-player is not
 * on the pitch and it names no spot.
 *
 * `roster` resolves in-players who are not on the field at all (not even on
 * the bench lane). Null when nothing would move.
 */
export function applyPlannedPairs(
  players: readonly Player[],
  pairs: readonly PlannedPair[],
  lineupIds: readonly string[],
  subSlots: readonly SubSlot[] | undefined,
  roster: readonly Player[] = [],
): { players: Player[]; change: FieldSubChange } | null {
  const byId = new Map(players.map((p) => [p.id, p]));
  const lineup = new Set(lineupIds);
  const seenOut = new Set<string>();
  const moves = new Map<string, Spot>();
  const outIds: string[] = [];
  for (const { inPlayerId: inId, outPlayerId: outId, spot } of pairs) {
    if (inId === outId || moves.has(inId) || !lineup.has(inId)) continue;
    if (!byId.has(inId) && !roster.some((p) => p.id === inId)) continue;
    if (outId === null) {
      if (spot) moves.set(inId, { relX: spot.relX, relY: spot.relY });
      continue;
    }
    const out = byId.get(outId);
    if (seenOut.has(outId) || !onPitch(out)) continue;
    seenOut.add(outId);
    outIds.push(outId);
    moves.set(inId, spotOf(out)!);
  }
  if (moves.size === 0) return null;

  const newcomers = [...moves.keys()].filter((id) => !onPitch(byId.get(id)));
  const goingOff = outIds.filter((id) => !moves.has(id));
  // The bench places the newcomers leave, handed to the players going off in order.
  const vacated = newcomers.map((id) => byId.get(id)).filter(onBench).map((p) => spotOf(p)!);
  let field = withPositions(players, moves, roster);
  for (const outId of goingOff) {
    const others = field.filter((p) => p.id !== outId);
    const spot = vacated.shift() ?? freeBenchSpot(others, subSlots);
    moves.set(outId, spot);
    field = withPositions(players, moves, roster);
  }
  return { players: field, change: describeMoves(players, moves, newcomers, goingOff) };
}

/**
 * The undo of a change: every player it moved goes back where they stood (a
 * player who was not on the field before leaves it again). Only a player still
 * standing where the change put them is moved back, so a later edit is never
 * overwritten. Null when nothing would move.
 */
export function revertChange(players: readonly Player[], change: FieldSubChange): Player[] | null {
  const afterById = new Map(change.after.map((a) => [a.id, a]));
  const stillThere = (p: Player) => {
    const a = afterById.get(p.id);
    return a !== undefined && p.relX === a.relX && p.relY === a.relY;
  };
  const priorById = new Map(change.before.map((b) => [b.id, b]));
  let changed = false;
  const next: Player[] = [];
  for (const p of players) {
    const prior = priorById.get(p.id);
    if (!prior || !stillThere(p)) {
      next.push(p);
      continue;
    }
    changed = true;
    if ('absent' in prior) continue;
    next.push({ ...p, relX: prior.relX, relY: prior.relY });
  }
  return changed ? next : null;
}

/** Who stands where, and nothing else: equal for two fields with the same positions. */
export function positionsKey(players: readonly Player[]): string {
  return players
    .map((p) => `${p.id}@${p.relX ?? '-'},${p.relY ?? '-'}`)
    .sort()
    .join('|');
}
