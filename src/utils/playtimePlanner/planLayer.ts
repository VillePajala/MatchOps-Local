/**
 * The plan as a light layer on the normal match field (plan-visible spec,
 * section 4: "one visual language").
 *
 * The field keeps its own discs, names, position tags and sideline subs. This
 * module works out the two things the planner's own marks add on top:
 *
 *  - the PLANNED peliaika chip per player: this match's planned minutes and
 *    the planner's fairness colour (`fairnessCell`). Planned, never measured:
 *    computed from the planned subs, the lineup at kick-off and the period
 *    setup, and frozen at kick-off by the caller (`frozenChips`) so hand subs
 *    never move it (logic L4). On a day plan it is THIS match's part (L5).
 *  - the TURNS under each position: "10' Veeti", earliest first, in the
 *    incoming player's colour, with the live rules (L6):
 *      * a turn drops off once its incoming player is on the field,
 *      * so a turn whose player came on through a different hand sub goes too
 *        ("20' Aino" never shows under Aino),
 *      * a turn whose minute has passed but was not made stays, due (amber),
 *      * the next group ahead of the clock is rung amber as well,
 *      * extra time: no turns (the plan covers regulation time), chips kept.
 *
 * "On the field" is read from the discs. A player planned to rest and come
 * back (out at 15', on again at 25') is on the field at kick-off, so a turn is
 * only dropped when nothing in the plan takes that player off before it.
 *
 * Pure: no storage, no canvas.
 *
 * @module planLayer
 * @category Utils
 */

import { computePlanMinutes, type PlannedGame } from './minutes';
import { fairnessCell } from './colors';
import { occupantsByPosition, type PositionOccupant } from './plannedChains';
import { roomBelowPx, type ChainSlotPoint } from './chainLayout';
import { isSidelinePosition } from '@/utils/positionLabels';
import type { PlannedGameSub } from './gameSubs';
import type { Player, Point } from '@/types';

/** One player's planned peliaika chip. */
export interface PlanLayerChip {
  /** Whole planned minutes in this match. */
  minutes: number;
  /** Planned minutes / fair share; null when there is no share to compare to. */
  ratio: number | null;
  /** The planner's fairness colour for `ratio`. */
  color: string;
}

/** One planned change at a position, as the layer shows it. */
export interface PlanLayerTurn {
  /** The planned sub it came from. */
  id: string;
  /** Whole minutes from kick-off ("10'"). */
  minute: number;
  timeSeconds: number;
  inPlayerId: string;
  /** The incoming player's disc name (nickname first). */
  name: string;
  /** The incoming player's chip colour. */
  color: string;
  /** Rung amber: due (its minute has passed) or the next group ahead. Live only. */
  alert: boolean;
}

/** One field position and the turns that hang under it. */
export interface PlanLayerPosition {
  positionLabel: string;
  relX: number;
  relY: number;
  /** The disc standing on the position now (the turns hang under it); null when empty. */
  occupantId: string | null;
  turns: PlanLayerTurn[];
}

export interface PlanLayer {
  chips: ReadonlyMap<string, PlanLayerChip>;
  positions: PlanLayerPosition[];
}

export interface PlanLayerInput {
  subs: readonly PlannedGameSub[];
  /** Every disc of our team: the field AND the sideline. */
  players: readonly Player[];
  formationSnapPoints: readonly Point[];
  /** The match squad (fair-share denominator). Falls back to the discs when empty. */
  squadIds: readonly string[];
  /** Regulation time, seconds (periods x period length). */
  totalSeconds: number;
  elapsedSeconds: number;
  /** The match has kicked off (the clock has run). */
  started: boolean;
  inExtraTime: boolean;
  /** Names for players not on a disc (a bench player planned to come on). */
  roster?: readonly Player[];
  /** The chips as they stood at kick-off; used as-is when given. */
  frozenChips?: ReadonlyMap<string, PlanLayerChip>;
}

const discName = (p: Player): string => p.nickname?.trim() || p.name;

const byTime = (a: PlannedGameSub, b: PlannedGameSub) => a.timeSeconds - b.timeSeconds;

