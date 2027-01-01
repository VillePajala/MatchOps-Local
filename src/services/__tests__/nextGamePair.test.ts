/**
 * The next-game + one-game-plan pair (Onboarding v3). This is where a new
 * coach's first real game is created, so: the game is unplayed, linked to its
 * plan, lined up from the suggestion, and a failure never leaves a plan
 * without its game.
 * @critical
 */
import {
  buildFirstPlan,
  buildNextGameRequest,
  changePlanFormation,
  changePlanGameLength,
  changePlanKeepers,
  changePlanRotation,
  createNextGamePair,
  createPlanForGame,
  readPairedGameLineup,
  reshufflePlan,
  restorePairedGame,
  type CreatePlanForGameDeps,
  syncPairedGame,
  type NextGamePairInput,
} from '../nextGamePair';
import { TestFixtures } from '../../../tests/fixtures';
import { ensureStartingSlots } from '@/utils/playtimePlanner/lineup';
import { gameKeepers } from '@/utils/playtimePlanner/lineup';
import { planSpread, spreadGapSeconds, subMoments } from '@/utils/playtimePlanner/spread';
import { swapPlayersInGame } from '@/utils/playtimePlanner/swap';
import type { PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import { gameTotalSeconds, type PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { AppState, Player } from '@/types';
import type { StartNewGameRequest } from '@/components/HomePage/utils/newGameHandlers';

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});
// The pure helpers are under test; storage is injected, so the DataStore
// factory behind `createPlan`'s module never has to load.
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));

const NAMES = ['Onni', 'Toivo', 'Aatos', 'Otso', 'Aapo', 'Elias', 'Leevi', 'Eeli', 'Eino', 'Niilo', 'Veeti', 'Leo', 'Väinö', 'Oliver'];
const squad: Player[] = NAMES.map((name, i) => ({ id: `p${i + 1}`, name }));

const input = (overrides: Partial<NextGamePairInput> = {}): NextGamePairInput => ({
  team: { id: 'team-1', name: 'MePa P12' },
  players: squad,
  fieldSize: '8v8',
  gameType: 'soccer',
  ageGroup: 'U12',
  numberOfPeriods: 2,
  periodMinutes: 25,
  gameDate: '2026-11-22',
  opponentName: 'Rantakylän FC',
  ...overrides,
});

const minutesOf = (plan: PlaytimePlan): number => {
  const g = plan.games[0];
  return ensureStartingSlots(g).filter((s) => s.playerId).length;
};

describe('buildFirstPlan', () => {
  it("starts from the coach's own formation when one is given", () => {
    expect(buildFirstPlan(input({ formationId: '8v8-3-3-1' })).games[0].formationId).toBe('8v8-3-3-1');
  });

  it('is one game, in the chosen format and length, filled by the suggestion', () => {
    const plan = buildFirstPlan(input());
    expect(plan.games).toHaveLength(1);
    expect(plan.teamId).toBe('team-1');
    expect(plan.players.map((p) => p.name)).toEqual(NAMES);
    const g = plan.games[0];
    expect(g.formationId).toBe('8v8-2-1-2-1-1');
    expect(g).toMatchObject({ numberOfPeriods: 2, periodMinutes: 25, label: 'Rantakylän FC' });
    // 8 starters placed, and the six on the bench come on. One starter comes
    // back on, so the changes are seven: 50 min is otherwise 25 or 50 each.
    expect(minutesOf(plan)).toBe(8);
    const starters = new Set(g.startingSlots.map((s) => s.playerId));
    const bench = squad.map((p) => p.id).filter((id) => !starters.has(id));
    expect(bench).toHaveLength(6);
    expect(g.subs.map((s) => s.inPlayerId)).toEqual(expect.arrayContaining(bench));
    expect(g.subs).toHaveLength(7);
  });
});

describe('buildNextGameRequest', () => {
  it('describes an unplayed, team-linked game prefilled from the plan', () => {
    const plan = buildFirstPlan(input());
    const req = buildNextGameRequest(input(), plan);
    expect(req).toMatchObject({
      homeTeamName: 'MePa P12',
      opponentName: 'Rantakylän FC',
      gameDate: '2026-11-22',
      numPeriods: 2,
      periodDuration: 25,
      isPlayed: false,
      teamId: 'team-1',
      seasonId: null,
      tournamentId: null,
      gameType: 'soccer',
      ageGroup: 'U12',
      formationPresetId: '8v8-2-1-2-1-1',
    });
    expect(req.prefill?.sourcePlanId).toBe(plan.id);
    expect(req.prefill?.sourcePlanGameId).toBe(plan.games[0].id);
    // Starters + the six waiting subs on the sideline.
    expect(req.prefill?.playersOnField).toHaveLength(14);
    expect(req.prefill?.plannedSubs).toHaveLength(7); // one starter comes back on
    expect(new Set(req.initialSelectedPlayerIds)).toEqual(new Set(squad.map((p) => p.id)));
  });
});

