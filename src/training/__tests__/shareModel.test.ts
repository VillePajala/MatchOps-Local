import React from 'react';
import { render } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { drill, session } from '../../../tests/fixtures/training';
import { buildShareModel, drillGroupSize, equipmentKey, mergeEquipment, paragraphsOf, teamLabel, type ShareInput } from '../shareModel';
import { buildPdf, pdfTextString } from '../sharePdf';
import { fileStem, imageFileName, slugify } from '../sharePractice';
import type { ActivityBlock, Drill, DrillDiagram, GroupsBlock, TrainingSession } from '../types';
import {
  PDF_PAGE,
  PHONE_MAX_H,
  SHARE_PAGE,
  clampTexts,
  detailColumns,
  keyFrameIndex,
  gridPages,
  stripWidths,
  paginateBlocks,
  phoneImageCanvases,
  renderSharePages,
  sharePageCanvases,
  stepsLayout,
  wrapText,
} from '../shareRender';
import DrillDiagramBoard, { boardDiscRadius } from '../DrillDiagramBoard';
import { ACTION, CONE_COLOR, GK_COLOR, NAVY, NEUTRAL, TEAM_A } from '../diagramShapes';

/** Ryhmissä is hidden for now (#20); these tests cover the kept code with it on, and the hidden UI with it off. */
const mockGroups = { on: true };
jest.mock('../feature', () => ({
  ...jest.requireActual('../feature'),
  get TRAINING_GROUPS_ENABLED() {
    return mockGroups.on;
  },
}));


/** The equipment types' Finnish names (P): the kit list reads a fixed type in the coach's language. */
const FI_KIND: Record<string, [string, string]> = {
  cone: ['kartio', 'kartiota'],
  ball: ['pallo', 'palloa'],
  goal_small: ['pikkumaali', 'pikkumaalia'],
  goal: ['maali', 'maalia'],
  bib: ['liivi', 'liiviä'],
};

/** The fallback text with its {{vars}} filled in, as the app shows without a translation (the equipment in Finnish). */
const t = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const kind = /^training\.equipment\.kind\.(\w+)$/.exec(key)?.[1];
  if (kind && FI_KIND[kind]) return FI_KIND[kind][options?.count === 1 ? 0 : 1];
  if (key === 'training.equipment.unitPlayer') return 'pelaaja';
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = (typeof fallback === 'object' ? fallback : options) ?? {};
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
}) as unknown as TFunction;

const players: Record<string, string> = { p1: 'Aino', p2: 'Eetu', p3: 'Iida', p4: 'Onni', p5: 'Ukko', p6: 'Venla' };
const coaches: Record<string, string> = { c1: 'Matti', c2: 'Liisa', c3: 'Pekka' };

const input = (s: TrainingSession, extra: Partial<ShareInput> = {}): ShareInput => ({
  session: s,
  t,
  locale: 'en',
  ageGroup: 'P11',
  playerName: (id) => players[id] ?? '?',
  coachName: (id) => coaches[id],
  poolIds: Object.keys(players),
  ...extra,
});

const LEVEL_NAMES = ['Kilpa', 'Harraste'];

/** A practice with a warm-up, a model A part with level groups and variants, and a model B part. */
const practice = (): TrainingSession => {
  const partA: GroupsBlock = {
    id: 'pa',
    type: 'groups',
    model: 'same',
    phase: 'main',
    minutes: 20,
    rotationMinutes: 8,
    grouping: 'level',
    drills: [
      {
        id: 'a1',
        drillId: 'drill_1',
        title: 'Rondo 4v1',
        minutes: 10,
        coachIds: [],
        description: 'Square of 8 x 8 m.\n\nThe outside players keep the ball.',
        coachingPoints: ['Open body shape'],
        technicalPoints: ['Inside of the foot'],
        diagram: drill().diagram,
        levelVariants: [
          { levelId: 'lv1', text: 'Kilpa: two touches' },
          { levelId: 'lv2', text: 'Harraste: free touches' },
        ],
      },
      { id: 'a2', drillId: null, title: 'Passing gates', minutes: 10, coachIds: [] },
    ],
    groups: [
      { id: 'g1', name: 'Lions', playerIds: ['p1', 'p2', 'p3'], coachIds: ['c1'], levelId: 'lv1' },
      { id: 'g2', name: 'Bears', playerIds: ['p4', 'p5', 'p6'], coachIds: ['c2'], levelId: 'lv2' },
    ],
  };
  const partB: GroupsBlock = {
    id: 'pb',
    type: 'groups',
    model: 'rotate',
    phase: 'main',
    minutes: 16,
    rotationMinutes: 8,
    drills: [
      { id: 'b1', drillId: null, title: 'Finishing', minutes: 8, coachIds: ['c3'] },
      { id: 'b2', drillId: null, title: '1v1', minutes: 8, coachIds: ['c1', 'c2'] },
    ],
    groups: partA.groups,
  };
  return session({
    theme: 'Passing',
    location: 'Pitch 2',
    startTime: '17:00',
    coachIds: ['c1', 'c2', 'gone'],
    expectedCount: 30,
    blocks: [
      { id: 'w', type: 'activity', phase: 'warmup', minutes: 15, drillId: null, description: 'Jog two laps.\n\nBall work in pairs.' },
      partA,
      partB,
      { id: 'f', type: 'activity', phase: 'main', minutes: 20, drillId: 'g', title: 'Final game 5v5', coachingPoints: ['Play forward'] },
    ],
  });
};

/** #20: Ryhmissä hidden - the shared files still draw an old groups part; the expected count (it sized the groups) is left out. */
describe('buildShareModel with Ryhmissä hidden', () => {
  beforeEach(() => {
    mockGroups.on = false;
  });
  afterEach(() => {
    mockGroups.on = true;
  });

  it('an old groups part is still in the files; no expected count', () => {
    const m = buildShareModel(input(practice()));
    expect(m.meta).not.toContain('≈30 players');
    expect(m.timeline[1]).toMatchObject({ clock: '17:15', label: 'In groups: Rondo 4v1, Passing gates' });
    expect(m.sections.length).toBeGreaterThan(1);
    expect(m.groupSets.length).toBeGreaterThan(0);
    expect(JSON.stringify(m)).not.toContain('Kilpa');
  });

  it('a practice without groups looks as before', () => {
    const plain = { ...practice(), blocks: practice().blocks.filter((b) => b.type === 'activity') };
    const m = buildShareModel(input(plain));
    expect(m.groupSets).toEqual([]);
    expect(m.timeline.map((x) => x.label)).toEqual(['Warm-up', 'Final game 5v5', 'End']);
  });
});

