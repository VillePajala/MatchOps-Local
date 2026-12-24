import { readTheme } from '@/training/drillBrowse';
import { newDrill } from '@/training/drillLibrary';
import {
  DIAGRAM_SIZES_CURRENT,
  DRILL_DIAGRAM_VERSION,
  TRAINING_LIMITS,
  type Drill,
  type DrillDiagram,
  type DrillDiagramArrow,
  type DrillDiagramFrame,
  type DrillDiagramObject,
  type DrillDiagramPlayer,
  type DrillDiagramZone,
  type DrillFramePosition,
} from '@/training/types';
import { resolveStep, type ResolvedArrow, type ResolvedStep } from './resolveStep';
import { PITCH_LENGTH, PITCH_WIDTH, type ArrowKind, type Concept, type ConceptFormat, type ConceptZone, type Point } from './types';

/**
 * "Kopioi omaksi harjoitteeksi" (Issue #1270, PR 1): a Pelikirja concept as a NEW own Treenit drill.
 * Pure; the concept is not changed. The copy is the coach's own from then on (a club concept too:
 * nothing in it points back at the collection, so it stays when the club access ends).
 *
 * The picture: EVERY step becomes a phase of the drill's drawing (the drill editor's phases, at most
 * TRAINING_LIMITS.DIAGRAM_FRAMES_MAX = 6 frames; a concept has at most 6 steps). Step 1 is frame 1 (the
 * drawing itself: where everyone starts and the first step's arrows; the drill card's picture), each
 * later step a frame with the players' and the ball's new places and its own arrows, so the last
 * frame is the key frame (keyFrameIndex) and the editor's play button walks the concept through. One
 * still picture of the last step alone would lose where the players started and how they got there.
 * The same 68 x 100 grid on both sides: no coordinate transform.
 *
 * What maps how:
 * - players: ours = team A, the opponents = team B, the goalkeeper `gk`;
 * - the ball: a ball thing (`id` "ball"), at its holder's feet as the Pelikirja draws it;
 * - arrows: pass, run and dribble as they are; a long pass = a pass (its curve kept), a press = a
 *   run (the presser's run), a shot = a pass (the ball's line to goal); an option number ("1"-"6") =
 *   the arrow's order number; an end on a player = that player's place in the step (the board
 *   stops the head clear of the disc, as for an arrow drawn onto a player in the editor);
 * - zones: a drill's zones are shared by every frame, so step 1's fixed areas are kept (rect = rect,
 *   ellipse = the circle in its box, band = a full-width rect): frame 1 then shows what the concept's
 *   own first picture (its library card) shows. A later step's areas belong to that moment (all of
 *   them on every frame cluttered the picture: the 2-1-3-1 concept had five overlapping areas); a
 *   poly / link through players follows them from step to step and has no drill counterpart: left out;
 * - highlight rings and zone labels: no drill counterpart, left out;
 * - a `cut` step (a new variation: the players jump back): a drill frame has no jump, so the editor's
 *   play button walks them back to their places instead (13 committed steps; the frames are right);
 * - the format: the full pitch (football) or the concept's futsal court; the player count = the discs.
 */

/** The players a format puts on the pitch, both teams, keepers included. */
const FORMAT_PLAYERS: Record<ConceptFormat, number> = { '5v5': 10, '8v8': 16, '11v11': 22 };

/** The drill arrow a Pelikirja arrow kind is drawn as (a drill has pass / run / dribble only). */
const ARROW_KIND: Record<ArrowKind, DrillDiagramArrow['kind']> = {
  pass: 'pass',
  long: 'pass',
  shot: 'pass',
  run: 'run',
  press: 'run',
  drib: 'drib',
};

/**
 * The ball beside its holder's disc (the Pelikirja board puts it top-right of the disc: 0.72 of the
 * disc radius each way, DISC_RADIUS_RATIO of the pitch width), in grid units.
 */
const BALL_OFFSET: Point = [2.1, -2.1];

const round = (v: number) => Math.round(v * 100) / 100;
const clampX = (v: number) => round(Math.min(PITCH_WIDTH, Math.max(0, v)));
const clampY = (v: number) => round(Math.min(PITCH_LENGTH, Math.max(0, v)));
const pt = (p: Point): [number, number] => [clampX(p[0]), clampY(p[1])];

