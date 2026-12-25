/**
 * The steps editor's model (Issue #1270 PR 3): a Pelikirja concept as a Treenit drill drawing with
 * phases, and back. The drill editor (DrillDiagramEditor, concept mode) edits the drawing: each phase
 * is a step, its note (DiagramStepNote) holds the step's title, text and "Uusi vaihtoehto" (`cut`).
 * Pure: no React, no store.
 *
 * What the editor draws and edits: the players (team A = us, team B = the opponents, the
 * goalkeeper), the ball (a ball at a player's feet = that player has it), every arrow kind - pass,
 * long ball, shot, dribble, run, press (part 4; a numbered one keeps its number as the label, a long
 * ball its default curve), the highlight rings of each step (the step's note, `highlights`), and the
 * areas: a plain rectangle or ellipse that every step has stands in every step (a drill's zones are
 * shared by all its frames), any other rectangle or ellipse - a labelled one too - is the step's own
 * (the note's `zones`, part 4).
 *
 * What it cannot draw yet (a band across the pitch, a poly or a link through players, an arrow with
 * a label that is not a number) is KEPT: it rides in the step's note (`keep`), is shown read-only over
 * the board (stepTeaching), moves, duplicates and is deleted with its step, and is written back
 * untouched - only marks that point at a deleted player go.
 *
 * Round trip: a concept opened and saved without an edit comes back deep-equal (every built-in and
 * PePo concept, conceptEditorModel.test.ts). Where the drawing can say a thing two ways (a player id
 * or a point at an arrow's end, a redundant position, the ball's holder), the step it came from
 * (`keep.src`) decides: what that step said is kept while it is still true.
 */

import type { BoardTeaching, TeachArrow, TeachZone } from '@/training/DrillDiagramBoard';
import { DISC_SHARE, LONG_BALL_BEND, ballFeetSpot, ballHolderAt, diagramAtFrame, evenK, frameCount, itemScaleOf, ownScale } from '@/training/diagram';
import {
  DRILL_DIAGRAM_VERSION,
  TRAINING_LIMITS,
  type DiagramStepNote,
  type DrillDiagram,
  type DrillDiagramArrow,
  type DrillDiagramFrame,
  type DrillDiagramObject,
  type DrillDiagramPlayer,
  type DrillDiagramZone,
  type DrillFramePosition,
} from '@/training/types';
import { resolveStep } from './resolveStep';
import { validateConcept } from './validateConcept';
import type { ArrowKind, Concept, ConceptArrow, ConceptFormat, ConceptPlayer, ConceptSport, ConceptStep, ConceptZone, Point } from './types';

/** The arrow kinds the editor draws: all of them (part 4). */
const DRAWN_KINDS: readonly ArrowKind[] = ['pass', 'long', 'run', 'drib', 'press', 'shot'];

/**
 * A token of a step's arrow / zone order: 'e' = the next one the editor draws (an arrow, or a shared
 * area), 's' = the next of the step's own areas (note.zones), a number = kept[n].
 */
type OrderToken = 'e' | 's' | number;

/** What a step keeps that the editor does not draw (DiagramStepNote.keep). */
export interface StepKeep {
  /** The step of the opened concept this one came from (a duplicate keeps it): what it said is kept while true. */
  src?: number;
  arrows: ConceptArrow[];
  arrowOrder: OrderToken[];
  zones: ConceptZone[];
  zoneOrder: OrderToken[];
  durationMs?: number;
  /** Any other field of the step, as it was. */
  extra?: Record<string, unknown>;
}

const EMPTY_KEEP: StepKeep = { arrows: [], arrowOrder: [], zones: [], zoneOrder: [] };

/** A note's keep, read safely (a blank "+" step has none). */
export function keepOf(note: DiagramStepNote | undefined): StepKeep {
  const k = note?.keep as Partial<StepKeep> | undefined;
  if (!k || typeof k !== 'object') return EMPTY_KEEP;
  return {
    ...(typeof k.src === 'number' ? { src: k.src } : {}),
    arrows: Array.isArray(k.arrows) ? k.arrows : [],
    arrowOrder: Array.isArray(k.arrowOrder) ? k.arrowOrder : [],
    zones: Array.isArray(k.zones) ? k.zones : [],
    zoneOrder: Array.isArray(k.zoneOrder) ? k.zoneOrder : [],
    ...(typeof k.durationMs === 'number' ? { durationMs: k.durationMs } : {}),
    ...(k.extra && typeof k.extra === 'object' ? { extra: k.extra } : {}),
  };
}