describe('buildShareModel (#8)', () => {
  /** #31: Helpota / Vaikeuta go into the shared PDF and phone images, each only when present. @critical */
  it('a harjoite carries its Helpota / Vaikeuta notes; none = none', () => {
    const base = practice();
    const blocks = base.blocks.map((b, i) =>
      i === 0 && b.type === 'activity' ? { ...b, easier: 'Kävellen ensin', harder: 'Vain heikompi jalka' } : b,
    );
    const m = buildShareModel(input({ ...base, blocks }));
    const warm = m.sections[0];
    if (warm.kind !== 'item') throw new Error('expected an item');
    expect(warm.item.adaptations).toEqual([
      { label: 'Easier', text: 'Kävellen ensin' },
      { label: 'Harder', text: 'Vain heikompi jalka' },
    ]);
    const final = m.sections[3];
    expect(final.kind === 'item' && final.item.adaptations).toEqual([]);
    // Only one of them.
    const first = blocks[0];
    if (first.type !== 'activity') throw new Error('expected a harjoite');
    const one = buildShareModel(input({ ...base, blocks: [{ ...first, easier: undefined }] }));
    expect(one.sections[0].kind === 'item' && one.sections[0].item.adaptations.map((a) => a.label)).toEqual(['Harder']);
  });

  /** @critical The header, the timeline and every harjoite with its text, in order. */
  it('header with date, time, age group, place, coaches; timeline with clock times and the end', () => {
    const m = buildShareModel(input(practice()));
    expect(m.title).toBe('Passing');
    expect(m.subtitle).toContain('17:00–18:11');
    expect(m.subtitle).toContain('P11');
    expect(m.subtitle).toContain('Pitch 2');
    expect(m.subtitle.charAt(0)).toBe(m.subtitle.charAt(0).toUpperCase());
    // A coach no longer in the personnel list is left out.
    expect(m.meta).toContain('Coaches: Matti, Liisa');
    expect(m.meta).toContain('≈30 players');
    expect(m.timeline).toEqual([
      { clock: '17:00', label: 'Warm-up', minutes: 15 },
      { clock: '17:15', label: 'In groups: Rondo 4v1, Passing gates', minutes: 20 },
      { clock: '17:35', label: 'In groups: Finishing, 1v1', minutes: 16 },
      { clock: '17:51', label: 'Final game 5v5', minutes: 20 },
      { clock: '18:11', label: 'End', muted: true, end: true },
    ]);
    // The overview's header parts and the footer's length.
    expect(m.when).toMatchObject({ dayMonth: expect.stringMatching(/^\d/), time: '17:00–18:11', ageGroup: 'P11', place: 'Pitch 2' });
    expect(m.when.weekday.charAt(0)).toBe(m.when.weekday.charAt(0).toUpperCase());
    expect(m.lengthText).toBe('Length 71 min');
  });

  it('a block with nothing to show (no picture, no text) is muted in the running order', () => {
    const s = session({
      blocks: [
        { id: 'brk', type: 'activity', phase: 'main', minutes: 5, drillId: null, title: 'Drinks' },
        { id: 'x', type: 'activity', phase: 'main', minutes: 10, drillId: null, title: 'Game', description: 'Play.' },
      ],
    });
    expect(buildShareModel(input(s)).timeline.map((r) => !!r.muted)).toEqual([true, false, true]);
  });

  it('a harjoite keeps its paragraphs, its goals list under its own heading and its diagram', () => {
    const m = buildShareModel(input(practice()));
    const warm = m.sections[0];
    expect(warm.kind === 'item' && warm.item.paragraphs).toEqual(['Jog two laps.', 'Ball work in pairs.']);
    const partA = m.sections[1];
    if (partA.kind !== 'part') throw new Error('expected a part');
    expect(partA.items[0]).toMatchObject({
      clock: '17:15',
      title: 'Rondo 4v1',
      paragraphs: ['Square of 8 x 8 m.', 'The outside players keep the ball.'],
      pointsHeading: 'Key points',
      points: ['Open body shape'],
      moreLists: [{ heading: 'Technical content', points: ['Inside of the foot'] }],
    });
    expect(partA.items[0].diagram).not.toBeNull();
    // Model A: the second harjoite starts after the first.
    expect(partA.items[1].clock).toBe('17:25');
    const final = m.sections[3];
    expect(final.kind === 'item' && final.item.pointsHeading).toBe('Key points');
  });

  /** @critical Who leads where: the coach per group (A), per piste with the rotation (B). */
  it('who leads where: groups and coaches (A), pistes with coaches and the rotation (B)', () => {
    const m = buildShareModel(input(practice()));
    const a = m.sections[1];
    const b = m.sections[2];
    if (a.kind !== 'part' || b.kind !== 'part') throw new Error('expected parts');
    expect(a.heading).toBe('17:15–17:35 · In groups');
    expect(a.leads).toEqual({ columns: ['Group', 'Coach'], rows: [['Lions', 'Matti'], ['Bears', 'Liisa']] });
    expect(b.leads?.columns).toEqual(['Time', '1 · Finishing\nPekka', '2 · 1v1\nMatti, Liisa']);
    expect(b.leads?.rows).toEqual([
      ['17:35', 'Lions', 'Bears'],
      ['17:43', 'Bears', 'Lions'],
    ]);
    expect(b.items.map((x) => x.context)).toEqual(['Station 1 · Pekka', 'Station 2 · Matti, Liisa']);
  });

  it('model C: each group with its coach and its route of pistes', () => {
    const s = practice();
    const b = s.blocks[2] as GroupsBlock;
    s.blocks[2] = { ...b, model: 'coachMoves' };
    const part = buildShareModel(input(s)).sections[2];
    if (part.kind !== 'part') throw new Error('expected a part');
    expect(part.leads?.columns).toEqual(['Time', 'Lions\nMatti', 'Bears\nLiisa']);
    expect(part.leads?.rows).toEqual([
      ['17:35', '1 · Finishing', '2 · 1v1'],
      ['17:43', '2 · 1v1', '1 · Finishing'],
    ]);
  });

  it('the groups with their players, once for parts that share the same groups', () => {
    const m = buildShareModel(input(practice()));
    // A and B share the groups; B lists no group coaches (its coaches are at the pistes), so two sets.
    expect(m.groupSets[0].groups).toEqual([
      { name: 'Lions', coaches: 'Matti', players: ['Aino', 'Eetu', 'Iida'] },
      { name: 'Bears', coaches: 'Liisa', players: ['Onni', 'Ukko', 'Venla'] },
    ]);
    const s = practice();
    s.blocks.splice(2, 1);
    const one = buildShareModel(input(s));
    expect(one.groupSets).toHaveLength(1);
    expect(one.groupSets[0].title).toBeNull();
  });

  it('groups split on the day when none has players stored (only the players taking part)', () => {
    const s = practice();
    const a = s.blocks[1] as GroupsBlock;
    s.blocks = [{ ...a, groups: a.groups.map((g) => ({ ...g, playerIds: [] })) }];
    const m = buildShareModel(input(s, { poolIds: ['p1', 'p2', 'p3', 'p4'] }));
    expect(m.groupSets[0].groups.map((g) => g.players.length)).toEqual([2, 2]);
    expect(m.groupSets[0].groups.flatMap((g) => g.players).sort()).toEqual(['Aino', 'Eetu', 'Iida', 'Onni']);
  });

  /** @critical #13: level tags are never on the shared output - no level names, no level variants. */
  it('never contains a level name, a level id or a level variant', () => {
    const json = JSON.stringify(buildShareModel(input(practice())));
    for (const word of [...LEVEL_NAMES, 'lv1', 'lv2', 'two touches', 'free touches', 'levelId', 'levelVariants']) {
      expect(json).not.toContain(word);
    }
  });

  it('without a start time the times are minutes from the start', () => {
    const m = buildShareModel(input({ ...practice(), startTime: '' }));
    expect(m.timeline[1].clock).toBe('+15 min');
    expect(m.subtitle).not.toContain('–');
  });

  it('paragraphsOf: blank lines split paragraphs; single line breaks stay', () => {
    expect(paragraphsOf('A\nB\n\n  \nC')).toEqual(['A\nB', 'C']);
    expect(paragraphsOf(undefined)).toEqual([]);
  });
});

describe('sharePdf', () => {
  const decode = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');

  it('one page per image, a valid cross-reference table and the title as UTF-16', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const pdf = buildPdf(
      [
        { jpeg, widthPx: 2339, heightPx: 1654 },
        { jpeg, widthPx: 2339, heightPx: 1654 },
      ],
      { title: 'Syöttäminen' },
    );
    const text = decode(pdf);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Type /Pages /Count 2 /Kids [4 0 R 7 0 R]');
    expect(text).toContain(`/Title ${pdfTextString('Syöttäminen')}`);
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
    expect(text).toContain(`/Filter /DCTDecode /Length ${jpeg.length}`);
    // Every xref offset points at its "n 0 obj".
    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    const xref = text.slice(startxref);
    const entries = xref.split('\n').slice(3).filter((l) => / n $/.test(l));
    expect(entries).toHaveLength(9);
    entries.forEach((line, i) => {
      const offset = Number(line.slice(0, 10));
      expect(text.slice(offset, offset + 12).startsWith(`${i + 1} 0 obj`)).toBe(true);
    });
  });

  it('pdfTextString writes UTF-16BE with a byte order mark', () => {
    expect(pdfTextString('Aä')).toBe('<FEFF004100E4>');
  });
});

