/**
 * Pelikirja own concepts ("Omat", Issue #1270): the coach's own copies of a
 * MatchOps or club concept, later also concepts made from scratch.
 *
 * Types, rules and the app <-> Supabase row transforms only (no UI, no store
 * imports), so the data layer can use them without pulling in the Pelikirja
 * views.
 *
 * - A record is the whole concept plus its bookkeeping: a save replaces it, a
 *   delete removes it. Sync = the non-game rule (migration 059 / 089): the newer
 *   edit wins and a concept deleted on another device stays deleted.
 * - Every stored concept passes `validateConcept`; anything that does not is
 *   dropped on read (logged by the caller), never shown and never a crash.
 * - The title is at most OWN_CONCEPT_TITLE_MAX characters (the DB checks the
 *   same), and the format is fixed after creation (copy to change it).
 * - As a match theme an own concept is `{ playbookId: OWN_PLAYBOOK_ID, conceptId }`.
 */

import type { Database, Json } from '@/types/supabase';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import { validateConcept } from './validateConcept';
import type { Concept, ConceptFormat } from './types';
import { hasMatchStarted, isFixtureDayOver } from '@/utils/homeSummary';
import type { AppState, SavedGamesCollection } from '@/types';
import { normalizeGameThemes, sameGameTheme, type GameTheme, type GameThemesCollection } from './gameThemeTypes';

/** The playbook id of the "Omat" collection (game themes point at it). */
export const OWN_PLAYBOOK_ID = 'own';

/**
 * A match still ahead of the coach, as Home's next-match card decides it (homeSummary's isAhead):
 * not begun, and its day not over (or marked not played).
 */
export function isUpcomingGame(game: AppState, today: string, nowMinutes?: number): boolean {
  if (hasMatchStarted(game, today)) return false;
  return !isFixtureDayOver(game, today, nowMinutes) || game.isPlayed === false;
}

/** The device's local date (YYYY-MM-DD) and minutes since midnight, for isUpcomingGame. */
export function localDayAndMinutes(now = new Date()): { today: string; nowMinutes: number } {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return { today, nowMinutes: now.getHours() * 60 + now.getMinutes() };
}

/**
 * Final review D4: an own concept kept as a new copy (this device's offline edit of a concept another
 * device deleted) takes over the old one's place in the UPCOMING matches' themes - what the coach
 * meant. Played matches keep the old id (their history: shown as "(poistettu)"). Returns only the
 * games whose list changed, each with its new list (the new copy where the old one was; if the new
 * copy was already there, the old entry just goes).
 */
export function moveUpcomingOwnThemes(
  all: GameThemesCollection,
  games: SavedGamesCollection,
  fromId: string,
  toId: string,
  { today, nowMinutes }: { today: string; nowMinutes?: number },
): Record<string, GameTheme[]> {
  const from: GameTheme = { playbookId: OWN_PLAYBOOK_ID, conceptId: fromId };
  const to: GameTheme = { playbookId: OWN_PLAYBOOK_ID, conceptId: toId };
  const changed: Record<string, GameTheme[]> = {};
  for (const [gameId, themes] of Object.entries(all)) {
    const game = games[gameId];
    if (!game || !themes.some((t) => sameGameTheme(t, from))) continue;
    if (!isUpcomingGame(game, today, nowMinutes)) continue;
    // normalizeGameThemes keeps each concept's first place, so a copy already on the list stays once.
    changed[gameId] = normalizeGameThemes(themes.map((t) => (sameGameTheme(t, from) ? to : t)));
  }
  return changed;
}

/** A concept title's length at most (the DB checks the same: migration 089). */
export const OWN_CONCEPT_TITLE_MAX = 36;
/** A step title's length at most (the players' view's big title, two lines at 360 px). */
export const OWN_STEP_TITLE_MAX = 36;
/** The phase's length at most (the DB checks the same: migration 089). */
export const OWN_PHASE_MAX = 100;
/** Texts: a step text and the question (generous; the board shows them on one screen). */
export const OWN_TEXT_MAX = 600;
/** The DB's size guard of the body (migration 089), in bytes. */
export const OWN_CONCEPT_BODY_MAX_BYTES = 65536;