const samePoint = (a: Point, b: Point, tol = 0): boolean => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
const json = (v: unknown): string => JSON.stringify(v);

/**
 * The drawing's court for a concept: futsal = the futsal court at its default size, which IS the
 * concept court (FUTSAL_CONCEPT_COURT = courtSizeOf(undefined)), so no size choice; else the full pitch.
 */
const courtOfConcept = (sport: ConceptSport | undefined): Pick<DrillDiagram, 'court'> => (sport === 'futsal' ? { court: 'futsal' } : {});

/** Can the editor draw this arrow? Any kind, without a label or with a number (its order). */
function drawable(a: ConceptArrow): boolean {
  if (!DRAWN_KINDS.includes(a.kind)) return false;
  if (a.label === undefined) return true;
  if (!/^[1-9][0-9]?$/.test(a.label)) return false;
  return Number(a.label) <= TRAINING_LIMITS.DIAGRAM_ORDER_MAX;
}

/** Can a zone stand as a drill zone (shared by every step)? A rectangle or an ellipse, with a word or without. */
const shareableZone = (z: ConceptZone): boolean => z.kind === 'rect' || z.kind === 'ellipse';

/** Can the editor draw this zone as a step's own area? A rectangle or an ellipse, with a word or without. */
const stepDrawableZone = (z: ConceptZone): boolean => z.kind === 'rect' || z.kind === 'ellipse';

const labelOf = (label: string | undefined) => (label !== undefined ? { label } : {});

function toDrillZone(z: ConceptZone): DrillDiagramZone {
  if (z.kind === 'rect') return { kind: 'rect', x: z.x, y: z.y, w: z.w, h: z.h, ...labelOf(z.label) };
  if (z.kind === 'ellipse') return { kind: 'circle', x: z.cx - z.rx, y: z.cy - z.ry, w: z.rx * 2, h: z.ry * 2, ...labelOf(z.label) };
  throw new Error('not a drawable zone');
}

function fromDrillZone(z: DrillDiagramZone): ConceptZone | null {
  if (z.kind === 'line') return null;
  const label = z.label?.trim() ? { label: z.label.trim() } : {};
  if (z.kind === 'rect') return { kind: 'rect', x: z.x, y: z.y, w: z.w, h: z.h, ...label };
  return { kind: 'ellipse', cx: z.x + z.w / 2, cy: z.y + z.h / 2, rx: z.w / 2, ry: z.h / 2, ...label };
}

/** A drawing's arrow bend for a concept arrow: a long ball without a bend has the Pelikirja's default curve. */
const drawnBend = (a: ConceptArrow): number | undefined => (a.kind === 'long' && a.bend === undefined ? LONG_BALL_BEND : a.bend);

/** A concept arrow's bend from the drawing's: a long ball at the default curve says none, a straight one 0. */
function conceptBend(kind: ArrowKind, bend: number | undefined): Pick<ConceptArrow, 'bend'> {
  if (kind === 'long') return bend === LONG_BALL_BEND ? {} : { bend: bend ?? 0 };
  return bend ? { bend } : {};
}

/**
 * The zones the editor edits as shared ("Joka vaiheessa"): rectangles / ellipses of the first step
 * that every step has, in the same order. Anything else (or zones in a different order) stays the
 * step's own. A concept stores no "shared" flag, so this is read from the steps: an area identical in
 * every step opens as shared (also one a duplicated step copied), and a one-step concept's areas open
 * as the step's own (the default of a new area) - nothing else is there to share them with.
 */