describe('fileStem', () => {
  /** Owner 2026-12-10 (W): a file name is too tight for the word - only the date, the time and the theme. */
  it('a safe file name from the date, the start time and the theme (no word for the session)', () => {
    expect(fileStem('2026-12-08', '17:30', 'Syötä ja liiku')).toBe('2026-12-08-1730-syota-ja-liiku');
    expect(fileStem('2026-12-08', '17:30', 'Träning / plan')).toBe('2026-12-08-1730-traning-plan');
    expect(fileStem('2026-12-08', '', 'Syötöt')).toBe('2026-12-08-syotot');
    expect(fileStem('2026-12-08', '18:00', '  ')).toBe('2026-12-08-1800');
    expect(fileStem('2026-12-08')).toBe('2026-12-08');
  });
});

describe('slugify and image file names', () => {
  it('a phone image is named by its place and what it shows', () => {
    expect(imageFileName(0, 'Yleiskuva', 'harjoitus')).toBe('01-yleiskuva.png');
    expect(imageFileName(1, 'Rondo 4v1 – ääkköset!', 'harjoitus')).toBe('02-rondo-4v1-aakkoset.png');
    expect(imageFileName(11, '???', 'harjoitus')).toBe('12-harjoitus.png');
    expect(slugify('A'.repeat(60))).toHaveLength(40);
  });
});

/**
 * The owner's case (2026-12-10): a harjoite was split across pages - its
 * "Vaikeuta" continued at the top of the next page. Blocks never split.
 * @critical
 */
describe('paginateBlocks: a block is never split', () => {
  const layout = { top: (p: number) => (p === 0 ? 300 : 100), bottom: 1000, gap: 20 };

  it('moves a whole block to the next page when it does not fit what is left', () => {
    // Block 0 fills 300 -> 800; block 1 (400) would cross the bottom: it starts the next page whole.
    const { placements, pages } = paginateBlocks([{ h: 500 }, { h: 400 }, { h: 300 }], layout);
    expect(placements[1]).toMatchObject({ page: 1, y: 100 });
    expect(placements[2]).toMatchObject({ page: 1, y: 520 });
    expect(pages).toBe(2);
  });

  it('a block taller than a page stands alone at a page top; newPage always starts one', () => {
    const { placements, pages } = paginateBlocks([{ h: 100 }, { h: 2000 }, { h: 50 }, { h: 50, newPage: true }], layout);
    expect(placements.map((p) => [p.page, p.y])).toEqual([
      [0, 300],
      [1, 100],
      [2, 100],
      [3, 100],
    ]);
    expect(pages).toBe(4);
  });

});

describe('the PDF grid and running order (mock-up ottelulehti-a)', () => {
  it('stripWidths: widths by minutes, none narrower than its minimum; null when they cannot fit', () => {
    const w = stripWidths([15, 15, 20, 5, 15], 1000, 10, 100)!;
    expect(w.reduce((sum, x) => sum + x, 0) + 40).toBeCloseTo(1000);
    expect(w[3]).toBe(100);
    expect(w[2]).toBeGreaterThan(w[0]);
    expect(w[0]).toBeCloseTo(w[1]);
    expect(stripWidths([10, 10, 10], 400, 10, [50, 200, 50])![1]).toBe(200);
    expect(stripWidths(Array(12).fill(10), 1000, 10, 100)).toBeNull();
  });

  it('gridPages: page 1 up to 6, then up to 8 a page; the kit box last, on a page of its own only when it does not fit', () => {
    expect(gridPages(4, true, () => true)).toEqual({ counts: [4], kitPage: 0 });
    expect(gridPages(6, true, () => true)).toEqual({ counts: [6], kitPage: 0 });
    expect(gridPages(8, true, () => true)).toEqual({ counts: [6, 2], kitPage: 1 });
    expect(gridPages(15, false, () => true)).toEqual({ counts: [6, 8, 1], kitPage: null });
    expect(gridPages(6, true, () => false)).toEqual({ counts: [6, 0], kitPage: 1 });
    expect(gridPages(0, true, () => true)).toEqual({ counts: [0], kitPage: 0 });
  });
});

/** Bug (owner 2026-12-10): a PDF detail page's column started with a divider line. */
describe('detailColumns: a column starts with its heading, never a divider', () => {
  const item = (over: Partial<Parameters<typeof detailColumns>[0]> = {}) => ({
    paragraphs: ['Do this.', 'Then that.'],
    points: ['Look up'],
    pointsHeading: 'Painopisteet',
    adaptations: [
      { label: 'Helpota', text: 'Bigger area' },
      { label: 'Vaikeuta', text: 'Two touches' },
    ],
    equipment: ['4 kartiota'],
    ...over,
  });
  const firstIsClean = (col: ReturnType<typeof detailColumns>['left']) => col.length === 0 || col[0].kind !== 'head' || !col[0].rule;

  it('the right column starts with Helpota (no rule); the later headings part with a rule', () => {
    const { left, right } = detailColumns(item(), 'Välineet');
    expect(right[0]).toEqual({ kind: 'head', label: 'Helpota', rule: false });
    expect(right.filter((p) => p.kind === 'head').map((p) => p.kind === 'head' && p.rule)).toEqual([false, true, true]);
    // The points' heading under the instructions keeps its rule.
    expect(left.map((p) => p.kind)).toEqual(['paragraph', 'paragraph', 'head', 'point']);
    expect(left[2]).toEqual({ kind: 'head', label: 'Painopisteet', rule: true });
  });

  /** O10: Tekninen / Taktinen sisältö follow Painopisteet in the left column, each under its heading. */
  it('the other lists follow Painopisteet, each with its heading and a rule', () => {
    const { left } = detailColumns(item({ moreLists: [{ heading: 'Tekninen sisältö', points: ['T1'] }, { heading: 'Taktinen sisältö', points: ['K1'] }] }), 'Välineet');
    expect(left.map((p) => (p.kind === 'head' ? p.label : p.kind))).toEqual(['paragraph', 'paragraph', 'Painopisteet', 'point', 'Tekninen sisältö', 'point', 'Taktinen sisältö', 'point']);
    // With no Painopisteet the first list heads the column after the instructions.
    const only = detailColumns(item({ paragraphs: [], points: [], moreLists: [{ heading: 'Taktinen sisältö', points: ['K1'] }] }), 'Välineet').left;
    expect(only[0]).toEqual({ kind: 'head', label: 'Taktinen sisältö', rule: false });
  });

  it('without instructions the left column starts with Painopisteet, not a divider; any mix starts clean', () => {
    expect(detailColumns(item({ paragraphs: [] }), 'Välineet').left[0]).toEqual({ kind: 'head', label: 'Painopisteet', rule: false });
    const cases = [
      item({ paragraphs: [], adaptations: [] }),
      item({ adaptations: [], equipment: [] }),
      item({ points: [], adaptations: [{ label: 'Vaikeuta', text: 'x' }] }),
      item({ paragraphs: [], points: [], adaptations: [], equipment: ['1 maali'] }),
    ];
    for (const c of cases) {
      const cols = detailColumns(c, 'Välineet');
      expect(firstIsClean(cols.left)).toBe(true);
      expect(firstIsClean(cols.right)).toBe(true);
    }
    expect(detailColumns(item({ adaptations: [], equipment: [] }), 'Välineet').right).toEqual([]);
  });
});

