/**
 * "Kopioi omaksi harjoitteeksi" (Issue #1270, PR 1): the concept -> own drill mapping, one test per
 * element type, and every committed concept (MatchOps + PePo) survives the drill model unchanged.
 * @critical
 */
import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { conceptDescription, conceptDrillDiagram, conceptToDrill, drillArrow, drillZone, uniqueDrillName } from '../conceptToDrill';
import { loadBuiltInPlaybook } from '../builtInPlaybooks';
import { resolveStep } from '../resolveStep';
import { frameCount } from '@/training/diagram';
import { normalizeDrill, normalizeDrillDiagram, TRAINING_LIMITS, validateDrillForSave } from '@/training/types';
import type { Concept } from '../types';

const TEXTS = { questionLabel: 'Pohdittavaksi' };
const NOW = '2026-12-24T10:00:00.000Z';

/** A small concept that has one of every element. */
const concept = (over: Partial<Concept> = {}): Concept => ({
  id: 'c1',
  title: 'Tee kolmio',
  phase: 'Hyökkääminen',
  format: '8v8',
  players: [
    { id: 'gk', side: 'us', role: 'gk', start: [34, 96] },
    { id: 'a', side: 'us', start: [20, 70] },
    { id: 'b', side: 'us', start: [48, 70] },
    { id: 'x', side: 'opp', start: [34, 60] },
  ],
  steps: [
    {
      title: 'Syöttölinjat ovat kiinni',
      text: 'Topparilla on pallo.',
      ball: 'a',
      arrows: [{ kind: 'run', from: 'b', to: [52, 55], label: '1' }],
      zones: [
        { kind: 'rect', x: 10, y: 40, w: 20, h: 10 },
        { kind: 'poly', ids: ['a', 'b', 'gk'] },
      ],
      highlights: ['a'],
    },
    {
      title: 'Liiku pelattavaksi',
      text: 'Kärki tulee vastaan.',
      positions: { b: [52, 55] },
      arrows: [
        { kind: 'pass', from: 'a', to: 'b' },
        { kind: 'long', from: 'a', to: [60, 20] },
        { kind: 'press', from: 'x', to: 'a' },
      ],
      zones: [
        { kind: 'rect', x: 10, y: 40, w: 20, h: 10 },
        { kind: 'ellipse', cx: 30, cy: 30, rx: 6, ry: 4 },
        { kind: 'link', ids: ['a', 'b'] },
      ],
    },
    {
      title: 'Pallo pääsee eteenpäin',
      text: '',
      ball: 'b',
      arrows: [
        { kind: 'drib', from: 'b', to: [52, 40], bend: 0.2 },
        { kind: 'shot', from: [52, 40], to: [34, 0] },
      ],
      zones: [{ kind: 'band', y: 50, h: 6 }],
    },
  ],
  question: 'Missä sinun pitää seistä?',
  version: 1,
  ...over,
});

