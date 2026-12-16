/**
 * Välineet (phase 1 P, owner 2026-12-10): fixed types, the drawing's things,
 * the "× ryhmää" multiplier and the coach's own rows - stored inside the
 * existing equipment JSON, backward compatible and lossless.
 * @critical
 */
import type { TFunction } from 'i18next';
import { drill } from '../../../tests/fixtures/training';
import {
  EQUIPMENT_KINDS,
  diagramEquipment,
  diagramHasKind,
  equipmentForSave,
  equipmentGroups,
  equipmentText,
  kindOfNoun,
  kindOfText,
  kindsFor,
  kindIconType,
  resolveEquipment,
  syncEquipment,
} from '../equipment';
import { drillFromDb, drillToDb, type DrillRow } from '../transforms';
import { normalizeDrill, type DrillDiagram, type DrillDiagramObject, type DrillEquipment } from '../types';
import { mapSketchAnswer } from '../aiSketch';

/** The fallback text with its variables (the plural fallbacks are English). */
const t = ((key: string, fallback?: unknown, options?: Record<string, unknown>) =>
  String(typeof fallback === 'string' ? fallback : key).replace(/\{\{(\w+)\}\}/g, (_m, n: string) => String(options?.[n] ?? ''))) as unknown as TFunction;

/** Finnish names, as the locale gives them. */
const FI: Record<string, [string, string]> = { cone: ['kartio', 'kartiota'], ball: ['pallo', 'palloa'], goal_small: ['pikkumaali', 'pikkumaalia'] };
const tFi = ((key: string, fallback?: unknown, options?: Record<string, unknown>) => {
  const m = /^training\.equipment\.kind\.(\w+)$/.exec(key);
  if (m && FI[m[1]]) return FI[m[1]][options?.count === 1 ? 0 : 1];
  if (key === 'training.equipment.unitPlayer') return 'pelaaja';
  return (t as unknown as (...a: unknown[]) => string)(key, fallback, options);
}) as unknown as TFunction;

const obj = (type: DrillDiagramObject['type'], x = 10): DrillDiagramObject => ({ type, x, y: 10 });
const diagram = (objects: DrillDiagramObject[]): DrillDiagram => ({
  v: 2,
  area: 'half',
  players: [{ id: 'p1', x: 20, y: 20, side: 'A' }],
  objects,
  arrows: [],
  zones: [],
  texts: [],
});

describe('kindOfText: older free text read as a fixed type', () => {
  it('maps a whole name, any case, Finnish or English, one or many', () => {
    expect(['kartiota', 'Kartiot', 'kartio', 'cones', 'Cone'].map((x) => kindOfText(x)?.kind)).toEqual(['cone', 'cone', 'cone', 'cone', 'cone']);
    expect(kindOfText('palloa')).toEqual({ kind: 'ball', perPlayer: false });
    expect(kindOfText('pikkumaalia')?.kind).toBe('goal_small');
    expect(kindOfText('small goals')?.kind).toBe('goal_small');
    expect(kindOfText('maali')?.kind).toBe('goal');
    expect(kindOfText('liiviä')?.kind).toBe('bib');
    expect(kindOfText('lautaskartiota')?.kind).toBe('marker');
    expect(kindOfText('tikapuut')?.kind).toBe('ladder');
    expect(kindOfText('keilaa')?.kind).toBe('pin');
  });

  it('"/ pelaaja" and "per player" are per player; other units and notes stay own text', () => {
    expect(kindOfText('pallo / pelaaja')).toEqual({ kind: 'ball', perPlayer: true });
    expect(kindOfText('ball per player')).toEqual({ kind: 'ball', perPlayer: true });
    expect(kindOfText('pallo / pari')).toBeNull();
    expect(kindOfText('kartiota / ruutu')).toBeNull();
    expect(kindOfText('liiviä (2 väriä)')).toBeNull();
    expect(kindOfText('kiinniottajien liiviä')).toBeNull();
    expect(kindOfText('liivisarjaa')).toBeNull();
    expect(kindOfText('')).toBeNull();
  });

  it('resolveEquipment keeps the text (lossless) and leaves own rows and typed rows as they are', () => {
    expect(resolveEquipment({ type: 'Kartiot', quantity: 6, color: 'orange' })).toEqual({ type: 'Kartiot', quantity: 6, color: 'orange', kind: 'cone' });
    expect(resolveEquipment({ type: 'pallo / pelaaja', quantity: 1 })).toEqual({ type: 'pallo / pelaaja', quantity: 1, kind: 'ball', perPlayer: true });
    const own = { type: 'liivisarjaa', quantity: 3 };
    expect(resolveEquipment(own)).toBe(own);
    const typed: DrillEquipment = { type: 'kartiota', quantity: 4, kind: 'marker' };
    expect(resolveEquipment(typed)).toBe(typed);
  });

  it('kindOfNoun names the type for the kit list', () => {
    expect(kindOfNoun('Kartiota')).toBe('cone');
    expect(kindOfNoun('liivi')).toBe('bib');
    expect(kindOfNoun('frisbee')).toBeNull();
  });
});