describe('keyFrameIndex (#33)', () => {
  it('the frame with the most arrows; the first on a tie', () => {
    const base = drill().diagram!;
    const one = { kind: 'pass' as const, from: [0, 0] as [number, number], to: [1, 1] as [number, number] };
    expect(keyFrameIndex({ ...base, arrows: [one], phases: [{ at: {}, arrows: [one, one] }, { at: {}, arrows: [] }] })).toBe(1);
    expect(keyFrameIndex({ ...base, arrows: [one], phases: [{ at: {}, arrows: [one] }] })).toBe(0);
    expect(keyFrameIndex(base)).toBe(0);
  });

  it('stepsLayout: three frames to a row (four frames in one row), inside the width', () => {
    const three = stepsLayout(3, 968, 1, 18);
    expect(three.cols).toBe(3);
    expect(three.w * 3 + 18 * 2).toBeCloseTo(968);
    expect(three.h).toBeCloseTo(three.w);
    expect(stepsLayout(4, 968, 0.5, 18)).toMatchObject({ cols: 4 });
    // Five and six (up to six frames, phase 1): rows of three.
    expect(stepsLayout(5, 968, 0.5, 18)).toMatchObject({ cols: 3 });
    expect(stepsLayout(6, 968, 0.5, 18)).toMatchObject({ cols: 3 });
  });
});

/** r35 rules 19-20 (T21): a rasti set is ONE part section and ONE overview row; its equipment adds up. */
describe('rasti sets in the share', () => {
  const lib: Record<string, Pick<Drill, 'category' | 'equipment'>> = {
    k: { category: 'other', equipment: [{ type: 'kartiota', quantity: 6 }] },
    p: { category: 'other', equipment: [{ type: 'pallo / pelaaja', quantity: 1 }, { type: 'kartiota', quantity: 4 }] },
    g: { category: 'other', equipment: [{ type: 'kartiota', quantity: 8 }] },
  };
  const set = { rasti: { section: 's1', groups: 3 } };
  const blocks = (): ActivityBlock[] => [
    drillBlock('r1', { drillId: 'k', minutes: 10, title: 'Rasti A', ...set }),
    drillBlock('r2', { drillId: 'k', minutes: 10, title: 'Rasti B', ...set }),
    drillBlock('r3', { drillId: 'p', minutes: 10, title: 'Rasti C', ...set }),
    drillBlock('game', { drillId: 'g', minutes: 20, title: 'Peli' }),
  ];

  it('a set becomes one part section ("Rasti N", the set\'s span, the minutes of a round) and one overview row', () => {
    const m = buildShareModel(input(session({ startTime: '17:30', blocks: blocks() }), { drillInfo: (id) => lib[id] }));
    expect(m.sections).toHaveLength(2);
    const part = m.sections[0];
    expect(part.kind).toBe('part');
    if (part.kind !== 'part') return;
    expect(part.heading).toBe('Stations · 17:30–18:00');
    expect(part.how).toBe('3 rounds × 10 min · groups rotate');
    expect(part.leads).toBeNull();
    expect(part.items.map((i) => [i.context, i.slot, i.minutes])).toEqual([
      ['Station 1', '17:30–18:00', 10],
      ['Station 2', '17:30–18:00', 10],
      ['Station 3', '17:30–18:00', 10],
    ]);
    expect(m.timeline.filter((r) => !r.end).map((r) => [r.clock, r.label, r.minutes])).toEqual([
      ['17:30', 'Stations', 30],
      ['18:00', 'Peli', 20],
    ]);
  });

  it('the rastit\'s counts add up (set up at the same time); per-player amounts count with the group', () => {
    // 12 players, 3 groups of 4: the set needs 6 + 6 + 4 = 16 cones and 4 balls; the game alone 8 cones.
    const m = buildShareModel(input(session({ startTime: '17:30', expectedCount: 12, blocks: blocks() }), { drillInfo: (id) => lib[id] }));
    expect(m.equipment).toEqual(['4 palloa', '16 kartiota']);
    // The other drills still take the max: a 20-cone game wins over the set's 16.
    const big: typeof lib = { ...lib, g: { category: 'other', equipment: [{ type: 'kartiota', quantity: 20 }] } };
    const m2 = buildShareModel(input(session({ startTime: '17:30', expectedCount: 12, blocks: blocks() }), { drillInfo: (id) => big[id] }));
    expect(m2.equipment).toEqual(['4 palloa', '20 kartiota']);
  });
});

