/**
 * The steps editor's model (Issue #1270 PR 3): concept -> editor drawing -> concept.
 */
import { readFileSync } from 'fs';
import path from 'path';
import {
  diagramAtFrame,
  diagramEditorReducer,
  duplicateFrame,
  frameCount,
  initialEditorState,
  type DiagramEditorState,
} from '@/training/diagram';
import type { DrillDiagram } from '@/training/types';
import { BUILT_IN_COLLECTIONS } from '../builtInPlaybooks';
import { FUTSAL_CONCEPT_COURT } from '../conceptDiagram';
import { conceptSaveCheck, conceptToEditor, editorToConcept, keepOf, keptTeaching, newConceptDraft, newConceptPlayers } from '../conceptEditorModel';
import { lintConceptMotion } from '../lintMotion';
import { OWN_CONCEPT_BODY_MAX_BYTES, ownConceptBodyBytes } from '../ownConcepts';
import { resolveStep } from '../resolveStep';
import { lintConcept, validateConcept } from '../validateConcept';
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

  it('the kept marks draw read-only at the frame\'s places', () => {
    const concept = ALL.find((e) => (e.concept.steps[0].highlights ?? []).length > 0)!.concept;
    const doc = conceptToEditor(concept);
    const t = keptTeaching(doc, 0);
    expect(t?.highlights).toEqual(concept.steps[0].highlights);
    expect(keepOf(doc.stepNotes?.[0]).src).toBe(0);
  });

  it('a zone drawn in the editor is written into every step and opens editable again', () => {
    let s = editorOf(SIMPLE);
    s = run(s, { type: 'drawZone', tool: 'zone_rect', from: [10, 10], to: [30, 30] });
    const out = editorToConcept(SIMPLE, s.doc, fieldsOf(SIMPLE));
    for (const step of out.steps) expect(step.zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }]);
    const again = conceptToEditor(out);
    expect(again.zones).toEqual([{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }]);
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

