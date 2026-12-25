/**
 * The steps editor's model (Issue #1270 PR 3): concept -> editor drawing -> concept.
 */
import { readFileSync } from 'fs';
import path from 'path';
import {
  LONG_BALL_BEND,
  diagramAtFrame,
  diagramEditorReducer,
  duplicateFrame,
  foldFrame,
  tweenFrames,
  frameCount,
  hitTest,
  initialEditorState,
  keptZoneAt,
  zoneLabelY,
  ballHolderAt,
  type DiagramEditorState,
} from '@/training/diagram';
import { normalizeDrillDiagram, type DrillDiagram } from '@/training/types';
import { BUILT_IN_COLLECTIONS } from '../builtInPlaybooks';
import { FUTSAL_CONCEPT_COURT } from '../conceptDiagram';
import { conceptSaveCheck, conceptToEditor, editorToConcept, keepOf, stepTeaching, newConceptDraft, newConceptPlayers } from '../conceptEditorModel';
import { lintConceptMotion } from '../lintMotion';
import { PATH_MATCH_TOLERANCE, planMotion, stepEnd } from '../motion';
import { conceptDrillDiagram } from '../conceptToDrill';
import { OWN_CONCEPT_BODY_MAX_BYTES, ownConceptBodyBytes } from '../ownConcepts';
import { resolveStep } from '../resolveStep';
import { LINT_DISC_RADIUS, lintConcept, validateConcept } from '../validateConcept';
import type { Concept } from '../types';

const pepoConcepts = (): Concept[] => {
  const doc = JSON.parse(readFileSync(path.join(process.cwd(), 'content/playbook/pepo-8v8.json'), 'utf8')) as { concepts: unknown[] };
  return doc.concepts.map((raw) => {
    const v = validateConcept(raw);
    if (!v.ok) throw new Error(v.errors.join('; '));
    return v.concept;
  });
};

const fieldsOf = (c: Concept) => ({ title: c.title, phase: c.phase, question: c.question });
const roundTrip = (c: Concept) => editorToConcept(c, conceptToEditor(c), fieldsOf(c));
/** The editor's reducer over a concept's drawing (concept mode). */
const editorOf = (c: Concept): DiagramEditorState => initialEditorState(conceptToEditor(c), c.sport === 'futsal' ? 'futsal' : 'soccer', { concept: true });
const run = (s: DiagramEditorState, ...actions: Parameters<typeof diagramEditorReducer>[1][]) => actions.reduce(diagramEditorReducer, s);

const ALL: Array<{ book: string; concept: Concept }> = [
  ...BUILT_IN_COLLECTIONS.flatMap((b) => b.concepts.map((concept) => ({ book: b.id, concept }))),
  ...pepoConcepts().map((concept) => ({ book: 'pepo-8v8', concept })),
];

const SIMPLE: Concept = {
  id: 'own_simple',
  title: 'Kolmio',
  phase: 'Hyökkääminen',
  format: '5v5',
  version: 1,
  players: [
    { id: 'mv', side: 'us', role: 'gk', start: [34, 92] },
    { id: 'a', side: 'us', start: [20, 70] },
    { id: 'b', side: 'us', start: [48, 70] },
    { id: 'x', side: 'opp', start: [34, 50] },
  ],
  steps: [
    { title: 'Pallo maalivahdilla', text: 'Laidat leveälle.', ball: 'mv', arrows: [{ kind: 'pass', from: 'mv', to: 'a' }] },
    { title: 'Syöttö laidalle', text: 'A ottaa pallon.', ball: 'a', positions: { b: [52, 60] }, arrows: [{ kind: 'run', from: 'b', to: [52, 50] }] },
    { title: 'Juoksu', text: 'B juoksee.', positions: { b: [52, 50] } },
  ],
};