/** Where the ball thing stands in a step: at its holder's feet, else at its point. */
function ballAt(resolved: ResolvedStep): DrillFramePosition | null {
  if (!resolved.ball) return null;
  const [x, y] = resolved.ball.at;
  return resolved.ball.holder ? { x: clampX(x + BALL_OFFSET[0]), y: clampY(y + BALL_OFFSET[1]) } : { x: clampX(x), y: clampY(y) };
}

/** One Pelikirja arrow as a drill arrow. */
export function drillArrow(a: ResolvedArrow): DrillDiagramArrow {
  const n = a.label && /^\d{1,2}$/.test(a.label) ? Number(a.label) : undefined;
  const bend = Math.max(-1, Math.min(1, a.bend));
  return {
    kind: ARROW_KIND[a.kind],
    from: pt(a.from),
    to: pt(a.to),
    ...(bend !== 0 ? { bend: round(bend) } : {}),
    ...(n !== undefined && n >= 1 && n <= TRAINING_LIMITS.DIAGRAM_ORDER_MAX ? { n } : {}),
  };
}

/** A fixed Pelikirja area as a drill zone; null for one through players (poly, link). */
export function drillZone(z: ConceptZone): DrillDiagramZone | null {
  switch (z.kind) {
    case 'rect':
      return { kind: 'rect', x: clampX(z.x), y: clampY(z.y), w: round(z.w), h: round(z.h), shade: 'light' };
    case 'ellipse':
      return { kind: 'circle', x: clampX(z.cx - z.rx), y: clampY(z.cy - z.ry), w: round(2 * z.rx), h: round(2 * z.ry), shade: 'light' };
    case 'band': {
      const y = clampY(z.y - (z.h ?? 8) / 2);
      // Kept on the pitch: a band at an edge is cut at the line.
      const h = Math.min(z.y + (z.h ?? 8) / 2, PITCH_LENGTH) - y;
      return { kind: 'rect', x: 0, y, w: PITCH_WIDTH, h: round(h), shade: 'light' };
    }
    default:
      return null;
  }
}

/** An id for the ball thing that no player has. */
function ballId(concept: Concept): string {
  const taken = new Set(concept.players.map((p) => p.id));
  let id = 'ball';
  for (let n = 2; taken.has(id); n++) id = `ball${n}`;
  return id;
}

/** The concept's steps as the drill's drawing: frame 1 = step 1, a phase per later step. */
export function conceptDrillDiagram(concept: Concept): DrillDiagram {
  const stepCount = Math.min(concept.steps.length, TRAINING_LIMITS.DIAGRAM_FRAMES_MAX);
  const resolved = Array.from({ length: stepCount }, (_, i) => resolveStep(concept, i));
  const first = resolved[0];

  const players: DrillDiagramPlayer[] = concept.players.map((p) => {
    const [x, y] = pt(first.positions[p.id] ?? p.start);
    return { id: p.id, x, y, side: p.side === 'us' ? 'A' : 'B', ...(p.role === 'gk' ? { gk: true as const } : {}) };
  });

  // The ball: a thing from the first step that places it (it stands at its first place before that).
  const bid = ballId(concept);
  const ballPlaces = resolved.map(ballAt);
  const firstBall = ballPlaces.find((b): b is DrillFramePosition => b !== null) ?? null;
  const objects: DrillDiagramObject[] = firstBall ? [{ id: bid, type: 'ball', x: (ballPlaces[0] ?? firstBall).x, y: (ballPlaces[0] ?? firstBall).y }] : [];

  // Zones: step 1's fixed areas (a drill's zones are shared by all its frames: frame 1 shows what the
  // concept's own first picture, the library card, shows; a later step's areas belong to that moment).
  const zones: DrillDiagramZone[] = (concept.steps[0]?.zones ?? []).map(drillZone).filter((z): z is DrillDiagramZone => z !== null);

  // Later frames: only what moved since the frame before (an item missing from a frame stays put).
  const phases: DrillDiagramFrame[] = [];
  for (let i = 1; i < stepCount; i++) {
    const prev = resolved[i - 1];
    const cur = resolved[i];
    const at: Record<string, DrillFramePosition> = {};
    for (const p of concept.players) {
      const [x0, y0] = pt(prev.positions[p.id] ?? p.start);
      const [x, y] = pt(cur.positions[p.id] ?? p.start);
      if (x !== x0 || y !== y0) at[p.id] = { x, y };
    }
    const b0 = ballPlaces[i - 1] ?? firstBall;
    const b = ballPlaces[i] ?? b0;
    if (firstBall && b && b0 && (b.x !== b0.x || b.y !== b0.y)) at[bid] = b;
    phases.push({ at, arrows: cur.arrows.map(drillArrow) });
  }

  return {
    v: DRILL_DIAGRAM_VERSION,
    area: 'full',
    players,
    objects,
    arrows: first.arrows.map(drillArrow),
    zones,
    texts: [],
    sizes: DIAGRAM_SIZES_CURRENT,
    ...(phases.length > 0 ? { phases } : {}),
    // The concept's own futsal court (FUTSAL_CONCEPT_COURT = the editor's default court: no courtSize stored).
    ...(concept.sport === 'futsal' ? { court: 'futsal' as const } : {}),
  };
}