export interface OwnConcept {
  /** The same as concept.id. */
  id: string;
  concept: Concept;
  /** Where a copy came from: 'copy:<playbookId>/<conceptId>'; absent when made from scratch. */
  source?: string;
  createdAt: string;
  updatedAt: string;
}

const FORMATS: readonly ConceptFormat[] = ['5v5', '8v8', '11v11'];
const SOURCE_RE = /^copy:[^\s/]{1,128}\/\S{1,128}$/;

/** Length in characters (code points), as Postgres counts it. */
export const charCount = (text: string): number => Array.from(text).length;

/** Cut to at most `max` characters (code points). */
export const clampChars = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

export const ownConceptSource = (playbookId: string, conceptId: string): string => `copy:${playbookId}/${conceptId}`;

const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/**
 * A stored / incoming record as an OwnConcept, or null when it is unusable:
 * not an object, an invalid concept, an empty or over-long title, ids that do
 * not match. Drops an unknown source rather than the record.
 */
export function normalizeOwnConcept(raw: unknown): OwnConcept | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const v = validateConcept(r.concept);
  if (!v.ok) return null;
  const concept = v.concept;
  if (typeof r.id !== 'string' || r.id !== concept.id || r.id.length > 200) return null;
  const title = concept.title.trim();
  if (title.length === 0 || charCount(title) > OWN_CONCEPT_TITLE_MAX) return null;
  if (!FORMATS.includes(concept.format)) return null;
  const now = new Date().toISOString();
  const createdAt = isIso(r.createdAt) ? r.createdAt : now;
  const updatedAt = isIso(r.updatedAt) ? r.updatedAt : createdAt;
  const source = typeof r.source === 'string' && SOURCE_RE.test(r.source) ? r.source : undefined;
  return { id: r.id, concept, ...(source ? { source } : {}), createdAt, updatedAt };
}

/**
 * Checks a concept before a save. Throws ValidationError (with the first
 * problem) when it is not a valid concept, its title is empty or too long, or
 * a step title is too long.
 */
/** UTF-8 byte length (no TextEncoder: also where it is missing, e.g. older WebViews and jsdom). */
function utf8Bytes(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

export function validateOwnConceptForSave(record: OwnConcept): void {
  if (!record || typeof record.id !== 'string' || record.id.length === 0) {
    throw new ValidationError('Own concept needs an id', 'ownConcept', record);
  }
  const v = validateConcept(record.concept);
  if (!v.ok) throw new ValidationError(`Invalid concept: ${v.errors[0]}`, 'ownConcept', record);
  if (record.concept.id !== record.id) throw new ValidationError('Own concept id mismatch', 'ownConcept', record);
  const title = record.concept.title.trim();
  if (title.length === 0 || charCount(title) > OWN_CONCEPT_TITLE_MAX) {
    throw new ValidationError('Own concept title must be 1-36 characters', 'ownConcept', record);
  }
  if (record.concept.steps.some((s) => charCount(s.title) > OWN_STEP_TITLE_MAX)) {
    throw new ValidationError('A step title is too long', 'ownConcept', record);
  }
  if (charCount(record.concept.phase.trim()) > OWN_PHASE_MAX) {
    throw new ValidationError('Own concept phase is too long', 'ownConcept', record);
  }
  if (ownConceptBodyBytes(record.concept) > OWN_CONCEPT_BODY_MAX_BYTES) throw new ValidationError('Own concept is too large', 'ownConcept', record);
}

/** The size of the stored body (the DB's guard is OWN_CONCEPT_BODY_MAX_BYTES), in bytes. */
export function ownConceptBodyBytes(concept: Concept): number {
  return utf8Bytes(JSON.stringify(conceptBody(concept)));
}

/** Newest edit first, then by title. */
export function compareOwnConcepts(a: OwnConcept, b: OwnConcept): number {
  return b.updatedAt.localeCompare(a.updatedAt) || a.concept.title.localeCompare(b.concept.title, 'fi');
}

/** A fresh, unique id for an own concept. */
export function newOwnConceptId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `own_${rand}`;
}

/**
 * "Kopioi omaksi pelikonseptiksi": a deep copy of any concept (MatchOps, club or
 * own) as a new own concept. Its own id, the same picture and texts, the title
 * cut to the limit; the copy stays the coach's own even when the original or
 * the club access goes away (owner 2026-12-24).
 */