describe('buildNextGameRequest: kick-off and side', () => {
  it('passes on the given ones; without them no time and a home match', () => {
    const plan = buildFirstPlan(input());
    expect(buildNextGameRequest({ ...input(), gameTime: '12:15', homeOrAway: 'away' }, plan)).toMatchObject({ gameTime: '12:15', homeOrAway: 'away' });
    expect(buildNextGameRequest(input(), plan)).toMatchObject({ gameTime: '', homeOrAway: 'home' });
  });
});

describe('createNextGamePair', () => {
  it('saves the plan, then creates the game from it', async () => {
    const order: string[] = [];
    const savePlan = jest.fn(async (p: PlaytimePlan) => {
      order.push('plan');
      return p;
    });
    const createGame = jest.fn(async (_req: StartNewGameRequest) => {
      order.push('game');
      return { gameId: 'game-1' };
    });
    const deletePlan = jest.fn(async () => true);

    const pair = await createNextGamePair({ savePlan, deletePlan, createGame }, input());

    expect(order).toEqual(['plan', 'game']);
    const saved = savePlan.mock.calls[0][0];
    expect(pair).toEqual({ gameId: 'game-1', planId: saved.id, planGameId: saved.games[0].id });
    expect(createGame.mock.calls[0][0].prefill?.sourcePlanId).toBe(saved.id);
    expect(deletePlan).not.toHaveBeenCalled();
  });

  it('removes the plan again when the game cannot be created (no orphan plan)', async () => {
    const savePlan = jest.fn(async (p: PlaytimePlan) => p);
    const deletePlan = jest.fn(async () => true);
    const createGame = jest.fn(async () => null);

    await expect(createNextGamePair({ savePlan, deletePlan, createGame }, input())).rejects.toThrow();
    expect(deletePlan).toHaveBeenCalledWith(savePlan.mock.calls[0][0].id);
  });

  it('treats a throwing game creation the same way', async () => {
    const savePlan = jest.fn(async (p: PlaytimePlan) => p);
    const deletePlan = jest.fn(async () => true);
    const createGame = jest.fn(async () => {
      throw new Error('offline');
    });

    await expect(createNextGamePair({ savePlan, deletePlan, createGame }, input())).rejects.toThrow();
    expect(deletePlan).toHaveBeenCalledTimes(1);
  });

  it('creates no game when the plan cannot be saved', async () => {
    const createGame = jest.fn();
    await expect(
      createNextGamePair({ savePlan: async () => null, deletePlan: async () => true, createGame }, input()),
    ).rejects.toThrow();
    expect(createGame).not.toHaveBeenCalled();
  });

  it('refuses an empty squad (nothing to plan)', async () => {
    const savePlan = jest.fn();
    await expect(
      createNextGamePair({ savePlan, deletePlan: jest.fn(), createGame: jest.fn() }, input({ players: [] })),
    ).rejects.toThrow();
    expect(savePlan).not.toHaveBeenCalled();
  });
});

describe('reshufflePlan', () => {
  it('changes the lineup but keeps the roster order', () => {
    const plan = buildFirstPlan(input());
    // Reverse order: Math.random() -> 0 makes Fisher-Yates rotate deterministically.
    const next = reshufflePlan(plan, () => 0);
    expect(next.players).toEqual(plan.players);
    expect(next.games[0].startingSlots).not.toEqual(plan.games[0].startingSlots);
    expect(minutesOf(next)).toBe(8);
  });

  it('is deterministic for the same random source', () => {
    const plan = buildFirstPlan(input());
    const seq = () => {
      let i = 0;
      const values = [0.1, 0.7, 0.3, 0.9, 0.5];
      return () => values[i++ % values.length];
    };
    // Sub ids are fresh per call; the lineup and the schedule are what matter.
    const shape = (p: PlaytimePlan) => ({
      slots: p.games[0].startingSlots,
      subs: p.games[0].subs.map(({ slotId, timeSeconds, inPlayerId }) => ({ slotId, timeSeconds, inPlayerId })),
    });
    expect(shape(reshufflePlan(plan, seq()))).toEqual(shape(reshufflePlan(plan, seq())));
  });
});