/** "Mukaan kentälle" (owner 2026-12-10): the library drills' equipment, each thing at its largest quantity. */
describe('the equipment summary', () => {
  const library: Record<string, Pick<Drill, 'category' | 'playersMin' | 'playersMax' | 'equipment'>> = {
    d1: { category: 'finishing', playersMin: 4, playersMax: 12, equipment: [{ type: 'kartiota', quantity: 6 }, { type: 'palloa', quantity: 6 }] },
    d2: { category: 'other', equipment: [{ type: 'Kartiota ', quantity: 10 }, { type: 'liiviä', quantity: 4, color: 'red' }, { type: 'liiviä', quantity: 2, color: 'blue' }] },
    d3: { category: 'rondo', equipment: [{ type: 'pikkumaalia', quantity: 4 }, { type: '', quantity: 3 }, { type: 'x', quantity: 0 }] },
  };
  const model = (blocks: ActivityBlock[]) => buildShareModel(input(session({ blocks }), { drillInfo: (id) => library[id] }));

  it('lists every thing once, at the largest quantity any harjoite needs', () => {
    const m = model([drillBlock('a', { drillId: 'd1' }), drillBlock('b', { drillId: 'd2' }), drillBlock('c', { drillId: 'd3' })]);
    // Balls first, then cones, goals and bibs; "Kartiota " is the same thing as "kartiota"; colours merge.
    expect(m.equipment).toEqual(['6 palloa', '10 kartiota', '4 pikkumaalia', '4 liiviä']);
  });

  /** The owner (2026-12-10): "1 pallo / pelaaja" and "8 palloa" are one row, "14 palloa (1 / pelaaja)". */
  it('mergeEquipment: per-player amounts count with the players; singular / plural / case are one thing', () => {
    const src = (...equipment: { type: string; quantity: number }[]) => ({ equipment });
    const lists = [
      src({ type: 'pallo / pelaaja', quantity: 1 }, { type: 'kartiota', quantity: 10 }),
      src({ type: 'maali', quantity: 1 }, { type: 'palloa', quantity: 8 }, { type: 'Kartio', quantity: 1 }),
      src({ type: 'Maalia', quantity: 2 }, { type: 'kartiota / kolmio', quantity: 3 }),
    ];
    expect(mergeEquipment(lists, 14, 'fi')).toEqual(['14 palloa (1 / pelaaja)', '15 kartiota (3 / kolmio)', '2 maalia']);
    // Without a player count the fixed count stays; what could not be counted is a note on the same row.
    expect(mergeEquipment(lists, null, 'fi')).toEqual(['8 palloa (+1 / pelaaja)', '10 kartiota (+3 / kolmio)', '2 maalia']);
    // A larger fixed count wins.
    expect(mergeEquipment([src({ type: 'pallo / pari', quantity: 1 }), src({ type: 'palloa', quantity: 10 })], 12, 'fi')).toEqual(['10 palloa']);
    expect(mergeEquipment([src({ type: 'ball per player', quantity: 1 }, { type: 'cones', quantity: 4 }), src({ type: 'Cone', quantity: 1 }, { type: 'goal', quantity: 1 })], 10, 'en')).toEqual([
      '10 balls (1 / player)',
      '4 cones',
      '1 goal',
    ]);
    expect(['kartiota', 'kartiot', 'palloa', 'maalia', 'liiviä', 'liiviä (2 väriä)'].map((x) => equipmentKey(x, 'fi'))).toEqual([
      'kartio',
      'kartio',
      'pallo',
      'maali',
      'liivi',
      'liivi',
    ]);
  });

  /** Bug report 2026-12-10 (the owner's 5-drill practice): "10 palloa" + "2 palloa / ruutu" were two rows. */
  it('mergeEquipment: "/ ruutu" counts with the drill\'s own group size; one that cannot be counted is a note, never a second row', () => {
    const lists = [
      { equipment: [{ type: 'kartiota', quantity: 4 }, { type: 'palloa', quantity: 2 }] },
      { equipment: [{ type: 'kartiota / kolmio', quantity: 3 }, { type: 'pallo / kolmio', quantity: 1 }] },
      { equipment: [{ type: 'kartiota / ruutu', quantity: 4 }, { type: 'liivi / ruutu', quantity: 1 }, { type: 'palloa / ruutu', quantity: 2 }], groupSize: drillGroupSize('Rondo 4v1') },
      { equipment: [{ type: 'maali', quantity: 1 }, { type: 'kartiota', quantity: 3 }, { type: 'palloa', quantity: 8 }] },
      { equipment: [{ type: 'maali', quantity: 1 }, { type: 'pikkumaalia', quantity: 2 }, { type: 'liiviä', quantity: 8 }, { type: 'palloa', quantity: 10 }] },
    ];
    expect(drillGroupSize('Rondo 4v1')).toBe(5);
    expect(drillGroupSize('4v4 + vastahyökkäysmaalit')).toBe(8);
    expect(drillGroupSize('Syöttökolmio')).toBeUndefined();
    // 14 players: 3 squares of 5, 5 triangles of 3.
    expect(mergeEquipment(lists, 14, 'fi')).toEqual(['10 palloa', '15 kartiota (3 / kolmio)', '1 maali', '2 pikkumaalia', '8 liiviä']);
    // No player count: one row each, the per-unit amounts as notes.
    expect(mergeEquipment(lists, null, 'fi')).toEqual([
      '10 palloa (+1 / kolmio, +2 / ruutu)',
      '4 kartiota (+3 / kolmio, +4 / ruutu)',
      '1 maali',
      '2 pikkumaalia',
      '8 liiviä (+1 / ruutu)',
    ]);
    // A unit with no size anywhere ("/ ryhmä" in a drill without "NvM"): a note too.
    expect(mergeEquipment([{ equipment: [{ type: 'palloa', quantity: 10 }, { type: 'palloa / ryhmä', quantity: 2 }] }], 14, 'fi')).toEqual(['10 palloa (+2 / ryhmä)']);
    // Only per-unit, uncounted: as written.
    expect(mergeEquipment([{ equipment: [{ type: 'palloa / ryhmä', quantity: 2 }] }], 14, 'fi')).toEqual(['2 palloa / ryhmä']);
  });

  /** P (owner 2026-12-10): fixed types merge with older text rows; the multiplier is in the count; per player counts with the team. */
  it('fixed types: one row per type with the older text rows, the groups already counted, per player with the team size', () => {
    const lib: Record<string, Pick<Drill, 'category' | 'equipment'> & { name?: string }> = {
      d1: {
        category: 'technical',
        equipment: [
          { type: 'kartiota', kind: 'cone', quantity: 12, auto: true, groups: 3 },
          { type: 'pallo / pelaaja', kind: 'ball', quantity: 1, perPlayer: true, groups: 3 },
        ],
      },
      d2: { category: 'rondo', equipment: [{ type: 'Kartiot', quantity: 8 }, { type: 'palloa', quantity: 6 }, { type: 'liivisarja', quantity: 2 }] },
      d3: { category: 'game', equipment: [{ type: 'pikkumaalia', kind: 'goal_small', quantity: 4 }, { type: 'liiviä (2 väriä)', quantity: 8 }, { type: 'liivi', kind: 'bib', quantity: 6 }] },
    };
    const m = buildShareModel(
      input(session({ expectedCount: 14, blocks: [drillBlock('a', { drillId: 'd1' }), drillBlock('b', { drillId: 'd2' }), drillBlock('c', { drillId: 'd3' })] }), {
        drillInfo: (id) => lib[id],
      }),
    );
    // "Kartiot" and the fixed cone are one row; "liiviä (2 väriä)" and the fixed bib too; 14 players x 1 ball.
    expect(m.equipment).toEqual(['14 palloa (1 / pelaaja)', '12 kartiota', '4 pikkumaalia', '2 liivisarja', '8 liiviä']);
    const a = m.sections.flatMap((x) => (x.kind === 'item' ? [x.item] : []))[0];
    expect(a.equipment).toEqual(['12 kartiota', '1 pallo / pelaaja']);
  });

  it("the band's team line: the team's name, with the age group when the name lacks it", () => {
    expect(teamLabel('FC Esimerkki', 'P10')).toBe('FC Esimerkki P10');
    expect(teamLabel('FC Esimerkki P10', 'P10')).toBe('FC Esimerkki P10');
    // The same age under its other name is not said twice.
    expect(teamLabel('FC Esimerkki P10', 'U10')).toBe('FC Esimerkki P10');
    expect(teamLabel(undefined, 'P10')).toBe('P10');
    expect(teamLabel(' ', undefined)).toBeNull();
  });

  it("each harjoite gets its own equipment, type and player count; 'other' is not shown", () => {
    const m = model([drillBlock('a', { drillId: 'd1' }), drillBlock('b', { drillId: 'd2' })]);
    const [a, b] = m.sections.flatMap((x) => (x.kind === 'item' ? [x.item] : []));
    expect(a).toMatchObject({ equipment: ['6 kartiota', '6 palloa'], category: 'finishing', players: '4–12 players' });
    expect(b.category).toBeUndefined();
    expect(b.players).toBeUndefined();
  });

  it('a bare block or an unknown drill adds nothing; no library, no list', () => {
    const bare: ActivityBlock = { id: 'brk', type: 'activity', phase: 'main', minutes: 5, drillId: 'd1', title: 'Drinks' };
    expect(model([bare, drillBlock('x', { drillId: 'gone' })]).equipment).toEqual([]);
    expect(buildShareModel(input(session({ blocks: [drillBlock('a', { drillId: 'd1' })] }))).equipment).toEqual([]);
  });
});

/** Shared drawing: which page / image each text went to, in which font, with a fixed text width (20 px a character). */
const renderOpts = (asked: DrillDiagram[] = []) => ({
  pageLabel: (n: number, total: number) => `${n}/${total}`,
  phasesLabel: (n: number) => `${n} phases`,
  diagramImage: (d: DrillDiagram) => {
    asked.push(d);
    return { image: document.createElement('canvas'), aspect: 1 };
  },
});
const withTexts = <T,>(run: () => HTMLCanvasElement[], extra?: () => T) => {
  const seen: { text: string; ctx: CanvasRenderingContext2D; font: string; x: number }[] = [];
  const fillText = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText').mockImplementation(function (this: CanvasRenderingContext2D, text: string, x: number) {
    seen.push({ text: String(text), ctx: this, font: this.font, x });
  });
  const measureText = jest
    .spyOn(CanvasRenderingContext2D.prototype, 'measureText')
    .mockImplementation((text: string) => ({ width: text.length * 20 }) as TextMetrics);
  try {
    const canvases = run();
    const ctxs = canvases.map((c) => c.getContext('2d'));
    const texts = seen.map((x) => ({ text: x.text, font: x.font, x: x.x, page: ctxs.indexOf(x.ctx) }));
    return { canvases, texts, extra: extra?.() };
  } finally {
    fillText.mockRestore();
    measureText.mockRestore();
  }
};
/** The px size in a canvas font string ("italic 800 46px X"). */
const pxOf = (font: string) => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 0);
const drillBlock = (id: string, extra: Partial<ActivityBlock> = {}): ActivityBlock => ({
  id,
  type: 'activity',
  phase: 'main',
  minutes: 15,
  drillId: null,
  title: `Drill ${id}`,
  diagram: drill().diagram,
  description: `About ${id}.`,
  coachingPoints: [`Point ${id}`],
  ...extra,
});
const long = (tag: string, n: number) => Array.from({ length: n }, (_, k) => `Pass and move to the next cone ${tag}${k}.`).join(' ');

/**
 * r35 T21 (verifier, must-fix): a rasti set is ONE group in its place in the grid - its heading right above
 * its rastit, in plan order - in the PDF and the overview image; no heading left over under the grid or on a
 * page of its own.
 * @critical
 */