/** The planned subs at each position, earliest first (subs without a position are skipped). */
function subsByPosition(subs: readonly PlannedGameSub[]): Map<string, PlannedGameSub[]> {
  const out = new Map<string, PlannedGameSub[]>();
  for (const s of [...subs].sort(byTime)) {
    if (!s.positionLabel) continue;
    const list = out.get(s.positionLabel) ?? [];
    list.push(s);
    out.set(s.positionLabel, list);
  }
  return out;
}

/**
 * Who starts each position as far as the plan is concerned. Before kick-off
 * the disc standing there (hand moves re-point the plan, followPlayersOnField);
 * after kick-off the plan's own outgoing player of the first change there, so
 * a disc moved by hand during play never rewrites the plan.
 */
function plannedStarter(
  occupant: PositionOccupant,
  firstSub: PlannedGameSub | undefined,
  kickedOff: boolean,
): string | null {
  const disc = occupant.player?.id ?? null;
  const planned = firstSub?.outPlayerId ?? null;
  return kickedOff ? planned ?? disc : disc ?? planned;
}

/**
 * Planned minutes and fairness ratio per player for ONE match.
 *
 * @param occupants  the field positions (keeper included) and who stands on them
 * @param squadIds   everyone in the match squad; all of them get an entry
 * @param kickedOff  see plannedStarter
 */
export function plannedMinutesByPlayer(
  subs: readonly PlannedGameSub[],
  occupants: readonly PositionOccupant[],
  squadIds: readonly string[],
  totalSeconds: number,
  kickedOff: boolean,
): Map<string, { minutes: number; ratio: number | null }> {
  const byPos = subsByPosition(subs);
  const seen = new Set<string>();
  const slots: PlannedGame['slots'] = [];
  for (const o of occupants) {
    // A label repeated in the formation is ambiguous: its subs go to the first.
    if (seen.has(o.positionLabel)) continue;
    seen.add(o.positionLabel);
    slots.push({ slotId: o.positionLabel, startPlayerId: plannedStarter(o, byPos.get(o.positionLabel)?.[0], kickedOff) });
  }
  const game: PlannedGame = {
    id: 'match',
    totalSeconds,
    included: true,
    slots,
    subs: [...byPos.entries()].flatMap(([label, list]) =>
      list.map((s) => ({ slotId: label, timeSeconds: s.timeSeconds, inPlayerId: s.inPlayerId })),
    ),
  };
  const ids = new Set<string>(squadIds);
  slots.forEach((s) => s.startPlayerId && ids.add(s.startPlayerId));
  game.subs.forEach((s) => s.inPlayerId && ids.add(s.inPlayerId));
  const playerIds = [...ids];
  const summary = computePlanMinutes({
    games: [game],
    playerIds,
    rosterSize: squadIds.length > 0 ? squadIds.length : playerIds.length,
  });
  return new Map(
    summary.players.map((pm) => [pm.playerId, { minutes: Math.round(pm.totalSeconds / 60), ratio: pm.ratio }]),
  );
}