describe('diagramEquipment: what the drawing shows', () => {
  it('counts each type, in the fixed order; the coach is not equipment', () => {
    const d = diagram([obj('goal_small'), obj('cone'), obj('cone'), obj('coach'), obj('cone'), obj('goal_small')]);
    expect(diagramEquipment(d)).toEqual([
      { kind: 'cone', count: 3, perPlayer: false },
      { kind: 'goal_small', count: 2, perPlayer: false },
    ]);
    expect(diagramEquipment(null)).toEqual([]);
    expect(diagramHasKind(d, 'cone')).toBe(true);
    expect(diagramHasKind(d, 'ball')).toBe(false);
  });

  /** Owner r14: a gate is two cones; a rebounder and a corner flag are their own types. */
  it('a gate (portti) counts as two cones; a rebounder and a corner flag have their own rows', () => {
    const d = diagram([obj('gate'), obj('cone'), obj('rebounder'), obj('corner_flag'), obj('corner_flag'), obj('gate')]);
    expect(diagramEquipment(d)).toEqual([
      { kind: 'cone', count: 5, perPlayer: false },
      { kind: 'rebounder', count: 1, perPlayer: false },
      { kind: 'corner_flag', count: 2, perPlayer: false },
    ]);
    // Välineet auto-fill: the rows and their text, with the groups multiplier.
    const rows = syncEquipment([], d, 2);
    expect(rows.map((r) => equipmentText(t, r))).toEqual(['10 cones', '2 rebounders', '4 corner flags']);
    expect(rows.every((r) => r.auto)).toBe(true);
    // An older free-text row with the new names reads as the fixed type.
    expect(kindOfText('Palautusseinä')).toEqual({ kind: 'rebounder', perPlayer: false });
    expect(kindOfText('4 kulmalippua'.slice(2))).toEqual({ kind: 'corner_flag', perPlayer: false });
    expect(kindOfNoun('corner flags')).toBe('corner_flag');
  });

  /** Owner r17: a goal is counted by its size - the 8v8 goal, the small 3 x 2 m goal, a full-size one. */
  it('goals are named by their size; an old goal (no size) is a plain goal', () => {
    const goal = (goalSize?: DrillDiagramObject['goalSize']): DrillDiagramObject => ({ type: 'goal', x: 34, y: 0, ...(goalSize ? { goalSize } : {}) });
    const d = diagram([goal('8v8'), goal('small'), goal('small'), goal('full'), goal(), obj('goal_small')]);
    // Smallest first, as the kit list orders them.
    expect(diagramEquipment(d)).toEqual([
      { kind: 'goal_small', count: 1, perPlayer: false },
      { kind: 'goal_3x2', count: 2, perPlayer: false },
      { kind: 'goal_8v8', count: 1, perPlayer: false },
      { kind: 'goal', count: 2, perPlayer: false },
    ]);
    expect(syncEquipment([], d, 1).map((r) => equipmentText(t, r))).toEqual(['1 mini goal', '2 small goals 3 × 2 m', '1 8v8 goal', '2 goals']);
    // The starter drills' rows read back as the sized kinds.
    expect(kindOfText('8v8-maali')).toEqual({ kind: 'goal_8v8', perPlayer: false });
    expect(kindOfText('pientä maalia 3 × 2 m')).toEqual({ kind: 'goal_3x2', perPlayer: false });
    expect(kindOfText('small goals 3 × 2 m')).toEqual({ kind: 'goal_3x2', perPlayer: false });
    expect(kindOfText('8v8 goal')).toEqual({ kind: 'goal_8v8', perPlayer: false });
    // The mini goal stays its own kind.
    expect(kindOfText('pikkumaalia')).toEqual({ kind: 'goal_small', perPlayer: false });
    expect(EQUIPMENT_KINDS.indexOf('goal_3x2')).toBe(EQUIPMENT_KINDS.indexOf('goal_small') + 1);
  });

  it('a stack of balls means a ball for every player', () => {
    expect(diagramEquipment(diagram([obj('ball'), obj('balls'), obj('ball')]))).toEqual([{ kind: 'ball', count: 1, perPlayer: true }]);
    expect(diagramEquipment(diagram([obj('ball'), obj('ball')]))).toEqual([{ kind: 'ball', count: 2, perPlayer: false }]);
  });
});