describe('conceptEditorModel', () => {
  /**
   * Criterion 1: every built-in and PePo concept opened in the editor and saved without an edit comes
   * back deep-equal (the marks the editor cannot draw yet are kept untouched).
   * @critical
   */
  it.each(ALL.map((e) => [`${e.book}/${e.concept.id}`, e.concept] as const))('round trips %s deep-equal', (_name, concept) => {
    expect(roundTrip(concept)).toEqual(concept);
  });

  /**
   * Every frame of every concept folded back unedited (what a drag that ends where it started does)
   * loses nothing.
   * @critical
   */
  it('folds every frame of every concept back without a loss', () => {
    for (const { concept } of ALL) {
      let doc = conceptToEditor(concept);
      for (let k = 0; k < frameCount(doc); k++) doc = foldFrame(doc, k, diagramAtFrame(doc, k));
      expect(editorToConcept(concept, doc, fieldsOf(concept))).toEqual(concept);
    }
  });

  /** @critical */
  it('round trips through the editor reducer state too (frames shown, nothing edited)', () => {
    for (const { concept } of ALL.slice(0, 12)) {
      let s = editorOf(concept);
      for (let k = 0; k < frameCount(s.doc); k++) s = diagramEditorReducer(s, { type: 'frame', index: k });
      expect(editorToConcept(concept, s.doc, fieldsOf(concept))).toEqual(concept);
    }
  });

  it('a step is a frame: the titles and texts ride in the notes, one per frame', () => {
    const doc = conceptToEditor(SIMPLE);
    expect(frameCount(doc)).toBe(3);
    expect(doc.stepNotes?.map((n) => n.title)).toEqual(['Pallo maalivahdilla', 'Syöttö laidalle', 'Juoksu']);
    expect(doc.area).toBe('full');
    // The views (what the board draws) carry no notes.
    expect(diagramAtFrame(doc, 1).stepNotes).toBeUndefined();
  });

  it('the ball is a thing at its holder\'s feet, and a ball left at a player\'s feet reads as that player\'s', () => {
    const doc = conceptToEditor(SIMPLE);
    const ball = doc.objects.find((o) => o.type === 'ball');
    expect(ball).toBeDefined();
    // Moved in frame 2 (the holder changed to "a").
    expect(doc.phases?.[0].at[ball!.id!]).toBeDefined();
    const out = roundTrip(SIMPLE);
    expect(out.steps[1].ball).toBe('a');
  });

  it('a player moved in a step is written as that step\'s move; one moved back is not repeated', () => {
    let s = editorOf(SIMPLE);
    s = run(s, { type: 'frame', index: 2 });
    const bIndex = s.diagram.players.findIndex((p) => p.id === 'b');
    s = run(s, { type: 'select', refs: [{ list: 'players', index: bIndex }] }, { type: 'dragStart' }, { type: 'dragMove', dx: 4, dy: 0 }, { type: 'dragEnd' });
    const out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
    expect(out.steps[2].positions?.b).toEqual([56, 50]);
    expect(validateConcept(out).ok).toBe(true);
    // The other steps are as they were.
    expect(out.steps[0]).toEqual(SIMPLE.steps[0]);
    expect(out.steps[1]).toEqual(SIMPLE.steps[1]);
  });

  it('a ball carried by its holder in a drag stays that player\'s ball', () => {
    let s = editorOf(SIMPLE);
    s = run(s, { type: 'frame', index: 1 });
    const aIndex = s.diagram.players.findIndex((p) => p.id === 'a');
    s = run(s, { type: 'select', refs: [{ list: 'players', index: aIndex }] }, { type: 'dragStart' }, { type: 'dragMove', dx: -6, dy: -5 }, { type: 'dragEnd' });
    const out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
    expect(out.steps[1].positions?.a).toEqual([14, 65]);
    expect(resolveStep(out, 1).ball?.holder).toBe('a');
  });

  it('a pass drawn from a player to a player is written with their ids', () => {
    let s = editorOf(SIMPLE);
    s = run(s, { type: 'frame', index: 2 });
    const a = s.diagram.players.find((p) => p.id === 'a')!;
    const b = s.diagram.players.find((p) => p.id === 'b')!;
    s = run(s, { type: 'drawArrow', kind: 'pass', from: [a.x, a.y], to: [b.x, b.y] });
    const out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
    expect(out.steps[2].arrows).toEqual([{ kind: 'pass', from: 'a', to: 'b' }]);
  });

  /**
   * Criterion 5: undo restores a deleted step with its title and text.
   * @critical
   */
  it('add, duplicate, move and delete a step carry its note; undo brings a deleted step back with its words', () => {
    let s = editorOf(SIMPLE);
    // "+" after step 1: a blank step 2, everyone where they stood.
    s = run(s, { type: 'addFrame' });
    expect(frameCount(s.doc)).toBe(4);
    expect(s.frame).toBe(1);
    expect(s.doc.stepNotes?.[1]).toEqual({ title: '', text: '' });
    expect(s.doc.stepNotes?.[2].title).toBe('Syöttö laidalle');
    // Duplicate step 3 ("Syöttö laidalle"): the copy has its words and arrows.
    s = run(s, { type: 'frame', index: 2 }, { type: 'duplicateFrame' });
    expect(frameCount(s.doc)).toBe(5);
    expect(s.doc.stepNotes?.[3].title).toBe('Syöttö laidalle');
    expect(s.diagram.arrows).toHaveLength(1);
    // Move the copy one place later.
    s = run(s, { type: 'moveFrame', dir: 1 });
    expect(s.frame).toBe(4);
    expect(s.doc.stepNotes?.map((n) => n.title)).toEqual(['Pallo maalivahdilla', '', 'Syöttö laidalle', 'Juoksu', 'Syöttö laidalle']);
    // Delete "Juoksu" (frame 4), then undo.
    s = run(s, { type: 'frame', index: 3 }, { type: 'removeFrame' });
    expect(s.doc.stepNotes?.map((n) => n.title)).toEqual(['Pallo maalivahdilla', '', 'Syöttö laidalle', 'Syöttö laidalle']);
    s = run(s, { type: 'undo' });
    expect(s.doc.stepNotes?.[3]).toMatchObject({ title: 'Juoksu', text: 'B juoksee.' });
    expect(frameCount(s.doc)).toBe(5);
  });

  it('at most six steps', () => {
    let s = editorOf(SIMPLE);
    for (let i = 0; i < 6; i++) s = run(s, { type: 'addFrame' });
    expect(frameCount(s.doc)).toBe(6);
    expect(s.doc.stepNotes).toHaveLength(6);
  });

  /** Criterion 5: each OK in a step sheet is one undo entry. */
  it('a step note change is one undo step', () => {
    let s = editorOf(SIMPLE);
    s = run(s, { type: 'stepNote', index: 0, note: { ...s.doc.stepNotes![0], title: 'Uusi otsikko' } });
    s = run(s, { type: 'stepNote', index: 0, note: { ...s.doc.stepNotes![0], text: 'Uusi teksti' } });
    expect(s.doc.stepNotes?.[0]).toMatchObject({ title: 'Uusi otsikko', text: 'Uusi teksti' });
    s = run(s, { type: 'undo' });
    expect(s.doc.stepNotes?.[0]).toMatchObject({ title: 'Uusi otsikko', text: 'Laidat leveälle.' });
    s = run(s, { type: 'undo' });
    expect(s.doc.stepNotes?.[0].title).toBe('Pallo maalivahdilla');
    // An edit of the picture after it keeps the note (the frame's view never overwrites it).
    s = run(s, { type: 'stepNote', index: 0, note: { ...s.doc.stepNotes![0], title: 'X' } }, { type: 'nudge', dx: 1, dy: 0 });
    expect(s.doc.stepNotes?.[0].title).toBe('X');
  });

  it('a duplicated step copies its note deep (editing the copy leaves the original)', () => {
    const doc = conceptToEditor(SIMPLE);
    const r = duplicateFrame(doc, 0);
    if (!r.ok) throw new Error('no');
    expect(r.diagram.stepNotes?.[1]).toEqual(doc.stepNotes?.[0]);
    expect(r.diagram.stepNotes?.[1]).not.toBe(doc.stepNotes?.[0]);
  });

  it('deleting a player removes its marks in every step (kept ones too) and the concept stays valid', () => {
    const concept = ALL.find((e) => e.concept.steps.some((s) => (s.highlights ?? []).length > 0 && (s.zones ?? []).some((z) => z.kind === 'poly')))!.concept;
    const target = concept.steps.flatMap((s) => s.zones ?? []).find((z) => z.kind === 'poly');
    if (!target || target.kind !== 'poly') throw new Error('fixture');
    const gone = target.ids[0];
    let s = editorOf(concept);
    const index = s.diagram.players.findIndex((p) => p.id === gone);
    s = run(s, { type: 'select', refs: [{ list: 'players', index }] }, { type: 'deleteSelected' });
    const out = editorToConcept(concept, s.doc, fieldsOf(concept));
    expect(out.players.some((p) => p.id === gone)).toBe(false);
    expect(validateConcept(out).ok).toBe(true);
    expect(JSON.stringify(out.steps)).not.toContain(`"${gone}"`);
  });

  it('the step\'s rings and its kept marks draw at the frame\'s places', () => {
    const concept = ALL.find((e) => (e.concept.steps[0].highlights ?? []).length > 0)!.concept;
    const doc = conceptToEditor(concept);
    const t = stepTeaching(doc, 0);
    expect(t.highlights).toEqual(concept.steps[0].highlights);
    expect(t.conceptZones).toBe(true);
    expect(keepOf(doc.stepNotes?.[0]).src).toBe(0);
  });

  it('a zone drawn in the editor belongs to its step; "In every step" writes it into every step and it opens shared again', () => {
    let s = editorOf(SIMPLE);
    s = run(s, { type: 'drawZone', tool: 'zone_rect', from: [10, 10], to: [30, 30] });
    let out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
    expect(out.steps[0].zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }]);
    expect(out.steps[1].zones).toBeUndefined();
    s = run(s, { type: 'setZone', patch: { step: false } });
    out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
    for (const step of out.steps) expect(step.zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }]);
    const again = conceptToEditor(out);
    expect(again.zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }]);
    expect(again.stepNotes?.every((n) => n.zones === undefined)).toBe(true);
    expect(editorToConcept(out, again, fieldsOf(out))).toEqual(out);
  });

  describe('a new concept', () => {
    it.each([
      ['5v5', undefined, 10],
      ['8v8', undefined, 16],
      ['11v11', undefined, 22],
      ['5v5', 'futsal', 10],
    ] as const)('%s %s has its players and passes the checks', (format, sport, n) => {
      const draft = newConceptDraft({ id: 'own_x', title: 'Oma', phase: 'Hyökkääminen', format, sport });
      expect(draft.players).toHaveLength(n);
      expect(newConceptPlayers(format, sport).filter((p) => p.role === 'gk')).toHaveLength(2);
      const named = { ...draft, steps: [{ ...draft.steps[0], title: 'Alku' }] };
      expect(validateConcept(named).ok).toBe(true);
      expect(lintConcept(named).filter((w) => w.includes('overlap'))).toEqual([]);
      expect(roundTrip(named)).toEqual(named);
    });

    /** Criterion 8: a futsal concept opens on the 25 x 38 m concept court, with no size of its own. */
    it('a futsal concept is drawn on the concept court', () => {
      const doc = conceptToEditor(newConceptDraft({ id: 'own_f', title: 'F', phase: 'Hyökkääminen', format: '5v5', sport: 'futsal' }));
      expect(doc.court).toBe('futsal');
      expect(doc.courtSize).toBeUndefined();
      expect(FUTSAL_CONCEPT_COURT).toEqual({ w: 25, h: 38 });
    });
  });

  it('views of a drill drawing are unchanged (no notes appear for a drill)', () => {
    const drill: DrillDiagram = { v: 2, area: 'half', players: [{ id: 'p1', x: 10, y: 10, side: 'A' }], objects: [], arrows: [], zones: [], texts: [] };
    const r = duplicateFrame(drill, 0);
    if (!r.ok) throw new Error('no');
    expect(r.diagram.stepNotes).toBeUndefined();
    let s = initialEditorState(r.diagram);
    s = run(s, { type: 'addFrame' }, { type: 'removeFrame' }, { type: 'moveFrame', dir: -1 });
    expect(s.doc.stepNotes).toBeUndefined();
    expect(s.concept).toBeUndefined();
  });

  it('"Uusi vaihtoehto": a step takes step 1\'s places (players and ball) in one undo step', () => {
    let s = run(editorOf(SIMPLE), { type: 'frame', index: 2 });
    const before = s.doc;
    s = run(s, { type: 'placesFrom', from: 0 });
    const first = diagramAtFrame(s.doc, 0);
    const third = diagramAtFrame(s.doc, 2);
    expect(third.players.map((p) => [p.id, p.x, p.y])).toEqual(first.players.map((p) => [p.id, p.x, p.y]));
    expect(third.objects.find((o) => o.type === 'ball')).toMatchObject({ x: first.objects.find((o) => o.type === 'ball')?.x });
    // The step's words stay; one undo brings the places back.
    expect(s.doc.stepNotes?.[2].title).toBe('Juoksu');
    s = run(s, { type: 'undo' });
    expect(s.doc).toEqual(before);
    // Step 1 itself: nothing to take.
    const one = run(editorOf(SIMPLE), { type: 'placesFrom', from: 0 });
    expect(one.past).toHaveLength(0);
  });
});