export interface ConceptDrillTexts {
  /** The heading of the concept's question in the description, e.g. "Pohdittavaksi". */
  questionLabel: string;
}

/**
 * The step texts as the drill's description: one numbered paragraph per step (its title, then its
 * text), then the "Pohdittavaksi" question. Kept within the description's limit.
 */
export function conceptDescription(concept: Concept, texts: ConceptDrillTexts): string {
  const parts = concept.steps.map((s, i) => [`${i + 1}. ${s.title.trim()}`, s.text.trim()].filter(Boolean).join('\n'));
  const q = concept.question?.trim();
  if (q) parts.push(`${texts.questionLabel}: ${q}`);
  return parts.join('\n\n').slice(0, TRAINING_LIMITS.TEXT_MAX);
}

/**
 * "<name>", or "<name> (2)", "(3)" ... when one of the coach's drills already has that name (copying
 * the same concept again), so the two stay apart in the library.
 */
export function uniqueDrillName(name: string, taken: Iterable<string>): string {
  const fold = (s: string) => s.trim().toLocaleLowerCase('fi');
  const names = new Set([...taken].map(fold));
  const base = name.trim().slice(0, TRAINING_LIMITS.NAME_MAX);
  if (!names.has(fold(base))) return base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const next = `${base.slice(0, TRAINING_LIMITS.NAME_MAX - suffix.length)}${suffix}`;
    if (!names.has(fold(next))) return next;
  }
}

/**
 * The new own drill: the concept's title as its name (made unique among `takenNames`), the step
 * titles as Painopisteet (they read as cues, as in the Pelikirja's own "Painopisteet"), the step
 * texts and the question as the description, Taktiikka as the category (a concept teaches a tactical
 * idea in a game situation; the coach can change it in the editor), the phase of play as a focus tag
 * where it names one (Hyökkääminen = attacking ...), the picture's player count, the sport.
 */
export function conceptToDrill(
  concept: Concept,
  texts: ConceptDrillTexts,
  takenNames: Iterable<string> = [],
  now: string = new Date().toISOString(),
): Drill {
  const base = newDrill(concept.sport === 'futsal' ? 'futsal' : 'soccer', now);
  const focusTags = readTheme(concept.phase)?.tags ?? [];
  const count = concept.players.length;
  const full = FORMAT_PLAYERS[concept.format];
  const coachingPoints = concept.steps.map((s) => s.title.trim()).filter(Boolean).slice(0, TRAINING_LIMITS.LIST_MAX);
  return {
    ...base,
    name: uniqueDrillName(concept.title, takenNames),
    category: 'tactical',
    description: conceptDescription(concept, texts),
    coachingPoints,
    diagram: conceptDrillDiagram(concept),
    ...(count > 0 ? { playersMin: Math.min(count, TRAINING_LIMITS.PLAYERS_MAX), playersMax: Math.min(Math.max(count, full), TRAINING_LIMITS.PLAYERS_MAX) } : {}),
    ...(focusTags.length > 0 ? { focusTags } : {}),
  };
}