describe('conceptDrillDiagram', () => {
  it('players: ours = team A, the opponents = team B, the goalkeeper gk; at their step-1 places', () => {
    const d = conceptDrillDiagram(concept());
    expect(d.players).toEqual([
      { id: 'gk', x: 34, y: 96, side: 'A', gk: true },
      { id: 'a', x: 20, y: 70, side: 'A' },
      { id: 'b', x: 48, y: 70, side: 'A' },
      { id: 'x', x: 34, y: 60, side: 'B' },
    ]);
    expect(d.area).toBe('full');
    expect(d.court).toBeUndefined();
  });

  it('phases: one frame per step; a later frame holds only what moved and its own arrows', () => {
    const d = conceptDrillDiagram(concept());
    expect(frameCount(d)).toBe(3);
    expect(d.arrows).toEqual([{ kind: 'run', from: [48, 70], to: [52, 55], n: 1 }]);
    expect(Object.keys(d.phases![0].at)).toEqual(['b']);
    expect(d.phases![0].at.b).toEqual({ x: 52, y: 55 });
    expect(d.phases![0].arrows).toHaveLength(3);
    // Step 3: nobody moves, the ball goes to b.
    expect(Object.keys(d.phases![1].at)).toEqual(['ball']);
  });

  it('the ball: a ball thing at its holder\'s feet, moving with the holder change', () => {
    const d = conceptDrillDiagram(concept());
    expect(d.objects).toEqual([{ id: 'ball', type: 'ball', x: 22.1, y: 67.9 }]);
    expect(d.phases![1].at.ball).toEqual({ x: 54.1, y: 52.9 });
  });

  it('the ball at a point (no holder) stands on it; no ball in the concept = no ball thing', () => {
    const c = concept();
    c.steps[0].ball = [30, 30];
    delete c.steps[2].ball;
    expect(conceptDrillDiagram(c).objects).toEqual([{ id: 'ball', type: 'ball', x: 30, y: 30 }]);
    const none = concept();
    delete none.steps[0].ball;
    delete none.steps[2].ball;
    expect(conceptDrillDiagram(none).objects).toEqual([]);
  });

  it('the ball thing never takes a player\'s id', () => {
    const c = concept();
    c.players.push({ id: 'ball', side: 'opp', start: [10, 10] });
    expect(conceptDrillDiagram(c).objects[0].id).toBe('ball2');
  });

  it('zones: step 1\'s fixed areas (shared by every frame); poly and link (through players) left out', () => {
    expect(conceptDrillDiagram(concept()).zones).toEqual([{ kind: 'rect', x: 10, y: 40, w: 20, h: 10, shade: 'light' }]);
    // Step 1's ellipse and band map the same way (drillZone).
    const c = concept();
    c.steps[0].zones = [{ kind: 'ellipse', cx: 30, cy: 30, rx: 6, ry: 4 }, { kind: 'band', y: 50, h: 6 }, { kind: 'link', ids: ['a', 'b'] }];
    expect(conceptDrillDiagram(c).zones).toEqual([
      { kind: 'circle', x: 24, y: 26, w: 12, h: 8, shade: 'light' },
      { kind: 'rect', x: 0, y: 47, w: 68, h: 6, shade: 'light' },
    ]);
  });

  it('futsal: the concept court (the editor\'s default court, no size stored)', () => {
    const d = conceptDrillDiagram(concept({ sport: 'futsal', format: '5v5' }));
    expect(d.court).toBe('futsal');
    expect(d.courtSize).toBeUndefined();
  });

  it('keeps at most the drill\'s frame limit', () => {
    const c = concept();
    c.steps = Array.from({ length: 8 }, (_, i) => ({ title: `S${i}`, text: '', positions: { a: [20 + i, 70] } }));
    expect(frameCount(conceptDrillDiagram(c))).toBe(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX);
  });
});

describe('drillArrow', () => {
  const step = resolveStep(concept(), 1);
  it.each([
    ['pass', 'pass'],
    ['long', 'pass'],
    ['shot', 'pass'],
    ['run', 'run'],
    ['press', 'run'],
    ['drib', 'drib'],
  ] as const)('a %s arrow is drawn as a %s', (kind, drawn) => {
    expect(drillArrow({ kind, from: [1, 2], to: [3, 4], bend: 0 }).kind).toBe(drawn);
  });

  it('ends on players: their places in the step; a long pass keeps its curve', () => {
    const [pass, long, press] = step.arrows.map(drillArrow);
    expect(pass).toEqual({ kind: 'pass', from: [20, 70], to: [52, 55] });
    expect(long).toEqual({ kind: 'pass', from: [20, 70], to: [60, 20], bend: 0.18 });
    expect(press).toEqual({ kind: 'run', from: [34, 60], to: [20, 70] });
  });

  it('an option number becomes the order number; another label is dropped', () => {
    expect(drillArrow({ kind: 'pass', from: [1, 2], to: [3, 4], bend: 0, label: '2' }).n).toBe(2);
    expect(drillArrow({ kind: 'pass', from: [1, 2], to: [3, 4], bend: 0, label: 'A' }).n).toBeUndefined();
  });

  it('keeps the ends on the pitch', () => {
    expect(drillArrow({ kind: 'shot', from: [34, 5], to: [34, -3], bend: 0 }).to).toEqual([34, 0]);
  });
});