describe('conceptSaveCheck', () => {
  const limits = { titleMax: 36, stepTitleMax: 36, textMax: 600, bodyMaxBytes: OWN_CONCEPT_BODY_MAX_BYTES, bodyBytes: ownConceptBodyBytes };
  const lints = { lint: lintConcept, motion: lintConceptMotion };
  const check = (c: Concept) => conceptSaveCheck(c, limits, lints);

  it('a concept from the library passes with no problems', () => {
    for (const { concept } of ALL) expect(check(roundTrip(concept)).problems).toEqual([]);
  });

  it('blocks: no name, no players of ours, a step without a title or with a too long one, a too long text', () => {
    expect(check({ ...SIMPLE, title: '  ' }).problems).toEqual([{ code: 'name' }]);
    expect(check({ ...SIMPLE, players: SIMPLE.players.filter((p) => p.side === 'opp'), steps: [{ title: 'A', text: '' }] }).problems).toEqual([{ code: 'noPlayers' }]);
    const steps = SIMPLE.steps.map((st, i) => (i === 1 ? { ...st, title: '' } : i === 2 ? { ...st, title: 'x'.repeat(37), text: 'y'.repeat(601) } : st));
    expect(check({ ...SIMPLE, steps }).problems).toEqual([
      { code: 'stepTitle', step: 1 },
      { code: 'stepTitleLong', step: 2, count: 37 },
      { code: 'stepTextLong', step: 2 },
    ]);
  });

  it('a picture validateConcept refuses blocks, named by its step', () => {
    const steps = SIMPLE.steps.map((st, i) => (i === 1 ? { ...st, ball: 'nobody' } : st));
    expect(check({ ...SIMPLE, steps }).problems).toEqual([{ code: 'picture', step: 1 }]);
  });

  it('too big for the store blocks', () => {
    expect(conceptSaveCheck(SIMPLE, { ...limits, bodyMaxBytes: 10 }, lints).problems).toEqual([{ code: 'tooBig' }]);
  });

  it('only warns about discs on top of each other and players running through each other', () => {
    const overlap = { ...SIMPLE, steps: SIMPLE.steps.map((st, i) => (i === 2 ? { ...st, positions: { ...st.positions, a: [52, 50] as [number, number] } } : st)) };
    const r = check(overlap);
    expect(r.problems).toEqual([]);
    expect(r.warnings).toContainEqual({ code: 'overlap', step: 2 });
    // An arrow drawn from a player without the ball is not shown to the coach.
    const noBall = { ...SIMPLE, steps: SIMPLE.steps.map((st, i) => (i === 2 ? { ...st, arrows: [{ kind: 'pass' as const, from: 'x', to: 'a' }] } : st)) };
    expect(check(noBall).warnings).toEqual([]);
  });
});


/** An own concept with every mark part 4 adds: a long ball, a press, a shot, rings, a step's own area with a word. */
const MARKS: Concept = {
  id: 'own_marks',
  title: 'Prässi ja laukaus',
  phase: 'Puolustaminen',
  format: '5v5',
  version: 1,
  players: [
    { id: 'mv', side: 'us', role: 'gk', start: [34, 92] },
    { id: 'a', side: 'us', start: [16, 70] },
    { id: 'b', side: 'us', start: [52, 62] },
    { id: 'x', side: 'opp', start: [34, 48] },
    { id: 'y', side: 'opp', start: [30, 24] },
  ],
  steps: [
    {
      title: 'Pitkä pallo',
      text: 'Maalivahti potkaisee pitkälle.',
      ball: 'mv',
      arrows: [{ kind: 'long', from: 'mv', to: 'b' }],
      zones: [{ kind: 'ellipse', cx: 52, cy: 56, rx: 8, ry: 6, label: 'Tilaa' }],
      highlights: ['b'],
    },
    {
      title: 'Prässi ja laukaus',
      text: 'X prässää, B laukoo.',
      ball: 'b',
      arrows: [
        { kind: 'press', from: 'x', to: 'b' },
        { kind: 'shot', from: 'b', to: [36, 1] },
      ],
      zones: [{ kind: 'rect', x: 20, y: 0, w: 28, h: 16, label: 'Maali' }],
      highlights: ['x'],
    },
  ],
};

