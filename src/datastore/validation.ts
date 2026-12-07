/**
 * Shared validation utilities for DataStore implementations.
 *
 * This module provides validation functions that are shared between
 * LocalDataStore and SupabaseDataStore to ensure consistent behavior.
 *
 * @see docs/03-active-plans/supabase-implementation-guide.md Section 5.0.10
 */

import type { AppState } from '@/types/game';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import { AGE_GROUPS } from '@/config/gameOptions';

/**
 * Validate a game's required and optional fields.
 * Throws ValidationError if validation fails.
 *
 * Used by both LocalDataStore and SupabaseDataStore for consistent validation.
 * This ensures games saved to either backend meet the same requirements.
 *
 * @param game - The game state to validate
 * @param context - Optional context for error messages (e.g., gameId for batch operations)
 * @throws ValidationError if validation fails
 */
/**
 * Normalize optional string: trim whitespace, convert empty to undefined.
 * Used by both LocalDataStore and SupabaseDataStore for consistent field normalization.
 */
export const normalizeOptionalString = (value?: string): string | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

export const validateGame = (game: AppState, context?: string): void => {
  const prefix = context ? `Game ${context}: ` : '';

  // Validate required fields
  if (!game.teamName || !game.opponentName || !game.gameDate) {
    throw new ValidationError(
      `${prefix}Missing required game fields`,
      'game',
      { hasTeamName: !!game.teamName, hasOpponentName: !!game.opponentName, hasGameDate: !!game.gameDate }
    );
  }

  // Validate teamName length
  if (game.teamName.length > VALIDATION_LIMITS.TEAM_NAME_MAX) {
    throw new ValidationError(
      `${prefix}Team name cannot exceed ${VALIDATION_LIMITS.TEAM_NAME_MAX} characters (got ${game.teamName.length})`,
      'teamName',
      game.teamName
    );
  }

  // Validate opponentName length
  if (game.opponentName.length > VALIDATION_LIMITS.TEAM_NAME_MAX) {
    throw new ValidationError(
      `${prefix}Opponent name cannot exceed ${VALIDATION_LIMITS.TEAM_NAME_MAX} characters (got ${game.opponentName.length})`,
      'opponentName',
      game.opponentName
    );
  }

  // Validate gameNotes length
  if (game.gameNotes && game.gameNotes.length > VALIDATION_LIMITS.GAME_NOTES_MAX) {
    throw new ValidationError(
      `${prefix}Game notes cannot exceed ${VALIDATION_LIMITS.GAME_NOTES_MAX} characters (got ${game.gameNotes.length})`,
      'gameNotes',
      game.gameNotes
    );
  }

  // Validate Kirjuri note events: the DB CHECK (migration 041) requires text
  // on a note, and a save that violates it would fail the WHOLE game save.
  for (const event of game.gameEvents ?? []) {
    if (event.type !== 'note') continue;
    const text = typeof event.text === 'string' ? event.text.trim() : '';
    if (text.length === 0) {
      throw new ValidationError(`${prefix}A note event must have text`, 'gameEvents', event.id);
    }
    if (text.length > VALIDATION_LIMITS.GAME_NOTE_EVENT_TEXT_MAX) {
      throw new ValidationError(
        `${prefix}Note text cannot exceed ${VALIDATION_LIMITS.GAME_NOTE_EVENT_TEXT_MAX} characters (got ${text.length})`,
        'gameEvents',
        event.id
      );
    }
  }

  // Validate ageGroup if present
  if (game.ageGroup && !AGE_GROUPS.includes(game.ageGroup)) {
    throw new ValidationError(`${prefix}Invalid age group`, 'ageGroup', game.ageGroup);
  }

  // Validate periodDurationMinutes (required for Supabase - no schema default)
  // Belt-and-suspenders: createGame provides default of 10, but validate anyway
  if (
    game.periodDurationMinutes === undefined ||
    game.periodDurationMinutes === null ||
    game.periodDurationMinutes <= 0 ||
    !Number.isFinite(game.periodDurationMinutes)
  ) {
    throw new ValidationError(
      `${prefix}periodDurationMinutes must be a positive number`,
      'periodDurationMinutes',
      game.periodDurationMinutes
    );
  }
};

