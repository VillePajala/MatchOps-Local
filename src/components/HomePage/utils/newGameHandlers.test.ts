/**
 * newGameHandlers Tests
 *
 * Tests for the page-safe persist half of game creation (L.3b):
 * - Successful build + persist (returns the new id/state)
 * - Premium limit enforcement (returns null, upgrade prompt shown)
 * - Planner prefill reconciliation + local stores
 *
 * The old session-apply half (reducer dispatch, modal close, field setters)
 * is retired: the caller enters the match with a FRESH mount instead.
 *
 * @critical - Core game creation functionality
 */

import type { SavedGamesCollection, Player, AppState } from '@/types';
import type { QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';

import { buildAndPersistNewGame, persistGameFromPlan } from './newGameHandlers';
import { setPlanLink } from '@/utils/playtimePlanner/planLinks';
import { deletePlan, getPlan, savePlan } from '@/utils/playtimePlanner/storage';
import { buildPrefillFromPlan } from '@/utils/playtimePlanner/prefill';
import { buildReapplyPatch } from '@/utils/playtimePlanner/reapply';
import { reshufflePlan } from '@/services/nextGamePair';
import { getPresetById } from '@/config/formationPresets';

// The plan link is written to a local-only store (not the game blob - autosave and
// cloud pulls rebuild the blob and would drop it). Mock the store to observe writes.
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  setPlanLink: jest.fn(async () => true),
}));
const mockSetPlanLink = setPlanLink as jest.MockedFunction<typeof setPlanLink>;

jest.mock('@/utils/playtimePlanner/storage', () => ({
  ...jest.requireActual('@/utils/playtimePlanner/storage'),
  getPlan: jest.fn(),
  savePlan: jest.fn(async (plan: unknown) => plan),
  deletePlan: jest.fn(async () => true),
}));

// Same treatment for the planned-sub schedule store (keyed by game id).
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  setGameSubs: jest.fn(async () => true),
}));

// Silence the expected save-failure error log (tests fail on console noise).
jest.mock('@/utils/logger', () => {
  const makeLogger = () => ({
    debug: jest.fn(), log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(),
  });
  return { __esModule: true, default: makeLogger(), createLogger: makeLogger };
});
const mockSetGameSubs = jest.requireMock('@/utils/playtimePlanner/gameSubs')
  .setGameSubs as jest.Mock;

const mockPlayers: Player[] = [
  { id: 'p1', name: 'Player 1', isGoalie: false },
  { id: 'p2', name: 'Player 2', isGoalie: true },
];

const createTestDeps = (overrides?: Record<string, unknown>) => ({
  availablePlayers: mockPlayers,
  savedGames: {} as SavedGamesCollection,
  queryClient: {
    invalidateQueries: jest.fn().mockResolvedValue(undefined),
    setQueryData: jest.fn(),
  } as unknown as QueryClient,
  showToast: jest.fn(),
  t: ((_key: string, fallback?: string) => fallback ?? _key) as TFunction,
  utilSaveGame: jest.fn().mockImplementation(async (_id: string, state: AppState) => state),
  utilSaveCurrentGameIdSetting: jest.fn().mockResolvedValue(undefined),
  defaultSubIntervalMinutes: 5,
  canCreate: jest.fn().mockReturnValue(true),
  showUpgradePrompt: jest.fn(),
  ...overrides,
});

const createBaseRequest = (overrides?: Record<string, unknown>) => ({
  initialSelectedPlayerIds: [],
  homeTeamName: 'Home Team',
  opponentName: 'Away Team',
  gameDate: '2024-10-01',
  gameLocation: 'Main Arena',
  fieldNumber: 'TN 2',
  gameTime: '15:00',
  seasonId: null,
  tournamentId: null,
  numPeriods: 2 as const,
  periodDuration: 25,
  homeOrAway: 'home' as const,
  demandFactor: 1,
  ageGroup: 'U12',
  tournamentLevel: 'regular',
  tournamentSeriesId: null,
  isPlayed: true,
  teamId: null,
  availablePlayersForGame: mockPlayers,
  selectedPersonnelIds: [],
  leagueId: '',
  customLeagueName: '',
  gameType: 'soccer' as const,
  gender: undefined,
  ...overrides,
});