describe('rasti sets in the share grid', () => {
  const set = (section: string) => ({ drillId: 'lib', rasti: { section, groups: 2 } });
  const plan = (sets: 1 | 2): ActivityBlock[] => [
    drillBlock('warm', { minutes: 10, drillId: 'lib' }),
    drillBlock('r1', { minutes: 8, ...set('s1') }),
    drillBlock('r2', { minutes: 8, ...set('s1') }),
    ...(sets === 2
      ? [drillBlock('q1', { minutes: 6, ...set('s2') }), drillBlock('q2', { minutes: 6, ...set('s2') })]
      : []),
    drillBlock('game', { minutes: 15 }),
  ];
  const kitInfo = { drillInfo: () => ({ category: 'rondo' as const, equipment: [{ type: 'kartiota', quantity: 4 }] }) };
  const drawn = (run: () => HTMLCanvasElement[]) => {
    const seen: { text: string; y: number; ctx: CanvasRenderingContext2D }[] = [];
    const fillText = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText').mockImplementation(function (this: CanvasRenderingContext2D, text: string, _x: number, y: number) {
      seen.push({ text: String(text), y, ctx: this });
    });
    const measureText = jest.spyOn(CanvasRenderingContext2D.prototype, 'measureText').mockImplementation((text: string) => ({ width: text.length * 8 }) as TextMetrics);
    try {
      const canvases = run();
      const ctxs = canvases.map((c) => c.getContext('2d'));
      return { canvases, texts: seen.map((x) => ({ text: x.text, y: x.y, page: ctxs.indexOf(x.ctx) })) };
    } finally {
      fillText.mockRestore();
      measureText.mockRestore();
    }
  };
  /** Where a text is drawn on page `page`, top to bottom (the running order strip draws names too). */
  const ys = (texts: { text: string; y: number; page: number }[], text: string, page = 0) => texts.filter((x) => x.page === page && x.text === text).map((x) => x.y);
  const lastY = (texts: { text: string; y: number; page: number }[], text: string, page = 0) => Math.max(...ys(texts, text, page));

  const checkInPlace = (texts: { text: string; y: number; page: number }[], model: ReturnType<typeof buildShareModel>, sets: 1 | 2) => {
    const heads = model.sections.flatMap((x) => (x.kind === 'part' ? [x] : []));
    expect(heads).toHaveLength(sets);
    for (const h of heads) {
      // Each heading and its rounds line are drawn exactly once, on the grid page (page 0).
      expect(texts.filter((x) => x.text === h.heading).map((x) => x.page)).toEqual([0]);
      expect(texts.filter((x) => x.text === h.how).map((x) => x.page)).toEqual([0]);
    }
    const kitY = lastY(texts, 'Take to the pitch');
    const head1 = ys(texts, heads[0].heading)[0];
    // The warm-up's tile is above set 1's heading; set 1's rastit right under it; the kit box below everything.
    expect(lastY(texts, 'Drill warm')).toBeLessThan(head1);
    expect(lastY(texts, 'Drill r1')).toBeGreaterThan(head1);
    expect(lastY(texts, 'Drill r2')).toBeGreaterThan(head1);
    expect(head1).toBeLessThan(kitY);
    if (sets === 2) {
      const head2 = ys(texts, heads[1].heading)[0];
      expect(head2).toBeGreaterThan(lastY(texts, 'Drill r2'));
      expect(lastY(texts, 'Drill q1')).toBeGreaterThan(head2);
      expect(head2).toBeLessThan(lastY(texts, 'Drill game'));
    } else expect(lastY(texts, 'Drill game')).toBeGreaterThan(lastY(texts, 'Drill r2'));
  };

  it.each([1, 2] as const)('the PDF: %i set(s) grouped in place on page 1, no page of headings', (sets) => {
    const model = buildShareModel(input(session({ startTime: '17:30', blocks: plan(sets) }), kitInfo));
    const { texts, canvases } = drawn(() => renderSharePages(model, renderOpts()));
    // Page 1 (the grid), then one harjoite a page - nothing else.
    expect(canvases).toHaveLength(1 + plan(sets).length);
    checkInPlace(texts, model, sets);
  });

  it.each([1, 2] as const)('the overview image: %i set(s) grouped in place, nothing left under the grid', (sets) => {
    const model = buildShareModel(input(session({ startTime: '17:30', blocks: plan(sets) }), kitInfo));
    const { texts } = drawn(() => [[...phoneImageCanvases(model, renderOpts())][0].canvas]);
    checkInPlace(texts, model, sets);
  });
});

/** @critical The PDF (mock-ups ottelulehti-a / -b): page 1 the whole practice, then one harjoite a page, whole. */
describe('the PDF (#8, owner 2026-12-10: the Ottelulehti mock-ups)', () => {
  const pagesOf = (blocks: ActivityBlock[], extra: Partial<TrainingSession> = {}) =>
    withTexts(() => renderSharePages(buildShareModel(input(session({ blocks, ...extra }))), renderOpts()));

  it('A4 portrait pages; page 1 has the band, the running order, every tile and the kit box; then one harjoite a page', () => {
    const blocks = ['a', 'b', 'c', 'd'].map((id) => drillBlock(id, { drillId: 'lib' }));
    const { texts, canvases } = withTexts(() =>
      renderSharePages(
        buildShareModel(input(session({ blocks }), { drillInfo: () => ({ category: 'rondo', equipment: [{ type: 'kartiota', quantity: 4 }] }) })),
        renderOpts(),
      ),
    );
    expect(canvases.every((c) => c.width === PDF_PAGE.w && c.height === PDF_PAGE.h)).toBe(true);
    expect(PDF_PAGE.h / PDF_PAGE.w).toBeCloseTo(Math.SQRT2, 2);
    expect(canvases).toHaveLength(1 + 4);
    const page0 = texts.filter((x) => x.page === 0).map((x) => x.text);
    // The running order and the tiles: every name twice, every number twice; the kit box.
    for (const id of ['a', 'b', 'c', 'd']) expect(page0.filter((x) => x === `Drill ${id}`)).toHaveLength(2);
    for (const n of ['1', '2', '3', '4']) expect(page0.filter((x) => x === n)).toHaveLength(2);
    expect(page0).toEqual(expect.arrayContaining(['Take to the pitch', '4 kartiota']));
    // One harjoite a page, in order.
    ['a', 'b', 'c', 'd'].forEach((id, i) => expect(texts.filter((x) => x.text === `About ${id}.`).map((x) => x.page)).toEqual([i + 1]));
  });

  it('more than 6 harjoitteet: the grid goes on to page 2 (before the details); every tile shows', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const { texts, canvases } = pagesOf(ids.map((id) => drillBlock(id)));
    expect(canvases).toHaveLength(2 + 8);
    const tilePage = (id: string) => texts.filter((x) => x.text === `Drill ${id}` && x.page < 2).map((x) => x.page);
    expect(tilePage('f')).toEqual([0, 0]);
    expect(tilePage('g')).toEqual([0, 1]);
    expect(tilePage('h')).toEqual([0, 1]);
    expect(texts.find((x) => x.text === 'About a.')!.page).toBe(2);
  });

  it("the mock-up's sizes: body 14.5 px, points 14 px, Helpota 14 px on its 794 px page; inside the margins", () => {
    const { texts } = pagesOf([drillBlock('a', { easier: 'Easier a', harder: 'Harder a' })], { coachIds: ['c1'] });
    const scale = PDF_PAGE.w / 794;
    const size = (t: string) => pxOf(texts.find((x) => x.text === t)!.font) / scale;
    expect(size('About a.')).toBeCloseTo(14.5, 0);
    expect(size('Point a')).toBeCloseTo(14, 0);
    expect(size('Easier a')).toBeCloseTo(14, 0);
    for (const t of ['About a.', 'Point a', 'Easier a']) expect(texts.find((x) => x.text === t)!.x).toBeGreaterThanOrEqual(44 * scale - 1);
    // The band names the coaches; the length is not repeated there.
    expect(texts.find((x) => x.text === 'Coaches: Matti')!.page).toBe(0);
    expect(texts.some((x) => x.text === 'Length 15 min')).toBe(false);
  });

  it("the owner's case: a long harjoite stays whole on its page; a huge one is drawn smaller and cut with \"…\"", () => {
    const blocks = [
      drillBlock('a', { description: long('A', 3) }),
      drillBlock('b', { description: long('B', 6), easier: `Easier ${long('E', 2)}`, harder: `Harder ${long('H', 2)}` }),
      drillBlock('c', { description: long('C', 400) }),
    ];
    const { texts } = pagesOf(blocks);
    const scale = PDF_PAGE.w / 794;
    const bHead = texts.filter((x) => x.text === 'Drill b').map((x) => x.page).pop()!;
    for (const tag of ['B', 'E', 'H']) {
      expect(new Set(texts.filter((x) => x.text.includes(`${tag}0`) && x.page > 0).map((x) => x.page))).toEqual(new Set([bHead]));
    }
    expect(texts.find((x) => x.text === 'Harder')!.page).toBe(bHead);
    const cLines = texts.filter((x) => /C\d+/.test(x.text) && x.page > 0);
    expect(new Set(cLines.map((x) => x.page)).size).toBe(1);
    expect(cLines[cLines.length - 1].text.endsWith('…')).toBe(true);
    // Drawn smaller first (to 80 %), never below that; a merely long one keeps the size.
    expect(pxOf(cLines[0].font) / scale).toBeLessThan(14.5);
    expect(pxOf(cLines[0].font) / scale).toBeGreaterThanOrEqual(14.5 * 0.8 - 0.5);
    expect(pxOf(texts.find((x) => x.text.includes('A0') && x.page > 0)!.font) / scale).toBeCloseTo(14.5, 0);
  });

  it('a phased drill: the tile shows its key frame with the phase badge; the details add every frame', () => {
    const one = { kind: 'pass' as const, from: [10, 10] as [number, number], to: [30, 10] as [number, number] };
    const diagram: DrillDiagram = {
      ...drill().diagram!,
      objects: [{ id: 'o1', type: 'ball' as const, x: 12, y: 12 }],
      phases: [
        { at: { a1: { x: 34, y: 50 } }, arrows: [one, one] },
        { at: { a1: { x: 50, y: 80 } }, arrows: [] },
      ],
    };
    const asked: DrillDiagram[] = [];
    const { texts } = withTexts(() => renderSharePages(buildShareModel(input(session({ blocks: [drillBlock('p', { diagram })] }))), renderOpts(asked)));
    expect(texts.filter((x) => x.text === '3 phases')).toHaveLength(1);
    expect(texts.filter((x) => x.text === 'phase')).toHaveLength(3);
    // Frames are drawn once each per size (the key frame big; all three small, the tile's among them).
    expect(asked.map((d) => d.players[0].x).sort()).toEqual([10, 34, 34, 50]);
    expect(asked.every((d) => !(d as object).hasOwnProperty('phases'))).toBe(true);
  });
});

