import type { BoardTeaching, TeachArrow, TeachZone } from '@/training/DrillDiagramBoard';
import { DRILL_DIAGRAM_VERSION, courtSizeOf, type DrillDiagram, type DrillDiagramPlayer, type GridSize } from '@/training/types';
import { resolveStep, type ResolvedStep } from './resolveStep';
import { pointOnPath, type StepMotion } from './motion';
import { DISC_RADIUS_RATIO, OPP_DISC_SCALE, PITCH_LENGTH, PITCH_WIDTH, type Concept, type ConceptStep, type Point } from './types';

/**
 * A Pelikirja concept drawn on the Treenit drill board (DrillDiagramBoard, owner 2026-12-22: concepts
 * and drills share one look). Render-time only: the concept's data, its ids and the stored format do
 * not change.
 *
 * One step becomes a full-pitch drill diagram (the same 68 x 100 coordinates, no transform; a futsal
 * concept's diagram is on the futsal court, FUTSAL_CONCEPT_COURT) with the
 * players at their places - team A = us (white), team B = the opponents (filled navy), the goalkeeper
 * magenta - and the step's teaching marks as the board's `teaching` prop: the arrows (white, the line
 * tells the kind; their ends on a player's disc), the zones (a poly or link through its players'
 * CURRENT places), the highlight rings and the ball at its holder's feet.
 *
 * The motion between steps stays the Pelikirja's own (planMotion: the path follows the arrow that
 * announced it, the time grows with the distance, a `cut` step jumps): `motionFrame` gives the places
 * at any point of a move.
 */

/** Width : length of a football concept's board (the full pitch). */
export const PITCH_ASPECT = PITCH_WIDTH / PITCH_LENGTH;

/**
 * The court a futsal concept is drawn on (`sport: 'futsal'`): the court a new Treenit futsal drawing
 * gets by default (courtSizeOf with no size = FUTSAL_COURT_DEFAULT, 25 m wide x 38 m long; owner
 * 2026-12-23: Pelikirja and the drill editor show the same court). Not a second constant: change the
 * editor's default and the concepts follow. The drill board paints it as a Treenit futsal drawing of
 * the same size does (trainingFieldConfig -> futsalCourtConfig: the blue floor, the 6 m arcs, the 6 m
 * and 10 m marks, the substitution zones, the 3 m goals). The concept's 68 x 100 grid spans the court
 * (one grid unit about 0.37 m across, 0.38 m along), so the board is a little taller than a football one.
 */
export const FUTSAL_CONCEPT_COURT: GridSize = courtSizeOf(undefined);

/** Width : length of a concept's board: the futsal court or the football pitch. */
export function conceptAspect(concept: Pick<Concept, 'sport'>): number {
  return concept.sport === 'futsal' ? FUTSAL_CONCEPT_COURT.w / FUTSAL_CONCEPT_COURT.h : PITCH_ASPECT;
}

/** The drawing's court fields for a concept: the futsal court, or nothing (grass). */
const courtFields = (concept: Pick<Concept, 'sport'>): Pick<DrillDiagram, 'court' | 'courtSize'> =>
  concept.sport === 'futsal' ? { court: 'futsal', courtSize: FUTSAL_CONCEPT_COURT } : {};

/**
 * Our disc radius (px) on a board `width` wide. Thumbnails and focus mode use exactly
 * DISC_RADIUS_RATIO of the pitch width (the size lintConcept checks against), so a focus-mode board's
 * discs grow with it; the normal view clamps it so discs stay tappable and do not balloon. The floor is
 * CONCEPT_DISC_MIN_PX: at 16 px a small pitch (large text on a phone, ~270 px wide) drew the discs a
 * third too big and they covered each other (owner 2026-12-25).
 */
export function conceptDiscRadius(width: number, { still = false, focus = false }: { still?: boolean; focus?: boolean } = {}): number {
  const exact = width * DISC_RADIUS_RATIO;
  return still || focus ? exact : Math.max(CONCEPT_DISC_MIN_PX, Math.min(30, exact));
}

/** The normal view's smallest disc radius (px). */
export const CONCEPT_DISC_MIN_PX = 12;

/** The ball as the board draws it: at a point, at its holder's feet, or on its way between them. */
export type ConceptBall = NonNullable<BoardTeaching['ball']>;

/** Where everyone is at one moment: the players' places and the ball. */
export interface ConceptPlaces {
  positions: Record<string, Point>;
  ball: ConceptBall | null;
}

/** The places at a step (no move in progress). */
export function stepPlaces(resolved: ResolvedStep): ConceptPlaces {
  return {
    positions: resolved.positions,
    ball: resolved.ball ? { at: resolved.ball.at, ...(resolved.ball.holder ? { holder: resolved.ball.holder } : {}) } : null,
  };
}

const at = (positions: Record<string, Point>, id: string): Point => positions[id] ?? [PITCH_WIDTH / 2, PITCH_LENGTH / 2];

