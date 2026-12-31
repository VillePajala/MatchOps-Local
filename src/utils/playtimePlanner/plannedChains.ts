/**
 * Who stands on each field position - the one reading of "who is where" shared
 * by the plan layer on the match field (planLayer) and by the plan following
 * the players when the coach moves them (followPlayersOnField).
 *
 * Pure: nothing here reads or writes storage.
 *
 * @module plannedChains
 * @category Utils
 */

import { getPositionLabelForFormationPosition } from '@/utils/positionLabels';
import type { Player, Point } from '@/types';

/**
 * How close a disc must be to a formation point to count as standing on it.
 * Discs are dragged by hand, so exact equality would fail the moment a coach
 * nudges someone a few pixels.
 */
const STARTER_TOLERANCE = 0.06;

/**
 * Which formation points are positions. NOT `isFieldPosition` from
 * formations.ts: that one answers which points get a SIDELINE SUB SLOT and so
 * leaves out the keeper. Here only the sideline column itself is excluded - a
 * waiting sub is not a position.
 */
const SIDELINE_FROM = 0.95;
const isChainPosition = (p: Point): boolean => p.relX < SIDELINE_FROM;

/** One field position and the disc standing on it (null when nobody is). */
export interface PositionOccupant {
  positionLabel: string;
  point: Point;
  player: Player | null;
}

/**
 * Who stands on each field position (the keeper included, the sideline column
 * not): whoever is closest to the point, within a nudge's tolerance. Nearest
 * wins rather than first-match, so two points in the same row can never claim
 * the same disc. Shared by the plan layer and by the plan following the
 * players when the coach moves them (`followPlayersOnField`), so both read
 * "who is where" the same way.
 */
export function occupantsByPosition(
  formationSnapPoints: readonly Point[],
  players: readonly Player[],
): PositionOccupant[] {
  const occupants: PositionOccupant[] = [];
  for (const point of formationSnapPoints) {
    if (!isChainPosition(point)) continue;
    const positionLabel = getPositionLabelForFormationPosition(point.relX, point.relY).label;
    let player: Player | null = null;
    let best = STARTER_TOLERANCE;
    for (const p of players) {
      if (typeof p.relX !== 'number' || typeof p.relY !== 'number') continue;
      const d = Math.hypot(p.relX - point.relX, p.relY - point.relY);
      if (d < best) {
        best = d;
        player = p;
      }
    }
    occupants.push({ positionLabel, point, player });
  }
  return occupants;
}