describe('conceptEditorModel: the Pelikirja marks (Issue #1270 PR 4)', () => {
  /**
   * Every built-in and PePo concept opens with its long balls, presses, shots, rings and areas editable:
   * only a band, a poly or a link (and an arrow with a word) stays read-only.
   * @critical
   */
  it.each(ALL.map((e) => [`${e.book}/${e.concept.id}`, e.concept] as const))('%s opens with every arrow, ring and box/ellipse area editable', (_n, concept) => {
    const doc = conceptToEditor(concept);
    concept.steps.forEach((step, k) => {
      const note = doc.stepNotes![k];
      const keep = keepOf(note);
      expect(keep.arrows).toEqual([]);
      expect(keep.zones.every((z) => z.kind === 'band' || z.kind === 'poly' || z.kind === 'link')).toBe(true);
      expect(note.highlights).toEqual(step.highlights);
      // Drawn: every arrow of the step, its kind kept.
      expect(diagramAtFrame(doc, k).arrows.map((a) => a.kind)).toEqual((step.arrows ?? []).map((a) => a.kind));
    });
  });

  /** @critical */
  it('an own concept with every new mark round trips deep-equal, and the editor draws them', () => {
    expect(roundTrip(MARKS)).toEqual(MARKS);
    expect(validateConcept(MARKS).ok).toBe(true);
    const doc = conceptToEditor(MARKS);
    const f0 = diagramAtFrame(doc, 0);
    expect(f0.arrows).toEqual([{ kind: 'long', from: [34, 92], to: [52, 62], bend: LONG_BALL_BEND }]);
    expect(f0.zones).toEqual([{ kind: 'circle', x: 44, y: 50, w: 16, h: 12, label: 'Tilaa', step: true }]);
    expect(doc.stepNotes?.[0].highlights).toEqual(['b']);
    const f1 = diagramAtFrame(doc, 1);
    expect(f1.arrows.map((a) => a.kind)).toEqual(['press', 'shot']);
    expect(f1.zones).toEqual([{ kind: 'rect', x: 20, y: 0, w: 28, h: 16, label: 'Maali', step: true }]);
    expect(stepTeaching(doc, 1).highlights).toEqual(['x']);
  });

  describe.each(['long', 'press', 'shot'] as const)('the %s tool', (kind) => {
    const pos = (s: DiagramEditorState, id: string) => {
      const p = s.diagram.players.find((q) => q.id === id)!;
      return [p.x, p.y] as [number, number];
    };
    it('draws from a player to a player (their ids saved), moves, deletes and undoes', () => {
      let s = run(editorOf(SIMPLE), { type: 'tool', tool: kind });
      s = run(s, { type: 'drawArrow', kind, from: pos(s, 'a'), to: pos(s, 'x') });
      let out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      // A long ball is drawn with the Pelikirja's default curve and saved without a bend (the default).
      expect(out.steps[0].arrows).toEqual([SIMPLE.steps[0].arrows![0], { kind, from: 'a', to: 'x' }]);
      expect(s.diagram.arrows[1].bend).toBe(kind === 'long' ? LONG_BALL_BEND : undefined);
      expect(validateConcept(out).ok).toBe(true);
      // Moved off the players: its ends are points.
      s = run(s, { type: 'select', refs: [{ list: 'arrows', index: 1 }] }, { type: 'dragStart' }, { type: 'dragMove', dx: 0, dy: -10 }, { type: 'dragEnd' });
      out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      expect(out.steps[0].arrows?.[1]).toEqual({ kind, from: [20, 60], to: [34, 40], ...(kind === 'long' ? {} : {}) });
      // Deleted, then undone.
      s = run(s, { type: 'select', refs: [{ list: 'arrows', index: 1 }] }, { type: 'deleteSelected' });
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE)).steps[0].arrows).toEqual(SIMPLE.steps[0].arrows);
      s = run(s, { type: 'undo' });
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE)).steps[0].arrows?.[1]).toEqual({ kind, from: [20, 60], to: [34, 40] });
      s = run(s, { type: 'undo' }, { type: 'undo' });
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE))).toEqual(SIMPLE);
    });

    it('turns another arrow into this kind (and back) from its panel', () => {
      let s = run(editorOf(SIMPLE), { type: 'select', refs: [{ list: 'arrows', index: 0 }] }, { type: 'setArrow', patch: { kind } });
      // A pass turned into a long ball takes the long ball's curve (saved as the default: no bend).
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE)).steps[0].arrows).toEqual([{ kind, from: 'mv', to: 'a' }]);
      s = run(s, { type: 'undo' });
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE))).toEqual(SIMPLE);
    });
  });

  it('a long ball turned into a pass gives its curve back; a bent pass keeps its own bend', () => {
    let s = run(editorOf(MARKS), { type: 'select', refs: [{ list: 'arrows', index: 0 }] }, { type: 'setArrow', patch: { kind: 'pass' } });
    expect(editorToConcept(MARKS, s.doc, fieldsOf(MARKS)).steps[0].arrows?.[0]).toEqual({ kind: 'pass', from: 'mv', to: 'b' });
    s = run(s, { type: 'setArrow', patch: { bend: 0.4 } }, { type: 'setArrow', patch: { kind: 'long' } });
    expect(editorToConcept(MARKS, s.doc, fieldsOf(MARKS)).steps[0].arrows?.[0]).toEqual({ kind: 'long', from: 'mv', to: 'b', bend: 0.4 });
  });

  it('a long ball keeps its own bend, and a straightened one is saved straight', () => {
    const bent: Concept = { ...MARKS, steps: [{ ...MARKS.steps[0], arrows: [{ kind: 'long', from: 'mv', to: 'b', bend: -0.3 }] }, MARKS.steps[1]] };
    expect(roundTrip(bent)).toEqual(bent);
    let s = run(editorOf(MARKS), { type: 'select', refs: [{ list: 'arrows', index: 0 }] }, { type: 'setArrow', patch: { bend: 0 } });
    expect(editorToConcept(MARKS, s.doc, fieldsOf(MARKS)).steps[0].arrows).toEqual([{ kind: 'long', from: 'mv', to: 'b', bend: 0 }]);
    s = run(s, { type: 'setArrow', patch: { bend: LONG_BALL_BEND } });
    expect(editorToConcept(MARKS, s.doc, fieldsOf(MARKS)).steps[0].arrows).toEqual([{ kind: 'long', from: 'mv', to: 'b' }]);
  });

  describe('the highlight ring', () => {
    const tapPlayer = (s: DiagramEditorState, id: string) =>
      run(s, { type: 'tap', at: [0, 0], hit: { list: 'players', index: s.diagram.players.findIndex((p) => p.id === id) } });

    it('"Highlight": a press on a player puts its ring on, again takes it off - in the step shown only; each one undo step', () => {
      let s = run(editorOf(SIMPLE), { type: 'frame', index: 1 }, { type: 'tool', tool: 'highlight' });
      s = tapPlayer(s, 'b');
      expect(s.selected).toEqual([]);
      expect(s.doc.stepNotes?.[1].highlights).toEqual(['b']);
      expect(stepTeaching(s.doc, 1).highlights).toEqual(['b']);
      expect(stepTeaching(s.doc, 0).highlights).toEqual([]);
      let out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      expect(out.steps[1].highlights).toEqual(['b']);
      expect(out.steps[0].highlights).toBeUndefined();
      s = tapPlayer(s, 'x');
      s = tapPlayer(s, 'b');
      out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      expect(out.steps[1].highlights).toEqual(['x']);
      s = run(s, { type: 'undo' });
      expect(s.doc.stepNotes?.[1].highlights).toEqual(['b', 'x']);
      s = run(s, { type: 'undo' }, { type: 'undo' });
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE))).toEqual(SIMPLE);
      // A press on the grass places nothing.
      const grass = run(s, { type: 'tap', at: [30, 30], hit: null });
      expect(grass.doc).toBe(s.doc);
    });

    it('the player panel\'s ring switch does the same, and a moved player keeps it', () => {
      let s = editorOf(SIMPLE);
      s = run(s, { type: 'highlight', id: 'a' });
      expect(s.doc.stepNotes?.[0].highlights).toEqual(['a']);
      const a = s.diagram.players.findIndex((p) => p.id === 'a');
      s = run(s, { type: 'select', refs: [{ list: 'players', index: a }] }, { type: 'dragStart' }, { type: 'dragMove', dx: 2, dy: 0 }, { type: 'dragEnd' });
      expect(s.doc.stepNotes?.[0].highlights).toEqual(['a']);
      s = run(s, { type: 'highlight', id: 'nobody' });
      expect(s.doc.stepNotes?.[0].highlights).toEqual(['a']);
    });

    it('a deleted player\'s ring goes (a new player with the same id never gets it)', () => {
      let s = run(editorOf(MARKS), { type: 'frame', index: 1 });
      const x = s.diagram.players.findIndex((p) => p.id === 'x');
      s = run(s, { type: 'select', refs: [{ list: 'players', index: x }] }, { type: 'deleteSelected' });
      expect(s.doc.stepNotes?.[1].highlights).toEqual([]);
      const out = editorToConcept(MARKS, s.doc, fieldsOf(MARKS));
      expect(out.steps[1].highlights).toBeUndefined();
      expect(out.players.map((p) => p.id)).not.toContain('x');
      // Its press arrow stays where it was drawn, from the spot (a drawn arrow is not the player's).
      expect(out.steps[1].arrows?.[0]).toEqual({ kind: 'press', from: [34, 48], to: 'b' });
      expect(validateConcept(out).ok).toBe(true);
      s = run(s, { type: 'undo' });
      expect(s.doc.stepNotes?.[1].highlights).toEqual(['x']);
    });

    it('is concept mode only: a drill\'s editor ignores it', () => {
      const drill: DrillDiagram = { v: 2, area: 'half', players: [{ id: 'p1', x: 10, y: 10, side: 'A' }], objects: [], arrows: [], zones: [], texts: [] };
      let s = initialEditorState(drill);
      s = run(s, { type: 'highlight', id: 'p1' }, { type: 'tool', tool: 'highlight' }, { type: 'tap', at: [10, 10], hit: { list: 'players', index: 0 } });
      expect(s.doc).toBe(drill);
    });
  });

  describe('a step\'s own area', () => {
    it('shows only in its step; moved, given a word, made shared and back, deleted and undone', () => {
      let s = run(editorOf(SIMPLE), { type: 'frame', index: 1 }, { type: 'drawZone', tool: 'zone_circle', from: [10, 20], to: [30, 40] });
      expect(s.selected).toEqual([{ list: 'zones', index: 0 }]);
      const views = () => [0, 1, 2].map((k) => diagramAtFrame(s.doc, k).zones.length);
      expect(views()).toEqual([0, 1, 0]);
      expect(s.doc.zones).toEqual([]);
      // Moved: only in its step.
      s = run(s, { type: 'dragStart', hit: { list: 'zones', index: 0 } }, { type: 'dragMove', dx: 4, dy: 0 }, { type: 'dragEnd' });
      expect(diagramAtFrame(s.doc, 1).zones[0]).toMatchObject({ kind: 'circle', x: 14, y: 20, step: true });
      // A word.
      s = run(s, { type: 'select', refs: [{ list: 'zones', index: 0 }] }, { type: 'setZone', patch: { label: 'Tila' } }, { type: 'setZone', patch: { label: 'Tilaa' } });
      let out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      expect(out.steps.map((st) => st.zones)).toEqual([undefined, [{ kind: 'ellipse', cx: 24, cy: 30, rx: 10, ry: 10, label: 'Tilaa' }], undefined]);
      // The word typed letter by letter is one undo step.
      const typed = run(s, { type: 'undo' });
      expect(diagramAtFrame(typed.doc, 1).zones[0]).not.toHaveProperty('label');
      // "In every step": every step has it, still selected.
      s = run(s, { type: 'setZone', patch: { step: false } });
      expect(views()).toEqual([1, 1, 1]);
      expect(s.selected).toEqual([{ list: 'zones', index: 0 }]);
      out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      expect(out.steps.every((st) => st.zones?.[0]?.kind === 'ellipse')).toBe(true);
      // Back to this step (step 3 shown): only step 3 has it.
      s = run(s, { type: 'frame', index: 2 }, { type: 'select', refs: [{ list: 'zones', index: 0 }] }, { type: 'setZone', patch: { step: true } });
      expect(views()).toEqual([0, 0, 1]);
      // Deleted, undone.
      s = run(s, { type: 'deleteSelected' });
      expect(views()).toEqual([0, 0, 0]);
      s = run(s, { type: 'undo' });
      expect(views()).toEqual([0, 0, 1]);
    });

    it('a shared area with a word opens shared again; a one-step concept\'s areas open as the step\'s own', () => {
      // "Joka vaiheessa" on a labelled area, saved, reopened: still one shared area (no copies per step).
      let s = run(editorOf(SIMPLE), { type: 'frame', index: 2 }, { type: 'drawZone', tool: 'zone_rect', from: [10, 10], to: [20, 20] });
      s = run(s, { type: 'setZone', patch: { label: 'Tilaa' } }, { type: 'setZone', patch: { step: false } });
      const saved = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
      expect(saved.steps.every((st) => st.zones?.[0]?.label === 'Tilaa')).toBe(true);
      const again = conceptToEditor(saved);
      expect(again.zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 10, h: 10, label: 'Tilaa' }]);
      expect(again.stepNotes?.every((n) => !n.zones?.length)).toBe(true);
      expect(roundTrip(saved)).toEqual(saved);
      // One step: its area is the step's own (the default of a new area), so a step added later starts without it.
      const one: Concept = { ...SIMPLE, steps: [{ ...SIMPLE.steps[0], zones: [{ kind: 'rect', x: 10, y: 10, w: 10, h: 10 }] }] };
      const doc = conceptToEditor(one);
      expect(doc.zones).toEqual([]);
      expect(diagramAtFrame(doc, 0).zones).toEqual([expect.objectContaining({ kind: 'rect', step: true })]);
      expect(roundTrip(one)).toEqual(one);
    });

    it('"90°" on an area swaps its width and height round its centre (a concept stores no angle)', () => {
      let s = run(editorOf(SIMPLE), { type: 'frame', index: 1 }, { type: 'drawZone', tool: 'zone_rect', from: [10, 10], to: [30, 20] });
      s = run(s, { type: 'rotate', deg: 90 });
      expect(diagramAtFrame(s.doc, 1).zones[0]).toMatchObject({ kind: 'rect', x: 15, y: 5, w: 10, h: 20 });
      expect(diagramAtFrame(s.doc, 1).zones[0]).not.toHaveProperty('rot');
      expect(editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE)).steps[1].zones).toEqual([{ kind: 'rect', x: 15, y: 5, w: 10, h: 20 }]);
      s = run(s, { type: 'undo' });
      expect(diagramAtFrame(s.doc, 1).zones[0]).toMatchObject({ x: 10, y: 10, w: 20, h: 10 });
    });

    it('a step\'s own area follows its step: duplicated, moved and deleted with it', () => {
      let s = run(editorOf(MARKS), { type: 'frame', index: 1 }, { type: 'duplicateFrame' });
      expect(s.doc.stepNotes?.[2].zones).toEqual(s.doc.stepNotes?.[1].zones);
      s = run(s, { type: 'moveFrame', dir: -1 });
      expect(diagramAtFrame(s.doc, 1).zones.map((z) => z.kind === 'line' ? '' : z.label)).toEqual(['Maali']);
      expect(diagramAtFrame(s.doc, 0).zones.map((z) => z.kind === 'line' ? '' : z.label)).toEqual(['Tilaa']);
      s = run(s, { type: 'removeFrame' });
      expect(frameCount(s.doc)).toBe(2);
      expect(editorToConcept(MARKS, s.doc, fieldsOf(MARKS)).steps.map((st) => st.zones?.length)).toEqual([1, 1]);
      // Playback: the area changes with the step's arrows, at the middle.
      expect(tweenFrames(s.doc, 0, 1, 0.25).diagram.zones).toEqual(diagramAtFrame(s.doc, 0).zones);
      expect(tweenFrames(s.doc, 0, 1, 0.75).diagram.zones).toEqual(diagramAtFrame(s.doc, 1).zones);
    });

    it('a shared area and a step\'s own keep the step\'s order on save', () => {
      const mixed: Concept = {
        ...SIMPLE,
        steps: SIMPLE.steps.map((st, i) => ({
          ...st,
          zones: [
            ...(i === 1 ? [{ kind: 'rect' as const, x: 1, y: 2, w: 10, h: 10, label: 'A' }] : []),
            { kind: 'ellipse' as const, cx: 30, cy: 30, rx: 5, ry: 5 },
            ...(i === 1 ? [{ kind: 'poly' as const, ids: ['a', 'b', 'x'] }] : []),
          ],
        })),
      };
      const doc = conceptToEditor(mixed);
      expect(doc.zones).toHaveLength(1);
      expect(diagramAtFrame(doc, 1).zones).toHaveLength(2);
      expect(roundTrip(mixed)).toEqual(mixed);
    });

    it('a drill\'s areas stay shared (no step marks in a drill)', () => {
      const drill: DrillDiagram = { v: 2, area: 'half', players: [], objects: [], arrows: [], zones: [], texts: [] };
      const s = run(initialEditorState(drill), { type: 'drawZone', tool: 'zone_rect', from: [10, 10], to: [20, 20] }, { type: 'setZone', patch: { step: true, label: 'x' } });
      expect(s.doc.zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 10, h: 10 }]);
      expect(normalizeDrillDiagram({ ...s.doc, zones: [{ kind: 'rect', x: 1, y: 1, w: 5, h: 5, label: 'x', step: true }], arrows: [{ kind: 'long', from: [1, 1], to: [5, 5] }] })).toMatchObject({
        zones: [{ kind: 'rect', x: 1, y: 1, w: 5, h: 5 }],
        arrows: [],
      });
    });
  });

  describe('the checks', () => {
    it('the motion lint reads the new marks: a press onto its player and a long ball over players are fine, a shot through a player is not', () => {
      expect(lintConceptMotion(MARKS)).toEqual([]);
      const blocked: Concept = { ...MARKS, steps: [MARKS.steps[0], { ...MARKS.steps[1], arrows: [{ kind: 'shot', from: 'b', to: [10, 2] }], positions: { y: [26, 22] } }] };
      expect(lintConceptMotion(blocked).some((w) => w.includes('shot arrow crosses "y"'))).toBe(true);
    });

    it('a concept with the new marks passes the save check; running through each other still only asks', () => {
      const limits = { titleMax: 36, stepTitleMax: 36, textMax: 600, bodyMaxBytes: OWN_CONCEPT_BODY_MAX_BYTES, bodyBytes: ownConceptBodyBytes };
      const lints = { lint: lintConcept, motion: lintConceptMotion };
      expect(conceptSaveCheck(MARKS, limits, lints)).toEqual({ problems: [], warnings: [] });
      const through: Concept = { ...MARKS, steps: [MARKS.steps[0], { ...MARKS.steps[1], positions: { x: [52, 62], b: [34, 48] } }] };
      expect(conceptSaveCheck(through, limits, lints).warnings).toContainEqual({ code: 'runThrough', step: 0 });
      // A ring on a player that is not there is a broken picture (named by its step).
      const ghost: Concept = { ...MARKS, steps: [MARKS.steps[0], { ...MARKS.steps[1], highlights: ['ghost'] }] };
      expect(conceptSaveCheck(ghost, limits, lints).problems).toEqual([{ code: 'picture', step: 1 }]);
    });
  });

  it('copy to a drill: a long ball and a shot become passes, a press a run, step 1\'s boxes stay (no word), rings go', () => {
    const d = conceptDrillDiagram(MARKS);
    expect(d.arrows.map((a) => a.kind)).toEqual(['pass']);
    expect(d.arrows[0].bend).toBe(LONG_BALL_BEND);
    expect(d.phases?.[0].arrows.map((a) => a.kind)).toEqual(['run', 'pass']);
    expect(d.zones).toEqual([{ kind: 'circle', x: 44, y: 50, w: 16, h: 12, shade: 'light' }]);
    expect(JSON.stringify(d)).not.toContain('highlight');
    expect(normalizeDrillDiagram(d)).toEqual(d);
  });

  it('futsal: the marks draw and round trip on the futsal court', () => {
    const futsal: Concept = { ...MARKS, sport: 'futsal' };
    const doc = conceptToEditor(futsal);
    expect(doc.court).toBe('futsal');
    expect(roundTrip(futsal)).toEqual(futsal);
    let s = run(editorOf(futsal), { type: 'tool', tool: 'shot' });
    s = run(s, { type: 'drawArrow', kind: 'shot', from: [16, 70], to: [34, 1] }, { type: 'tool', tool: 'highlight' });
    s = run(s, { type: 'tap', at: [0, 0], hit: { list: 'players', index: s.diagram.players.findIndex((p) => p.id === 'a') } });
    const out = editorToConcept(futsal, s.doc, fieldsOf(futsal));
    expect(out.sport).toBe('futsal');
    expect(out.steps[0].arrows?.at(-1)).toEqual({ kind: 'shot', from: 'a', to: [34, 1] });
    expect(out.steps[0].highlights).toEqual(['b', 'a']);
    expect(validateConcept(out).ok).toBe(true);
  });
});

