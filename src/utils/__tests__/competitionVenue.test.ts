/**
 * The competition venue (#30): what a game in a league / tournament starts
 * with, and which upcoming games a changed venue may carry over to.
 * @critical
 */
import {
  futureGamesAtVenue,
  isEmptyVenue,
  sameVenue,
  venueFromCompetition,
  venueOfGame,
} from '../competitionVenue';
import type { AppState, SavedGamesCollection } from '@/types/game';

const pinned = { location: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 };
const oldGameVenue = { gameLocation: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 };

const game = (overrides: Partial<AppState>): AppState =>
  ({
    tournamentId: 't1',
    seasonId: '',
    gameDate: '2026-12-10',
    gameStatus: 'notStarted',
    gameEvents: [],
    ...oldGameVenue,
    ...overrides,
  }) as unknown as AppState;

describe('venueFromCompetition', () => {
  it('copies name, address and pin', () => {
    expect(venueFromCompetition(pinned)).toEqual(oldGameVenue);
  });

  it('gives a name-only (legacy) competition no address and no pin', () => {
    expect(venueFromCompetition({ location: 'Kenttä' })).toEqual({
      gameLocation: 'Kenttä',
      locationAddress: undefined,
      locationLat: undefined,
      locationLng: undefined,
    });
  });

  it('never yields half a pin', () => {
    expect(venueFromCompetition({ location: 'X', locationLat: 61 })).toMatchObject({ locationLat: undefined, locationLng: undefined });
  });

  it('treats a missing competition as no venue', () => {
    expect(isEmptyVenue(venueFromCompetition(undefined))).toBe(true);
  });
});

describe('sameVenue', () => {
  it('ignores surrounding spaces and blank vs missing address', () => {
    expect(sameVenue(venueOfGame({ gameLocation: ' Areena ', locationAddress: ' ' }), { gameLocation: 'Areena' })).toBe(true);
  });

  it.each([
    ['name', { gameLocation: 'Toinen' }],
    ['address', { locationAddress: 'Toinen katu' }],
    ['pin', { locationLat: 60.1 }],
  ])('differs when the %s differs', (_label, change) => {
    expect(sameVenue({ ...oldGameVenue, ...change }, oldGameVenue)).toBe(false);
  });
});

describe('futureGamesAtVenue', () => {
  const today = '2026-12-07';

  it('finds only upcoming, unplayed games of this competition still at the old venue', () => {
    const games: SavedGamesCollection = {
      future: game({}),
      today: game({ gameDate: today }),
      past: game({ gameDate: '2026-12-06' }),
      started: game({ gameStatus: 'inProgress' } as Partial<AppState>),
      withGoal: game({ gameEvents: [{ id: 'e', type: 'goal', time: 60 }] } as Partial<AppState>),
      byHand: game({ gameLocation: 'Toinen kenttä', locationAddress: undefined, locationLat: undefined, locationLng: undefined }),
      otherPin: game({ locationLat: 60.1 }),
      otherTournament: game({ tournamentId: 't2' }),
      noDate: game({ gameDate: '' }),
    };

    expect(futureGamesAtVenue(games, 'tournament', 't1', oldGameVenue, today).sort()).toEqual(['future', 'today']);
  });

  it('matches season games by seasonId', () => {
    const games: SavedGamesCollection = {
      a: game({ tournamentId: '', seasonId: 's1' }),
      b: game({ tournamentId: 't1', seasonId: '' }),
    };
    expect(futureGamesAtVenue(games, 'season', 's1', oldGameVenue, today)).toEqual(['a']);
  });

  it('matches a legacy name-only venue to games that got only the name', () => {
    const games: SavedGamesCollection = {
      a: game({ gameLocation: 'Kenttä', locationAddress: undefined, locationLat: undefined, locationLng: undefined }),
    };
    expect(futureGamesAtVenue(games, 'tournament', 't1', venueFromCompetition({ location: 'Kenttä' }), today)).toEqual(['a']);
  });

  it('handles no games', () => {
    expect(futureGamesAtVenue(undefined, 'tournament', 't1', oldGameVenue, today)).toEqual([]);
  });
});