describe('newGameHandlers', () => {
  it('persists the new game as current and returns its id + state', async () => {
    const deps = createTestDeps();

    const result = await buildAndPersistNewGame(deps, createBaseRequest());

    expect(result).not.toBeNull();
    expect(result!.gameId).toMatch(/^game_/);
    expect(result!.gameState.opponentName).toBe('Away Team');
    expect(deps.utilSaveGame).toHaveBeenCalledWith(result!.gameId, result!.gameState, undefined);
    expect(deps.utilSaveCurrentGameIdSetting).toHaveBeenCalledWith(result!.gameId, undefined);
    // Both shared queries refresh: the games list AND the current-game id the
    // fresh match mount boots from.
    expect((deps.queryClient as unknown as { invalidateQueries: jest.Mock }).invalidateQueries)
      .toHaveBeenCalledTimes(2);
    // AND the caches are seeded SYNCHRONOUSLY (setQueryData) so the match mount
    // finds the new game at boot and never falls back to the demo DEFAULT_GAME_ID
    // (which would wrongly show the "set up roster" first-game overlay).
    const setQueryData = (deps.queryClient as unknown as { setQueryData: jest.Mock }).setQueryData;
    expect(setQueryData).toHaveBeenCalledTimes(2);
    // The current-game-id cache is set to the new game id.
    expect(setQueryData.mock.calls.some((c: unknown[]) => c[1] === result!.gameId)).toBe(true);
  });

  it('auto-places the selected squad on the field for a normal (non-prefill) game', async () => {
    const result = await buildAndPersistNewGame(createTestDeps(), createBaseRequest());
    const state = result!.gameState;

    // Both players are placed on the field with coordinates - no blank field.
    expect(state.playersOnField).toHaveLength(2);
    state.playersOnField.forEach((p) => {
      expect(typeof p.relX).toBe('number');
      expect(typeof p.relY).toBe('number');
    });
    // Snap points seeded so the match view rebuilds the formation overlay.
    expect(state.formationSnapPoints?.length ?? 0).toBeGreaterThan(0);
    // The designated goalie (p2) is the single goalie, mirrored onto BOTH arrays.
    const onFieldGoalies = state.playersOnField.filter((p) => p.isGoalie);
    expect(onFieldGoalies).toHaveLength(1);
    expect(onFieldGoalies[0].id).toBe('p2');
    expect(state.availablePlayers.filter((p) => p.isGoalie).map((p) => p.id)).toEqual(['p2']);
    // Rule 3: playersOnField ⊆ selectedPlayerIds still holds.
    state.playersOnField.forEach((p) => expect(state.selectedPlayerIds).toContain(p.id));
  });

  it('leaves the field to the plan when prefilled (no auto-placement override)', async () => {
    const result = await buildAndPersistNewGame(
      createTestDeps(),
      createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: false, relX: 0.5, relY: 0.5 }],
          plannedSubs: [],
          formationSnapPoints: [],
        },
      }),
    );
    // Exactly the planned XI (one player), NOT the whole auto-placed squad.
    expect(result!.gameState.playersOnField).toHaveLength(1);
    expect(result!.gameState.playersOnField[0].id).toBe('p1');
  });

  it('defaults to the size\'s REAL formation when none is chosen (owner round 4: no generic grid)', async () => {
    // 2 selected players -> recommended size 3v3 -> default 1-1 formation.
    const preset = getPresetById('3v3-1-1');
    const result = await buildAndPersistNewGame(
      createTestDeps(),
      createBaseRequest({ initialSelectedPlayerIds: ['p1', 'p2'] }),
    );
    const outfielder = result!.gameState.playersOnField.find((pl) => !pl.isGoalie);
    expect(outfielder?.relX).toBeCloseTo(preset!.positions[0].relX);
    expect(outfielder?.relY).toBeCloseTo(preset!.positions[0].relY);
  });

  it('places the squad on the CHOSEN formation preset at creation (owner round 2)', async () => {
    const preset = getPresetById('5v5-2-2');
    expect(preset).toBeDefined();
    const result = await buildAndPersistNewGame(
      createTestDeps(),
      createBaseRequest({ initialSelectedPlayerIds: ['p1', 'p2'], formationPresetId: '5v5-2-2' }),
    );
    // The fixture-designated goalie takes the keeper spot; the remaining
    // outfielder lands on the preset's FIRST slot (goalie-agnostic on purpose:
    // buildAutoPlacement picks the designated goalie, not positional order).
    const outfielder = result!.gameState.playersOnField.find((pl) => !pl.isGoalie);
    expect(outfielder?.relX).toBeCloseTo(preset!.positions[0].relX);
    expect(outfielder?.relY).toBeCloseTo(preset!.positions[0].relY);
  });

  it('mirrors a prefilled goalie onto availablePlayers (single source of truth from creation)', async () => {
    // Regression: the planner prefill carried isGoalie on playersOnField but
    // availablePlayers was left unmirrored, so the game opened with the two
    // arrays disagreeing - which inverted the goalie toggle button.
    const result = await buildAndPersistNewGame(
      createTestDeps(),
      createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: true, relX: 0.5, relY: 0.95 }],
          plannedSubs: [],
          formationSnapPoints: [],
        },
      }),
    );
    const available = result!.gameState.availablePlayers;
    expect(available.find((pl) => pl.id === 'p1')?.isGoalie).toBe(true);
    // Everyone else cleared - exactly one goalie per game.
    expect(available.filter((pl) => pl.isGoalie)).toHaveLength(1);
  });

  /**
   * A new game always starts with nobody holding the fair-play card, even when the
   * roster it is copied from still carries a stale flag.
   * @critical
   */
  it('starts a new game with no fair-play card even if the roster carries one', async () => {
    const rosterWithStaleCard: Player[] = [
      { id: 'p1', name: 'Player 1', isGoalie: false, receivedFairPlayCard: true },
      { id: 'p2', name: 'Player 2', isGoalie: true },
    ];
    const deps = createTestDeps({ availablePlayers: rosterWithStaleCard });
    const result = await buildAndPersistNewGame(
      deps,
      createBaseRequest({ availablePlayersForGame: rosterWithStaleCard }),
    );
    expect(result).not.toBeNull();
    expect(result!.gameState.availablePlayers.some((p) => p.receivedFairPlayCard)).toBe(false);
    expect(result!.gameState.playersOnField.some((p) => p.receivedFairPlayCard)).toBe(false);
  });

  /**
   * Planner-prefilled field players are built from the roster before game creation,
   * so they can carry the same stale flag; stats read playersOnField first.
   * @critical
   */
  it('clears a stale fair-play flag from planner-prefilled field players', async () => {
    const result = await buildAndPersistNewGame(
      createTestDeps(),
      createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        prefill: {
          playersOnField: [
            { id: 'p1', name: 'Player 1', isGoalie: false, receivedFairPlayCard: true, relX: 0.5, relY: 0.5 },
          ],
          plannedSubs: [],
          formationSnapPoints: [],
        },
      }),
    );
    expect(result!.gameState.playersOnField[0].receivedFairPlayCard).toBe(false);
    expect(result!.gameState.availablePlayers.some((p) => p.receivedFairPlayCard)).toBe(false);
  });

  it('threads the isFriendly flag onto the built game (default false, explicit true)', async () => {
    const def = await buildAndPersistNewGame(createTestDeps(), createBaseRequest());
    expect(def!.gameState.isFriendly).toBe(false);

    const friendly = await buildAndPersistNewGame(createTestDeps(), createBaseRequest({ isFriendly: true }));
    expect(friendly!.gameState.isFriendly).toBe(true);
  });

  it('falls back to the full club roster when the modal passes no selection', async () => {
    const deps = createTestDeps();

    const result = await buildAndPersistNewGame(deps, createBaseRequest({ initialSelectedPlayerIds: [] }));

    expect(result!.gameState.selectedPlayerIds).toEqual(['p1', 'p2']);
  });

  it('returns null and shows a toast when the save fails (no current-id write)', async () => {
    const deps = createTestDeps({
      utilSaveGame: jest.fn().mockRejectedValue(new Error('io')),
    });

    const result = await buildAndPersistNewGame(deps, createBaseRequest());

    expect(result).toBeNull();
    expect(deps.showToast).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(deps.utilSaveCurrentGameIdSetting).not.toHaveBeenCalled();
  });

  describe('Playing-Time Planner prefill reconciliation (Rule 3)', () => {
    it('keeps a prefilled on-field player selected even if the coach deselected them', async () => {
      let savedState: AppState | undefined;
      const deps = createTestDeps({
        utilSaveGame: jest.fn().mockImplementation(async (_id: string, state: AppState) => {
          savedState = state;
          return state;
        }),
      });

      // Prefill put p1 on the field, but the coach's final selection is only p2.
      await buildAndPersistNewGame(deps, createBaseRequest({
        initialSelectedPlayerIds: ['p2'],
        availablePlayersForGame: mockPlayers, // p1, p2
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: false, relX: 0.5, relY: 0.5 }],
          plannedSubs: [],
          formationSnapPoints: [],
        },
      }));

      const onFieldIds = savedState!.playersOnField.map((p) => p.id);
      expect(onFieldIds).toContain('p1');
      // Rule 3: playersOnField ⊆ selectedPlayerIds.
      expect(savedState!.selectedPlayerIds).toEqual(expect.arrayContaining(onFieldIds));
    });

    it('drops a prefilled on-field player no longer in the roster (team switch)', async () => {
      let savedState: AppState | undefined;
      const deps = createTestDeps({
        utilSaveGame: jest.fn().mockImplementation(async (_id: string, state: AppState) => {
          savedState = state;
          return state;
        }),
      });

      // Roster switched to only p2; prefill still references p1.
      await buildAndPersistNewGame(deps, createBaseRequest({
        initialSelectedPlayerIds: ['p2'],
        availablePlayersForGame: [mockPlayers[1]], // only p2
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: false, relX: 0.5, relY: 0.5 }],
          plannedSubs: [],
          formationSnapPoints: [],
        },
      }));

      const onFieldIds = savedState!.playersOnField.map((p) => p.id);
      const availableIds = savedState!.availablePlayers.map((p) => p.id);
      expect(onFieldIds).not.toContain('p1'); // dropped - not in the roster
      // Rule 3: playersOnField ⊆ selectedPlayerIds ⊆ availablePlayers.
      for (const id of onFieldIds) {
        expect(savedState!.selectedPlayerIds).toContain(id);
        expect(availableIds).toContain(id);
      }
    });

    it('stores the plan link in the local link store for a game created from a plan (Phase 3)', async () => {
      mockSetPlanLink.mockClear();
      const deps = createTestDeps();

      await buildAndPersistNewGame(deps, createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        availablePlayersForGame: mockPlayers,
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: false, relX: 0.5, relY: 0.5 }],
          plannedSubs: [],
          formationSnapPoints: [],
          sourcePlanId: 'plan-123',
          sourcePlanGameId: 'plangame-456',
        },
      }));

      // The link (in the local-only store, NOT the game blob) lets an edited plan
      // be re-applied to this game later.
      expect(mockSetPlanLink).toHaveBeenCalledTimes(1);
      expect(mockSetPlanLink).toHaveBeenCalledWith(expect.stringMatching(/^game_/), {
        planId: 'plan-123',
        planGameId: 'plangame-456',
      });
    });

    describe('a match that starts from another match\'s plan ("Repeat last game")', () => {
      const pg = (id: string, label: string) => ({
        id, label, formationId: '5v5-2-2', numberOfPeriods: 2, periodMinutes: 12, included: false,
        startingSlots: [{ slotId: 'gk', playerId: 'p2' }], subs: [],
      });
      const tournamentPlan = {
        id: 'plan1', name: 'Cup day', version: 1, createdAt: 'x', updatedAt: 'x', dayReport: 'Good day',
        competition: { kind: 'tournament', id: 'cup', seriesId: null },
        players: [{ id: 'p1', name: 'Player 1' }], games: [pg('pg1', 'A'), pg('pg2', 'B')],
      };
      const request = () => createBaseRequest({
        seasonId: 's1',
        prefill: {
          playersOnField: [], plannedSubs: [], formationSnapPoints: [],
          sourcePlanId: 'plan1', sourcePlanGameId: 'pg2', copyPlan: true,
        },
      });
      beforeEach(() => {
        mockSetPlanLink.mockClear();
        (savePlan as jest.Mock).mockClear();
        (deletePlan as jest.Mock).mockClear();
        (getPlan as jest.Mock).mockResolvedValue(tournamentPlan);
      });

      /** Sharing the plan let an edit for one match rewrite the other. @critical */
      it('gets its own one-game copy, named for the new match, and is linked to that', async () => {
        const result = await buildAndPersistNewGame(createTestDeps(), request());
        expect(savePlan).toHaveBeenCalledTimes(1);
        const copy = (savePlan as jest.Mock).mock.calls[0][0];
        expect(copy).toMatchObject({
          name: 'Home Team – Away Team',
          competition: { kind: 'season', id: 's1' },
          games: [{ label: 'Away Team', included: true }],
        });
        const placed = copy.games[0].startingSlots.filter((s: { playerId: string | null }) => s.playerId);
        expect(placed).toEqual([{ slotId: 'gk', playerId: 'p2' }]);
        expect(copy.games).toHaveLength(1);
        expect(copy.dayReport).toBeUndefined();
        expect(copy.id).not.toBe('plan1');
        expect(copy.games[0].id).not.toBe('pg2');
        expect(mockSetPlanLink.mock.calls).toEqual([
          [result!.gameId, { planId: copy.id, planGameId: copy.games[0].id }],
        ]);
      });

      /** The plan's first edit re-applies it to the match, so it must know the match's squad. @critical */
      describe('with the squad and length chosen in the form', () => {
        const people = (ids: string[]) => ids.map((id) => ({ id, name: `Name ${id}` }));
        // g did not come to the last match, x is no longer on the roster, n is new.
        const planned = {
          ...tournamentPlan,
          players: people(['k', 'a', 'b', 'g', 'x', 'd']),
          games: [{
            ...pg('pg2', 'B'), absentIds: ['g'],
            startingSlots: [{ slotId: 'gk', playerId: 'k' }, { slotId: 's0', playerId: 'a' }, { slotId: 's1', playerId: 'x' }],
            subs: [{ id: 'sub1', slotId: 's0', timeSeconds: 720, inPlayerId: 'b' }],
          }],
        };
        const roster = people(['k', 'a', 'b', 'g', 'd', 'n']);
        const create = async (over: Record<string, unknown> = {}, from: typeof planned = planned) => {
          (getPlan as jest.Mock).mockResolvedValue(from);
          const source = buildPrefillFromPlan(from as never, from.games[0] as never, roster);
          const result = await buildAndPersistNewGame(createTestDeps(), createBaseRequest({
            availablePlayersForGame: roster,
            initialSelectedPlayerIds: ['k', 'a', 'b', 'g', 'n'], // d is not coming
            numPeriods: 2, periodDuration: 12,
            prefill: {
              playersOnField: [...source.playersOnField, ...source.sidelinePlayers], plannedSubs: source.plannedSubs,
              formationSnapPoints: source.formationSnapPoints, sourcePlanId: 'plan1', sourcePlanGameId: 'pg2', copyPlan: true,
            },
            ...over,
          }));
          return { game: result!.gameState, copy: (savePlan as jest.Mock).mock.calls[0][0] };
        };

        it('has everyone in the match, and marks the others absent', async () => {
          const { game, copy } = await create();
          expect(copy.players.map((p: Player) => p.id)).toEqual(['k', 'a', 'b', 'g', 'x', 'd', 'n']);
          expect([...copy.games[0].absentIds].sort()).toEqual(['d', 'x']);
          const again = buildReapplyPatch(game, reshufflePlan(copy), copy.games[0]);
          expect([...again.patch!.selectedPlayerIds].sort()).toEqual([...game.selectedPlayerIds].sort());
          expect(again.patch!.selectedPlayerIds).toEqual(expect.arrayContaining(['g', 'n']));
        });

        it('keeps the line-up and the changes, without anyone who is not in the squad', async () => {
          const { copy } = await create();
          const starter = (slotId: string) =>
            copy.games[0].startingSlots.find((s: { slotId: string }) => s.slotId === slotId).playerId;
          expect([starter('gk'), starter('s0')]).toEqual(['k', 'a']);
          expect(starter('s1')).not.toBe('x');
          expect(copy.games[0].subs).toContainEqual(planned.games[0].subs[0]);
          expect(JSON.stringify([copy.games[0].startingSlots, copy.games[0].subs])).not.toMatch(/"(x|d)"/);
        });

        it('puts a player who is back on the bench: the changes stay as they were', async () => {
          const [game] = planned.games;
          const withoutX = { ...planned, games: [{ ...game, startingSlots: game.startingSlots.slice(0, 2) }] };
          const { copy } = await create({}, withoutX);
          expect(copy.games[0].absentIds).not.toContain('g');
          expect(copy.games[0].subs).toEqual(game.subs);
        });

        it('has the length of the match, and the changes of both are timed to it', async () => {
          mockSetGameSubs.mockClear();
          const { copy } = await create({ periodDuration: 20 });
          expect(copy.games[0]).toMatchObject({ numberOfPeriods: 2, periodMinutes: 20 });
          const sub = { id: 'sub1', timeSeconds: 1200 }; // half time stays half time
          expect(copy.games[0].subs).toContainEqual(expect.objectContaining(sub));
          expect(mockSetGameSubs.mock.calls.at(-1)![1]).toEqual([expect.objectContaining(sub)]);
        });
      });

      it('is never linked to the other match\'s plan when the copy cannot be saved', async () => {
        (savePlan as jest.Mock).mockResolvedValueOnce(null);
        expect(await buildAndPersistNewGame(createTestDeps(), request())).not.toBeNull();
        expect(mockSetPlanLink).not.toHaveBeenCalled();
      });

      it('leaves no copy behind when the link cannot be stored', async () => {
        mockSetPlanLink.mockResolvedValueOnce(false);
        expect(await buildAndPersistNewGame(createTestDeps(), request())).not.toBeNull();
        expect(deletePlan).toHaveBeenCalledWith((savePlan as jest.Mock).mock.calls[0][0].id);
      });

      it('saves no plan when the match itself is not saved', async () => {
        const deps = createTestDeps({ utilSaveGame: jest.fn().mockRejectedValue(new Error('full')) });
        expect(await buildAndPersistNewGame(deps, request())).toBeNull();
        expect(savePlan).not.toHaveBeenCalled();
      });
    });

    it('stores a non-empty planned-sub schedule under the new game id', async () => {
      mockSetGameSubs.mockClear();
      const deps = createTestDeps();

      const plannedSubs = [
        { id: 'sub-1', slotId: 's0', timeSeconds: 720, inPlayerId: 'p2', outPlayerId: 'p1' },
      ];
      await buildAndPersistNewGame(deps, createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        availablePlayersForGame: mockPlayers,
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: false, relX: 0.5, relY: 0.5 }],
          plannedSubs,
          formationSnapPoints: [],
        },
      }));

      expect(mockSetGameSubs).toHaveBeenCalledTimes(1);
      expect(mockSetGameSubs).toHaveBeenCalledWith(expect.stringMatching(/^game_/), plannedSubs);
    });

    it('stores no sub schedule when the prefill has none (empty array is not written)', async () => {
      mockSetGameSubs.mockClear();
      const deps = createTestDeps();

      await buildAndPersistNewGame(deps, createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        availablePlayersForGame: mockPlayers,
        prefill: {
          playersOnField: [{ id: 'p1', name: 'Player 1', isGoalie: false, relX: 0.5, relY: 0.5 }],
          plannedSubs: [],
          formationSnapPoints: [],
        },
      }));

      expect(mockSetGameSubs).not.toHaveBeenCalled();
    });

    it('writes no plan link for a normal (non-plan) game', async () => {
      mockSetPlanLink.mockClear();
      const deps = createTestDeps();

      await buildAndPersistNewGame(deps, createBaseRequest({
        initialSelectedPlayerIds: ['p1', 'p2'],
        availablePlayersForGame: mockPlayers,
      }));

      expect(mockSetPlanLink).not.toHaveBeenCalled();
    });
  });

  describe('premium limit enforcement', () => {
    it('blocks game creation when season game limit is reached', async () => {
      const existingGames: SavedGamesCollection = {
        game1: { seasonId: 'season-1' } as AppState,
        game2: { seasonId: 'season-1' } as AppState,
        game3: { seasonId: 'season-1' } as AppState,
      };
      const showUpgradePrompt = jest.fn();
      const canCreate = jest.fn().mockReturnValue(false); // Limit reached

      const deps = createTestDeps({
        savedGames: existingGames,
        canCreate,
        showUpgradePrompt,
      });

      const result = await buildAndPersistNewGame(deps, createBaseRequest({ seasonId: 'season-1' }));

      // Should show upgrade prompt with current game count (3 existing games)
      expect(showUpgradePrompt).toHaveBeenCalledWith('game', 3);
      // Should NOT proceed with game creation
      expect(result).toBeNull();
      expect(deps.utilSaveGame).not.toHaveBeenCalled();
    });

    it('blocks game creation when tournament game limit is reached', async () => {
      const existingGames: SavedGamesCollection = {
        game1: { tournamentId: 'tournament-1' } as AppState,
        game2: { tournamentId: 'tournament-1' } as AppState,
      };
      const showUpgradePrompt = jest.fn();
      const canCreate = jest.fn().mockReturnValue(false); // Limit reached

      const deps = createTestDeps({
        savedGames: existingGames,
        canCreate,
        showUpgradePrompt,
      });

      await buildAndPersistNewGame(deps, createBaseRequest({ tournamentId: 'tournament-1' }));

      // Should show upgrade prompt with current game count
      expect(showUpgradePrompt).toHaveBeenCalledWith('game', 2);
      // Should NOT proceed with game creation
      expect(deps.utilSaveGame).not.toHaveBeenCalled();
    });

    it('allows game creation when under limit', async () => {
      const existingGames: SavedGamesCollection = {
        game1: { seasonId: 'season-1' } as AppState,
      };
      const showUpgradePrompt = jest.fn();
      const canCreate = jest.fn().mockReturnValue(true); // Under limit

      const deps = createTestDeps({
        savedGames: existingGames,
        canCreate,
        showUpgradePrompt,
      });

      await buildAndPersistNewGame(deps, createBaseRequest({ seasonId: 'season-1' }));

      // Should NOT show upgrade prompt
      expect(showUpgradePrompt).not.toHaveBeenCalled();
      // Should proceed with game creation
      expect(deps.utilSaveGame).toHaveBeenCalled();
    });

    it('checks limit with correct game count for season', async () => {
      const existingGames: SavedGamesCollection = {
        game1: { seasonId: 'season-1' } as AppState,
        game2: { seasonId: 'season-1' } as AppState,
        game3: { seasonId: 'season-2' } as AppState, // Different season
        game4: { tournamentId: 'tournament-1' } as AppState, // Tournament game
      };
      const canCreate = jest.fn().mockReturnValue(true);
      const deps = createTestDeps({
        savedGames: existingGames,
        canCreate,
      });

      await buildAndPersistNewGame(deps, createBaseRequest({ seasonId: 'season-1' }));

      // Should check with count of 2 (only games in season-1)
      expect(canCreate).toHaveBeenCalledWith('game', 2);
    });

    it('checks limit with correct game count for tournament', async () => {
      const existingGames: SavedGamesCollection = {
        game1: { tournamentId: 'tournament-1' } as AppState,
        game2: { seasonId: 'season-1' } as AppState, // Season game
        game3: { tournamentId: 'tournament-2' } as AppState, // Different tournament
      };
      const canCreate = jest.fn().mockReturnValue(true);
      const deps = createTestDeps({
        savedGames: existingGames,
        canCreate,
      });

      await buildAndPersistNewGame(deps, createBaseRequest({ tournamentId: 'tournament-1' }));

      // Should check with count of 1 (only games in tournament-1)
      expect(canCreate).toHaveBeenCalledWith('game', 1);
    });

    it('skips limit check for games without season or tournament', async () => {
      const canCreate = jest.fn().mockReturnValue(true);
      const deps = createTestDeps({ canCreate });

      await buildAndPersistNewGame(deps, createBaseRequest({
        seasonId: null,
        tournamentId: null,
      }));

      // Should NOT call canCreate since there's no competition
      expect(canCreate).not.toHaveBeenCalled();
      // Should proceed with game creation
      expect(deps.utilSaveGame).toHaveBeenCalled();
    });
  });
});