describe('syncEquipment: auto rows follow the drawing, own rows never change', () => {
  const d = diagram([obj('cone'), obj('cone'), obj('cone'), obj('cone'), obj('goal_small'), obj('goal_small')]);

  it('fills the drawing\'s things as auto rows ("Piirroksesta")', () => {
    expect(syncEquipment([], d)).toEqual([
      { type: '', kind: 'cone', quantity: 4, auto: true },
      { type: '', kind: 'goal_small', quantity: 2, auto: true },
    ]);
  });

  it('the multiplier multiplies the auto counts and is kept on every row', () => {
    const own: DrillEquipment = { type: 'liivisarja', quantity: 2 };
    const rows = syncEquipment([own], d, 3);
    expect(rows).toEqual([
      { type: 'liivisarja', quantity: 2, groups: 3 },
      { type: '', kind: 'cone', quantity: 12, auto: true, groups: 3 },
      { type: '', kind: 'goal_small', quantity: 6, auto: true, groups: 3 },
    ]);
    expect(equipmentGroups(rows)).toBe(3);
    // Back to one group: the field goes away.
    expect(syncEquipment(rows, d, 1).every((r) => r.groups === undefined)).toBe(true);
  });

  it('a row of the coach\'s own (edited, typed, or an older text row) is never overwritten', () => {
    const manual: DrillEquipment = { type: 'kartiota', kind: 'cone', quantity: 10 };
    const rows = syncEquipment([manual], d, 4);
    expect(rows[0]).toEqual({ ...manual, groups: 4 });
    // No auto cone row beside it; the goals still follow the drawing.
    expect(rows.filter((r) => r.kind === 'cone')).toHaveLength(1);
    expect(rows.find((r) => r.kind === 'goal_small')).toMatchObject({ quantity: 8, auto: true });
    // An older free-text row, once read as a type, overrides as well.
    const legacy = syncEquipment([resolveEquipment({ type: 'Kartiot', quantity: 7 })], d);
    expect(legacy.filter((r) => r.kind === 'cone')).toEqual([{ type: 'Kartiot', quantity: 7, kind: 'cone' }]);
  });

  it('auto rows go when the drawing no longer has the thing; a ball stack stays one per player whatever the groups', () => {
    const rows = syncEquipment([], d);
    expect(syncEquipment(rows, diagram([obj('cone')]))).toEqual([{ type: '', kind: 'cone', quantity: 1, auto: true }]);
    expect(syncEquipment([], diagram([obj('balls')]), 5)).toEqual([{ type: '', kind: 'ball', quantity: 1, perPlayer: true, auto: true, groups: 5 }]);
    expect(syncEquipment(rows, null)).toEqual([]);
  });

  it('is stable: syncing again changes nothing', () => {
    const once = syncEquipment([{ type: 'liivi', quantity: 4, kind: 'bib' }], d, 2);
    expect(syncEquipment(once, d)).toEqual(once);
  });
});