/** A step's zones, a poly's or a link's players at their places in `positions` (they follow a move). */
export function stepZones(step: ConceptStep, positions: Record<string, Point>): TeachZone[] {
  return (step.zones ?? []).map((z): TeachZone => {
    if (z.kind === 'poly') return { kind: 'poly', points: z.ids.map((id) => at(positions, id)), ...(z.label ? { label: z.label } : {}) };
    if (z.kind === 'link') return { kind: 'link', points: [at(positions, z.ids[0]), at(positions, z.ids[1])], ...(z.label ? { label: z.label } : {}) };
    return z;
  });
}

/**
 * The step's board: the diagram (players at `places`, or at the step's own places) and its teaching
 * marks. Players are listed opponents first, then ours, the highlighted last, so ours are drawn over
 * theirs and a highlighted disc on top.
 */
export function conceptBoard(
  concept: Concept,
  resolved: ResolvedStep,
  places: ConceptPlaces = stepPlaces(resolved),
): { diagram: DrillDiagram; teaching: BoardTeaching } {
  const lit = new Set(resolved.highlights);
  const rank = (p: Concept['players'][number]) => (p.side === 'opp' ? 0 : lit.has(p.id) ? 2 : 1);
  const players: DrillDiagramPlayer[] = [...concept.players]
    .sort((a, b) => rank(a) - rank(b))
    .map((p) => {
      const [x, y] = at(places.positions, p.id);
      return { id: p.id, x, y, side: p.side === 'us' ? 'A' : 'B', ...(p.role === 'gk' ? { gk: true as const } : {}) };
    });
  const arrows: TeachArrow[] = resolved.arrows.map((a) => ({
    kind: a.kind,
    from: a.from,
    to: a.to,
    ...(a.bend ? { bend: a.bend } : {}),
    ...(a.fromId ? { fromPlayer: a.fromId } : {}),
    ...(a.toId ? { toPlayer: a.toId } : {}),
    ...(a.label ? { label: a.label } : {}),
  }));
  return {
    diagram: { v: DRILL_DIAGRAM_VERSION, area: 'full', players, objects: [], arrows: [], zones: [], texts: [], ...courtFields(concept) },
    teaching: {
      arrows,
      zones: stepZones(resolved.step, places.positions),
      highlights: resolved.highlights,
      ball: places.ball,
      oppScale: OPP_DISC_SCALE,
    },
  };
}

/** A still picture of one step of a concept: the first (the library's cards) unless told otherwise. */
export function conceptThumb(concept: Concept, index = 0): { diagram: DrillDiagram; teaching: BoardTeaching } {
  const board = conceptBoard(concept, resolveStep(concept, index));
  return { diagram: board.diagram, teaching: { ...board.teaching, discRadius: (w) => conceptDiscRadius(w, { still: true }) } };
}

const near = (a: Point, b: Point, tol = 0.3) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/**
 * How everyone gets from `start` (where they are drawn now) to the step's places, as a function of
 * the eased progress e (0..1). A player or the ball that stands where its planned move begins follows
 * the plan (the arrow's curve); one caught mid-move (the coach stepped on before it ended) goes
 * straight from where it is. Pure.
 */
export function motionTrack(motion: StepMotion, start: ConceptPlaces, end: ConceptPlaces): (e: number) => ConceptPlaces {
  const ids = Object.keys(end.positions);
  return (e) => {
    const positions: Record<string, Point> = {};
    for (const id of ids) {
      const fin = end.positions[id];
      const was = start.positions[id] ?? fin;
      const planned = motion.players[id];
      positions[id] = planned && near(was, planned.from) ? pointOnPath(planned, e) : lerp(was, fin, e);
    }
    let ball: ConceptBall | null = end.ball;
    const plan = motion.ball;
    const wasBall = start.ball;
    if (end.ball && wasBall) {
      if (plan && near(wasBall.at, plan.from) && !wasBall.blend) {
        ball = { at: pointOnPath(plan, e), ...(plan.fromHolder ? { holder: plan.fromHolder } : {}), blend: { holder: plan.toHolder, t: e } };
      } else if (!near(wasBall.at, end.ball.at, 0.01) || wasBall.holder !== end.ball.holder || wasBall.blend) {
        // Mid-move or unplanned: straight, the holder's offset blending from the drawn one.
        const fromHolder = wasBall.blend && wasBall.blend.t >= 0.5 ? wasBall.blend.holder : wasBall.holder;
        ball = { at: lerp(wasBall.at, end.ball.at, e), ...(fromHolder ? { holder: fromHolder } : {}), blend: { holder: end.ball.holder, t: e } };
      }
    }
    return { positions, ball };
  };
}

/**
 * The step a theme card (Teemakortit) shows as its key frame: the LAST step, where the concept has
 * played out (the triangle made, the ball won back): the picture the coach points at in two sentences.
 */
export const keyFrameIndex = (concept: Pick<Concept, 'steps'>): number => Math.max(0, concept.steps.length - 1);