/**
 * Owner 2026-12-25: "Levitä muodostelma isoksi" (8v8) step 1's "Ahdasta" area could not be edited at
 * all: its edge was under the players' discs and a tap inside reached only the grass.
 * @critical
 * @edge-case
 */
describe('a built-in concept area full of players (Levitä muodostelma isoksi)', () => {
  const W = 340;
  const H = 500;
  const concept = ALL.find((e) => e.book === 'matchops-8v8' && e.concept.title === 'Levitä muodostelma isoksi')?.concept as Concept;
  const ahdasta = (s: DiagramEditorState) => s.diagram.zones.findIndex((z) => z.kind !== 'line' && z.label === 'Ahdasta');
  /** A point inside the area that reaches no player, thing or the area's edge. */
  const freeInside = (s: DiagramEditorState): [number, number] => {
    const z = s.diagram.zones[ahdasta(s)];
    if (!z || z.kind === 'line') throw new Error('no area');
    for (let y = z.y + 2; y < z.y + z.h - 2; y += 1)
      for (let x = z.x + 2; x < z.x + z.w - 2; x += 1) if (hitTest(s.diagram, [x, y], W, H, 22) === null) return [x, y];
    throw new Error('no free point');
  };

  it('step 1 has it as the step\'s own editable area, and it round-trips unchanged', () => {
    expect(concept).toBeDefined();
    expect(concept.steps[0].zones).toEqual([{ kind: 'rect', x: 14, y: 46, w: 40, h: 34, label: 'Ahdasta' }]);
    const s = editorOf(concept);
    expect(s.diagram.zones[ahdasta(s)]).toMatchObject({ kind: 'rect', label: 'Ahdasta', step: true });
    expect(keepOf(s.doc.stepNotes?.[0]).zones).toEqual([]);
    expect(roundTrip(concept)).toEqual(concept);
  });

  it('a tap on its free grass selects it with Valitse (zoneInside); without it the tap fell through', () => {
    const s = editorOf(concept);
    const at = freeInside(s);
    expect(hitTest(s.diagram, at, W, H, 22)).toBeNull();
    expect(hitTest(s.diagram, at, W, H, 22, undefined, 0, 22, false, true)).toEqual({ list: 'zones', index: ahdasta(s) });
  });

  it('a tap on its word (above the box, on its free edge) selects it too', () => {
    const s = editorOf(concept);
    const z = s.diagram.zones[ahdasta(s)];
    if (z.kind === 'line') throw new Error('no area');
    const yPx = zoneLabelY((z.y / 100) * H, ((z.y + z.h) / 100) * H, H, W);
    expect(yPx).toBeLessThan((z.y / 100) * H);
    const at: [number, number] = [z.x + z.w / 2, (yPx / H) * 100];
    expect(hitTest(s.diagram, at, W, H, 22, undefined, 0, 22, false, true)).toEqual({ list: 'zones', index: ahdasta(s) });
  });

  it('moved, renamed and deleted in the editor, the step saves it so; the other steps keep none', () => {
    let s = editorOf(concept);
    const hit = { list: 'zones' as const, index: ahdasta(s) };
    const at = freeInside(s);
    s = run(s, { type: 'tap', at, hit }, { type: 'dragStart', hit }, { type: 'dragMove', dx: 4, dy: -3 }, { type: 'dragEnd' });
    s = run(s, { type: 'setZone', patch: { label: 'Ahdas' } });
    const moved = editorToConcept(concept, s.doc, fieldsOf(concept));
    expect(moved.steps[0].zones).toEqual([{ kind: 'rect', x: 18, y: 43, w: 40, h: 34, label: 'Ahdas' }]);
    expect(moved.steps.slice(1).map((st) => (st.zones ?? []).some((z) => z.kind === 'rect'))).toEqual([false, false, false]);
    expect(validateConcept(moved).ok).toBe(true);
    expect(roundTrip(moved)).toEqual(moved);

    s = run(editorOf(concept), { type: 'tap', at, hit }, { type: 'deleteSelected' });
    const gone = editorToConcept(concept, s.doc, fieldsOf(concept));
    expect(gone.steps[0].zones ?? []).toEqual([]);
    // Step 3's players' area (a poly: kept, read-only) is untouched.
    expect(gone.steps[2].zones).toEqual(concept.steps[2].zones);
  });

  it("a tap on a kept (read-only) area is recognised, so the editor can say it can't be edited yet", () => {
    const s = run(editorOf(concept), { type: 'frame', index: 2 });
    const zones = stepTeaching(s.doc, 2).zones ?? [];
    expect(zones.map((z) => z.kind)).toEqual(['poly']);
    const poly = zones[0] as { kind: 'poly'; points: [number, number][] };
    const cx = poly.points.reduce((a, p) => a + p[0], 0) / poly.points.length;
    const cy = poly.points.reduce((a, p) => a + p[1], 0) / poly.points.length;
    expect(keptZoneAt(zones, [cx, cy], W, H, 10)).toBe(true);
    expect(keptZoneAt(zones, [2, 2], W, H, 10)).toBe(false);
  });
});