function sharedZones(concept: Concept): ConceptZone[] {
  if (concept.steps.length < 2) return [];
  const first = concept.steps[0]?.zones ?? [];
  const candidates = first.filter((z) => shareableZone(z) && concept.steps.every((s) => (s.zones ?? []).some((o) => json(o) === json(z))));
  if (candidates.length === 0) return [];
  // Each step must list them in this same order (and each once).
  const keys = candidates.map(json);
  if (new Set(keys).size !== keys.length) return [];
  for (const s of concept.steps) {
    const seq = (s.zones ?? []).map(json).filter((k) => keys.includes(k));
    if (json(seq) !== json(keys)) return [];
  }
  return candidates;
}

/** The ball as the drawing has it at a step: at the holder's feet, or at its point. */
function ballSpot(d: DrillDiagram, ref: { at: Point; holder?: string } | null, players: Map<string, DrillDiagramPlayer>): Point | null {
  if (!ref) return null;
  const h = ref.holder ? players.get(ref.holder) : undefined;
  return h ? ballFeetSpot(d, h) : [ref.at[0], ref.at[1]];
}

/** A unique id for the ball thing (never a player's). */
function ballId(concept: Concept): string {
  const ids = new Set(concept.players.map((p) => p.id));
  let id = 'ball';
  for (let n = 1; ids.has(id); n++) id = `ball_${n}`;
  return id;
}

/** A concept arrow drawn at this step's places (its player ends at the players' middles). */
function toDrillArrow(a: ConceptArrow, at: (end: string | Point) => Point): DrillDiagramArrow {
  const bend = drawnBend(a);
  return {
    kind: a.kind,
    from: at(a.from),
    to: at(a.to),
    ...(bend ? { bend } : {}),
    ...(a.label !== undefined ? { n: Number(a.label) } : {}),
  };
}

/** A concept as the editor's drawing: frame k = step k, its note = the step's words and what is kept. */
export function conceptToEditor(concept: Concept): DrillDiagram {
  const steps = concept.steps.slice(0, TRAINING_LIMITS.DIAGRAM_FRAMES_MAX);
  const shared = sharedZones(concept);
  const sharedKeys = shared.map(json);
  const bid = ballId(concept);
  const hasBall = steps.some((_, i) => resolveStep(concept, i).ball !== null);
  const sideOf = (p: ConceptPlayer): DrillDiagramPlayer['side'] => (p.side === 'us' ? 'A' : 'B');
  const first = resolveStep(concept, 0);
  // Ours over theirs (the board draws in order), as conceptBoard does.
  const ordered = [...concept.players].sort((a, b) => (a.side === b.side ? 0 : a.side === 'opp' ? -1 : 1));
  const players: DrillDiagramPlayer[] = ordered.map((p) => {
    const [x, y] = first.positions[p.id];
    return { id: p.id, x, y, side: sideOf(p), ...(p.role === 'gk' ? { gk: true as const } : {}) };
  });
  const base: DrillDiagram = {
    v: DRILL_DIAGRAM_VERSION,
    area: 'full',
    players,
    objects: [],
    arrows: [],
    zones: shared.map(toDrillZone),
    texts: [],
    ...courtOfConcept(concept.sport),
  };

  const frames = steps.map((_, k) => {
    const r = resolveStep(concept, k);
    const placed = new Map(players.map((p) => [p.id, { ...p, x: r.positions[p.id][0], y: r.positions[p.id][1] }]));
    const at = (end: string | Point): Point => (typeof end === 'string' ? (r.positions[end] ?? [34, 50]) : [end[0], end[1]]);
    const step = steps[k];
    const arrows: DrillDiagramArrow[] = [];
    const keptArrows: ConceptArrow[] = [];
    const arrowOrder: OrderToken[] = [];
    for (const a of step.arrows ?? []) {
      if (drawable(a)) {
        arrows.push(toDrillArrow(a, at));
        arrowOrder.push('e');
      } else {
        arrowOrder.push(keptArrows.length);
        keptArrows.push(a);
      }
    }
    const keptZones: ConceptZone[] = [];
    const ownZones: DrillDiagramZone[] = [];
    const zoneOrder: OrderToken[] = [];
    for (const z of step.zones ?? []) {
      if (sharedKeys.includes(json(z))) zoneOrder.push('e');
      else if (stepDrawableZone(z)) {
        zoneOrder.push('s');
        ownZones.push(toDrillZone(z));
      } else {
        zoneOrder.push(keptZones.length);
        keptZones.push(z);
      }
    }
    const { title, text, positions: _p, ball: _b, arrows: _a, zones: _z, highlights, durationMs, cut, ...extra } = step;
    const keep: StepKeep = {
      src: k,
      arrows: keptArrows,
      arrowOrder,
      zones: keptZones,
      zoneOrder,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(Object.keys(extra).length > 0 || cut === false ? { extra: { ...extra, ...(cut === false ? { cut: false } : {}) } } : {}),
    };
    const note: DiagramStepNote = {
      title,
      text,
      ...(cut === true ? { cut: true } : {}),
      ...(ownZones.length > 0 ? { zones: ownZones } : {}),
      ...(highlights !== undefined ? { highlights: [...highlights] } : {}),
      keep,
    };
    return { positions: r.positions, ball: hasBall ? ballSpot(base, r.ball, placed) : null, arrows, note };
  });

  const objects: DrillDiagramObject[] = hasBall
    ? [{ id: bid, type: 'ball', ...pointXY(frames.find((f) => f.ball)?.ball ?? [34, 50]) }]
    : [];
  // A step before the ball is first placed shows it where it first appears.
  let lastBall: Point | null = frames.find((f) => f.ball)?.ball ?? null;
  const phases: DrillDiagramFrame[] = [];
  for (let k = 1; k < frames.length; k++) {
    const at: Record<string, DrillFramePosition> = {};
    for (const p of players) {
      const was = frames[k - 1].positions[p.id];
      const now = frames[k].positions[p.id];
      if (!samePoint(was, now)) at[p.id] = { x: now[0], y: now[1] };
    }
    const b = frames[k].ball;
    if (b && lastBall && !samePoint(b, lastBall)) at[bid] = { x: b[0], y: b[1] };
    if (b) lastBall = b;
    phases.push({ at, arrows: frames[k].arrows });
  }
  if (frames[0].ball) objects[0] = { id: bid, type: 'ball', ...pointXY(frames[0].ball) };
  return {
    ...base,
    objects,
    arrows: frames[0]?.arrows ?? [],
    ...(phases.length > 0 ? { phases } : {}),
    stepNotes: frames.map((f) => f.note),
  };
}

