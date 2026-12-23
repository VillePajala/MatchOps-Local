/**
 * The committed playbook content (content/playbook/*.json): a club's
 * collection is the source the seed script loads into the database; our own
 * universal collections (BUILT_IN_FILES) ship with the app
 * (builtInPlaybooks.ts). Every concept in it must pass the app's own
 * validator, or the app would skip it.
 * @critical
 */
import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { lintConcept, validateConcept } from '../validateConcept';
import { lintConceptMotion } from '../lintMotion';
import { BUILT_IN_PLAYBOOKS } from '../usePlaybooks';
import type { Concept } from '../types';

const DIR = path.join(process.cwd(), 'content', 'playbook');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));

/**
 * Lint warnings a content file keeps ON PURPOSE: file -> exact warning text
 * (`<concept id> <warning>`) -> why it stays. Keep this narrow: one entry per
 * deliberate choice, never a pattern. The reasons are on record in the
 * content's review notes (content/playbook/*.review-notes.md).
 */
const ALLOWED_LINT_WARNINGS: Record<string, Record<string, string>> = {
  'pepo-8v8.json': {
    'vaihtoehdot steps[7].arrows: 5 arrows (more than 4 is hard to follow)':
      'Recap step "Sinä päätät": the PDF picture shows all five pass options from the ball holder at once (plus the two dribble zones). Kept deliberately in the review.',
  },
};

