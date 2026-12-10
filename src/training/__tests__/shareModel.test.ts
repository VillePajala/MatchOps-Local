import React from 'react';
import { render } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { drill, session } from '../../../tests/fixtures/training';
import { buildShareModel, paragraphsOf, type ShareInput } from '../shareModel';
import { buildPdf, pdfTextString } from '../sharePdf';
import { fileStem } from '../sharePractice';
import type { DrillDiagram, GroupsBlock, TrainingSession } from '../types';
import { framesRowLayout, paginateAtoms, renderSharePages, type LayoutAtom } from '../shareRender';
import DrillDiagramBoard from '../DrillDiagramBoard';

/** Ryhmissä is hidden for now (#20); these tests cover the kept code with it on, and the hidden UI with it off. */
const mockGroups = { on: true };
jest.mock('../feature', () => ({
  ...jest.requireActual('../feature'),
  get TRAINING_GROUPS_ENABLED() {
    return mockGroups.on;
  },
}));


/** The fallback text with its {{vars}} filled in, as the app shows without a translation. */
const t = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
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
        pointsHeading: 'technical',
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
    expect(m.timeline[1]).toEqual({ clock: '17:15', label: 'In groups: Rondo 4v1, Passing gates' });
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
      { clock: '17:00', label: 'Warm-up' },
      { clock: '17:15', label: 'In groups: Rondo 4v1, Passing gates' },
      { clock: '17:35', label: 'In groups: Finishing, 1v1' },
      { clock: '17:51', label: 'Final game 5v5' },
      { clock: '18:11', label: 'End' },
    ]);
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
      pointsHeading: 'Technical content',
      points: ['Open body shape'],
    });
    expect(partA.items[0].diagram).not.toBeNull();
    // Model A: the second harjoite starts after the first.
    expect(partA.items[1].clock).toBe('17:25');
    const final = m.sections[3];
    expect(final.kind === 'item' && final.item.pointsHeading).toBe('Goals');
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
  it('a safe file name from the localized prefix and the date', () => {
    expect(fileStem('Harjoitus', '2026-12-08')).toBe('harjoitus-2026-12-08');
    expect(fileStem('Träning / plan', '2026-12-08')).toBe('traning-plan-2026-12-08');
    expect(fileStem('', '2026-12-08')).toBe('practice-2026-12-08');
  });
});

/**
 * Design review S1: the PDF and the images never break inside a harjoite
 * that fits in a column - its picture, instructions and points stay together.
 */
describe('paginateAtoms', () => {
  const layout = { cols: 2, colTop: (page: number) => (page === 0 ? 200 : 100), bottom: 1000 };
  const drillAtoms = (group: number, heights: number[]): LayoutAtom[] => [
    ...heights.map((h, i) => ({ h, group, keepWithNext: i === 0 })),
    { h: 20, group, spacer: true },
  ];
  const where = (placements: ReturnType<typeof paginateAtoms>['placements'], index: number) =>
    placements.find((p) => p.index === index);

  /** @critical */
  it('moves a whole drill to the next column when it does not fit where it would start', () => {
    // Drill 1 fills most of the first column (200 -> 820); drill 2 (300 high) would cross the bottom.
    const atoms = [...drillAtoms(1, [60, 400, 160]), ...drillAtoms(2, [60, 160, 80])];
    const { placements, pages } = paginateAtoms(atoms, layout);
    const second = [4, 5, 6].map((i) => where(placements, i)!);
    expect(second.every((p) => p.page === 0 && p.col === 1)).toBe(true);
    expect(second[0].y).toBe(200);
    expect(pages).toBe(1);
  });

  it('a drill that fits goes on in the same column, and a drill taller than a column still breaks', () => {
    const atoms = [...drillAtoms(1, [60, 100]), ...drillAtoms(2, [60, 500, 500])];
    const { placements } = paginateAtoms(atoms, layout);
    // Drill 2 starts right under drill 1 (it could not fit whole in any column).
    expect(where(placements, 3)).toMatchObject({ page: 0, col: 0, y: 380 });
    const cols = [3, 4, 5].map((i) => where(placements, i)!.col);
    expect(new Set(cols).size).toBeGreaterThan(1);
  });

  it('crosses to the next page from the last column, and drops space at the top of a column', () => {
    const one = { cols: 1, colTop: () => 100, bottom: 1000 };
    const atoms = [...drillAtoms(1, [60, 830]), ...drillAtoms(2, [60, 300])];
    const { placements, pages, pageBottoms } = paginateAtoms(atoms, one);
    expect(where(placements, 3)).toMatchObject({ page: 1, col: 0, y: 100 });
    // Drill 1's trailing spacer did not fit at the bottom: not placed.
    expect(where(placements, 2)).toBeUndefined();
    expect(pages).toBe(2);
    expect(pageBottoms[1]).toBe(100 + 60 + 300 + 20);
  });

  it('keeps a heading with what follows it (keepWithNext) outside drills too', () => {
    const atoms: LayoutAtom[] = [{ h: 800 }, { h: 40, keepWithNext: true }, { h: 100 }];
    const { placements } = paginateAtoms(atoms, { cols: 1, colTop: () => 100, bottom: 1000 });
    expect(where(placements, 1)).toMatchObject({ page: 1, y: 100 });
    expect(where(placements, 2)).toMatchObject({ page: 1, y: 140 });
  });
});

