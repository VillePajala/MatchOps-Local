import logger from '@/utils/logger';
import matchops5v5 from '../../content/playbook/matchops-5v5.json';
import matchops8v8 from '../../content/playbook/matchops-8v8.json';
import matchops11v11 from '../../content/playbook/matchops-11v11.json';
import matchopsFutsal from '../../content/playbook/matchops-futsal.json';
import { validateConcept } from './validateConcept';
import type { Concept, ConceptSport } from './types';

/**
 * Our own universal collections: general football, the same for every club,
 * so they ship WITH the app (in the lazily loaded playbook chunk, so they work
 * offline) instead of coming from the database like a club's collection. The
 * content is authored in content/playbook/ (the same file format as a club
 * collection) and checked by playbookContent.test.ts, which is strict: no
 * validation errors and no lint warnings.
 *
 * "MatchOps: <format>-perusteet", one per age band (owner 2026-12-22): 5v5
 * (U8-U10, 11 concepts), 8v8 (U11-U13, 17), 11v11 (U14+, 8) and futsal (7, on
 * the futsal court). See content/playbook/matchops-basics.notes.md.
 *
 * A game theme is the pair playbook id + concept id, so the ids here never
 * change (matchops-8v8 keeps its id and its concepts' ids).
 */

export interface BuiltInPlaybook {
  id: string;
  name: string;
  /** Futsal: every concept is drawn on the futsal court. Absent = football. */
  sport?: ConceptSport;
  concepts: Concept[];
}

interface BuiltInDoc {
  playbook: { id: string; name: string; sport?: string };
  concepts: unknown[];
}

/**
 * Every concept goes through the same validator as a club's; an invalid one is skipped, never a crash.
 * The collection's `sport` is stamped on each concept (the board reads it from the concept).
 */
export function loadBuiltInPlaybook(doc: BuiltInDoc): BuiltInPlaybook {
  const sport: ConceptSport | undefined = doc.playbook.sport === 'futsal' ? 'futsal' : undefined;
  const concepts: Concept[] = [];
  for (const raw of doc.concepts) {
    const v = validateConcept(raw);
    if (v.ok) concepts.push(sport ? { ...v.concept, sport } : v.concept);
    else logger.warn(`[Playbook] Skipping invalid built-in concept in ${doc.playbook.id}`, v.errors.slice(0, 5));
  }
  return { id: doc.playbook.id, name: doc.playbook.name, ...(sport ? { sport } : {}), concepts };
}

export const MATCHOPS_5V5: BuiltInPlaybook = loadBuiltInPlaybook(matchops5v5);
export const MATCHOPS_8V8: BuiltInPlaybook = loadBuiltInPlaybook(matchops8v8);
export const MATCHOPS_11V11: BuiltInPlaybook = loadBuiltInPlaybook(matchops11v11);
export const MATCHOPS_FUTSAL: BuiltInPlaybook = loadBuiltInPlaybook(matchopsFutsal);

/** In the library's order: the football formats youngest first, then futsal. */
export const BUILT_IN_COLLECTIONS: readonly BuiltInPlaybook[] = [MATCHOPS_5V5, MATCHOPS_8V8, MATCHOPS_11V11, MATCHOPS_FUTSAL];