describe('committed playbook content', () => {
  it('has at least one playbook file', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  describe.each(files)('%s', (file) => {
    const doc = JSON.parse(readFileSync(path.join(DIR, file), 'utf8')) as {
      playbook: { id: string; name: string };
      concepts: unknown[];
    };

    it('names its playbook with a valid id', () => {
      expect(doc.playbook.id).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
      expect(doc.playbook.name.trim()).not.toBe('');
    });

    it('every concept passes validateConcept, ids unique', () => {
      const problems: string[] = [];
      const ids = new Set<string>();
      doc.concepts.forEach((c, i) => {
        const v = validateConcept(c);
        if (!v.ok) problems.push(...v.errors.map((e) => `concepts[${i}] ${e}`));
        else if (ids.has(v.concept.id)) problems.push(`concepts[${i}] duplicate id ${v.concept.id}`);
        else ids.add(v.concept.id);
      });
      expect(problems).toEqual([]);
      expect(ids.size).toBe(doc.concepts.length);
    });

    /**
     * Readability warnings (overlapping discs, too many arrows, a pass not from
     * the ball...) fail the build unless ALLOWED_LINT_WARNINGS lists that exact
     * warning with a reason. An allowance that no longer fires fails too, so the
     * list cannot go stale.
     */
    it('lintConcept: no warnings except the documented allowances', () => {
      const warnings: string[] = [];
      for (const c of doc.concepts) {
        const v = validateConcept(c);
        if (v.ok) warnings.push(...lintConcept(v.concept).map((w) => `${v.concept.id} ${w}`));
      }
      const allowed = ALLOWED_LINT_WARNINGS[file] ?? {};
      expect(warnings.filter((w) => !Object.hasOwn(allowed, w))).toEqual([]);
      expect(Object.keys(allowed).filter((w) => !warnings.includes(w))).toEqual([]);
    });
  });
});

/**
 * Our own universal collections ship with the app and are shown to kids, so
 * they are held to the authoring rules with NO allowances: no lint warning of
 * any kind, nothing runs or is passed through a player, short kid-level
 * texts, a full team on every board and a "Pohdittavaksi" question.
 *
 * Per collection: the format and the outfield count on each side (futsal is
 * a 5v5 format with 4 outfield players + a keeper, like football 5v5), the
 * number of concepts, steps per concept and the longest step text. Younger
 * age groups get fewer steps and shorter texts.
 * @critical
 */
interface BuiltInRules {
  format: Concept['format'];
  outfield: number;
  concepts: [number, number];
  steps: [number, number];
  maxChars: number;
}
const BUILT_IN_RULES: Record<string, BuiltInRules> = {
  'matchops-8v8.json': { format: '8v8', outfield: 7, concepts: [12, 18], steps: [3, 6], maxChars: 125 },
  'matchops-5v5.json': { format: '5v5', outfield: 4, concepts: [8, 12], steps: [3, 4], maxChars: 90 },
  'matchops-futsal.json': { format: '5v5', outfield: 4, concepts: [5, 8], steps: [3, 5], maxChars: 110 },
  'matchops-11v11.json': { format: '11v11', outfield: 10, concepts: [6, 10], steps: [3, 5], maxChars: 125 },
};
const BUILT_IN_FILES = Object.keys(BUILT_IN_RULES);
const AGE_BAND = /^U\d+(–U\d+)?$/;
const KNOWN_PHASES = ['Perusteet', 'Hyökkääminen', 'Puolustaminen', 'Tilanteenvaihto +', 'Tilanteenvaihto −', 'Erikoistilanteet'];
/** A step title's length at most: it must fit two lines of the players' view's big title on a 360 px phone. */
const MAX_STEP_TITLE_CHARS = 36;
const sentences = (text: string) => text.split(/[.!?]+(?:\s|$)/).filter((part) => part.trim() !== '').length;

it('the app ships every built-in file whole, in the library order', () => {
  expect(BUILT_IN_PLAYBOOKS.map((p) => `${p.id}.json`)).toEqual([
    'matchops-5v5.json',
    'matchops-8v8.json',
    'matchops-11v11.json',
    'matchops-futsal.json',
  ]);
  for (const pb of BUILT_IN_PLAYBOOKS) {
    const doc = JSON.parse(readFileSync(path.join(DIR, `${pb.id}.json`), 'utf8')) as {
      playbook: { id: string; name: string; sport?: string };
      concepts: Concept[];
    };
    expect(pb.builtIn).toBe(true);
    expect(pb.name).toBe(doc.playbook.name);
    expect(pb.concepts.map((c) => c.id)).toEqual(doc.concepts.map((c) => c.id));
    // The collection's sport is on every concept (the board paints the futsal court from it).
    expect(new Set(pb.concepts.map((c) => c.sport ?? 'soccer'))).toEqual(new Set([doc.playbook.sport ?? 'soccer']));
  }
});

/**
 * A game theme is the pair playbook id + concept id: the 8v8 collection shipped
 * before the others, so its id and every concept id it had then must stay.
 * @critical
 */
it('keeps the ids game themes may already point at (matchops-8v8)', () => {
  const pb = BUILT_IN_PLAYBOOKS.find((p) => p.id === 'matchops-8v8');
  const ids = pb?.concepts.map((c) => c.id) ?? [];
  const shipped = [
    'tee-kentasta-iso', 'tee-kolmio', 'vilkaise-olan-yli', 'kolme-kahta-vastaan', 'ohita-ulkokautta',
    'vaihda-puolta', 'avaa-maalivahdilta', 'pelaa-prassin-yli', 'lapi-ympari-vai-yli', 'heti-takaisin',
    'juokse-maalin-puolelle', 'tiiviina-ja-yhdessa', 'paine-tuki-tasapaino', 'hyokkaa-vai-turvaa',
  ];
  expect(shipped.filter((id) => !ids.includes(id))).toEqual([]);
});

describe.each(BUILT_IN_FILES)('built-in collection %s', (file) => {
  const rules = BUILT_IN_RULES[file];
  const doc = JSON.parse(readFileSync(path.join(DIR, file), 'utf8')) as {
    playbook: { id: string; name: string };
    concepts: unknown[];
  };
  const concepts = doc.concepts.flatMap((c) => {
    const v = validateConcept(c);
    return v.ok ? [v.concept] : [];
  });

  it('is named after its file and has the expected number of concepts', () => {
    expect(file).toBe(`${doc.playbook.id}.json`);
    expect(concepts.length).toBe(doc.concepts.length);
    expect(concepts.length).toBeGreaterThanOrEqual(rules.concepts[0]);
    expect(concepts.length).toBeLessThanOrEqual(rules.concepts[1]);
  });

  it('has no lint warnings at all (no allowances)', () => {
    expect(ALLOWED_LINT_WARNINGS[file]).toBeUndefined();
    expect(concepts.flatMap((c) => lintConcept(c).map((w) => `${c.id} ${w}`))).toEqual([]);
  });

  it('nobody runs through a player, no ground pass or arrow goes through one', () => {
    expect(concepts.flatMap((c) => lintConceptMotion(c).map((w) => `${c.id} ${w}`))).toEqual([]);
  });

  it('every concept is a full team each with a keeper, a known phase, an age band and a question', () => {
    const problems: string[] = [];
    for (const c of concepts) {
      const count = (side: 'us' | 'opp', keeper: boolean) =>
        c.players.filter((p) => p.side === side && (p.role === 'gk') === keeper).length;
      if (c.format !== rules.format) problems.push(`${c.id}: format ${c.format}`);
      if (count('us', false) !== rules.outfield || count('us', true) !== 1) problems.push(`${c.id}: our team is not ${rules.outfield} + a keeper`);
      if (count('opp', false) !== rules.outfield || count('opp', true) !== 1) problems.push(`${c.id}: their team is not ${rules.outfield} + a keeper`);
      if (!KNOWN_PHASES.includes(c.phase)) problems.push(`${c.id}: unknown phase "${c.phase}"`);
      if (!(c.tags ?? []).some((tag) => AGE_BAND.test(tag))) problems.push(`${c.id}: no age band tag`);
      if ((c.tags ?? []).length < 3) problems.push(`${c.id}: needs an age band, a principle and a catalogue id tag`);
      if (!c.question?.trim().endsWith('?')) problems.push(`${c.id}: no question`);
    }
    expect(problems).toEqual([]);
  });

  it('steps are short enough for the age group: step count, title <= 6 words and <= MAX_STEP_TITLE_CHARS, text <= 2 short sentences', () => {
    const problems: string[] = [];
    for (const c of concepts) {
      if (c.steps.length < rules.steps[0] || c.steps.length > rules.steps[1]) problems.push(`${c.id}: ${c.steps.length} steps`);
      c.steps.forEach((step, i) => {
        const at = `${c.id} steps[${i}]`;
        if (step.title.trim().split(/\s+/).length > 6) problems.push(`${at}: title "${step.title}" is over 6 words`);
        // The players' view shows the title as its one big sentence (≈40 px on a phone): two lines at most.
        if (step.title.length > MAX_STEP_TITLE_CHARS) problems.push(`${at}: title is ${step.title.length} characters (max ${MAX_STEP_TITLE_CHARS})`);
        if (step.text.trim() === '') problems.push(`${at}: no text`);
        if (sentences(step.text) > 2) problems.push(`${at}: more than 2 sentences`);
        if (step.text.length > rules.maxChars) problems.push(`${at}: text is ${step.text.length} characters (max ${rules.maxChars})`);
      });
    }
    expect(problems).toEqual([]);
  });

  it('the ball is always somewhere, and a step after a cut says where', () => {
    const problems: string[] = [];
    for (const c of concepts) {
      if (c.steps[0].ball === undefined) problems.push(`${c.id}: the first step has no ball`);
      c.steps.forEach((step, i) => {
        if (step.cut && step.ball === undefined) problems.push(`${c.id} steps[${i}]: a cut step must place the ball`);
      });
    }
    expect(problems).toEqual([]);
  });
});
