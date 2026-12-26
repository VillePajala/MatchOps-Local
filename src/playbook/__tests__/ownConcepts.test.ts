/**
 * Pelikirja own concepts (Issue #1270): the model, its rules and the
 * app <-> Supabase row transforms (own_concepts, migration 089).
 */
import { readFileSync } from 'fs';
import path from 'path';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import { BUILT_IN_COLLECTIONS, MATCHOPS_FUTSAL } from '../builtInPlaybooks';
import { validateConcept } from '../validateConcept';
import {
  OWN_CONCEPT_TITLE_MAX,
  OWN_PHASE_MAX,
  OWN_STEP_TITLE_MAX,
  conceptTexts,
  copyAsOwnConcept,
  moveUpcomingOwnThemes,
  normalizeOwnConcept,
  ownConceptFromDb,
  ownConceptTextsProblem,
  ownConceptToDb,
  validateOwnConceptForSave,
  withConceptTexts,
  type OwnConcept,
  type OwnConceptRow,
} from '../ownConcepts';
import type { Concept } from '../types';
import type { AppState } from '@/types';
import { DEMO_CONCEPT } from './demoConcept.fixture';

jest.mock('@/utils/logger', () => {
  const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), log: jest.fn() };
  return { __esModule: true, default: mockLogger, createLogger: () => mockLogger };
});

/** The row Postgres would give back for an insert (edited_at is the server's). */
const toRow = (record: OwnConcept): OwnConceptRow =>
  ({ ...ownConceptToDb(record, 'user_1'), edited_at: null }) as OwnConceptRow;

const roundTrip = (record: OwnConcept): OwnConcept | null => ownConceptFromDb(toRow(record));

const pepoConcepts = (): Concept[] => {
  const doc = JSON.parse(
    readFileSync(path.join(process.cwd(), 'content/playbook/pepo-8v8.json'), 'utf8'),
  ) as { concepts: unknown[] } | unknown[];
  const raw = Array.isArray(doc) ? doc : doc.concepts;
  return raw.map((c) => {
    const v = validateConcept(c);
    if (!v.ok) throw new Error(`pepo-8v8 concept is invalid: ${v.errors.join('; ')}`);
    return v.concept;
  });
};

const own = (overrides: Partial<Concept> = {}): OwnConcept => {
  const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: 'matchops-8v8' });
  return { ...copy, concept: { ...copy.concept, ...overrides } };
};