export function copyAsOwnConcept(original: Concept, from: { playbookId: string }): OwnConcept {
  const id = newOwnConceptId();
  const copy = JSON.parse(JSON.stringify(original)) as Concept;
  const title = clampChars(original.title.trim(), OWN_CONCEPT_TITLE_MAX).trim() || original.title.trim().slice(0, 1);
  // A club concept comes from the database without the own limits: cut its step
  // titles and phase to them too, or the copy could never be saved or synced.
  const steps = copy.steps.map((s) => (charCount(s.title) > OWN_STEP_TITLE_MAX ? { ...s, title: clampChars(s.title, OWN_STEP_TITLE_MAX).trim() } : s));
  const phase = clampChars(copy.phase.trim(), OWN_PHASE_MAX).trim() || copy.phase;
  const now = new Date().toISOString();
  return {
    id,
    concept: { ...copy, id, title, steps, phase },
    source: ownConceptSource(from.playbookId, original.id),
    createdAt: now,
    updatedAt: now,
  };
}

/** The texts the "Muokkaa" sheet edits (Issue #1270 PR 2: no picture editing yet). */
export interface OwnConceptTexts {
  title: string;
  steps: Array<{ title: string; text: string }>;
  question: string;
}

export function conceptTexts(concept: Concept): OwnConceptTexts {
  return {
    title: concept.title,
    steps: concept.steps.map((s) => ({ title: s.title, text: s.text })),
    question: concept.question ?? '',
  };
}

/** The concept with these texts (trimmed); the picture, format and phase are kept. An empty question is removed. */
export function withConceptTexts(concept: Concept, texts: OwnConceptTexts): Concept {
  const question = texts.question.trim();
  const { question: _old, ...rest } = concept;
  return {
    ...rest,
    title: texts.title.trim(),
    steps: concept.steps.map((s, i) => ({
      ...s,
      title: (texts.steps[i]?.title ?? s.title).trim(),
      text: (texts.steps[i]?.text ?? s.text).trim(),
    })),
    ...(question ? { question } : {}),
  };
}

/** The first problem with the edited texts, or null: an empty or over-long title / step title. */
export function ownConceptTextsProblem(
  texts: OwnConceptTexts,
): { field: 'title' } | { field: 'stepTitle'; step: number } | null {
  const title = texts.title.trim();
  if (!title || charCount(title) > OWN_CONCEPT_TITLE_MAX) return { field: 'title' };
  const bad = texts.steps.findIndex((s) => !s.title.trim() || charCount(s.title.trim()) > OWN_STEP_TITLE_MAX);
  return bad >= 0 ? { field: 'stepTitle', step: bad } : null;
}

// --- Supabase transforms (own_concepts, migration 089) ----------------------

export type OwnConceptRow = Database['public']['Tables']['own_concepts']['Row'];
export type OwnConceptInsert = Database['public']['Tables']['own_concepts']['Insert'];

/** What goes into `body`: the concept without the columns (id, title, format, sport, phase, version). */
function conceptBody(concept: Concept): Record<string, unknown> {
  const { id: _id, title: _t, format: _f, sport: _s, phase: _p, version: _v, ...body } = concept;
  return body;
}

export function ownConceptToDb(record: OwnConcept, userId: string): OwnConceptInsert {
  const c = record.concept;
  return {
    user_id: userId,
    id: record.id,
    title: c.title.trim(),
    format: c.format,
    // Absent = football (Rule 1 style: no '' on the way in).
    sport: c.sport ?? null,
    phase: c.phase,
    body: conceptBody(c) as Json,
    source: record.source ?? null,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

/** A row as an OwnConcept, or null when the row does not make a valid concept. */
export function ownConceptFromDb(row: OwnConceptRow): OwnConcept | null {
  const body = typeof row.body === 'object' && row.body !== null && !Array.isArray(row.body) ? row.body : {};
  return normalizeOwnConcept({
    id: row.id,
    concept: {
      ...(body as Record<string, unknown>),
      id: row.id,
      title: row.title,
      format: row.format,
      ...(row.sport === 'futsal' ? { sport: 'futsal' } : {}),
      phase: row.phase,
      version: 1,
    },
    source: row.source ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}
