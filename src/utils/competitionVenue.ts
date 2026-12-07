/**
 * A league's / tournament's venue, as a game carries it (#30).
 *
 * WHY. A competition could only NAME its venue, so every game created in it got
 * the name and nothing else - the coach picked the street address and the pin
 * again on each match. A competition now carries the same three facts a game
 * does (name, address, pin; migration 082), picked once with the same
 * VenueInput, and these helpers are the one place that turns them into a
 * game's venue fields and decides when two venues are "the same".
 *
 * THE PITCH IS NOT PART OF IT. A competition cannot know which pitch a given
 * match lands on, so `fieldNumber` stays per game; callers clear it when they
 * replace a game's venue.
 *
 * @module competitionVenue
 */
import type { Season, Tournament } from '@/types';
import type { AppState, SavedGamesCollection } from '@/types/game';
import { isGamePlayed } from '@/utils/playtimePlanner/reapply';

/** A venue in a game's own field names. */
export interface GameVenue {
  gameLocation: string;
  locationAddress?: string;
  locationLat?: number;
  locationLng?: number;
}

type CompetitionVenueSource = Pick<Season | Tournament, 'location' | 'locationAddress' | 'locationLat' | 'locationLng'>;

/**
 * The venue a game in this competition starts with: its name, and its address
 * and pin when it has them. A name-only (legacy) competition yields a name with
 * no address and no pin - exactly what games got before, so a pin left over
 * from a previously picked venue can never ride along with a different name.
 */
export function venueFromCompetition(competition: CompetitionVenueSource | null | undefined): GameVenue {
  if (!competition) return { gameLocation: '' };
  const address = competition.locationAddress?.trim();
  const hasPin =
    typeof competition.locationLat === 'number' && typeof competition.locationLng === 'number';
  return {
    gameLocation: competition.location ?? '',
    locationAddress: address ? address : undefined,
    locationLat: hasPin ? competition.locationLat : undefined,
    locationLng: hasPin ? competition.locationLng : undefined,
  };
}

/** A game's (or a form row's) venue in the same shape. */
export function venueOfGame(game: Partial<GameVenue> | null | undefined): GameVenue {
  const address = game?.locationAddress?.trim();
  return {
    gameLocation: game?.gameLocation ?? '',
    locationAddress: address ? address : undefined,
    locationLat: game?.locationLat,
    locationLng: game?.locationLng,
  };
}

/** No name, no address, no pin. */
export function isEmptyVenue(venue: GameVenue): boolean {
  return !venue.gameLocation.trim() && !venue.locationAddress && venue.locationLat === undefined;
}

/**
 * Whether two venues are the same place as far as the coach entered them:
 * same name (trimmed), same address (trimmed, blank = none), same pin.
 * Strict on purpose - a game whose venue differs in ANY of these was set by
 * hand and must never be rewritten by a competition change.
 */
export function sameVenue(a: GameVenue, b: GameVenue): boolean {
  return (
    a.gameLocation.trim() === b.gameLocation.trim() &&
    (a.locationAddress ?? '') === (b.locationAddress ?? '') &&
    a.locationLat === b.locationLat &&
    a.locationLng === b.locationLng
  );
}

/**
 * Whether a changed competition venue may carry over to this game: in this
 * competition, NOT played yet (not started, no play events), dated today or
 * later, and still at the competition's OLD venue. Past games keep the venue
 * they were played at; a game whose venue the coach picked by hand (anything
 * that differs from the old venue) is never touched.
 *
 * @param today local "YYYY-MM-DD" (todayIso())
 */
export function isUpcomingAtVenue(
  game: AppState | null | undefined,
  kind: 'season' | 'tournament',
  competitionId: string,
  oldVenue: GameVenue,
  today: string,
): game is AppState {
  if (!game) return false;
  const linked = kind === 'season' ? game.seasonId === competitionId : game.tournamentId === competitionId;
  if (!linked) return false;
  if (!game.gameDate || game.gameDate < today) return false;
  if (isGamePlayed(game)) return false;
  return sameVenue(venueOfGame(game), oldVenue);
}

/**
 * The ids of the games a changed competition venue may carry over to
 * (isUpcomingAtVenue), in no particular order.
 */
export function futureGamesAtVenue(
  games: SavedGamesCollection | null | undefined,
  kind: 'season' | 'tournament',
  competitionId: string,
  oldVenue: GameVenue,
  today: string,
): string[] {
  return Object.entries(games ?? {})
    .filter(([, game]) => isUpcomingAtVenue(game, kind, competitionId, oldVenue, today))
    .map(([id]) => id);
}