/**
 * Whether updating record `id` to `newKey` would ADD a composite-key duplicate
 * (CLAUDE.md Rule 6; review 3.21b). An update that keeps the record's own stored key
 * adds none: since migration 058 a same-key pair can reach a device from two
 * devices, and checking it anyway blocked every edit - even archiving - of either
 * copy. Changing the key onto another record's key is still a duplicate.
 * Used by both data stores' updateTeam / updateSeason / updateTournament.
 */
export function isNewCompositeDuplicate<T extends { id: string }>(
  records: readonly T[],
  id: string,
  newKey: string,
  keyOf: (record: T) => string,
): boolean {
  const own = records.find((record) => record.id === id);
  if (own && keyOf(own) === newKey) return false;
  return records.some((record) => record.id !== id && keyOf(record) === newKey);
}

/**
 * The coach's report text on a league or tournament ("Sarjaraportti" /
 * "Turnauksen raportti", migration 068). Same cap as a game's report
 * (GAME_NOTES_MAX) - the same editor writes both. Blank means "no report"
 * and becomes undefined, so a local record and its cloud copy (where blank is
 * stored as NULL) read back the same. The text itself is kept as written: no
 * trimming, as with game notes.
 *
 * Used by both data stores on create / update / upsert.
 * @throws ValidationError when over the cap
 */
export function normalizeReportText(
  value: string | null | undefined,
  entity: 'Season' | 'Tournament',
): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  if (value.length > VALIDATION_LIMITS.GAME_NOTES_MAX) {
    throw new ValidationError(
      `${entity} report cannot exceed ${VALIDATION_LIMITS.GAME_NOTES_MAX} characters (got ${value.length})`,
      'reportText',
      value,
    );
  }
  return value;
}

/**
 * `record` with its reportText normalized (normalizeReportText): a blank one
 * is dropped as a key, not left as `reportText: undefined`.
 * @throws ValidationError when over the cap
 */
export function withNormalizedReportText<T extends { reportText?: string }>(
  record: T,
  entity: 'Season' | 'Tournament',
): T {
  const reportText = normalizeReportText(record.reportText, entity);
  const { reportText: _previous, ...rest } = record;
  return (reportText === undefined ? rest : { ...rest, reportText }) as T;
}

/** The venue fields a league / tournament carries (migration 082). */
interface CompetitionVenueFields {
  locationAddress?: string;
  locationLat?: number;
  locationLng?: number;
}

const isLatitude = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
const isLongitude = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;

/**
 * `record` with its venue address and pin normalized (migration 082), so the
 * local record and its cloud copy read back the same and the cloud CHECK
 * (both-or-neither, in range) can never refuse a write:
 * - address: trimmed; blank is dropped as a key (cloud: NULL);
 * - pin: kept only as a valid PAIR. Half a pin, a non-number or an
 *   out-of-range value drops both - a pin that points nowhere is worse than
 *   none, and refusing the whole competition over it (e.g. on restore of an
 *   old backup) would lose everything else in it.
 *
 * Never throws. Used by both data stores on create / update / upsert.
 */
export function withNormalizedCompetitionVenue<T extends CompetitionVenueFields>(record: T): T {
  const { locationAddress, locationLat, locationLng, ...rest } = record;
  const address = typeof locationAddress === 'string' ? locationAddress.trim() : '';
  const hasPin = isLatitude(locationLat) && isLongitude(locationLng);
  return {
    ...rest,
    ...(address ? { locationAddress: address } : {}),
    ...(hasPin ? { locationLat, locationLng } : {}),
  } as T;
}

/**
 * Every normalization a league / tournament gets before it is stored: the
 * report text (withNormalizedReportText) and the venue
 * (withNormalizedCompetitionVenue).
 * @throws ValidationError when the report is over the cap
 */
export function normalizeCompetitionRecord<
  T extends { reportText?: string } & CompetitionVenueFields,
>(record: T, entity: 'Season' | 'Tournament'): T {
  return withNormalizedCompetitionVenue(withNormalizedReportText(record, entity));
}