/** Builds the whole layer. See the module comment for the rules. */
export function buildPlanLayer(input: PlanLayerInput): PlanLayer {
  const { subs, players, formationSnapPoints, elapsedSeconds, started, inExtraTime } = input;
  const occupants = occupantsByPosition(formationSnapPoints, players);
  const squad = input.squadIds.length > 0 ? input.squadIds : players.map((p) => p.id);

  const chips: ReadonlyMap<string, PlanLayerChip> =
    input.frozenChips ??
    new Map(
      [...plannedMinutesByPlayer(subs, occupants, squad, input.totalSeconds, started)].map(([id, v]) => [
        id,
        { ...v, color: fairnessCell(v.ratio) },
      ]),
    );

  const nameById = new Map([...(input.roster ?? []), ...players].map((p) => [p.id, discName(p)]));
  const onField = new Set(
    players
      .filter((p) => typeof p.relX === 'number' && typeof p.relY === 'number' && !isSidelinePosition(p.relX))
      .map((p) => p.id),
  );
  const byPos = subsByPosition(subs);

  // Every planned "off": the player each change replaces (the one before it at
  // that position, else the plan's own out), with its time.
  const plannedOuts = new Map<string, number[]>();
  const addOut = (id: string | null | undefined, t: number) => {
    if (!id) return;
    const list = plannedOuts.get(id) ?? [];
    list.push(t);
    plannedOuts.set(id, list);
  };
  const seen = new Set<string>();
  for (const o of occupants) {
    if (seen.has(o.positionLabel)) continue;
    seen.add(o.positionLabel);
    const list = byPos.get(o.positionLabel) ?? [];
    let prev = plannedStarter(o, list[0], started);
    for (const s of list) {
      addOut(prev, s.timeSeconds);
      if (s.outPlayerId && s.outPlayerId !== prev) addOut(s.outPlayerId, s.timeSeconds);
      prev = s.inPlayerId;
    }
  }

  /** The turn still has something to do: its player is off, or the plan takes them off first. */
  const stillToMake = (s: PlannedGameSub, occupantId: string | null): boolean => {
    if (!onField.has(s.inPlayerId)) return true;
    // On the field: only a planned "off" still ahead brings them back - or, for
    // a position swap (off and on at the same minute), the swap not yet made.
    return (plannedOuts.get(s.inPlayerId) ?? []).some(
      (out) =>
        out <= s.timeSeconds &&
        (out > elapsedSeconds || (out === s.timeSeconds && s.inPlayerId !== occupantId)),
    );
  };

  const labelSeen = new Set<string>();
  const positions: PlanLayerPosition[] = occupants.map((o) => {
    const occupantId = o.player?.id ?? null;
    const first = !labelSeen.has(o.positionLabel);
    labelSeen.add(o.positionLabel);
    const list = !inExtraTime && first ? byPos.get(o.positionLabel) ?? [] : [];
    const turns = list
      .filter((s) => nameById.has(s.inPlayerId) && stillToMake(s, occupantId))
      .map<PlanLayerTurn>((s) => ({
        id: s.id,
        minute: Math.round(s.timeSeconds / 60),
        timeSeconds: s.timeSeconds,
        inPlayerId: s.inPlayerId,
        name: nameById.get(s.inPlayerId)!,
        color: chips.get(s.inPlayerId)?.color ?? fairnessCell(null),
        alert: false,
      }));
    return { positionLabel: o.positionLabel, relX: o.point.relX, relY: o.point.relY, occupantId, turns };
  });

  // Live: due turns and the next group ahead are rung amber.
  if (started) {
    const ahead = positions.flatMap((p) => p.turns).filter((t) => t.timeSeconds > elapsedSeconds);
    const next = ahead.length > 0 ? Math.min(...ahead.map((t) => t.timeSeconds)) : null;
    positions.forEach((p) =>
      p.turns.forEach((t) => {
        t.alert = t.timeSeconds <= elapsedSeconds || t.timeSeconds === next;
      }),
    );
  }

  return { chips, positions };
}

/** The canvas metrics the room check needs, in CSS pixels. */
export interface TurnRowMetrics {
  fieldWidthPx: number;
  fieldHeightPx: number;
  discRadiusPx: number;
  /** Height of one turn row. */
  rowPx: number;
}

/** Width of a turn pill, for "is the next position in the same column". */
const TURN_REACH_PX = 90;
/** The position tag under a disc, plus a little air. */
const TAG_BELOW_PX = 18;
/** The chip that pokes out above the next disc down, plus a little air. */
const CHIP_ABOVE_PX = 14;

/**
 * How many turn rows fit under the disc at `points[index]` before they would
 * run into the next disc below it in the same column (chainLayout's room
 * check). Never less than 1. More turns than this make the position COMPACT:
 * the next turn and "+N", which opens the whole list.
 */
export function turnRowsThatFit(
  points: readonly ChainSlotPoint[],
  index: number,
  metrics: TurnRowMetrics,
): number {
  const room = roomBelowPx(points, index, { ...metrics, horizontalReachPx: TURN_REACH_PX });
  const below = metrics.discRadiusPx + TAG_BELOW_PX;
  const neighbour = room.hasNeighbour ? metrics.discRadiusPx + CHIP_ABOVE_PX : 4;
  return Math.max(1, Math.floor((room.px - below - neighbour) / metrics.rowPx));
}