/**
 * "Sekoita uudelleen" used to throw the coach's own keeper away.
 * @critical
 */
describe('the coach decides who is in goal and how the changes are made', () => {
  const seeds = [0, 0.3, 0.6, 0.9];
  const gameOf = (p: PlaytimePlan) => p.games[0];

  it('a shuffle keeps the keeper picked by hand, every time', () => {
    const plan = buildFirstPlan(input());
    const [keeper] = gameKeepers(gameOf(plan));
    const mine = squad.find((p) => p.id !== keeper)!.id;
    const picked = { ...plan, games: [swapPlayersInGame(gameOf(plan), keeper, mine)] };
    let next = picked;
    for (const seed of seeds) {
      next = reshufflePlan(next, () => seed);
      expect(gameKeepers(gameOf(next))).toEqual([mine]);
    }
  });

  it('a shuffle may change the keeper the suggestion itself put there', () => {
    const plan = buildFirstPlan(input());
    const keepers = new Set(seeds.map((seed) => gameKeepers(gameOf(reshufflePlan(plan, () => seed)))[0]));
    expect(keepers.size).toBeGreaterThan(1);
  });

  it('two keepers change at half time, both play outfield too, and a shuffle keeps them', () => {
    const first = buildFirstPlan(input());
    const two = changePlanKeepers(first, first.games[0].id, ['p3', 'p9']);
    for (const p of [two, reshufflePlan(two, () => 0.4)]) {
      expect(gameKeepers(gameOf(p))).toEqual(['p3', 'p9']);
      expect(gameOf(p).subs.filter((s) => s.slotId === 'gk').map((s) => s.timeSeconds)).toEqual([25 * 60]);
      // Nobody is in goal the whole game, so all 14 share the minutes: gap 10 at most.
      expect(planSpread(p).fullTimeKeepers).toEqual([]);
      expect(spreadGapSeconds(planSpread(p))).toBeLessThanOrEqual(600);
    }
    // Back to one: only the first stays in goal.
    expect(gameKeepers(gameOf(changePlanKeepers(two, two.games[0].id, ['p3'])))).toEqual(['p3']);
  });

  it('the style of the changes is stored on the plan and a shuffle uses it', () => {
    const plan = buildFirstPlan(input());
    expect(plan.rotation).toBe('even');
    expect(subMoments(gameOf(plan))).toHaveLength(3);
    const quiet = changePlanRotation(plan, 'halfTime');
    expect(quiet.rotation).toBe('halfTime');
    expect(subMoments(gameOf(quiet))).toEqual([25 * 60]);
    const shuffledQuiet = reshufflePlan(quiet, () => 0.5);
    expect(shuffledQuiet.rotation).toBe('halfTime');
    expect(subMoments(gameOf(shuffledQuiet))).toEqual([25 * 60]);
  });
});

/** "Kumoa" after a new lineup. @critical */
describe('the game line-up read before an edit and put back', () => {
  const subs: PlannedGameSub[] = [{ id: 'old', timeSeconds: 900, slotId: 's0', inPlayerId: 'p9', outPlayerId: 'p2' }];
  const setUp = (game: AppState) => {
    const store = { game, subs };
    return {
      store,
      deps: {
        savePlan: jest.fn(async (p: PlaytimePlan): Promise<PlaytimePlan | null> => p),
        getGame: jest.fn(async () => store.game as AppState | null),
        saveGame: jest.fn(async (_id: string, g: AppState) => (store.game = g)),
        getGameSubs: jest.fn(async () => store.subs),
        setGameSubs: jest.fn(async (_id: string, s: PlannedGameSub[]) => {
          store.subs = s;
          return true;
        }),
      },
    };
  };
  const handMoved = () =>
    TestFixtures.games.newGame({
      availablePlayers: squad,
      selectedPlayerIds: ['p1', 'p2'],
      playersOnField: [{ ...squad[0], relX: 0.123, relY: 0.456 }],
    }) as AppState;

  it('puts back exactly the pitch, the squad and the planned subs; the rest of the game stays as it is now', async () => {
    const original = handMoved();
    const { store, deps } = setUp(original);
    const plan = buildFirstPlan(input());
    const lineup = await readPairedGameLineup(deps, 'game-1');
    store.game = { ...original, playersOnField: [], selectedPlayerIds: ['p5'], gameDate: '2026-12-24' };
    store.subs = [];
    await restorePairedGame(deps, plan, 'game-1', lineup!);
    expect(store.game).toEqual({ ...original, gameDate: '2026-12-24' });
    expect(store.subs).toEqual(subs);
    expect(deps.savePlan).toHaveBeenCalledWith(plan);
  });

  it('a game that has started is left alone', async () => {
    const { deps } = setUp(handMoved());
    const lineup = await readPairedGameLineup(deps, 'game-1');
    deps.getGame.mockResolvedValue(TestFixtures.games.inProgress({ availablePlayers: squad }) as AppState);
    await restorePairedGame(deps, buildFirstPlan(input()), 'game-1', lineup!);
    expect(deps.saveGame).not.toHaveBeenCalled();
    expect(deps.setGameSubs).not.toHaveBeenCalled();
  });

  it('a failed write is not silent', async () => {
    const { deps } = setUp(handMoved());
    const lineup = await readPairedGameLineup(deps, 'game-1');
    deps.savePlan.mockResolvedValue(null);
    await expect(restorePairedGame(deps, buildFirstPlan(input()), 'game-1', lineup!)).rejects.toThrow();
  });
});