/**
 * The steps editor's "+" (owner 2026-12-25): the new step starts where the step shown ENDS - its
 * runs, dribbles and presses carried out, the ball at the end of its pass - by the same rule the
 * playback follows (stepEnd in motion.ts). Concept mode only; a drill's "+" is unchanged.
 */
describe('"+" in the steps editor carries out the step\'s moves', () => {
  const pt = (p: { x: number; y: number }): [number, number] => [p.x, p.y];
  const d2 = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const ballOf = (d: DrillDiagram) => d.objects.find((o) => o.type === 'ball');

  /** @critical */
  it('for every step of every built-in and PePo concept: the new step is stepEnd, and playback follows its arrows', () => {
    let steps = 0;
    for (const { concept: full } of ALL) {
      // Room for one more step (at most six).
      const concept: Concept = full.steps.length >= 6 ? { ...full, steps: full.steps.slice(0, 5) } : full;
      const side = new Map(concept.players.map((p) => [p.id, p.side]));
      const radius = (id: string) => LINT_DISC_RADIUS[side.get(id) ?? 'us'];
      const count = Math.min(concept.steps.length, 5);
      for (let n = 0; n < count; n++) {
        const here = resolveStep(concept, n);
        if (here.arrows.length === 0) continue;
        steps++;
        const want = stepEnd(here, here.arrows, radius);
        const s = run(editorOf(concept), { type: 'frame', index: n }, { type: 'addFrame' });
        expect(s.frame).toBe(n + 1);
        expect(s.diagram.arrows).toEqual([]);
        expect(s.doc.stepNotes?.[n + 1]).toEqual({ title: '', text: '' });
        for (const p of s.diagram.players) {
          const off = d2(pt(p), want.positions[p.id]);
          if (off > 0.1) throw new Error(`${concept.id} s${n} ${p.id}: ${pt(p)} vs ${want.positions[p.id]} (${here.arrows.map((a) => `${a.kind}:${a.fromId ?? a.from}>${a.toId ?? a.to}`).join(' ')})`);
        }
        // Saved, the new step has the ball where stepEnd puts it.
        const out = editorToConcept(concept, s.doc, fieldsOf(concept));
        const got = resolveStep(out, n + 1);
        if (want.ball?.holder !== undefined) expect(`${concept.id} s${n} ${got.ball?.holder}`).toBe(`${concept.id} s${n} ${want.ball.holder}`);
        else if (want.ball) {
          // On open grass - or, the editor's own rule for a ball (ballHolderAt), at the feet of a player
          // standing right there (within ATTACH_REACH discs: under 5 units).
          const holder = got.ball!.holder;
          if (holder !== undefined) expect(d2(got.positions[holder], want.ball.at)).toBeLessThan(5);
          else expect(d2(got.ball!.at, want.ball.at)).toBeLessThanOrEqual(PATH_MATCH_TOLERANCE);
        }
        // Playback goes along the step's run arrows into the new step (not as the crow flies).
        const motion = planMotion(out, n, n + 1);
        for (const a of here.arrows) {
          if (a.kind !== 'run' || !a.fromId || !motion.players[a.fromId] || a.toId) continue;
          if (here.arrows.filter((b) => b.fromId === a.fromId && ['run', 'drib', 'press'].includes(b.kind)).length !== 1) continue;
          expect(motion.players[a.fromId].bend).toBe(a.bend);
        }
      }
    }
    expect(steps).toBeGreaterThan(150);
  });

  it('a pass in step 1, then "+": the ball is at the receiver\'s feet in step 2; step 1 keeps its line', () => {
    let s = editorOf(newConceptDraft({ id: 'own_p', title: 'P', phase: 'Hyökkääminen', format: '5v5' }));
    const gk = s.diagram.players.find((p) => p.id === 'o1')!;
    const b = s.diagram.players.find((p) => p.id === 'o3')!;
    s = run(s, { type: 'drawArrow', kind: 'pass', from: pt(gk), to: pt(b) });
    s = run(s, { type: 'addFrame' });
    expect(s.frame).toBe(1);
    const ball = ballOf(s.diagram)!;
    expect(ballHolderAt(s.diagram, pt(ball))?.id).toBe('o3');
    expect(diagramAtFrame(s.doc, 0).arrows).toHaveLength(1);
    expect(editorToConcept(newConceptDraft({ id: 'own_p', title: 'P', phase: 'Hyökkääminen', format: '5v5' }), s.doc, { title: 'P', phase: 'Hyökkääminen' }).steps[1].ball).toBe('o3');
  });

  it('a run and a dribble: the runner and the dribbler (with the ball) move to their lines\' ends; one undo takes the whole step away', () => {
    let s = editorOf(newConceptDraft({ id: 'own_r', title: 'R', phase: 'Hyökkääminen', format: '5v5' }));
    const gk = s.diagram.players.find((p) => p.id === 'o1')!;
    const a = s.diagram.players.find((p) => p.id === 'o2')!;
    s = run(s, { type: 'drawArrow', kind: 'drib', from: pt(gk), to: [30, 80] }, { type: 'drawArrow', kind: 'run', from: pt(a), to: [12, 60] });
    const before = s.doc;
    s = run(s, { type: 'addFrame' });
    const now = (id: string) => pt(s.diagram.players.find((p) => p.id === id)!);
    expect(now('o1')).toEqual([30, 80]);
    expect(now('o2')).toEqual([12, 60]);
    expect(ballHolderAt(s.diagram, pt(ballOf(s.diagram)!))?.id).toBe('o1');
    s = run(s, { type: 'undo' });
    expect(s.doc).toEqual(before);
    expect(s.frame).toBe(0);
  });

  it('"Monista" is unchanged: a copy of the same step with its arrows, nobody moved', () => {
    const concept = ALL.find((e) => (e.concept.steps[0].arrows ?? []).some((a) => a.kind === 'run'))!.concept;
    const s = run(editorOf(concept), { type: 'duplicateFrame' });
    const first = diagramAtFrame(s.doc, 0);
    expect(s.frame).toBe(1);
    expect(s.diagram.players.map((p) => [p.id, p.x, p.y])).toEqual(first.players.map((p) => [p.id, p.x, p.y]));
    expect(ballOf(s.diagram)).toEqual(ballOf(first));
    expect(s.diagram.arrows).toEqual(first.arrows);
  });

  it('futsal: "+" carries the moves out on the court', () => {
    const futsal = ALL.find((e) => e.concept.sport === 'futsal' && e.concept.steps.some((st) => (st.arrows ?? []).some((a) => a.kind === 'run' || a.kind === 'drib')))!.concept;
    const n = futsal.steps.findIndex((st) => (st.arrows ?? []).some((a) => a.kind === 'run' || a.kind === 'drib'));
    const s = run(editorOf(futsal), { type: 'frame', index: n }, { type: 'addFrame' });
    expect(s.doc.court).toBe('futsal');
    const here = resolveStep(futsal, n);
    const side = new Map(futsal.players.map((p) => [p.id, p.side]));
    const want = stepEnd(here, here.arrows, (id) => LINT_DISC_RADIUS[side.get(id) ?? 'us']);
    const moved = s.diagram.players.filter((p) => d2(pt(p), here.positions[p.id]) > 0.1);
    expect(moved.length).toBeGreaterThan(0);
    for (const p of moved) expect(d2(pt(p), want.positions[p.id])).toBeLessThanOrEqual(0.1);
  });

  it('a drill\'s "+" is unchanged: everyone where they stood, no arrows', () => {
    const drill: DrillDiagram = {
      v: 2,
      area: 'half',
      players: [{ id: 'p1', x: 10, y: 10, side: 'A' }],
      objects: [{ id: 'b1', type: 'ball', x: 12, y: 10 }],
      arrows: [{ kind: 'drib', from: [10, 10], to: [40, 40] }, { kind: 'pass', from: [10, 10], to: [50, 20] }],
      zones: [],
      texts: [],
    };
    const s = run(initialEditorState(drill), { type: 'addFrame' });
    expect(s.frame).toBe(1);
    expect(s.diagram.players[0]).toMatchObject({ x: 10, y: 10 });
    expect(s.diagram.objects[0]).toMatchObject({ x: 12, y: 10 });
    expect(s.diagram.arrows).toEqual([]);
  });
});