describe('drillZone', () => {
  it('rect, ellipse and band map; poly and link do not', () => {
    expect(drillZone({ kind: 'rect', x: 1, y: 2, w: 3, h: 4 })).toEqual({ kind: 'rect', x: 1, y: 2, w: 3, h: 4, shade: 'light' });
    expect(drillZone({ kind: 'ellipse', cx: 10, cy: 10, rx: 2, ry: 3 })).toEqual({ kind: 'circle', x: 8, y: 7, w: 4, h: 6, shade: 'light' });
    expect(drillZone({ kind: 'band', y: 30 })).toEqual({ kind: 'rect', x: 0, y: 26, w: 68, h: 8, shade: 'light' });
    expect(drillZone({ kind: 'band', y: 98, h: 8 })).toEqual({ kind: 'rect', x: 0, y: 94, w: 68, h: 6, shade: 'light' });
    expect(drillZone({ kind: 'poly', ids: ['a', 'b', 'c'] })).toBeNull();
    expect(drillZone({ kind: 'link', ids: ['a', 'b'] })).toBeNull();
  });
});

describe('conceptToDrill', () => {
  it('texts: the title as the name, the step titles as Painopisteet, the step texts and the question as the description', () => {
    const d = conceptToDrill(concept(), TEXTS, [], NOW);
    expect(d.name).toBe('Tee kolmio');
    expect(d.coachingPoints).toEqual(['Syöttölinjat ovat kiinni', 'Liiku pelattavaksi', 'Pallo pääsee eteenpäin']);
    expect(d.description).toBe(
      '1. Syöttölinjat ovat kiinni\nTopparilla on pallo.\n\n2. Liiku pelattavaksi\nKärki tulee vastaan.\n\n3. Pallo pääsee eteenpäin\n\nPohdittavaksi: Missä sinun pitää seistä?',
    );
  });

  it('an own football drill: Taktiikka, the phase as a focus tag, the picture\'s player count up to the format\'s', () => {
    const d = conceptToDrill(concept(), TEXTS, [], NOW);
    expect(d).toMatchObject({ source: 'own', category: 'tactical', gameType: 'soccer', isFavorite: false, focusTags: ['attacking'], playersMin: 4, playersMax: 16 });
    expect(d.id).toMatch(/^drill_/);
    expect(d.createdAt).toBe(NOW);
    expect(() => validateDrillForSave(d)).not.toThrow();
  });

  it('futsal: a futsal drill on the futsal court', () => {
    const d = conceptToDrill(concept({ sport: 'futsal', format: '5v5' }), TEXTS, [], NOW);
    expect(d.gameType).toBe('futsal');
    expect(d.diagram?.court).toBe('futsal');
    expect(normalizeDrill(d)).toEqual(d);
  });

  it('a phase that names no tag gives none', () => {
    expect(conceptToDrill(concept({ phase: 'Perusasiat' }), TEXTS, [], NOW).focusTags).toBeUndefined();
  });

  it('copied again: "<title> (2)", then "(3)" (case ignored)', () => {
    expect(uniqueDrillName('Tee kolmio', ['Muu'])).toBe('Tee kolmio');
    expect(uniqueDrillName('Tee kolmio', ['tee kolmio'])).toBe('Tee kolmio (2)');
    expect(uniqueDrillName('Tee kolmio', ['Tee kolmio', 'Tee kolmio (2)'])).toBe('Tee kolmio (3)');
    expect(conceptToDrill(concept(), TEXTS, ['Tee kolmio'], NOW).name).toBe('Tee kolmio (2)');
  });

  it('no question: the description ends with the last step', () => {
    expect(conceptDescription(concept({ question: undefined }), TEXTS)).not.toContain('Pohdittavaksi');
  });
});

describe('every committed concept copies into a valid drill', () => {
  const dir = path.join(process.cwd(), 'content', 'playbook');
  const concepts = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => loadBuiltInPlaybook(JSON.parse(readFileSync(path.join(dir, f), 'utf8'))).concepts.map((c) => [`${f} ${c.id}`, c] as const));

  it('reads the content (MatchOps + PePo)', () => {
    expect(concepts.length).toBeGreaterThanOrEqual(43 + 24);
  });

  it.each(concepts)('%s', (_name, c) => {
    const drill = conceptToDrill(c, TEXTS, [], NOW);
    // The drill model keeps every mark as made (nothing dropped or moved on read).
    expect(normalizeDrillDiagram(drill.diagram)).toEqual(drill.diagram);
    expect(normalizeDrill(drill)).toEqual(drill);
    expect(frameCount(drill.diagram)).toBe(c.steps.length);
    expect(drill.diagram!.players).toHaveLength(c.players.length);
    expect(() => validateDrillForSave(drill)).not.toThrow();
  });
});