describe('changePlanGameLength', () => {
  it('keeps the lineup and moves each change to the same relative moment', () => {
    const plan = buildFirstPlan(input({ periodMinutes: 25 }));
    const gameId = plan.games[0].id;
    const times = (g: PlaytimePlan['games'][number]) => [...new Set(g.subs.map((s) => s.timeSeconds / 60))].sort((a, b) => a - b);
    expect(times(plan.games[0])).toEqual([15, 25, 35]);

    const next = changePlanGameLength(plan, gameId, 2, 15);
    const g = next.games[0];
    expect(g).toMatchObject({ numberOfPeriods: 2, periodMinutes: 15 });
    expect(g.startingSlots).toEqual(plan.games[0].startingSlots);
    // Half time stays half time; the others keep their share of the game.
    expect(times(g)).toEqual([9, 15, 21]);
    expect(g.subs.every((s) => s.timeSeconds > 0 && s.timeSeconds < gameTotalSeconds(g))).toBe(true);
  });
});

describe('changePlanFormation', () => {
  const filled = (plan: PlaytimePlan) => ensureStartingSlots(plan.games[0]).map((s) => s.playerId);

  it('keeps every player, their minutes and the changes inside the same format', () => {
    const plan = buildFirstPlan(input());
    const next = changePlanFormation(plan, plan.games[0].id, '8v8-3-3-1');
    expect(next.games[0].formationId).toBe('8v8-3-3-1');
    expect(ensureStartingSlots(next.games[0])).toEqual(ensureStartingSlots(plan.games[0]));
    expect(next.games[0].subs).toEqual(plan.games[0].subs);
  });

  it.each([['5v5-1-2-1', 5], ['11v11-4-3-3', 11]])('suggests a full lineup again for %s', (formationId, size) => {
    const plan = buildFirstPlan(input());
    const next = changePlanFormation(plan, plan.games[0].id, formationId);
    const starters = filled(next);
    expect(starters).toHaveLength(size);
    expect(starters).not.toContain(null);
    expect(new Set(starters).size).toBe(size);
    const slots = new Set(ensureStartingSlots(next.games[0]).map((s) => s.slotId));
    expect(next.games[0].subs.length).toBeGreaterThan(0);
    expect(next.games[0].subs.every((sub) => slots.has(sub.slotId))).toBe(true);
  });

  it('a keeper picked by hand stays in goal in another format', () => {
    const plan = buildFirstPlan(input());
    const picked = changePlanKeepers(plan, plan.games[0].id, ['p9']);
    const next = changePlanFormation(picked, plan.games[0].id, '5v5-1-2-1');
    expect(gameKeepers(next.games[0])[0]).toBe('p9');
  });

  it('is the same plan when nothing changes', () => {
    const plan = buildFirstPlan(input());
    expect(changePlanFormation(plan, plan.games[0].id, plan.games[0].formationId)).toBe(plan);
  });
});