/**
 * #33: a phased harjoite is shared as its frames side by side, small numbered
 * pictures (1 → 2 → 3); a harjoite without phases as its one picture.
 * @critical
 */
describe('shared pictures of a phased drill (#33)', () => {
  const phasedDiagram = (): DrillDiagram => ({
    ...drill().diagram!,
    objects: [{ id: 'o1', type: 'ball' as const, x: 12, y: 12 }],
    phases: [
      { at: { a1: { x: 34, y: 50 }, o1: { x: 36, y: 52 } }, arrows: [] },
      { at: { a1: { x: 50, y: 80 } }, arrows: [] },
    ],
  });
  const withDiagram = (diagram: DrillDiagram | null) => {
    const base = session();
    const first = base.blocks.find((b) => b.type === 'activity');
    if (!first || first.type !== 'activity') throw new Error('expected a harjoite');
    return { ...base, blocks: [{ ...first, diagram }] };
  };
  const draw = (diagram: DrillDiagram | null, format: 'print' | 'phone') => {
    const asked: unknown[] = [];
    const image = document.createElement('canvas');
    const drawImage = jest.spyOn(CanvasRenderingContext2D.prototype, 'drawImage');
    const fillText = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
    try {
      renderSharePages(buildShareModel(input(withDiagram(diagram))), format, {
        pageLabel: (n, total) => `${n}/${total}`,
        diagramImage: (d) => {
          asked.push(d);
          return { image, aspect: 1 };
        },
      });
      return { asked, drawn: drawImage.mock.calls.filter((c) => c[0] === image), texts: fillText.mock.calls.map((c) => String(c[0])) };
    } finally {
      drawImage.mockRestore();
      fillText.mockRestore();
    }
  };

  it.each(['print', 'phone'] as const)('%s: one picture per frame, in a row, numbered with arrows between', (format) => {
    const { asked, drawn, texts } = draw(phasedDiagram(), format);
    expect(asked).toHaveLength(3);
    expect(asked.map((d) => (d as { players: { x: number }[] }).players[0].x)).toEqual([10, 34, 50]);
    expect(asked.every((d) => !(d as object).hasOwnProperty('phases'))).toBe(true);
    expect(drawn).toHaveLength(3);
    // Side by side: the same top, left to right, each narrower than a single picture.
    const [a, b, c] = drawn.map((call) => call.slice(1, 5) as number[]);
    expect(a[1]).toBe(b[1]);
    expect(a[0]).toBeLessThan(b[0]);
    expect(b[0]).toBeLessThan(c[0]);
    expect(texts).toEqual(expect.arrayContaining(['1', '2', '3', '→']));
  });

  it('a drill without phases is one picture, as before', () => {
    const { asked, drawn, texts } = draw(drill().diagram, 'print');
    expect(asked).toHaveLength(1);
    expect(drawn).toHaveLength(1);
    expect(texts).not.toContain('→');
  });

  /** Route arrows and pen strokes: every frame's shared picture carries them, and the still board (painted into the PDF / images) draws them. */
  it('pen strokes and route arrows reach the shared pictures of every frame', () => {
    const diagram: DrillDiagram = {
      ...phasedDiagram(),
      arrows: [{ kind: 'drib', from: [10, 90], to: [10, 10], via: [[16, 60], [4, 40]] }],
      drawings: [{ points: [[30, 30], [40, 34], [50, 30]], color: 'red', w: 2 }],
    };
    const { asked } = draw(diagram, 'print');
    expect(asked).toHaveLength(3);
    for (const d of asked as DrillDiagram[]) expect(d.drawings).toEqual(diagram.drawings);
    expect((asked[0] as DrillDiagram).arrows[0].via).toHaveLength(2);
    // What sharePractice renders off-screen and paints onto the page.
    const { container } = render(React.createElement(DrillDiagramBoard, { diagram: asked[0] as DrillDiagram, width: 300, still: true }));
    const stroke = container.querySelector('[data-testid="diagram-drawing"]');
    expect(stroke).toHaveAttribute('data-color', 'red');
    expect(stroke!.querySelector('path')!.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+ C/);
    expect(container.querySelector('[data-testid="diagram-arrow"]')).toHaveAttribute('data-via', '2');
  });

  it('framesRowLayout: equal pictures inside the width, no taller than allowed', () => {
    const row = framesRowLayout(3, 900, 1, 1000, 200, 30);
    expect(row.h).toBeLessThanOrEqual(200);
    expect(row.lefts).toHaveLength(3);
    expect(row.lefts[2] + row.w).toBeLessThanOrEqual(900 + 0.001);
    expect(row.lefts[1] - row.lefts[0]).toBeCloseTo(row.w + 30);
    const wide = framesRowLayout(4, 968, 1.36, 1210, 900, 48);
    expect(wide.w * 4 + 48 * 3).toBeCloseTo(968);
  });
});