describe('saving and reading back', () => {
  it('equipmentForSave writes a fixed type\'s name (older versions read it), trims own text, drops empty rows', () => {
    const rows: DrillEquipment[] = [
      { type: '', kind: 'cone', quantity: 4, auto: true },
      { type: '', kind: 'ball', quantity: 1, perPlayer: true },
      { type: '  liivisarja ', quantity: 2 },
      { type: '  ', quantity: 1 },
    ];
    expect(equipmentForSave(tFi, rows, 50)).toEqual([
      { type: 'kartiota', kind: 'cone', quantity: 4, auto: true },
      { type: 'pallo / pelaaja', kind: 'ball', quantity: 1, perPlayer: true },
      { type: 'liivisarja', quantity: 2 },
    ]);
    expect(equipmentForSave(t, rows, 2)).toHaveLength(2);
  });

  it('the text a row shows: the type\'s name for its count, "/ player" when per player, own text as written', () => {
    expect(equipmentText(t, { type: 'x', kind: 'cone', quantity: 1 })).toBe('1 cone');
    expect(equipmentText(t, { type: 'x', kind: 'cone', quantity: 6 })).toBe('6 cones');
    expect(equipmentText(tFi, { type: 'x', kind: 'ball', quantity: 1, perPlayer: true })).toBe('1 pallo / pelaaja');
    expect(equipmentText(t, { type: 'liivisarja', quantity: 2 })).toBe('2 liivisarja');
  });

  /** @critical the new fields survive the cloud row and the local store's normalizer; old rows read back unchanged */
  it('round-trips the new fields through drills.equipment (jsonb) and the normalizer; older rows are untouched', () => {
    const equipment: DrillEquipment[] = [
      { type: 'kartiota', kind: 'cone', quantity: 12, auto: true, groups: 3 },
      { type: 'pallo / pelaaja', kind: 'ball', quantity: 1, perPlayer: true, groups: 3 },
      { type: 'kartiota / ruutu', quantity: 4, groups: 3 },
    ];
    const d = drill({ equipment });
    const row = { ...drillToDb(d, 'u1'), edited_at: d.updatedAt } as DrillRow;
    expect(drillFromDb(row)?.equipment).toEqual(equipment);
    expect(normalizeDrill(JSON.parse(JSON.stringify(d)))?.equipment).toEqual(equipment);
    const old = drill({ equipment: [{ type: 'Kartiot', quantity: 6, color: 'orange' }] });
    expect(normalizeDrill(old)?.equipment).toEqual([{ type: 'Kartiot', quantity: 6, color: 'orange' }]);
  });

  it('the normalizer drops what is not valid: an unknown type, per player / auto without a type, a stray multiplier', () => {
    const out = normalizeDrill(
      drill({
        equipment: [
          { type: 'a', quantity: 1, kind: 'frisbee' as never, perPlayer: true, auto: true, groups: 1 },
          { type: 'b', quantity: 1, kind: 'cone', groups: 99 },
          { type: 'c', quantity: 1, kind: 'ball', groups: 2.6 },
        ],
      }),
    );
    expect(out?.equipment).toEqual([
      { type: 'a', quantity: 1 },
      { type: 'b', quantity: 1, kind: 'cone', groups: 20 },
      { type: 'c', quantity: 1, kind: 'ball', groups: 3 },
    ]);
  });

  it('every fixed type has a diagram thing or is in the add list only (the list is complete and unique)', () => {
    expect(new Set(EQUIPMENT_KINDS).size).toBe(EQUIPMENT_KINDS.length);
    expect(EQUIPMENT_KINDS).toEqual(expect.arrayContaining(['cone', 'ball', 'goal_small', 'goal', 'pole', 'hurdle', 'ring', 'bib']));
  });
});