/**
 * The planner's "Luo kaikki pelit" persist path: the game is saved WITHOUT
 * becoming the current game, and its plan link is mandatory - an unlinked game
 * would show as "not created" and invite a duplicate.
 * @critical
 */
describe('persistGameFromPlan', () => {
  const planRequest = (overrides?: Record<string, unknown>) =>
    createBaseRequest({
      isPlayed: false,
      initialSelectedPlayerIds: ['p1', 'p2'],
      prefill: {
        playersOnField: [{ ...mockPlayers[1], relX: 0.5, relY: 0.92, isGoalie: true }],
        plannedSubs: [{ id: 's', timeSeconds: 600, slotId: 's0', inPlayerId: 'p1', outPlayerId: null }],
        formationSnapPoints: [{ relX: 0.5, relY: 0.92 }],
        sourcePlanId: 'plan1',
        sourcePlanGameId: 'g1',
      },
      ...overrides,
    });
  const planDeps = (overrides?: Record<string, unknown>) => ({
    utilSaveGame: jest.fn().mockImplementation(async (_id: string, state: AppState) => state),
    deleteGame: jest.fn().mockResolvedValue('x'),
    setGameSubs: jest.fn().mockResolvedValue(true),
    setPlanLink: jest.fn().mockResolvedValue(true),
    availablePlayers: mockPlayers,
    defaultSubIntervalMinutes: 5,
    userId: 'u1',
    ...overrides,
  });

  it('saves the game with the given creation time, links it and stores its planned subs', async () => {
    const deps = planDeps();
    const gameId = await persistGameFromPlan(deps, planRequest(), 1_700_000_000_000);
    expect(gameId).toMatch(/^game_1700000000000_/);
    const saved = deps.utilSaveGame.mock.calls[0][1] as AppState;
    expect(deps.utilSaveGame).toHaveBeenCalledWith(gameId, expect.any(Object), 'u1');
    expect(saved.createdAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(saved.isPlayed).toBe(false);
    expect(saved.playersOnField.map((p) => p.id)).toEqual(['p2']);
    expect(deps.setPlanLink).toHaveBeenCalledWith(gameId, { planId: 'plan1', planGameId: 'g1' });
    expect(deps.setGameSubs).toHaveBeenCalledWith(gameId, expect.any(Array));
    expect(deps.deleteGame).not.toHaveBeenCalled();
  });

  it('rolls the game back and reports failure when the link cannot be stored', async () => {
    const deps = planDeps({ setPlanLink: jest.fn().mockResolvedValue(false) });
    const gameId = await persistGameFromPlan(deps, planRequest(), 1);
    expect(gameId).toBeNull();
    const savedId = deps.utilSaveGame.mock.calls[0][0];
    expect(deps.deleteGame).toHaveBeenCalledWith(savedId, 'u1');
    expect(deps.setGameSubs).not.toHaveBeenCalled();
  });

  it('reports failure without a link or subs when the save throws', async () => {
    const deps = planDeps({ utilSaveGame: jest.fn().mockRejectedValue(new Error('quota')) });
    expect(await persistGameFromPlan(deps, planRequest(), 1)).toBeNull();
    expect(deps.setPlanLink).not.toHaveBeenCalled();
  });

  it('refuses a request without a plan source', async () => {
    const deps = planDeps();
    expect(await persistGameFromPlan(deps, createBaseRequest(), 1)).toBeNull();
    expect(deps.utilSaveGame).not.toHaveBeenCalled();
  });

  it('keeps the planned subs best-effort once the game is linked', async () => {
    const deps = planDeps({ setGameSubs: jest.fn().mockRejectedValue(new Error('x')) });
    expect(await persistGameFromPlan(deps, planRequest(), 1)).toMatch(/^game_1_/);
  });
});