describe('ownConcepts', () => {
  describe('copy -> DB row -> back', () => {
    const builtIn = BUILT_IN_COLLECTIONS.flatMap((pb) => pb.concepts.map((c) => [pb.id, c.id, c] as const));

    it('the built-in collections have concepts to test', () => {
      expect(builtIn.length).toBeGreaterThan(10);
    });

    /** Every MatchOps concept survives a copy and a cloud round trip unchanged. @critical */
    it.each(builtIn)('%s/%s round trips equal', (playbookId, _id, concept) => {
      const copy = copyAsOwnConcept(concept, { playbookId });
      expect(copy.source).toBe(`copy:${playbookId}/${concept.id}`);
      expect(copy.id).not.toBe(concept.id);
      expect(copy.concept.id).toBe(copy.id);
      expect(normalizeOwnConcept(copy)).toEqual(copy);
      expect(() => validateOwnConceptForSave(copy)).not.toThrow();
      expect(roundTrip(copy)).toEqual(copy);
    });

    /**
     * @edge-case a club concept from the database has no own limits: a long step title and
     * phase are cut on copy, so the copy can be saved and synced (final review 2026-12-25)
     */
    it('a club concept with a 40-character step title and a 120-character phase copies into a savable own concept', () => {
      const club: Concept = {
        ...DEMO_CONCEPT,
        phase: 'p'.repeat(120),
        steps: DEMO_CONCEPT.steps.map((st, i) => (i === 0 ? { ...st, title: 'Ä'.repeat(40) } : st)),
      };
      const copy = copyAsOwnConcept(club, { playbookId: 'club-x' });
      expect(Array.from(copy.concept.steps[0].title)).toHaveLength(OWN_STEP_TITLE_MAX);
      expect(copy.concept.phase).toHaveLength(OWN_PHASE_MAX);
      expect(copy.concept.steps.slice(1)).toEqual(DEMO_CONCEPT.steps.slice(1));
      expect(() => validateOwnConceptForSave(copy)).not.toThrow();
    });

    it('the save check refuses a phase over the database limit', () => {
      expect(() => validateOwnConceptForSave(own({ phase: 'p'.repeat(OWN_PHASE_MAX + 1) }))).toThrow(ValidationError);
    });

    /** Every PePo 8v8 concept too (titles over 36 characters are cut on copy). @critical */
    it('every pepo-8v8 concept round trips equal', () => {
      const concepts = pepoConcepts();
      expect(concepts.length).toBeGreaterThan(0);
      for (const concept of concepts) {
        const copy = copyAsOwnConcept(concept, { playbookId: 'pepo-8v8' });
        expect(Array.from(copy.concept.title).length).toBeLessThanOrEqual(OWN_CONCEPT_TITLE_MAX);
        expect(normalizeOwnConcept(copy)).toEqual(copy);
        expect(roundTrip(copy)).toEqual(copy);
      }
    });

    it('the copy is deep: changing it leaves the original alone', () => {
      const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: 'matchops-8v8' });
      copy.concept.steps[0].title = 'Muutettu';
      expect(DEMO_CONCEPT.steps[0].title).not.toBe('Muutettu');
    });

    /** @edge-case a title over the limit is cut to 36 characters (code points), then trimmed */
    it('cuts a long title to 36 characters on copy', () => {
      const long = 'Pitkä otsikko joka on selvästi yli kolmekymmentäkuusi merkkiä';
      const copy = copyAsOwnConcept({ ...DEMO_CONCEPT, title: long }, { playbookId: 'pb' });
      expect(Array.from(copy.concept.title).length).toBeLessThanOrEqual(OWN_CONCEPT_TITLE_MAX);
      expect(long.startsWith(copy.concept.title)).toBe(true);
      expect(copy.concept.title).toBe(copy.concept.title.trim());
      expect(() => validateOwnConceptForSave(copy)).not.toThrow();
    });

    /** Futsal stays futsal through the cloud; football is sport null in the row. @critical */
    it('keeps sport futsal through the round trip; a football concept has sport null in the row', () => {
      const futsal = MATCHOPS_FUTSAL.concepts[0];
      expect(futsal.sport).toBe('futsal');
      const futsalCopy = copyAsOwnConcept(futsal, { playbookId: MATCHOPS_FUTSAL.id });
      expect(ownConceptToDb(futsalCopy, 'u').sport).toBe('futsal');
      expect(roundTrip(futsalCopy)?.concept.sport).toBe('futsal');

      const soccer = own();
      expect(ownConceptToDb(soccer, 'u').sport).toBeNull();
      const back = roundTrip(soccer);
      expect(back?.concept).not.toHaveProperty('sport');
    });

    it('the row carries the columns; the body holds only the rest', () => {
      const record = own();
      const row = ownConceptToDb(record, 'user_1');
      expect(row).toMatchObject({
        user_id: 'user_1',
        id: record.id,
        title: record.concept.title,
        format: '8v8',
        sport: null,
        phase: record.concept.phase,
        source: 'copy:matchops-8v8/demo-kolmio-pallolliselle',
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      });
      const body = row.body as Record<string, unknown>;
      for (const key of ['id', 'title', 'format', 'sport', 'phase', 'version']) expect(body).not.toHaveProperty(key);
      expect(body.steps).toEqual(record.concept.steps);
      expect(body.players).toEqual(record.concept.players);
    });

    /** @edge-case a row whose body is not a valid concept is unreadable (null), never a crash */
    it('a row with a broken body reads as null', () => {
      const row = toRow(own());
      expect(ownConceptFromDb({ ...row, body: null })).toBeNull();
      expect(ownConceptFromDb({ ...row, body: [] as never })).toBeNull();
      expect(ownConceptFromDb({ ...row, format: '7v7' })).toBeNull();
    });
  });

  describe('normalizeOwnConcept', () => {
    it('rejects what is not a record', () => {
      expect(normalizeOwnConcept(null)).toBeNull();
      expect(normalizeOwnConcept('x')).toBeNull();
      expect(normalizeOwnConcept([own()])).toBeNull();
    });

    /** @edge-case ids that do not match, an over-long id, an empty / long title, an invalid concept */
    it('rejects a bad id, a bad title and an invalid concept', () => {
      const r = own();
      expect(normalizeOwnConcept({ ...r, id: 'other' })).toBeNull();
      expect(normalizeOwnConcept({ ...r, id: 42 })).toBeNull();
      const longId = 'x'.repeat(201);
      expect(normalizeOwnConcept({ ...r, id: longId, concept: { ...r.concept, id: longId } })).toBeNull();
      expect(normalizeOwnConcept({ ...r, concept: { ...r.concept, title: '   ' } })).toBeNull();
      expect(normalizeOwnConcept({ ...r, concept: { ...r.concept, title: 'a'.repeat(37) } })).toBeNull();
      expect(normalizeOwnConcept({ ...r, concept: { ...r.concept, steps: [] } })).toBeNull();
      expect(normalizeOwnConcept({ ...r, concept: { ...r.concept, version: 2 } })).toBeNull();
    });

    it('accepts a 36-character title', () => {
      const r = own({ title: 'a'.repeat(36) });
      expect(normalizeOwnConcept(r)).toEqual(r);
    });

    /** @edge-case a malformed source drops only the source, not the record */
    it('drops a malformed source and keeps the record', () => {
      const r = own();
      for (const source of ['nonsense', 'copy:', 'copy:a b/c', 42]) {
        const n = normalizeOwnConcept({ ...r, source });
        expect(n).not.toBeNull();
        expect(n).not.toHaveProperty('source');
      }
    });

    it('fills missing times: updatedAt falls back to createdAt', () => {
      const r = own();
      const n = normalizeOwnConcept({ ...r, updatedAt: 'not a date' });
      expect(n?.updatedAt).toBe(r.createdAt);
    });
  });

  describe('validateOwnConceptForSave', () => {
    it('passes a valid copy', () => {
      expect(() => validateOwnConceptForSave(own())).not.toThrow();
    });

    /** @critical the DB checks the same 36-character limit */
    it('throws on a 37-character or an empty title', () => {
      expect(() => validateOwnConceptForSave(own({ title: 'a'.repeat(37) }))).toThrow(ValidationError);
      expect(() => validateOwnConceptForSave(own({ title: '  ' }))).toThrow(ValidationError);
    });

    it('throws on a long step title, an id mismatch, a missing id and an invalid concept', () => {
      const r = own();
      const longStep = { ...r, concept: { ...r.concept, steps: r.concept.steps.map((s, i) => (i === 0 ? { ...s, title: 'b'.repeat(37) } : s)) } };
      expect(() => validateOwnConceptForSave(longStep)).toThrow('step title');
      expect(() => validateOwnConceptForSave({ ...r, id: 'other' })).toThrow('id mismatch');
      expect(() => validateOwnConceptForSave({ ...r, id: '' })).toThrow('needs an id');
      expect(() => validateOwnConceptForSave({ ...r, concept: { ...r.concept, players: 'x' as never } })).toThrow('Invalid concept');
    });

    /** @edge-case the DB's 64 KB body guard is checked before a save */
    it('throws on a body over 64 KB', () => {
      const r = own({ tags: ['x'.repeat(70_000)] });
      expect(() => validateOwnConceptForSave(r)).toThrow('too large');
    });
  });

  describe('texts edit (Muokkaa)', () => {
    it('conceptTexts reads the title, step texts and question', () => {
      const t = conceptTexts({ ...DEMO_CONCEPT, question: 'Miksi?' });
      expect(t.title).toBe(DEMO_CONCEPT.title);
      expect(t.steps).toHaveLength(DEMO_CONCEPT.steps.length);
      expect(t.steps[0]).toEqual({ title: DEMO_CONCEPT.steps[0].title, text: DEMO_CONCEPT.steps[0].text });
      expect(t.question).toBe('Miksi?');
      expect(conceptTexts({ ...DEMO_CONCEPT, question: undefined }).question).toBe('');
    });

    /** @critical the picture and the format are never changed by a texts edit */
    it('withConceptTexts trims the texts and keeps the picture and format', () => {
      const base: Concept = { ...DEMO_CONCEPT, question: 'Vanha?' };
      const t = conceptTexts(base);
      t.title = '  Uusi nimi  ';
      t.steps[0] = { title: ' Eka ', text: ' Teksti ' };
      t.question = '  Uusi kysymys?  ';
      const next = withConceptTexts(base, t);
      expect(next.title).toBe('Uusi nimi');
      expect(next.steps[0].title).toBe('Eka');
      expect(next.steps[0].text).toBe('Teksti');
      expect(next.question).toBe('Uusi kysymys?');
      expect(next.format).toBe(base.format);
      expect(next.phase).toBe(base.phase);
      expect(next.players).toEqual(base.players);
      expect(next.steps[0].positions).toEqual(base.steps[0].positions);
      expect(next.steps[0].arrows).toEqual(base.steps[0].arrows);
      expect(next.steps.slice(1)).toEqual(base.steps.slice(1));
    });

    it('withConceptTexts removes an empty question', () => {
      const t = conceptTexts({ ...DEMO_CONCEPT, question: 'Vanha?' });
      t.question = '   ';
      expect(withConceptTexts({ ...DEMO_CONCEPT, question: 'Vanha?' }, t)).not.toHaveProperty('question');
    });

    it('ownConceptTextsProblem names the first bad field', () => {
      const t = conceptTexts(DEMO_CONCEPT);
      expect(ownConceptTextsProblem(t)).toBeNull();
      expect(ownConceptTextsProblem({ ...t, title: '  ' })).toEqual({ field: 'title' });
      expect(ownConceptTextsProblem({ ...t, title: 'a'.repeat(37) })).toEqual({ field: 'title' });
      expect(ownConceptTextsProblem({ ...t, title: 'a'.repeat(36) })).toBeNull();
      const steps = t.steps.map((s, i) => (i === 1 ? { ...s, title: ' ' } : s));
      expect(ownConceptTextsProblem({ ...t, steps })).toEqual({ field: 'stepTitle', step: 1 });
      const longSteps = t.steps.map((s, i) => (i === 0 ? { ...s, title: 'b'.repeat(37) } : s));
      expect(ownConceptTextsProblem({ ...t, steps: longSteps })).toEqual({ field: 'stepTitle', step: 0 });
    });
  });
});

