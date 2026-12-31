/**
 * Training planner data model: normalizers (tolerant reads), save validation
 * and the duration / ordering helpers.
 */
import { TestFixtures } from '../../../tests/fixtures';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import {
  mergeRunsAfterRefusedWrite,
  normalizeRuns,
  compareTrainingSessions,
  isInTrainingRange,
  normalizeDrill,
  normalizeDrillDiagram,
  normalizeTrainingSession,
  normalizeTrainingSettings,
  pointListsOf,
  sessionDurationMinutes,
  groupsBlockMinutes,
  sessionWithoutCoach,
  sessionWithoutPlayer,
  validateDrillForSave,
  validateTrainingSessionForSave,
  type GroupsBlock,
  TRAINING_LIMITS,
  areaPartAcross,
  areaPartField,
  areaPartOf,
  areaPartView,
  eighthFromUpright,
  withCourt,
  type DrillDiagram,
} from '../types';
import { COLOR_HEX, colorHex } from '../diagramShapes';

const { drill, session, legacySessionRaw } = TestFixtures.training;

describe('normalizeDrill', () => {
  it('keeps a valid drill unchanged', () => {
    expect(normalizeDrill(drill())).toEqual(drill());
  });

  it('refuses a record without id or name', () => {
    expect(normalizeDrill({ ...drill(), name: '   ' })).toBeNull();
    expect(normalizeDrill({ ...drill(), id: '' })).toBeNull();
    expect(normalizeDrill(null)).toBeNull();
    expect(normalizeDrill([drill()])).toBeNull();
  });

  /** @edge-case */
  it('defaults unknown or missing fields instead of failing', () => {
    const result = normalizeDrill({
      id: 'd',
      name: ' Passing ',
      category: 'juggling',
      durationMinutes: -5,
      coachingPoints: ['ok', 3, '', null],
      equipment: [{ type: 'balls' }, { quantity: 3 }, 'x'],
      diagram: { v: 3 },
      gameType: 'beach',
      isFavorite: 'yes',
      source: 'starter',
    });
    expect(result).toEqual({
      id: 'd',
      name: 'Passing',
      category: 'other',
      durationMinutes: 0,
      description: '',
      coachingPoints: ['ok'],
      equipment: [{ type: 'balls', quantity: 1 }],
      diagram: null,
      gameType: 'soccer',
      isFavorite: false,
      source: 'starter',
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
    });
  });

  it('accepts a club source and drops a malformed one', () => {
    expect(normalizeDrill({ ...drill(), source: 'club:pepo-bank' })?.source).toBe('club:pepo-bank');
    expect(normalizeDrill({ ...drill(), source: 'club:' })?.source).toBe('own');
  });
});