/** S2: a phone image never ends in the middle of a short paragraph; the paragraph moves on whole. */
describe('phone images keep a short paragraph together (S2)', () => {
  const sentence = 'Pass and move to the next cone.';
  const drillBlock = (id: string, description: string) => ({
    id,
    type: 'activity' as const,
    phase: 'main' as const,
    minutes: 15,
    drillId: null,
    title: `Drill ${id}`,
    diagram: drill().diagram,
    description,
  });
  const pagesOfTexts = (s: TrainingSession) => {
    const fillText = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
    try {
      const canvases = renderSharePages(buildShareModel(input(s)), 'phone', {
        pageLabel: (n, total) => `${n}/${total}`,
        diagramImage: () => ({ image: document.createElement('canvas'), aspect: 1 }),
      });
      const ctxs = canvases.map((c) => c.getContext('2d'));
      return fillText.mock.calls.map((c, i) => ({ text: String(c[0]), page: ctxs.indexOf(fillText.mock.contexts[i] as CanvasRenderingContext2D) }));
    } finally {
      fillText.mockRestore();
    }
  };

  it('a paragraph that would cross the page end starts on the next image instead', () => {
    // A fixed text width, so lines wrap the same on every machine (20 px a character).
    const measureText = jest
      .spyOn(CanvasRenderingContext2D.prototype, 'measureText')
      .mockImplementation((text: string) => ({ width: text.length * 20 }) as TextMetrics);
    try {
      for (let shift = 0; shift < 3; shift++) {
        // Four paragraphs of 3-5 sentences (each sentence tagged P<paragraph>.<n>): one of them meets the page end.
        const paragraphs = Array.from({ length: 4 }, (_, k) =>
          Array.from({ length: 3 + ((k + shift) % 3) }, (_, j) => `${sentence} P${k}.${j}`).join(' '),
        );
        const texts = pagesOfTexts(session({ blocks: [drillBlock('a', paragraphs.join('\n\n'))] }));
        const pagesOf = (k: number) => new Set(texts.filter((x) => x.text.includes(`P${k}.`)).map((x) => x.page));
        const pages = paragraphs.map((_, k) => pagesOf(k));
        expect(pages.every((p) => p.size === 1)).toBe(true);
        // The text did go on to a second image (the case being tested).
        expect(Math.max(...pages.map((p) => [...p][0]))).toBe(1);
      }
    } finally {
      measureText.mockRestore();
    }
  });
});

/** C6: a neutral / joker is a white disc like the ball - it carries a ring so it reads as a player. */
describe('the neutral player on the board (C6)', () => {
  it('draws a ring inside a neutral player only, on the editor board and the still one', () => {
    const diagram: DrillDiagram = {
      ...drill().diagram!,
      players: [
        { id: 'a', x: 10, y: 10, side: 'A' },
        { id: 'n', x: 20, y: 20, side: 'N', label: 'J' },
      ],
    };
    for (const still of [false, true]) {
      const { container, unmount } = render(React.createElement(DrillDiagramBoard, { diagram, width: 300, still }));
      const players = [...container.querySelectorAll('[data-testid="diagram-player"]')];
      expect(players.map((p) => !!p.querySelector('[data-testid="player-neutral-ring"]'))).toEqual([false, true]);
      unmount();
    }
  });
});