const pointXY = ([x, y]: Point): { x: number; y: number } => ({ x, y });

/** The concept-level fields the steps editor changes outside the drawing ("…": Nimi ja pelin vaihe, Pohdittavaksi). */
export interface ConceptFields {
  title: string;
  phase: string;
  /** Absent / undefined = no question. */
  question?: string;
}

/**
 * The edited drawing as a concept, on top of the concept it was opened from (`base`: its id, format,
 * sport, tags and any other field stay). Not validated here (conceptSaveProblems does that).
 */
export function editorToConcept(base: Concept, doc: DrillDiagram, fields: ConceptFields): Concept {
  const count = Math.max(1, frameCount(doc));
  const notes = Array.from({ length: count }, (_, i) => doc.stepNotes?.[i] ?? { title: '', text: '' });
  const views = Array.from({ length: count }, (_, k) => diagramAtFrame(doc, k));
  const docIds = new Set(doc.players.map((p) => p.id));
  const baseById = new Map(base.players.map((p) => [p.id, p]));
  const pos = (k: number, id: string): Point => {
    const p = views[k].players.find((q) => q.id === id);
    return p ? [p.x, p.y] : [34, 50];
  };
  const ballAt = (k: number): Point | null => {
    const b = views[k].objects.find((o) => o.type === 'ball');
    return b ? [b.x, b.y] : null;
  };
  const exists = (id: string) => docIds.has(id);
  const refsOk = (end: string | Point) => typeof end !== 'string' || exists(end);

  // --- Players: the opened concept's (still there) in their order, then the new ones.
  const sideOf = (p: DrillDiagramPlayer): ConceptPlayer['side'] => (p.side === 'B' ? 'opp' : 'us');
  const src0 = keepOf(notes[0]).src;
  const srcStep0 = src0 === 0 ? base.steps[0] : undefined;
  const startOf = (id: string): Point => {
    const f0 = pos(0, id);
    const b = baseById.get(id);
    const kept = srcStep0?.positions?.[id];
    return b && kept && samePoint(kept, f0) ? [b.start[0], b.start[1]] : f0;
  };
  const playerOf = (dp: DrillDiagramPlayer, b?: ConceptPlayer): ConceptPlayer => {
    const role = dp.gk ? 'gk' : b?.role === 'gk' ? undefined : b?.role;
    const { role: _r, ...rest } = b ?? { id: dp.id, side: sideOf(dp), start: [0, 0] as Point };
    return { ...rest, id: dp.id, side: sideOf(dp), ...(role !== undefined ? { role } : {}), start: startOf(dp.id) };
  };
  const players: ConceptPlayer[] = [
    ...base.players.filter((p) => exists(p.id)).map((b) => playerOf(doc.players.find((q) => q.id === b.id)!, b)),
    ...doc.players.filter((p) => !baseById.has(p.id)).map((p) => playerOf(p)),
  ];
  const ids = players.map((p) => p.id);
  const startPos = new Map(players.map((p) => [p.id, p.start]));
  const shared = sharedZones(base);
  const sharedKeys = shared.map(json);

  // --- Steps.
  type BallRef = string | Point | undefined;
  const sameBall = (a: BallRef, b: BallRef) => (a === undefined || b === undefined ? a === b : typeof a === 'string' || typeof b === 'string' ? a === b : samePoint(a, b));
  let prevBall: BallRef;
  const steps: ConceptStep[] = notes.map((note, k): ConceptStep => {
    const keep = keepOf(note);
    const srcStep = keep.src !== undefined ? base.steps[keep.src] : undefined;
    const srcResolved = keep.src !== undefined && keep.src < base.steps.length ? resolveStep(base, keep.src) : undefined;
    const view = views[k];
    const prevPos = (id: string): Point => (k === 0 ? startPos.get(id)! : pos(k - 1, id));

    // Moves: a player whose place changed, or one the source step named at this very place.
    const positions: Record<string, Point> = {};
    for (const id of ids) {
      const now = pos(k, id);
      const said = srcStep?.positions?.[id];
      if ((said && samePoint(said, now)) || !samePoint(now, prevPos(id))) positions[id] = now;
    }

    // The ball: its holder (the source's while still at their feet; else whoever it is at), or its point.
    let ball: BallRef;
    const spot = ballAt(k);
    if (spot) {
      const orig = srcResolved?.ball;
      const origHolder = orig?.holder && exists(orig.holder) ? view.players.find((p) => p.id === orig.holder) : undefined;
      if (origHolder && samePoint(ballFeetSpot(view, origHolder), spot, 0.15)) ball = orig!.holder;
      else if (orig && !orig.holder && samePoint(orig.at, spot)) ball = [orig.at[0], orig.at[1]];
      else ball = ballHolderAt(view, spot)?.id ?? [spot[0], spot[1]];
    }
    const saidBall = srcStep && 'ball' in srcStep ? srcStep.ball : undefined;
    const writeBall = ball !== undefined && (!sameBall(ball, prevBall) || (saidBall !== undefined && sameBall(saidBall, ball)));
    if (ball !== undefined) prevBall = ball;

    // Arrows: the drawn ones in the kept order, the kept ones between them (those whose player is gone left out).
    const origDrawn = (srcStep?.arrows ?? []).filter(drawable);
    const origAt = (end: string | Point): Point => (typeof end === 'string' ? (srcResolved?.positions[end] ?? [34, 50]) : [end[0], end[1]]);
    const endOf = (pt: Point, which: 'from' | 'to'): string | Point => {
      const p = nearestPlayer(view, pt, which === 'from' ? 1.8 : 1);
      return p ? p.id : [pt[0], pt[1]];
    };
    const convArrow = (a: DrillDiagramArrow, i: number): ConceptArrow => {
      const o = origDrawn[i];
      if (o && refsOk(o.from) && refsOk(o.to) && json(toDrillArrow(o, origAt)) === json(a)) return o;
      return {
        kind: a.kind,
        from: endOf(a.from, 'from'),
        to: endOf(a.to, 'to'),
        ...conceptBend(a.kind, a.bend),
        ...(a.n ? { label: String(a.n) } : {}),
      };
    };
    const arrows = merge([view.arrows], keep.arrowOrder, keep.arrows, [convArrow], (a) => refsOk(a.from) && refsOk(a.to));

    // Zones: the shared drill zones where the step had them, its own areas, the kept ones between.
    const convZone = (z: DrillDiagramZone, i: number): ConceptZone | null => {
      const o = shared[i];
      if (o && keep.src !== undefined && json(toDrillZone(o)) === json(z)) return o;
      return fromDrillZone(z);
    };
    const origOwn = (srcStep?.zones ?? []).filter((z) => !sharedKeys.includes(json(z)) && stepDrawableZone(z));
    const convOwn = (z: DrillDiagramZone, i: number): ConceptZone | null => {
      const o = origOwn[i];
      if (o && json(toDrillZone(o)) === json(z)) return o;
      return fromDrillZone(z);
    };
    const zones = merge([doc.zones, note.zones ?? []], keep.zoneOrder, keep.zones, [convZone, convOwn], (z) =>
      z.kind === 'poly' || z.kind === 'link' ? z.ids.every(exists) : true,
    );

    const highlights = note.highlights?.filter(exists);
    const hadNoRings = Array.isArray(srcStep?.highlights) && srcStep.highlights.length === 0;
    const { cut: extraCut, ...extra } = (keep.extra ?? {}) as Record<string, unknown>;
    const had = (key: keyof ConceptStep) => !!srcStep && key in srcStep;
    return {
      ...extra,
      title: note.title,
      text: note.text,
      ...(Object.keys(positions).length > 0 || (had('positions') && Object.keys(srcStep!.positions ?? {}).length === 0) ? { positions } : {}),
      ...(writeBall ? { ball } : {}),
      ...(arrows.length > 0 || (had('arrows') && (srcStep!.arrows ?? []).length === 0) ? { arrows } : {}),
      ...(zones.length > 0 || (had('zones') && (srcStep!.zones ?? []).length === 0) ? { zones } : {}),
      ...(highlights && (highlights.length > 0 || hadNoRings) ? { highlights } : {}),
      ...(keep.durationMs !== undefined ? { durationMs: keep.durationMs } : {}),
      ...(note.cut ? { cut: true } : extraCut === false ? { cut: false } : {}),
    };
  });

  const { question: _q, ...rest } = base;
  return {
    ...rest,
    title: fields.title,
    phase: fields.phase,
    ...(fields.question !== undefined ? { question: fields.question } : {}),
    players,
    steps,
  };
}