describe('normalizeDrillDiagram', () => {
  /** @edge-case */
  it('clamps coordinates to the pitch and drops invalid items', () => {
    const result = normalizeDrillDiagram({
      v: 1,
      area: 'stadium',
      players: [
        { id: 'p', x: -4, y: 140, side: 'A' },
        { id: 'q', x: 1, y: 1, side: 'C' },
      ],
      objects: [{ type: 'trampoline', x: 1, y: 1 }, { type: 'ball', x: 70, y: 50 }],
      arrows: [{ kind: 'shot', from: [0, 0], to: [1, 1] }, { kind: 'run', from: [0, 0], to: [1] }, { kind: 'drib', from: [1, 2], to: [3, 4] }],
      zones: [{ kind: 'ellipse', cx: 1 }, { kind: 'rect', x: 1, y: 1, w: 0, h: 5 }],
    });
    expect(result).toEqual({
      v: 2,
      area: 'full',
      players: [{ id: 'p', x: 0, y: 100, side: 'A' }],
      objects: [{ type: 'ball', x: 68, y: 50 }],
      arrows: [{ kind: 'drib', from: [1, 2], to: [3, 4] }],
      zones: [],
      texts: [],
    });
  });

  /**
   * Version 1 -> 2 is lossless: every version 1 field means the same, nothing
   * is added but the empty text list, so a version 1 picture draws as before.
   * @critical
   */
  it('reads a version 1 diagram as version 2 without loss', () => {
    const v1 = {
      v: 1,
      area: 'half',
      players: [
        { id: 'a1', x: 10, y: 10, side: 'A' },
        { id: 'b1', x: 20, y: 20, side: 'B', label: '7' },
        { id: 'n1', x: 30, y: 30, side: 'N' },
      ],
      objects: [
        { type: 'cone', x: 5, y: 5, color: '#ff0000' },
        { type: 'goal_small', x: 34, y: 2 },
        { type: 'ball', x: 12, y: 12 },
      ],
      arrows: [
        { kind: 'pass', from: [10, 10], to: [30, 10] },
        { kind: 'run', from: [20, 20], to: [20, 40] },
        { kind: 'drib', from: [30, 30], to: [40, 50] },
      ],
      zones: [{ kind: 'rect', x: 0, y: 0, w: 40, h: 40 }],
    };
    const v2 = normalizeDrillDiagram(JSON.parse(JSON.stringify(v1)));
    expect(v2).toEqual({ ...v1, v: 2, texts: [] });
    // Read again (a saved version 2 diagram) it stays the same.
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(v2)))).toEqual(v2);
  });

  it('keeps every version 2 field', () => {
    const v2 = {
      v: 2,
      area: 'grid',
      players: [
        { id: 'p1', x: 10, y: 10, side: 'A', label: '10', gk: true },
        { id: 'p2', x: 20, y: 20, side: 'B', label: 'B' },
      ],
      objects: [
        { type: 'goal', x: 34, y: 5, rot: 90 },
        { type: 'marker', x: 5, y: 5, color: 'red' },
        { type: 'ladder', x: 20, y: 50, rot: 45 },
        { type: 'coach', x: 40, y: 40, label: 'Coach Anna' },
        { type: 'mannequin', x: 30, y: 30, color: 'blue', rot: 180 },
      ],
      arrows: [
        { kind: 'pass', from: [10, 10], to: [30, 10], bend: 0.3, n: 1 },
        { kind: 'drib', from: [30, 30], to: [40, 50], bend: -0.25, n: 2 },
      ],
      zones: [
        { kind: 'rect', x: 0, y: 0, w: 40, h: 40, rot: 15, shade: 'dark', color: 'blue' },
        { kind: 'circle', x: 10, y: 10, w: 20, h: 30, shade: 'light' },
        { kind: 'line', x: 0, y: 50, x2: 68, y2: 50, color: 'white' },
      ],
      texts: [{ x: 34, y: 90, text: '20 m', rot: 270 }],
      teams: { A: 'red', B: 'green' },
    };
    expect(normalizeDrillDiagram(v2)).toEqual(v2);
  });

  /** @edge-case */
  it('cleans malformed version 2 fields', () => {
    const result = normalizeDrillDiagram({
      v: 2,
      area: 'half',
      players: [{ id: 'p1', x: 1, y: 1, side: 'A', label: '1234', gk: 'yes' }],
      objects: [
        { type: 'hurdle', x: 1, y: 1, rot: 360 },
        { type: 'hurdle', x: 1, y: 1, rot: -90 },
        { type: 'marker', x: 1, y: 1, label: 'not a coach' },
        { type: 'coach', x: 1, y: 1, label: '  ' },
      ],
      arrows: [
        { kind: 'pass', from: [0, 0], to: [5, 5], bend: 5, n: 0 },
        { kind: 'pass', from: [0, 0], to: [5, 5], bend: 0, n: 99.4 },
      ],
      zones: [
        { kind: 'circle', x: 1, y: 1, w: 5, h: 5, shade: 'medium', color: 'pink' },
        { kind: 'line', x: 1, y: 1, x2: 1, y2: 1 },
      ],
      texts: [{ x: 1, y: 1, text: '' }, { x: 2, y: 2, text: 'x'.repeat(60) }, { x: 3, y: 3 }],
      teams: { A: 'teal', B: 'red' },
    });
    expect(result).toEqual({
      v: 2,
      area: 'half',
      players: [{ id: 'p1', x: 1, y: 1, side: 'A', label: '123' }],
      objects: [
        { type: 'hurdle', x: 1, y: 1 },
        { type: 'hurdle', x: 1, y: 1, rot: 270 },
        { type: 'marker', x: 1, y: 1 },
        { type: 'coach', x: 1, y: 1 },
      ],
      arrows: [
        { kind: 'pass', from: [0, 0], to: [5, 5], bend: 1 },
        { kind: 'pass', from: [0, 0], to: [5, 5], n: 20 },
      ],
      zones: [{ kind: 'circle', x: 1, y: 1, w: 5, h: 5 }],
      texts: [{ x: 2, y: 2, text: 'x'.repeat(40) }],
      teams: { B: 'red' },
    });
  });

  it('returns null for an unknown version', () => {
    expect(normalizeDrillDiagram({ v: 99, players: [] })).toBeNull();
    expect(normalizeDrillDiagram({ v: 3, players: [] })).toBeNull();
  });

  describe('phases (#33)', () => {
    const phased = () => ({
      v: 2 as const,
      area: 'grid' as const,
      players: [{ id: 'p1', x: 10, y: 10, side: 'A' as const }],
      objects: [{ id: 'o1', type: 'ball' as const, x: 12, y: 12 }, { id: 'o2', type: 'goal_small' as const, x: 34, y: 90, rot: 90 }],
      arrows: [{ kind: 'pass' as const, from: [12, 12] as [number, number], to: [40, 40] as [number, number] }],
      zones: [],
      texts: [],
      phases: [
        { at: { p1: { x: 20, y: 30 }, o1: { x: 40, y: 40 }, o2: { x: 34, y: 90, rot: 180 } }, arrows: [{ kind: 'run' as const, from: [20, 30] as [number, number], to: [30, 50] as [number, number] }] },
        { at: { p1: { x: 30, y: 50 } }, arrows: [] },
      ],
    });

    /** @critical local / cloud / backup / sync all read through this normalizer. */
    it('keeps a valid phased diagram unchanged, also through JSON (storage, cloud JSONB, backup)', () => {
      expect(normalizeDrillDiagram(phased())).toEqual(phased());
      expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(phased())))).toEqual(phased());
    });

    it('a diagram without phases reads exactly as before (no phases key, no ids added)', () => {
      const { phases: _p, ...still } = phased();
      const plain = { ...still, objects: still.objects.map(({ id: _id, ...o }) => o) };
      const read = normalizeDrillDiagram(plain);
      expect(read).toEqual(plain);
      expect(read).not.toHaveProperty('phases');
      expect(normalizeDrillDiagram({ ...plain, phases: [] })).not.toHaveProperty('phases');
    });

    /** @edge-case */
    it('caps the frames at six (phase 1), drops unknown ids, malformed frames and a player\'s turn; clamps to the board', () => {
      const raw = {
        ...phased(),
        phases: [
          { at: { p1: { x: -5, y: 140, rot: 45 }, ghost: { x: 1, y: 1 }, o1: { x: 'a', y: 2 }, o2: { x: 1, y: 1, rot: 370 } }, arrows: [{ kind: 'shot', from: [0, 0], to: [1, 1] }] },
          'not a frame',
          { at: 'nope' },
          ...Array.from({ length: 5 }, () => ({ at: {}, arrows: [] })),
        ],
      };
      const read = normalizeDrillDiagram(raw)!;
      expect(read.phases).toHaveLength(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX - 1);
      expect(read.phases![0]).toEqual({ at: { p1: { x: 0, y: 100 }, o2: { x: 1, y: 1, rot: 10 } }, arrows: [] });
      expect(read.phases![1]).toEqual({ at: {}, arrows: [] });
    });

    it('a thing\'s id is unique and never a player\'s; a frame entry for a lost id is dropped', () => {
      const raw = {
        ...phased(),
        objects: [{ id: 'p1', type: 'cone', x: 1, y: 1 }, { id: 'o1', type: 'ball', x: 2, y: 2 }, { id: 'o1', type: 'ball', x: 3, y: 3 }],
        phases: [{ at: { o1: { x: 5, y: 5 } }, arrows: [] }],
      };
      const read = normalizeDrillDiagram(raw)!;
      expect(read.objects.map((o) => o.id)).toEqual([undefined, 'o1', undefined]);
      expect(read.phases![0].at).toEqual({ o1: { x: 5, y: 5 } });
    });
  });
});