/** @critical The phone images: an overview, then one image per harjoite, never cut. */
describe('the phone images (owner 2026-12-10: one image per harjoite)', () => {
  const images = (s: TrainingSession) => {
    const labels: string[] = [];
    const out = withTexts(() => [...phoneImageCanvases(buildShareModel(input(s)), renderOpts())].map((img) => (labels.push(img.label), img.canvas)));
    return { ...out, labels };
  };

  it('the overview first, then one image per harjoite in order; a bare block is in the overview only', () => {
    const blocks = [drillBlock('a'), { id: 'brk', type: 'activity' as const, phase: 'main' as const, minutes: 5, drillId: null, title: 'Drinks' }, drillBlock('b'), drillBlock('c')];
    const { labels, texts, canvases } = images(session({ blocks }));
    expect(labels).toEqual(['Overview', 'Drill a', 'Drill b', 'Drill c']);
    expect(canvases.every((c) => c.width === SHARE_PAGE.w)).toBe(true);
    expect(texts.filter((x) => x.text === 'Drinks').map((x) => x.page)).toEqual([0]);
    expect(texts.filter((x) => x.text === '2 / 3').map((x) => x.page)).toEqual([2]);
    for (const [i, id] of ['a', 'b', 'c'].entries()) {
      expect(new Set(texts.filter((x) => x.text === `About ${id}.`).map((x) => x.page))).toEqual(new Set([i + 1]));
    }
  });

  /**
   * Owner round 2 (2026-12-10): the first image is the whole practice the way the PDF's
   * page 1 shows it (the band, the running order strip, every picture in the grid, the kit).
   * @critical
   */
  it('the overview image is the PDF page 1 at the phone width; with more harjoitteet than page 1 holds it grows, all on it', () => {
    const small = session({ blocks: [drillBlock('a'), drillBlock('b'), drillBlock('c')] });
    const { texts, canvases } = images(small);
    const pdf = withTexts(() => [...sharePageCanvases(buildShareModel(input(small)), renderOpts())]);
    // The same words in the same order as the PDF page 1 (its footer's page number aside), scaled to the phone width.
    const words = (list: { text: string; page: number }[]) => list.filter((x) => x.page === 0).map((x) => x.text);
    const pdfPage1 = words(pdf.texts).filter((w) => w !== '1/1');
    expect(words(texts).slice(0, pdfPage1.length - 1)).toEqual(pdfPage1.slice(0, -1));
    expect(canvases[0].width).toBe(SHARE_PAGE.w);
    expect(canvases[0].height).toBe(Math.round(PDF_PAGE.h * (SHARE_PAGE.w / PDF_PAGE.w)));

    // Eleven harjoitteet do not fit page 1: the image is taller and every one of them is on it.
    const ids = 'abcdefghijk'.split('');
    const many = images(session({ blocks: ids.map((id) => drillBlock(id)) }));
    expect(many.canvases[0].height).toBeGreaterThan(canvases[0].height);
    for (const id of ids) expect(many.texts.some((x) => x.page === 0 && x.text.includes(`Drill ${id}`))).toBe(true);
    expect(many.labels).toHaveLength(12);
  });

  it('as tall as the content; a very long harjoite is drawn smaller and cut with "…", never split', () => {
    const { canvases, texts } = images(session({ blocks: [drillBlock('a'), drillBlock('b', { description: long('L', 300) })] }));
    expect(canvases).toHaveLength(3);
    expect(canvases[1].height).toBeLessThan(canvases[2].height);
    expect(canvases[2].height).toBeLessThanOrEqual(PHONE_MAX_H);
    const lines = texts.filter((x) => /L\d+/.test(x.text));
    expect(new Set(lines.map((x) => x.page))).toEqual(new Set([2]));
    expect(lines[lines.length - 1].text.endsWith('…')).toBe(true);
    // The points after the long text are still there.
    expect(texts.some((x) => x.page === 2 && x.text === 'Point b')).toBe(true);
  });

  it('clampTexts cuts at the line limit with "…" and leaves the rest out', () => {
    const measureText = jest
      .spyOn(CanvasRenderingContext2D.prototype, 'measureText')
      .mockImplementation((text: string) => ({ width: text.length * 10 }) as TextMetrics);
    const ctx = document.createElement('canvas').getContext('2d')!;
    try {
      expect(clampTexts(ctx, ['short', 'also short'], 200, 5)).toEqual(['short', 'also short']);
      const out = clampTexts(ctx, ['one two three four five six seven eight nine ten', 'gone'], 100, 2);
      expect(out).toHaveLength(1);
      expect(out[0].endsWith('…')).toBe(true);
      expect(wrapText(ctx, out[0], 100)).toHaveLength(2);
    } finally {
      measureText.mockRestore();
    }
  });
});