/**
 * The drawn items in the step's kept order, the kept ones between them; drawn ones beyond the order at
 * the end. `drawn[0]` is taken by 'e' tokens, `drawn[1]` (a step's own areas) by 's' tokens.
 */
function merge<D, C>(
  drawn: readonly (readonly D[])[],
  order: readonly OrderToken[],
  kept: readonly C[],
  conv: readonly ((d: D, i: number) => C | null)[],
  keepOk: (c: C) => boolean,
): C[] {
  const out: C[] = [];
  const next = drawn.map(() => 0);
  const take = (list: number) => {
    const i = next[list]++;
    if (i < drawn[list].length) {
      const c = conv[list](drawn[list][i], i);
      if (c !== null) out.push(c);
    }
  };
  for (const tok of order) {
    if (tok === 'e') take(0);
    else if (tok === 's') {
      if (drawn.length > 1) take(1);
    } else if (kept[tok] !== undefined && keepOk(kept[tok])) out.push(kept[tok]);
  }
  drawn.forEach((list, l) => {
    while (next[l] < list.length) take(l);
  });
  return out;
}

/** The player whose middle is within `reach` discs of the point (the nearest), in even units. */
function nearestPlayer(d: DrillDiagram, pt: Point, reach: number): DrillDiagramPlayer | null {
  const k = evenK(d);
  const r = 68 * DISC_SHARE[d.area] * itemScaleOf(d);
  let best: DrillDiagramPlayer | null = null;
  let bestDist = Infinity;
  for (const p of d.players) {
    const dist = Math.hypot(pt[0] - p.x, (pt[1] - p.y) * k);
    if (dist <= r * ownScale(p) * reach && dist < bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * What the editor's board draws for step `frame` over the drawing: the step's highlight rings, the
 * areas in the Pelikirja's gold, and what is kept (a band, a poly or a link, an arrow with a word),
 * read-only, at the players' places in that frame.
 */
export function stepTeaching(doc: DrillDiagram, frame: number): BoardTeaching {
  const note = doc.stepNotes?.[frame];
  const keep = keepOf(note);
  const view = diagramAtFrame(doc, frame);
  const where = new Map(view.players.map((p) => [p.id, [p.x, p.y] as Point]));
  const at = (end: string | Point): Point | null => (typeof end === 'string' ? (where.get(end) ?? null) : end);
  const arrows: TeachArrow[] = [];
  for (const a of keep.arrows) {
    const from = at(a.from);
    const to = at(a.to);
    if (!from || !to) continue;
    const bend = a.bend ?? (a.kind === 'long' ? 0.18 : 0);
    arrows.push({
      kind: a.kind,
      from,
      to,
      ...(bend ? { bend } : {}),
      ...(typeof a.from === 'string' ? { fromPlayer: a.from } : {}),
      ...(typeof a.to === 'string' ? { toPlayer: a.to } : {}),
      ...(a.label ? { label: a.label } : {}),
    });
  }
  const zones: TeachZone[] = [];
  for (const z of keep.zones) {
    if (z.kind === 'poly') {
      const points = z.ids.map((id) => where.get(id)).filter((p): p is Point => !!p);
      if (points.length >= 3) zones.push({ kind: 'poly', points, ...(z.label ? { label: z.label } : {}) });
    } else if (z.kind === 'link') {
      const a = where.get(z.ids[0]);
      const b = where.get(z.ids[1]);
      if (a && b) zones.push({ kind: 'link', points: [a, b], ...(z.label ? { label: z.label } : {}) });
    } else zones.push(z);
  }
  return { arrows, zones, highlights: (note?.highlights ?? []).filter((id) => where.has(id)), conceptZones: true };
}

/** Does this step carry marks the editor cannot edit yet (shown read-only)? */
export const hasKeptMarks = (note: DiagramStepNote | undefined): boolean => {
  const k = keepOf(note);
  return k.arrows.length > 0 || k.zones.length > 0;
};

// --- A new concept ("Uusi pelikonsepti") -------------------------------------------------------------

/**
 * Where a new concept's players start (x across 0..68, y along 0..100, our goal at the bottom): ours
 * in our half, the goalkeeper first; the opponents the mirror image in theirs. The coach moves them.
 */
const LINEUPS: Record<'5v5' | '8v8' | '11v11' | 'futsal', Point[]> = {
  '5v5': [[34, 93], [20, 76], [48, 76], [34, 64], [34, 54]],
  futsal: [[34, 93], [34, 76], [16, 66], [52, 66], [34, 56]],
  '8v8': [[34, 93], [24, 80], [44, 80], [14, 66], [34, 70], [54, 66], [26, 56], [42, 56]],
  '11v11': [[34, 94], [10, 80], [26, 82], [42, 82], [58, 80], [34, 70], [20, 64], [48, 64], [10, 54], [34, 54], [58, 54]],
};

/** Our players and theirs for a new concept of this format (ids o1.. and v1..; the goalkeepers first). */
export function newConceptPlayers(format: ConceptFormat, sport?: ConceptSport): ConceptPlayer[] {
  const spots = LINEUPS[sport === 'futsal' ? 'futsal' : format];
  const ours = spots.map(([x, y], i): ConceptPlayer => ({ id: `o${i + 1}`, side: 'us', ...(i === 0 ? { role: 'gk' } : {}), start: [x, y] }));
  const theirs = spots.map(([x, y], i): ConceptPlayer => ({ id: `v${i + 1}`, side: 'opp', ...(i === 0 ? { role: 'gk' } : {}), start: [68 - x, 100 - y] }));
  return [...ours, ...theirs];
}

/**
 * The concept a new one starts from: the format's players on the pitch, one step without a title
 * (the coach writes it), the ball at our goalkeeper's feet. Saved only from the editor's Valmis.
 */
export function newConceptDraft(input: { id: string; title: string; phase: string; format: ConceptFormat; sport?: ConceptSport }): Concept {
  return {
    id: input.id,
    title: input.title,
    phase: input.phase,
    format: input.format,
    ...(input.sport ? { sport: input.sport } : {}),
    players: newConceptPlayers(input.format, input.sport),
    steps: [{ title: '', text: '', ball: 'o1' }],
    version: 1,
  };
}

// --- The check at Valmis -------------------------------------------------------------------------

/** What blocks a save (the editor names it in words and shows the step). */
export type ConceptSaveProblem =
  | { code: 'name' }
  | { code: 'noPlayers' }
  | { code: 'stepTitle'; step: number }
  | { code: 'stepTitleLong'; step: number; count: number }
  | { code: 'stepTextLong'; step: number }
  | { code: 'picture'; step?: number }
  | { code: 'tooBig' };

/** What only looks wrong on the board (the coach may save anyway): discs on top of each other, or running through each other. */
export type ConceptSaveWarning = { code: 'overlap' | 'runThrough'; step: number };

const stepOf = (path: string): number | undefined => {
  const m = /^steps\[(\d+)\]/.exec(path);
  return m ? Number(m[1]) : undefined;
};

/**
 * The checks before an own concept is saved: validateConcept (it must pass), the name and step title
 * limits, the stored size; and of the lints (lintConcept, lintConceptMotion) only what breaks the
 * picture - two discs on top of each other, or two players running through each other (Issue #1270,
 * risk 3: nothing else is shown to a coach). Problems first by step.
 */
export function conceptSaveCheck(
  concept: Concept,
  limits: { titleMax: number; stepTitleMax: number; textMax: number; bodyMaxBytes: number; bodyBytes: (c: Concept) => number },
  lints: { lint: (c: Concept) => string[]; motion: (c: Concept) => string[] },
): { problems: ConceptSaveProblem[]; warnings: ConceptSaveWarning[] } {
  const problems: ConceptSaveProblem[] = [];
  const title = concept.title.trim();
  if (!title || Array.from(title).length > limits.titleMax) problems.push({ code: 'name' });
  if (!concept.players.some((p) => p.side === 'us')) problems.push({ code: 'noPlayers' });
  concept.steps.forEach((s, i) => {
    const n = Array.from(s.title.trim()).length;
    if (n === 0) problems.push({ code: 'stepTitle', step: i });
    else if (n > limits.stepTitleMax) problems.push({ code: 'stepTitleLong', step: i, count: n });
    if (Array.from(s.text).length > limits.textMax) problems.push({ code: 'stepTextLong', step: i });
  });
  if (problems.length > 0) return { problems, warnings: [] };
  const v = validateConcept(concept);
  if (!v.ok) {
    const step = v.errors.map(stepOf).find((x) => x !== undefined);
    return { problems: [{ code: 'picture', ...(step !== undefined ? { step } : {}) }], warnings: [] };
  }
  if (limits.bodyBytes(concept) > limits.bodyMaxBytes) return { problems: [{ code: 'tooBig' }], warnings: [] };
  const warnings: ConceptSaveWarning[] = [];
  for (const w of lints.lint(concept)) {
    const step = stepOf(w);
    if (step !== undefined && w.includes('overlap')) warnings.push({ code: 'overlap', step });
  }
  for (const w of lints.motion(concept)) {
    const step = stepOf(w);
    if (step !== undefined && w.includes('run through each other')) warnings.push({ code: 'runThrough', step });
  }
  warnings.sort((a, b) => a.step - b.step);
  return { problems: [], warnings };
}