/**
 * Owner r17 (2026-12-14): the eighth area and the goal's size. Both are optional reads: an old
 * diagram (no size) comes back unchanged, and an unknown size is dropped (the full-size drawing).
 * @critical
 */
describe('normalizeDrillDiagram: the eighth and the goal size (r17)', () => {
  const base = { v: 2, players: [], arrows: [], zones: [], texts: [] };
  it('keeps the eighth area and a goal\'s size; only a goal carries one', () => {
    const d = normalizeDrillDiagram({
      ...base,
      area: 'eighth',
      areaPart: 2,
      objects: [
        { type: 'goal', x: 34, y: 0, goalSize: '8v8' },
        { type: 'goal', x: 34, y: 100, rot: 180, goalSize: 'small' },
        { type: 'goal', x: 0, y: 50, rot: 270, goalSize: 'full' },
        { type: 'goal_small', x: 10, y: 10, goalSize: 'small' },
      ],
    });
    expect(d!.area).toBe('eighth');
    expect(d!.objects).toEqual([
      { type: 'goal', x: 34, y: 0, goalSize: '8v8' },
      { type: 'goal', x: 34, y: 100, rot: 180, goalSize: 'small' },
      { type: 'goal', x: 0, y: 50, rot: 270, goalSize: 'full' },
      { type: 'goal_small', x: 10, y: 10 },
    ]);
  });

  it('an old goal (no size) reads back as it was; an unknown size is dropped', () => {
    const d = normalizeDrillDiagram({ ...base, area: 'half', objects: [{ type: 'goal', x: 34, y: 0 }, { type: 'goal', x: 20, y: 0, goalSize: 'huge' }] });
    expect(d!.objects).toEqual([{ type: 'goal', x: 34, y: 0 }, { type: 'goal', x: 20, y: 0 }]);
  });
});

/**
 * Owner r19 (2026-12-14): any of the 4 quarters or 8 eighths. `areaPart` numbers them row by row on a
 * full pitch with a goal at the top; absent = the piece before r19; an eighth stored without it is an
 * r17 / r18 upright eighth, turned onto the r19 landscape board with everything on the same spot.
 */
