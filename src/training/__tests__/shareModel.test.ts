import React from 'react';
import { render } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { drill, session } from '../../../tests/fixtures/training';
import { buildShareModel, paragraphsOf, type ShareInput } from '../shareModel';
import { buildPdf, pdfTextString } from '../sharePdf';
import { fileStem, imageFileName, slugify } from '../sharePractice';
import type { ActivityBlock, DrillDiagram, GroupsBlock, TrainingSession } from '../types';
import {
  SHARE_SPECS,
  chooseTileGrid,
  clampTexts,
  framesRowLayout,
  keyFrameIndex,
  paginateBlocks,
  phoneImageCanvases,
  renderSharePages,
  splitTiles,
  wrapText,
} from '../shareRender';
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
describe('paginateBlocks: a harjoite is never split', () => {
  const layout = { cols: 2, colTop: () => 100, bottom: 1000, gap: 20 };

  it('moves a whole block to the next column when it does not fit what is left', () => {
    // Block 0 fills 100 -> 700; block 1 (400) would cross the bottom: it starts the next column whole.
    const { placements, pages } = paginateBlocks([600, 400, 300], layout);
    expect(placements[1]).toMatchObject({ page: 0, col: 1, y: 100 });
    expect(placements[2]).toMatchObject({ page: 0, col: 1, y: 520 });
    expect(pages).toBe(1);
  });

  it('crosses to the next page from the last column', () => {
    const { placements, pages } = paginateBlocks([800, 800, 800], layout);
    expect(placements.map((p) => [p.page, p.col])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
    expect(pages).toBe(2);
  });

  it('a block as tall as a whole column stands alone at a column top; numbering starts at firstPage', () => {
    const { placements, pages } = paginateBlocks([100, 900, 50], { ...layout, firstPage: 1 });
    expect(placements[1]).toMatchObject({ page: 1, col: 1, y: 100 });
    expect(placements[2]).toMatchObject({ page: 2, col: 0, y: 100 });
    expect(pages).toBe(2);
  });
});

describe('the quick reference grid', () => {
  const FULL = 0.68;
  it('chooses the columns that make the smallest picture biggest', () => {
    // Four tall (full-pitch) pictures on an A4 landscape area: side by side beats 2 x 2.
    const four = chooseTileGrid([FULL, FULL, FULL, FULL], 2159, 1300, 100, 30);
    expect(four.cols).toBe(4);
    const square = chooseTileGrid([1, 1, 1, 1], 2159, 1300, 100, 30);
    expect(square.size).toBeGreaterThan(0);
    expect(square.cols * square.rows).toBeGreaterThanOrEqual(4);
  });

  it('as many tiles a page as keep the pictures big; the rest go on to the next page', () => {
    const area = (page: number) => ({ width: 2159, height: page === 0 ? 1100 : 1300 });
    expect(splitTiles(Array(6).fill(1), area, 100, 30, 380)).toEqual([6]);
    const many = splitTiles(Array(20).fill(1), area, 100, 30, 380);
    expect(many.reduce((s, n) => s + n, 0)).toBe(20);
    expect(many.length).toBeGreaterThan(1);
    many.forEach((n, p) => {
      const start = many.slice(0, p).reduce((s, x) => s + x, 0);
      expect(chooseTileGrid(Array(n).fill(1).slice(start - start), area(p).width, area(p).height, 100, 30).size).toBeGreaterThanOrEqual(380);
    });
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
});

/** Shared drawing: which page / image each text went to, with a fixed text width (20 px a character). */
const renderOpts = (asked: DrillDiagram[] = []) => ({
  pageLabel: (n: number, total: number) => `${n}/${total}`,
  phaseLabel: (n: number, total: number) => `Phase ${n}/${total}`,
  diagramImage: (d: DrillDiagram) => {
    asked.push(d);
    return { image: document.createElement('canvas'), aspect: 1 };
  },
});
const withTexts = <T,>(run: () => HTMLCanvasElement[], extra?: () => T) => {
  const fillText = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
  const measureText = jest
    .spyOn(CanvasRenderingContext2D.prototype, 'measureText')
    .mockImplementation((text: string) => ({ width: text.length * 20 }) as TextMetrics);
  try {
    const canvases = run();
    const ctxs = canvases.map((c) => c.getContext('2d'));
    const texts = fillText.mock.calls.map((c, i) => ({ text: String(c[0]), page: ctxs.indexOf(fillText.mock.contexts[i] as CanvasRenderingContext2D) }));
    return { canvases, texts, extra: extra?.() };
  } finally {
    fillText.mockRestore();
    measureText.mockRestore();
  }
};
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

/** @critical The PDF: page 1 is the quick reference; then every harjoite whole on one page. */
describe('the PDF (#8, owner 2026-12-10)', () => {
  it('page 1 shows every harjoite as a numbered tile; the details follow', () => {
    const s = session({ blocks: [drillBlock('a'), drillBlock('b'), drillBlock('c'), drillBlock('d')] });
    const { texts } = withTexts(() => renderSharePages(buildShareModel(input(s)), renderOpts()));
    for (const id of ['a', 'b', 'c', 'd']) {
      const pages = texts.filter((x) => x.text === `Drill ${id}`).map((x) => x.page);
      // On page 1 (the timeline and the tile) and once in the details.
      expect(pages.filter((p) => p === 0).length).toBeGreaterThanOrEqual(1);
      expect(pages.filter((p) => p > 0)).toHaveLength(1);
    }
    expect(texts.filter((x) => x.page === 0).map((x) => x.text)).toEqual(expect.arrayContaining(['1', '2', '3', '4']));
  });

  it("the owner's case: a harjoite whose text overflows the column moves on whole, and a huge one is drawn to fit", () => {
    const blocks = [
      drillBlock('a', { description: long('A', 30) }),
      drillBlock('b', { description: long('B', 12), easier: `Easier ${long('E', 3)}`, harder: `Harder ${long('H', 3)}` }),
      drillBlock('c', { description: long('C', 400) }),
      drillBlock('d'),
    ];
    const { texts } = withTexts(() => renderSharePages(buildShareModel(input(session({ blocks }))), renderOpts()));
    for (const tag of ['A', 'B', 'E', 'H', 'C']) {
      const pages = new Set(texts.filter((x) => x.page > 0 && x.text.includes(`${tag}0`)).map((x) => x.page));
      expect(pages.size).toBe(1);
    }
    // B's Vaikeuta is on the same page as B's head.
    const bHead = texts.find((x) => x.page > 0 && x.text === 'Drill b')!.page;
    expect(texts.filter((x) => x.text.includes('H0') || x.text === 'Harder').every((x) => x.page === bHead)).toBe(true);
    // The huge one ends with "…" (its text was cut, never continued).
    const cLines = texts.filter((x) => x.page > 0 && /C\d+/.test(x.text));
    expect(cLines[cLines.length - 1].text.endsWith('…')).toBe(true);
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
    expect(texts.filter((x) => x.text === 'Phase 2/3').length).toBeGreaterThanOrEqual(2);
    // Frames are drawn once each per size (key frame big; all three small).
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
    expect(canvases).toHaveLength(4);
    expect(texts.filter((x) => x.text === 'Drinks').map((x) => x.page)).toEqual([0]);
    expect(texts.filter((x) => x.text === '2/3').some((x) => x.page === 2)).toBe(true);
    // Each harjoite's own text is on its own image only (plus its tile on the overview).
    for (const [i, id] of ['a', 'b', 'c'].entries()) {
      expect(new Set(texts.filter((x) => x.text === `About ${id}.`).map((x) => x.page))).toEqual(new Set([i + 1]));
    }
  });

  it('as tall as the content; a very long harjoite is drawn smaller and cut with "…", never split', () => {
    const { canvases, texts } = images(session({ blocks: [drillBlock('a'), drillBlock('b', { description: long('L', 300) })] }));
    expect(canvases).toHaveLength(3);
    expect(canvases[1].height).toBeLessThan(canvases[2].height);
    expect(canvases[2].height).toBeLessThanOrEqual(SHARE_SPECS.phone.h);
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

  it('framesRowLayout: equal pictures inside the width, no taller than allowed', () => {
    const row = framesRowLayout(3, 900, 1, 1000, 200, 30);
    expect(row.h).toBeLessThanOrEqual(200);
    expect(row.lefts).toHaveLength(3);
    expect(row.lefts[2] + row.w).toBeLessThanOrEqual(900 + 0.001);
    expect(row.lefts[1] - row.lefts[0]).toBeCloseTo(row.w + 30);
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