describe('the AI drill (Luonnostele / kuvasta): its equipment text reads as fixed types in the editor', () => {
  it('keeps the AI rows as stored text, and the editor maps the ones it knows', () => {
    const ai = mapSketchAnswer(
      {
        name: 'Kolmio',
        category: 'technical',
        durationMinutes: 10,
        description: 'x',
        pointsHeading: 'goals',
        coachingPoints: [],
        playersMin: null,
        playersMax: null,
        ageMin: null,
        ageMax: null,
        easier: null,
        harder: null,
        note: null,
        equipment: [
          { type: 'kartiota', quantity: 6 },
          { type: 'palloa / kolmio', quantity: 2 },
        ],
        diagram: null,
      },
      { area: 'half', gameType: 'soccer' },
    );
    expect(ai?.drill.equipment).toEqual([
      { type: 'kartiota', quantity: 6 },
      { type: 'palloa / kolmio', quantity: 2 },
    ]);
    expect(ai?.drill.equipment.map(resolveEquipment)).toEqual([
      { type: 'kartiota', quantity: 6, kind: 'cone' },
      { type: 'palloa / kolmio', quantity: 2 },
    ]);
  });
});

describe('futsal and the bench (owner r18)', () => {
  const diagramWith = (objects: DrillDiagramObject[], court?: 'futsal'): DrillDiagram => ({
    v: 2,
    area: 'grid',
    players: [],
    objects,
    arrows: [],
    zones: [],
    texts: [],
    ...(court ? { court } : {}),
  });

  it('a ball on a futsal drawing is a futsal ball; on football it stays a ball', () => {
    const ball: DrillDiagramObject = { type: 'ball', x: 10, y: 10 };
    expect(diagramEquipment(diagramWith([ball], 'futsal'))).toEqual([{ kind: 'futsal_ball', count: 1, perPlayer: false }]);
    expect(diagramEquipment(diagramWith([ball]))).toEqual([{ kind: 'ball', count: 1, perPlayer: false }]);
  });

  it('a bench is its own kind ("penkki")', () => {
    expect(diagramEquipment(diagramWith([{ type: 'bench', x: 34, y: 50 }]))).toEqual([{ kind: 'bench', count: 1, perPlayer: false }]);
    expect(kindOfText('penkki')?.kind).toBe('bench');
    expect(kindOfText('futsalpalloa')?.kind).toBe('futsal_ball');
  });

  /** Owner r24: the futsal goal is its own item, "Futsalmaali" - every goal on a futsal drawing is the 3 x 2 m one. */
  it('a goal on a futsal drawing is a futsal goal, whatever its stored size; "futsalmaali" reads back as one', () => {
    const goals: DrillDiagramObject[] = [{ type: 'goal', x: 34, y: 0, goalSize: 'small' }, { type: 'goal', x: 34, y: 100, goalSize: '8v8' }];
    expect(diagramEquipment(diagramWith(goals, 'futsal'))).toEqual([{ kind: 'futsal_goal', count: 2, perPlayer: false }]);
    expect(diagramEquipment(diagramWith(goals))).toEqual([
      { kind: 'goal_3x2', count: 1, perPlayer: false },
      { kind: 'goal_8v8', count: 1, perPlayer: false },
    ]);
    expect(kindOfText('futsalmaalit')?.kind).toBe('futsal_goal');
    expect(kindOfText('futsal goal')?.kind).toBe('futsal_goal');
    expect(kindIconType('futsal_goal')).toBe('goal');
    expect(kindsFor('futsal')).toContain('futsal_goal');
    expect(kindsFor('futsal')).not.toContain('goal_3x2');
    expect(kindsFor('soccer')).not.toContain('futsal_goal');
  });

  it('futsal offers the futsal ball and no corner flag; football the other way round', () => {
    expect(kindsFor('futsal')).toContain('futsal_ball');
    expect(kindsFor('futsal')).not.toContain('corner_flag');
    expect(kindsFor('futsal')).not.toContain('ball');
    expect(kindsFor('soccer')).toContain('ball');
    expect(kindsFor('soccer')).not.toContain('futsal_ball');
    expect(kindsFor('soccer')).toContain('bench');
    expect(kindsFor('futsal')).toContain('bench');
  });
});