/** Final review D4: the pure move of upcoming matches' themes onto a kept-as-new copy. */
describe('moveUpcomingOwnThemes', () => {
  const own = (conceptId: string) => ({ playbookId: 'own', conceptId });
  const game = (gameDate: string, extra: Record<string, unknown> = {}) => ({ gameDate, ...extra }) as unknown as AppState;
  const day = { today: '2026-12-26', nowMinutes: 600 };

  it('moves only upcoming matches, keeps the place, and returns only the changed lists', () => {
    const changed = moveUpcomingOwnThemes(
      { next: [own('a'), own('x')], played: [own('x')], other: [own('a')], gone: [own('x')] },
      { next: game('2026-12-30'), played: game('2026-12-01', { isPlayed: true }), other: game('2026-12-30') },
      'x', 'x2', day,
    );
    expect(changed).toEqual({ next: [own('a'), own('x2')] });
  });

  /** @edge-case the new copy already on the list: the old entry just goes (no duplicate) */
  it('drops the old entry when the new copy is already there', () => {
    expect(moveUpcomingOwnThemes({ next: [own('x2'), own('x')] }, { next: game('2026-12-30') }, 'x', 'x2', day)).toEqual({ next: [own('x2')] });
  });

  it('a started match (status or score) counts as played', () => {
    expect(moveUpcomingOwnThemes({ live: [own('x')] }, { live: game('2026-12-26', { gameStatus: 'inProgress' }) }, 'x', 'x2', day)).toEqual({});
  });
});