describe('syncPairedGame', () => {
  const makeDeps = (game: AppState) => {
    const store: Record<string, AppState> = { 'game-1': game };
    return {
      store,
      deps: {
        savePlan: jest.fn(async (p: PlaytimePlan) => p),
        getGame: jest.fn(async (id: string) => store[id] ?? null),
        saveGame: jest.fn(async (id: string, g: AppState) => {
          store[id] = g;
          return g;
        }),
        getPlanLink: jest.fn(async () => null as null | { planId: string; planGameId: string }),
        getMasterRoster: jest.fn(async () => squad),
        setGameSubs: jest.fn(async () => true),
      },
    };
  };

  it('saves the plan and re-applies its lineup and subs to the linked, unplayed game', async () => {
    const plan = buildFirstPlan(input());
    const game = TestFixtures.games.newGame({ availablePlayers: squad, selectedPlayerIds: [], playersOnField: [] });
    const { deps, store } = makeDeps(game);
    deps.getPlanLink.mockResolvedValue({ planId: plan.id, planGameId: plan.games[0].id });

    const res = await syncPairedGame(deps, plan, 'game-1', { gameDate: '2026-11-29' });

    expect(res).toEqual({ applied: true });
    expect(deps.savePlan).toHaveBeenCalledWith(plan);
    expect(store['game-1'].gameDate).toBe('2026-11-29');
    expect(store['game-1'].playersOnField.length).toBeGreaterThanOrEqual(8);
    expect(deps.setGameSubs).toHaveBeenCalledWith('game-1', expect.any(Array));
  });

  it('still writes the date/length change when the game can no longer be re-applied', async () => {
    const plan = buildFirstPlan(input());
    const game = TestFixtures.games.inProgress({ availablePlayers: squad });
    const { deps, store } = makeDeps(game);
    deps.getPlanLink.mockResolvedValue({ planId: plan.id, planGameId: plan.games[0].id });

    const res = await syncPairedGame(deps, plan, 'game-1', { periodDurationMinutes: 20 });

    expect(res).toEqual({ applied: false, reason: 'played' });
    expect(store['game-1'].periodDurationMinutes).toBe(20);
    expect(deps.setGameSubs).not.toHaveBeenCalled();
  });

  it('throws when the plan cannot be saved', async () => {
    const plan = buildFirstPlan(input());
    const { deps } = makeDeps(TestFixtures.games.newGame());
    deps.savePlan.mockResolvedValue(null as unknown as PlaytimePlan);
    await expect(syncPairedGame(deps, plan, 'game-1')).rejects.toThrow();
  });
});

/**
 * "Suunnittele kokoonpano" on Home's next-match card (critical batch): a game
 * that exists but has no plan gets its one-game plan, linked and applied, the
 * same shape as a game made by the next-match step.
 * @critical
 */
describe('createPlanForGame', () => {
  const game = { gameStatus: 'notStarted', gameEvents: [] } as unknown as AppState;
  const deps = (over: Partial<CreatePlanForGameDeps> = {}): CreatePlanForGameDeps => ({
    savePlan: jest.fn(async (p: PlaytimePlan) => p),
    deletePlan: jest.fn(async () => true),
    setPlanLink: jest.fn(async () => true),
    deletePlanLink: jest.fn(async () => true),
    applyPlan: jest.fn(async () => ({ ok: true })),
    ...over,
  });

  it('saves the plan, links the game to it and applies it', async () => {
    const d = deps();
    const result = await createPlanForGame(d, input(), 'game-7', game);
    const saved = (d.savePlan as jest.Mock).mock.calls[0][0] as PlaytimePlan;
    expect(result).toEqual({ gameId: 'game-7', planId: saved.id, planGameId: saved.games[0].id });
    expect(d.setPlanLink).toHaveBeenCalledWith('game-7', { planId: saved.id, planGameId: saved.games[0].id });
    expect(d.applyPlan).toHaveBeenCalledWith('game-7', game);
    expect(d.deletePlan).not.toHaveBeenCalled();
  });

  it('removes the plan and the link again when the plan cannot be applied (the match started meanwhile)', async () => {
    const d = deps({ applyPlan: jest.fn(async () => ({ ok: false, reason: 'played' as const })) });
    await expect(createPlanForGame(d, input(), 'game-7', game)).rejects.toThrow();
    expect(d.deletePlanLink).toHaveBeenCalledWith('game-7');
    expect(d.deletePlan).toHaveBeenCalled();
  });

  it('removes the plan when the link cannot be written', async () => {
    const d = deps({ setPlanLink: jest.fn(async () => false) });
    await expect(createPlanForGame(d, input(), 'game-7', game)).rejects.toThrow();
    expect(d.deletePlan).toHaveBeenCalled();
    expect(d.applyPlan).not.toHaveBeenCalled();
  });

  it('refuses a squad with nobody in it', async () => {
    await expect(createPlanForGame(deps(), input({ players: [] }), 'game-7', game)).rejects.toThrow();
  });
});