/** Route arrows and pen strokes: the still board (painted into the PDF / images) draws them. */
describe('the still board in the shared pictures', () => {
  it('pen strokes and route arrows reach the still board', () => {
    const diagram: DrillDiagram = {
      ...drill().diagram!,
      arrows: [{ kind: 'drib', from: [10, 90], to: [10, 10], via: [[16, 60], [4, 40]] }],
      drawings: [{ points: [[30, 30], [40, 34], [50, 30]], color: 'red', w: 2 }],
    };
    const { container } = render(React.createElement(DrillDiagramBoard, { diagram, width: 300, still: true, grass: false }));
    const stroke = container.querySelector('[data-testid="diagram-drawing"]');
    expect(stroke).toHaveAttribute('data-color', 'red');
    expect(stroke!.querySelector('path')!.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+ C/);
    expect(container.querySelector('[data-testid="diagram-arrow"]')).toHaveAttribute('data-via', '2');
  });
});

/**
 * C6 (match style): a neutral / joker wears the yellow bib - a disc nothing else on the board is
 * coloured like (the ball is white, cones orange-red), so it reads as a player without a ring.
 */
describe('the neutral player on the board (C6)', () => {
  it('draws the neutral yellow, unlike either team, on the editor board and the still one', () => {
    const diagram: DrillDiagram = {
      ...drill().diagram!,
      players: [
        { id: 'a', x: 10, y: 10, side: 'A' },
        { id: 'n', x: 20, y: 20, side: 'N', label: 'J' },
      ],
    };
    for (const still of [false, true]) {
      const { container, unmount } = render(React.createElement(DrillDiagramBoard, { diagram, width: 300, still, grass: false }));
      const discs = [...container.querySelectorAll('[data-testid="diagram-player"] [data-testid="player-disc"]')];
      expect(discs.map((d) => d.getAttribute('fill'))).toEqual(['#f4f6f9', '#facc15']);
      unmount();
    }
  });
});

/**
 * The match view style on every training picture (owner-approved r6c): the teams, the goalkeepers,
 * the sizes, white arrows - and orange only for actions (the selection), never for an item.
 * @critical
 */
describe('training pictures in the match view style (r6c)', () => {
  const board = (): DrillDiagram => ({
    ...drill().diagram!,
    area: 'half',
    players: [
      { id: 'a', x: 10, y: 20, side: 'A', label: '6' },
      { id: 'b', x: 30, y: 40, side: 'B', label: '4' },
      { id: 'ka', x: 34, y: 90, side: 'A', gk: true, label: '1' },
      { id: 'kb', x: 34, y: 4, side: 'B', gk: true, label: '1' },
      { id: 'n', x: 50, y: 60, side: 'N' },
    ],
    objects: [
      { id: 'c', type: 'cone', x: 20, y: 30 },
      { id: 'ball', type: 'ball', x: 12, y: 24 },
    ],
    arrows: [
      { kind: 'pass', from: [10, 20], to: [30, 40] },
      { kind: 'run', from: [30, 40], to: [40, 60] },
      { kind: 'drib', from: [50, 60], to: [60, 80] },
    ],
    zones: [],
    texts: [],
  });
  const players = (c: HTMLElement) => [...c.querySelectorAll('[data-testid="diagram-player"]')] as SVGGElement[];
  const disc = (p: Element) => p.querySelector('[data-testid="player-disc"]')!.getAttribute('fill');
  const label = (p: Element) => p.querySelector('[data-testid="diagram-player-label"]')?.getAttribute('fill');

  /** Owner r16: no shadow; every disc has a contrast edge (navy on a light disc, white on a dark one). */
  it('team A is a white disc with a navy number and edge; team B a navy disc with a white edge and number; the neutral yellow', () => {
    for (const still of [false, true]) {
      const { container, unmount } = render(React.createElement(DrillDiagramBoard, { diagram: board(), width: 400, still, grass: false }));
      const [a, b, , , n] = players(container);
      const edge = (p: Element) => p.querySelector('[data-testid="player-edge"]');
      expect(disc(a)).toBe(TEAM_A);
      expect(label(a)).toBe(NAVY);
      expect(edge(a)).toHaveAttribute('stroke', NAVY);
      expect(disc(b)).toBe(NAVY);
      expect(edge(b)).toHaveAttribute('stroke', '#ffffff');
      expect(label(b)).toBe('#ffffff');
      expect(disc(n)).toBe(NEUTRAL);
      expect(edge(n)).toHaveAttribute('stroke', NAVY);
      // No shadow under a disc: the disc and its edge only (plus the number).
      expect([...a.querySelectorAll('circle')].map((c) => c.getAttribute('data-testid'))).toEqual(['player-disc', 'player-edge']);
      unmount();
    }
  });

  it('a goalkeeper is a pink disc ringed in its own team\'s colour', () => {
    const { container } = render(React.createElement(DrillDiagramBoard, { diagram: board(), width: 400, grass: false }));
    const [, , ka, kb] = players(container);
    for (const [gk, team] of [[ka, TEAM_A], [kb, NAVY]] as const) {
      expect(gk).toHaveAttribute('data-gk', 'true');
      expect(disc(gk)).toBe(GK_COLOR);
      expect(gk.querySelector('[data-testid="player-gk-ring"]')).toHaveAttribute('stroke', team);
    }
  });

  it('the normal disc: ~36 px on the editor\'s half pitch, ~32 px on its full pitch; still pictures a little bolder', () => {
    // The editor's boards on a 412 px phone: a turned half pitch ~508 px long side, a full pitch ~398 px wide.
    expect(boardDiscRadius(508, false, 'half') * 2).toBeCloseTo(36, 0);
    expect(boardDiscRadius(398, false, 'full') * 2).toBeCloseTo(32, 0);
    expect(boardDiscRadius(300, true, 'half')).toBeCloseTo(300 * 0.0354 * 1.15, 5);
    // Never too small to hit on the editor; never too large on a big screen.
    expect(boardDiscRadius(100, false, 'half')).toBe(12);
    expect(boardDiscRadius(2000, false, 'full')).toBe(26);
    const { container } = render(React.createElement(DrillDiagramBoard, { diagram: board(), width: 508, grass: false }));
    expect(Number(players(container)[0].getAttribute('data-r'))).toBeCloseTo(boardDiscRadius(508, false, 'half'), 1);
  });

  it('the arrows are white with a soft shadow (the run dashed); the cones orange-red', () => {
    const { container } = render(React.createElement(DrillDiagramBoard, { diagram: board(), width: 400, grass: false }));
    const arrows = [...container.querySelectorAll('[data-testid="diagram-arrow"]')];
    expect(arrows).toHaveLength(3);
    for (const a of arrows) {
      expect(a.querySelector('[data-testid="diagram-arrow-shadow"]')).not.toBeNull();
      const stroked = [...a.querySelectorAll('path[stroke]')].filter((p) => !p.closest('[data-testid="diagram-arrow-shadow"]'));
      expect(stroked.length).toBeGreaterThan(0);
      stroked.forEach((p) => expect(p.getAttribute('stroke')).toBe('#ffffff'));
    }
    // The run is dashed, the pass solid.
    const lineOf = (a: Element) => [...a.querySelectorAll('path[stroke]')].find((p) => !p.closest('[data-testid="diagram-arrow-shadow"]'))!;
    expect(lineOf(arrows[0]).getAttribute('stroke-dasharray')).toBeNull();
    expect(lineOf(arrows[1]).getAttribute('stroke-dasharray')).toBeTruthy();
    const html = container.innerHTML;
    expect(html).toContain(CONE_COLOR);
  });

  it('orange only for actions: no item is orange until something is selected', () => {
    const colours = (c: HTMLElement) =>
      [...c.querySelectorAll('[fill], [stroke]')].flatMap((el) => [el.getAttribute('fill'), el.getAttribute('stroke')]).map((v) => (v ?? '').toLowerCase());
    for (const still of [false, true]) {
      const { container, unmount } = render(React.createElement(DrillDiagramBoard, { diagram: board(), width: 400, still, grass: false }));
      expect(colours(container)).not.toContain(ACTION);
      unmount();
    }
    const { container } = render(
      React.createElement(DrillDiagramBoard, { diagram: board(), width: 400, grass: false, selected: [{ list: 'players', index: 0 }] }),
    );
    expect(colours(container)).toContain(ACTION);
  });
});