describe('the piece of the pitch (areaPart, r19)', () => {
  const base = { v: 2, players: [], objects: [], arrows: [], zones: [], texts: [] };

  it('reads a valid piece; drops it off a quarter or an eighth, or out of range; a quarter keeps 0 implicit', () => {
    expect(normalizeDrillDiagram({ ...base, area: 'quarter', areaPart: 3 })!.areaPart).toBe(3);
    expect(normalizeDrillDiagram({ ...base, area: 'quarter', areaPart: 0 })).not.toHaveProperty('areaPart');
    expect(normalizeDrillDiagram({ ...base, area: 'quarter' })).not.toHaveProperty('areaPart');
    expect(normalizeDrillDiagram({ ...base, area: 'quarter', areaPart: 4 })).not.toHaveProperty('areaPart');
    expect(normalizeDrillDiagram({ ...base, area: 'quarter', areaPart: 1.5 })).not.toHaveProperty('areaPart');
    expect(normalizeDrillDiagram({ ...base, area: 'half', areaPart: 2 })).not.toHaveProperty('areaPart');
    expect(normalizeDrillDiagram({ ...base, area: 'eighth', areaPart: 7 })!.areaPart).toBe(7);
    // An eighth always says its piece: a broken one is the default (not an old upright eighth).
    expect(normalizeDrillDiagram({ ...base, area: 'eighth', areaPart: 'x', players: [{ id: 'p1', x: 10, y: 20, side: 'A' }] })).toMatchObject({
      areaPart: 2,
      players: [{ id: 'p1', x: 10, y: 20 }],
    });
    // The futsal court has no pieces.
    expect(normalizeDrillDiagram({ ...base, area: 'eighth', areaPart: 5, court: 'futsal' })).not.toHaveProperty('areaPart');
    expect(areaPartField('eighth')).toEqual({ areaPart: 2 });
    expect(areaPartField('quarter', 0)).toEqual({});
    expect(areaPartField('grid', 1)).toEqual({});
    expect(areaPartOf('quarter')).toBe(0);
    expect(areaPartOf('eighth')).toBe(2);
    expect(areaPartOf({ area: 'eighth', areaPart: 6 })).toBe(6);
    expect(areaPartOf({ area: 'eighth', areaPart: 6, court: 'futsal' })).toBeNull();
    expect(areaPartOf('full')).toBeNull();
  });

  /**
   * The accepted risk, written down (reviewed 2026-12-14): the only marker is the piece itself, so an
   * r19 eighth that an r17 / r18 preview build re-saved (dropping areaPart) reads as an old upright one
   * and is turned once more. Only those preview builds know the eighth; the plan records why.
   * @edge-case
   */
  it('an r19 eighth stripped of its piece by an older build reads as upright (accepted, documented)', () => {
    const r19 = normalizeDrillDiagram({ ...base, area: 'eighth', areaPart: 2, players: [{ id: 'p1', x: 10, y: 20, side: 'A' }] })!;
    const { areaPart: _dropped, ...oldSave } = r19;
    const reread = normalizeDrillDiagram(oldSave)!;
    expect(reread.areaPart).toBe(2);
    // Not a wanted behaviour: turned a second time (10, 20 -> 13.6, 85.3), as an old upright eighth would be.
    expect(reread.players[0]).toMatchObject({ x: 13.6, y: 85.3 });
  });

  it('a stored piece round-trips unchanged (a saved r19 eighth is never turned again)', () => {
    const d = normalizeDrillDiagram({ ...base, area: 'eighth', areaPart: 2, players: [{ id: 'p1', x: 10, y: 20, side: 'A' }] })!;
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('how each piece is drawn: mirrored past the long centre line, turned round in the far half; the eighth\'s end', () => {
    expect([0, 1, 2, 3].map((p) => areaPartView('quarter', p))).toEqual([
      { mirror: false, goalEnd: false },
      { mirror: true, goalEnd: false },
      { mirror: true, goalEnd: false },
      { mirror: false, goalEnd: false },
    ]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => areaPartView('eighth', p))).toEqual([
      { mirror: false, goalEnd: true },
      { mirror: true, goalEnd: true },
      { mirror: false, goalEnd: false },
      { mirror: true, goalEnd: false },
      { mirror: true, goalEnd: false },
      { mirror: false, goalEnd: false },
      { mirror: true, goalEnd: true },
      { mirror: false, goalEnd: true },
    ]);
  });

  it('between the quarter and the eighth the piece stays in the same corner of the pitch', () => {
    expect([0, 1, 2, 3].map((q) => areaPartAcross('quarter', q, 'eighth'))).toEqual([2, 3, 4, 5]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((e) => areaPartAcross('eighth', e, 'quarter'))).toEqual([0, 1, 0, 1, 2, 3, 2, 3]);
    expect(areaPartAcross('quarter', 1, 'grid')).toBeUndefined();
  });

  /** @critical an eighth saved before r19 keeps every item on the same spot of the pitch */
  it('an eighth without a piece (r17 / r18, upright) turns onto the landscape board: the same spots, facings turned', () => {
    const old = {
      ...base,
      area: 'eighth',
      // The r17 eighth: x 0 = the halfway line (26.25 m across), y 0 = the touchline (34 m along).
      players: [{ id: 'p1', x: 0, y: 0, side: 'A' }, { id: 'p2', x: 68, y: 100, side: 'B' }],
      objects: [
        { id: 'o1', type: 'goal_small', x: 34, y: 50 },
        { id: 'o2', type: 'gate', x: 20, y: 30, rot: 90, w: 10 },
        { id: 'o3', type: 'ball', x: 34, y: 50 },
      ],
      arrows: [
        { kind: 'pass', from: [0, 50], to: [68, 50], bend: 0.4 },
        { kind: 'drib', from: [0, 50], to: [68, 50], via: [[34, 25]] },
      ],
      zones: [
        { kind: 'rect', x: 0, y: 0, w: 34, h: 50, rot: 15 },
        { kind: 'line', x: 0, y: 0, x2: 68, y2: 0 },
      ],
      texts: [{ x: 68, y: 0, text: 'A', rot: 30 }],
      drawings: [{ points: [[0, 100], [68, 0]], color: 'white' }],
      phases: [{ at: { p1: { x: 34, y: 50 }, o1: { x: 0, y: 0, rot: 180 }, o2: { x: 0, y: 0 } }, arrows: [{ kind: 'run', from: [0, 0], to: [68, 100] }] }],
    };
    const d = normalizeDrillDiagram(old)!;
    expect(d.areaPart).toBe(2);
    // The halfway line + touchline corner is now bottom-left; the far corner (the cut and the long centre line) top-right.
    expect(d.players.map((p) => [p.x, p.y])).toEqual([[0, 100], [68, 0]]);
    expect(d.objects[0]).toMatchObject({ x: 34, y: 50, rot: 270 });
    // A gate's facing turns, its length keeps its metres (x units are wider now).
    expect(d.objects[1]).not.toHaveProperty('rot');
    expect(d.objects[1].w).toBeCloseTo((10 * 26.25) / 34, 1);
    expect(d.objects[2]).not.toHaveProperty('rot');
    // A bend keeps its side (a turn keeps the curve's side relative to the arrow); a route's waypoints move.
    expect(d.arrows[0]).toMatchObject({ from: [34, 100], to: [34, 0], bend: 0.4 });
    expect(d.arrows[1]).toMatchObject({ from: [34, 100], to: [34, 0], via: [[17, 50]] });
    // A box swaps its sides about the same centre and keeps its tilt.
    expect(d.zones[0]).toMatchObject({ kind: 'rect', x: 0, y: 50, w: 34, h: 50, rot: 15 });
    expect(d.zones[1]).toMatchObject({ kind: 'line', x: 0, y: 100, x2: 0, y2: 0 });
    expect(d.texts[0]).toMatchObject({ x: 0, y: 0, rot: 30 });
    expect(d.drawings![0].points).toEqual([[68, 100], [0, 0]]);
    expect(d.phases![0].at).toEqual({ p1: { x: 34, y: 50 }, o1: { x: 0, y: 100, rot: 90 }, o2: { x: 0, y: 100, rot: 270 } });
    expect(d.phases![0].arrows[0]).toMatchObject({ from: [0, 100], to: [68, 0] });
    // Read again (saved with its piece), it is not turned a second time.
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('eighthFromUpright keeps a drawing\'s other fields', () => {
    const d: DrillDiagram = { v: 2, area: 'eighth', players: [], objects: [], arrows: [], zones: [], texts: [], lines: 'faint', sizes: 2, itemScale: 0.8 };
    expect(eighthFromUpright(d)).toEqual({ ...d, areaPart: 2 });
  });

  it('a quarter or an eighth moved onto the futsal court loses its piece', () => {
    const d: DrillDiagram = { v: 2, area: 'eighth', areaPart: 6, players: [], objects: [], arrows: [], zones: [], texts: [] };
    expect(withCourt(d, 'futsal')).not.toHaveProperty('areaPart');
    expect(withCourt(d, 'futsal').area).toBe('half');
  });
});

describe('normalizeDrillDiagram: ids and colours (T14, T15)', () => {
  it('gives a repeated player id a free one; the first keeps its id', () => {
    const d = normalizeDrillDiagram({
      v: 2,
      area: 'half',
      players: [
        { id: 'p1', x: 1, y: 1, side: 'A' },
        { id: 'p1', x: 2, y: 2, side: 'B' },
        { id: 'p1', x: 3, y: 3, side: 'N' },
      ],
      objects: [{ id: 'p1~2', type: 'cone', x: 4, y: 4 }],
    });
    expect(d?.players.map((p) => p.id)).toEqual(['p1', 'p1~2', 'p1~3']);
    expect(d?.players.map((p) => p.side)).toEqual(['A', 'B', 'N']);
    // An object's id is never a player's.
    expect(d?.objects[0].id).toBeUndefined();
  });

  it("keeps a palette name or a version 1 hex colour on a thing; drops other text", () => {
    const d = normalizeDrillDiagram({
      v: 2,
      area: 'half',
      objects: [
        { type: 'cone', x: 1, y: 1, color: 'red' },
        { type: 'cone', x: 1, y: 1, color: '#FF8800' },
        { type: 'cone', x: 1, y: 1, color: 'toString' },
        { type: 'cone', x: 1, y: 1, color: 'url(#x)' },
      ],
    });
    expect(d?.objects.map((o) => o.color)).toEqual(['red', '#FF8800', undefined, undefined]);
  });

  it('draws a palette name as its colour, never an inherited name as one', () => {
    expect(colorHex('red', '#000')).toBe(COLOR_HEX.red);
    expect(colorHex('#ff8800', '#000')).toBe('#ff8800');
    expect(colorHex(undefined, '#000')).toBe('#000');
    expect(typeof colorHex('toString', '#000')).toBe('string');
  });
});

describe('technical and tactical lists (O10)', () => {
  it('keeps filled lists, drops empty ones and blank items; an old pointsHeading is ignored', () => {
    const d = normalizeDrill({ ...drill(), technicalPoints: ['Inside of the foot', '  ', 3], tacticalPoints: [], pointsHeading: 'tactical' });
    expect(d?.technicalPoints).toEqual(['Inside of the foot']);
    expect(d).not.toHaveProperty('tacticalPoints');
    expect(d).not.toHaveProperty('pointsHeading');
    expect(normalizeDrill({ ...drill(), tacticalPoints: 'not a list' })).not.toHaveProperty('tacticalPoints');
  });

  it('pointListsOf: the filled lists in their fixed order, blank lines dropped', () => {
    expect(pointListsOf({ coachingPoints: ['A', ' '], technicalPoints: [], tacticalPoints: ['K'] })).toEqual([
      { kind: 'goals', points: ['A'] },
      { kind: 'tactical', points: ['K'] },
    ]);
    expect(pointListsOf(null)).toEqual([]);
  });

  it('a session copy keeps its heading and its multi-paragraph instructions', () => {
    const text = 'First paragraph.\nA line in it.\n\nSecond paragraph.';
    const s = normalizeTrainingSession({
      ...session(),
      blocks: [{ id: 'b', type: 'activity', phase: 'main', minutes: 10, drillId: null, coachingPoints: ['a'], technicalPoints: ['t'], tacticalPoints: ['k'], pointsHeading: 'technical', description: text }],
    });
    expect(s?.blocks[0]).toMatchObject({ technicalPoints: ['t'], tacticalPoints: ['k'], description: text });
    expect(s?.blocks[0]).not.toHaveProperty('pointsHeading');
  });
});

describe('normalizeTrainingSession', () => {
  it('keeps a valid session unchanged', () => {
    expect(normalizeTrainingSession(session())).toEqual(session());
  });

  /** r35 rule 24: a field a newer version adds survives this one (blocks and the session). */
  it('carries unknown fields through unchanged; never over a checked field', () => {
    const base = session();
    const raw = {
      ...base,
      futureSession: { a: 1 },
      blocks: base.blocks.map((b, i) => (i === 0 ? { ...b, futureField: 1, minutes: b.minutes } : b)),
    };
    const out = normalizeTrainingSession(raw)!;
    expect((out.blocks[0] as unknown as { futureField: number }).futureField).toBe(1);
    expect((out as unknown as { futureSession: unknown }).futureSession).toEqual({ a: 1 });
    // Round trip: normalising again keeps it.
    expect(normalizeTrainingSession(JSON.parse(JSON.stringify(out)))).toEqual(out);
    // A checked field is never replaced, and a huge value is not carried.
    const bad = normalizeTrainingSession({ ...base, status: 'nonsense', huge: 'x'.repeat(5000) })!;
    expect(bad.status).toBe('planned');
    expect(bad).not.toHaveProperty('huge');
  });

  it('refuses a session without a valid date; the team is optional (#2)', () => {
    expect(normalizeTrainingSession({ ...session(), date: '8.12.2026' })).toBeNull();
    expect(normalizeTrainingSession({ ...session(), date: '2026-13-45' })).toBeNull();
    // T6: a day the month does not have (Date.parse rolls it over; Postgres refuses it).
    expect(normalizeTrainingSession({ ...session(), date: '2026-02-30' })).toBeNull();
    expect(normalizeTrainingSession({ ...session(), date: '2026-04-31' })).toBeNull();
    expect(normalizeTrainingSession({ ...session(), date: '2028-02-29' })?.date).toBe('2028-02-29');
    const { teamId: _t, ...teamless } = session();
    expect(normalizeTrainingSession({ ...session(), teamId: '' })).toEqual(teamless);
    expect(normalizeTrainingSession(teamless)).toEqual(teamless);
  });

  it('keeps the expected count (0-200) and drops a bad one (#3)', () => {
    expect(normalizeTrainingSession({ ...session(), expectedCount: 30 })?.expectedCount).toBe(30);
    expect(normalizeTrainingSession({ ...session(), expectedCount: 999 })?.expectedCount).toBe(200);
    expect(normalizeTrainingSession({ ...session(), expectedCount: '30' })).not.toHaveProperty('expectedCount');
  });

  /**
   * Attendance is children's data: only the four statuses survive, and nothing
   * else is kept per child (no free-text note).
   * @critical
   */
  it('keeps only the four attendance statuses and no extra fields per child', () => {
    const result = normalizeTrainingSession({
      ...session(),
      attendance: [
        { playerId: 'p1', status: 'present', note: 'knee hurts' },
        { playerId: 'p2', status: 'injured' },
        { playerId: 'p1', status: 'absent' },
        { playerId: 'p3', status: 'excused' },
      ],
    });
    expect(result?.attendance).toEqual([
      { playerId: 'p1', status: 'present' },
      { playerId: 'p3', status: 'excused' },
    ]);
  });

  /** @edge-case */
  it('drops unknown blocks and recomputes a groups part from its pistes', () => {
    const result = normalizeTrainingSession({
      ...session(),
      startTime: '25:00',
      status: 'postponed',
      blocks: [
        { id: 'x', type: 'video', minutes: 5 },
        { id: 'gp', type: 'groups', model: 'rotate', phase: 'main', minutes: 99, rotationMinutes: 6,
          drills: [
            { id: 'a', drillId: null, minutes: 6, coachIds: ['c', 'c'] },
            { id: 'b', drillId: null, minutes: 6, coachIds: [] },
            { title: 'no id' },
          ],
          groups: [
            { id: 'g1', name: ' Leijonat ', playerIds: ['p1', 'p2', 'p1'], coachIds: ['c'], levelId: 'lvl_1' },
            { id: 'g2', playerIds: ['p2', 'p3', 7], coachIds: [] },
            { name: 'no id' },
          ],
          grouping: 'level',
        },
      ],
    });
    expect(result?.startTime).toBe('');
    expect(result?.status).toBe('planned');
    expect(result?.blocks).toEqual([
      {
        id: 'gp',
        type: 'groups',
        model: 'rotate',
        phase: 'main',
        minutes: 12,
        rotationMinutes: 6,
        drills: [
          { id: 'a', drillId: null, minutes: 6, coachIds: ['c'] },
          { id: 'b', drillId: null, minutes: 6, coachIds: [] },
        ],
        groups: [
          { id: 'g1', name: 'Leijonat', playerIds: ['p1', 'p2'], coachIds: ['c'], levelId: 'lvl_1' },
          { id: 'g2', playerIds: ['p3'], coachIds: [] },
        ],
        grouping: 'level',
      },
    ]);
  });

  it('a model A part lasts its harjoitteet one after another; B / C pistes x rotation', () => {
    const a = normalizeTrainingSession({
      ...session(),
      blocks: [{ id: 'a', type: 'groups', model: 'same', minutes: 1, rotationMinutes: 0,
        drills: [{ id: 'd1', drillId: null, minutes: 10, coachIds: [] }, { id: 'd2', drillId: null, minutes: 15, coachIds: [] }],
        groups: [{ id: 'g', playerIds: [], coachIds: [] }] }],
    })?.blocks[0] as GroupsBlock;
    expect(a.minutes).toBe(25);
    expect(groupsBlockMinutes(a)).toBe(25);
    expect(groupsBlockMinutes({ ...a, model: 'coachMoves', rotationMinutes: 7 })).toBe(14);
  });
});

/**
 * Iteration 1 (plan section 13 #7): sessions stored before it convert on read,
 * without loss - local, cloud, backup and sync all read through this.
 * @critical
 */
describe('conversion of sessions stored before iteration 1', () => {
  it('turns the warm-up block into an ordinary harjoite holding the sections as text', () => {
    const result = normalizeTrainingSession(legacySessionRaw());
    expect(result?.blocks[0]).toEqual({
      id: 'b_warm',
      type: 'activity',
      phase: 'warmup',
      minutes: 10,
      drillId: null,
      description: 'Jog\nTwo laps\n\nBall work\n• Pairs\n• Keepers',
    });
  });

  it('keeps the activity as it was', () => {
    expect(normalizeTrainingSession(legacySessionRaw())?.blocks[1]).toEqual(session().blocks[1]);
  });

  it('turns the stations block into a groups part, model B, keeping pistes, coaches, rotation and groups', () => {
    const part = normalizeTrainingSession(legacySessionRaw())?.blocks[2] as GroupsBlock;
    expect(part).toEqual({
      id: 'b_st',
      type: 'groups',
      model: 'rotate',
      phase: 'main',
      minutes: 24,
      rotationMinutes: 8,
      drills: [
        { id: 's1', drillId: null, title: 'Finishing', minutes: 8, coachIds: ['personnel_1'] },
        { id: 's2', drillId: 'drill_1', title: 'Rondo 4v1', minutes: 8, coachIds: [] },
        { id: 's3', drillId: null, title: '1v1', minutes: 8, coachIds: ['personnel_2'] },
      ],
      groups: [
        { id: 'b_st-g1', playerIds: ['p1', 'p2'], coachIds: [] },
        { id: 'b_st-g2', playerIds: ['p3'], coachIds: [] },
        { id: 'b_st-g3', playerIds: ['p4', 'p5'], coachIds: [] },
      ],
    });
  });

  it('keeps the attendance and the team, and gives the same result every read (stable ids)', () => {
    const once = normalizeTrainingSession(legacySessionRaw());
    expect(once?.attendance).toEqual([
      { playerId: 'p1', status: 'present' },
      { playerId: 'p2', status: 'absent' },
    ]);
    expect(once?.teamId).toBe('team_1');
    expect(normalizeTrainingSession(legacySessionRaw())).toEqual(once);
    // Written back in the new shape, it reads the same again.
    expect(normalizeTrainingSession(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it('a stations block without stored groups gets empty groups (split evenly on the day)', () => {
    const raw = legacySessionRaw();
    const blocks = raw.blocks as Record<string, unknown>[];
    const { groups: _g, ...noGroups } = blocks[2];
    const part = normalizeTrainingSession({ ...raw, blocks: [noGroups] })?.blocks[0] as GroupsBlock;
    expect(part.groups.map((g) => g.playerIds)).toEqual([[], [], []]);
  });

  it('an old station coach as a single value reads as a list', () => {
    const raw = legacySessionRaw();
    const blocks = raw.blocks as Record<string, unknown>[];
    const st = { ...blocks[2], stations: [{ id: 'a', drillId: null, coachIds: 'c2' }, { id: 'b', drillId: null, coachId: 'c1', coachIds: ['c1', 'c3'] }] };
    const part = normalizeTrainingSession({ ...raw, blocks: [st] })?.blocks[0] as GroupsBlock;
    expect(part.drills.map((d) => d.coachIds)).toEqual([['c2'], ['c1', 'c3']]);
  });
});

describe('normalizeTrainingSettings', () => {
  it('keeps levels, the player levels that point at a level, and the attendance switch', () => {
    expect(
      normalizeTrainingSettings({
        attendanceEnabled: true,
        levels: [{ id: 'k', name: ' Kilpa ' }, { id: 'h', name: 'Harraste' }, { id: 'k', name: 'dup' }, { name: 'no id' }],
        playerLevels: { p1: 'k', p2: 'h', p3: 'gone', p4: 5 },
      }),
    ).toEqual({
      attendanceEnabled: true,
      levels: [{ id: 'k', name: 'Kilpa' }, { id: 'h', name: 'Harraste' }],
      playerLevels: { p1: 'k', p2: 'h' },
    });
  });

  /** Fix C: the starred starter drills - starter ids only, each once, capped. */
  it('keeps the starred starter drills: starter ids only, each once, at most 200', () => {
    expect(
      normalizeTrainingSettings({ favoriteStarters: ['starter_rondo_4v1', 'starter_rondo_4v1', 'drill_own_1', 5, 'starter_gate_tag', 'starter_<script>'] }),
    ).toEqual({ favoriteStarters: ['starter_rondo_4v1', 'starter_gate_tag'] });
    const many = Array.from({ length: 250 }, (_, i) => `starter_x${i}`);
    expect(normalizeTrainingSettings({ favoriteStarters: many })?.favoriteStarters).toHaveLength(200);
    expect(normalizeTrainingSettings({ favoriteStarters: 'starter_rondo_4v1' })).toBeUndefined();
  });

  it('is undefined for nothing usable', () => {
    expect(normalizeTrainingSettings(null)).toBeUndefined();
    expect(normalizeTrainingSettings({})).toBeUndefined();
    expect(normalizeTrainingSettings('x')).toBeUndefined();
    expect(normalizeTrainingSettings({ attendanceEnabled: false })).toEqual({ attendanceEnabled: false });
  });
});

describe('cascades', () => {
  it('a deleted player leaves the attendance and every group', () => {
    const s = normalizeTrainingSession(legacySessionRaw())!;
    const next = sessionWithoutPlayer(s, 'p1')!;
    expect(next.attendance.map((a) => a.playerId)).toEqual(['p2']);
    expect((next.blocks[2] as GroupsBlock).groups[0].playerIds).toEqual(['p2']);
    expect(sessionWithoutPlayer(s, 'nobody')).toBeNull();
  });

  it('a deleted coach leaves the session, the pistes and the groups', () => {
    const base = normalizeTrainingSession(legacySessionRaw())!;
    const part = base.blocks[2] as GroupsBlock;
    const s = { ...base, blocks: [{ ...part, groups: part.groups.map((g, i) => (i === 0 ? { ...g, coachIds: ['personnel_1'] } : g)) }] };
    const next = sessionWithoutCoach(s, 'personnel_1')!;
    const p = next.blocks[0] as GroupsBlock;
    expect(next.coachIds).toEqual([]);
    expect(p.drills[0].coachIds).toEqual([]);
    expect(p.groups[0].coachIds).toEqual([]);
    expect(sessionWithoutCoach(s, 'nobody')).toBeNull();
  });
});

describe('durations and ordering', () => {
  it('sums the blocks unless the coach overrides the total', () => {
    expect(sessionDurationMinutes(session())).toBe(10 + 15 + 24);
    expect(sessionDurationMinutes(session({ durationMinutes: 75 }))).toBe(75);
  });

  it('a groups part (B) lasts pistes x rotation minutes', () => {
    const block = session().blocks[2] as GroupsBlock;
    expect(groupsBlockMinutes(block)).toBe(24);
  });

  it('filters by an inclusive date range', () => {
    expect(isInTrainingRange('2026-12-08', { from: '2026-12-08', to: '2026-12-08' })).toBe(true);
    expect(isInTrainingRange('2026-12-07', { from: '2026-12-08' })).toBe(false);
    expect(isInTrainingRange('2026-12-09', { to: '2026-12-08' })).toBe(false);
    expect(isInTrainingRange('2026-12-09')).toBe(true);
  });

  it('orders by date, then start time with an unset time last', () => {
    const list = [
      session({ id: 'c', date: '2026-12-09', startTime: '' }),
      session({ id: 'b', date: '2026-12-09', startTime: '18:00' }),
      session({ id: 'a', date: '2026-12-08', startTime: '19:00' }),
    ].sort(compareTrainingSessions);
    expect(list.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('save validation', () => {
  it('refuses an empty drill name and a starter drill', () => {
    expect(() => validateDrillForSave(drill({ name: ' ' }))).toThrow(ValidationError);
    expect(() => validateDrillForSave(drill({ source: 'starter' }))).toThrow('Starter drills are read-only');
    expect(() => validateDrillForSave(drill())).not.toThrow();
  });

  it('refuses a bad date; a session without a team saves (#2)', () => {
    expect(() => validateTrainingSessionForSave(session({ teamId: undefined }))).not.toThrow();
    expect(() => validateTrainingSessionForSave(session({ date: '2026-12' }))).toThrow(ValidationError);
    expect(() => validateTrainingSessionForSave(session())).not.toThrow();
  });
});

/**
 * Final review S4: the practice results in the settings row are merged per practice when a queued
 * settings write loses to a newer cloud copy - neither device's runs are lost.
 * @critical
 */
describe('mergeRunsAfterRefusedWrite', () => {
  const T = 1_765_000_000_000;
  const run = (endOffset: number, extra: Record<string, unknown> = {}) => ({ startedAt: T, endedAt: T + endOffset, done: [0], ...extra });

  it('keeps the cloud as it is when this device has no runs', () => {
    const cloud = { attendanceEnabled: true, runs: { a: run(1000) } };
    expect(mergeRunsAfterRefusedWrite(cloud, { attendanceEnabled: false })).toEqual({ training: cloud, changed: false });
    expect(mergeRunsAfterRefusedWrite(undefined, undefined)).toEqual({ training: undefined, changed: false });
  });

  it('adds this device\'s run the cloud lacks; the cloud\'s other settings win', () => {
    const cloud = { attendanceEnabled: true, favoriteStarters: ['x'], runs: { a: run(1000) } };
    const out = mergeRunsAfterRefusedWrite(cloud, { attendanceEnabled: false, favoriteStarters: ['y'], runs: { b: run(2000, { rating: 'good' }) } });
    expect(out.changed).toBe(true);
    expect(out.training).toEqual({ attendanceEnabled: true, favoriteStarters: ['x'], runs: { a: run(1000), b: run(2000, { rating: 'good' }) } });
  });

  it('per practice the later end wins; at the same end a rating beats none, else the cloud\'s', () => {
    expect(mergeRunsAfterRefusedWrite({ runs: { a: run(1000) } }, { runs: { a: run(2000) } })).toEqual({ training: { runs: { a: run(2000) } }, changed: true });
    expect(mergeRunsAfterRefusedWrite({ runs: { a: run(2000) } }, { runs: { a: run(1000) } }).changed).toBe(false);
    expect(mergeRunsAfterRefusedWrite({ runs: { a: run(1000) } }, { runs: { a: run(1000, { rating: 'ok' }) } }).training).toEqual({ runs: { a: run(1000, { rating: 'ok' }) } });
    expect(mergeRunsAfterRefusedWrite({ runs: { a: run(1000, { rating: 'good' }) } }, { runs: { a: run(1000, { rating: 'rough' }) } }).changed).toBe(false);
  });

  it('at the same end the later saved copy wins - a re-rating on either device (second verifier pass)', () => {
    const cloudRated = run(1000, { rating: 'good', savedAt: T + 5000 });
    const localReRated = run(1000, { rating: 'rough', savedAt: T + 9000 });
    expect(mergeRunsAfterRefusedWrite({ runs: { a: cloudRated } }, { runs: { a: localReRated } })).toEqual({ training: { runs: { a: localReRated } }, changed: true });
    expect(mergeRunsAfterRefusedWrite({ runs: { a: localReRated } }, { runs: { a: cloudRated } }).changed).toBe(false);
    // An older app version strips savedAt: then a rating beats no rating, either way round.
    const oldAppRated = run(1000, { rating: 'good' });
    const newUnrated = run(1000, { savedAt: T + 9000 });
    expect(mergeRunsAfterRefusedWrite({ runs: { a: oldAppRated } }, { runs: { a: newUnrated } }).changed).toBe(false);
    expect(mergeRunsAfterRefusedWrite({ runs: { a: newUnrated } }, { runs: { a: oldAppRated } }).training).toEqual({ runs: { a: oldAppRated } });
    // The save time survives the read check.
    expect(normalizeRuns({ a: localReRated })).toEqual({ a: localReRated });
  });

  it('keeps at most RUNS_MAX, the oldest dropped - never the cloud\'s newer ones', () => {
    const cloudRuns = Object.fromEntries(Array.from({ length: TRAINING_LIMITS.RUNS_MAX }, (_, i) => [`c${i}`, run(10_000 + i)]));
    const out = mergeRunsAfterRefusedWrite({ runs: cloudRuns }, { runs: { old: run(1), fresh: run(50_000) } });
    const runs = (out.training as { runs: Record<string, unknown> }).runs;
    expect(Object.keys(runs)).toHaveLength(TRAINING_LIMITS.RUNS_MAX);
    expect(runs.fresh).toBeDefined();
    expect(runs.old).toBeUndefined();
    expect(runs.c0).toBeUndefined(); // the oldest cloud run makes room for the newer local one
    expect(runs[`c${TRAINING_LIMITS.RUNS_MAX - 1}`]).toBeDefined();
  });
});

