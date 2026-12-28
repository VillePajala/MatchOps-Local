import {
  daysSinceEdit,
  findHomePlanPrompt,
  gamesToCreate,
  HOME_PLAN_PROMPT_DAYS,
  isLinkedGameStale,
  planFooterState,
  staleLinkedGames,
} from './planGamesStatus';
import { buildReapplyPatch } from './reapply';
import type { PlaytimePlan, PlanGame } from './types';
import type { AppState, Player } from '@/types';

const roster: Player[] = [
  { id: 'a', name: 'Alex' },
  { id: 'b', name: 'Sam' },
  { id: 'c', name: 'Jo' },
  { id: 'd', name: 'Max' },
  { id: 'e', name: 'Kai' },
  { id: 'f', name: 'Niko' },
];

const planGame = (id: string, over: Partial<PlanGame> = {}): PlanGame => ({
  id,
  label: `Peli ${id}`,
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  startingSlots: [
    { slotId: 'gk', playerId: 'a' },
    { slotId: 's0', playerId: 'b' },
    { slotId: 's1', playerId: 'c' },
    { slotId: 's2', playerId: 'd' },
    { slotId: 's3', playerId: 'e' },
  ],
  subs: [{ id: `x-${id}`, slotId: 's0', timeSeconds: 720, inPlayerId: 'f' }],
  ...over,
});

const makePlan = (games: PlanGame[], over: Partial<PlaytimePlan> = {}): PlaytimePlan => ({
  id: 'plan-1',
  name: 'Talviturnaus',
  version: 1,
  createdAt: '2027-01-01T10:00:00.000Z',
  updatedAt: '2027-01-09T10:00:00.000Z',
  players: roster.map((p) => ({ id: p.id, name: p.name })),
  games,
  ...over,
});

const baseGame = (over: Partial<AppState> = {}): AppState =>
  ({
    gameStatus: 'notStarted',
    gameEvents: [],
    availablePlayers: roster,
    selectedPlayerIds: [],
    playersOnField: [],
    formationSnapPoints: [],
    ...over,
  }) as unknown as AppState;

/** A game exactly as the plan builds it now (what creation / re-apply stores). */
const gameFromPlan = (plan: PlaytimePlan, pg: PlanGame) => {
  const r = buildReapplyPatch(baseGame(), plan, pg, roster);
  return { game: baseGame(r.patch), subs: r.plannedSubs ?? [] };
};

describe('planFooterState', () => {
  const three = makePlan([planGame('g1'), planGame('g2'), planGame('g3')]);

  it('is "missing" with 0/3 when no counted game exists yet', () => {
    expect(planFooterState(three, {}, 0)).toEqual({ kind: 'missing', created: 0, total: 3, toCreate: 3 });
  });

  it('stays "missing" while some counted games are not created (missing beats stale)', () => {
    expect(planFooterState(three, { g1: 'game_1' }, 1)).toEqual({ kind: 'missing', created: 1, total: 3, toCreate: 2 });
  });

  it('is "stale" once every counted game exists but some carry an older plan', () => {
    expect(planFooterState(three, { g1: 'a', g2: 'b', g3: 'c' }, 2)).toEqual({ kind: 'stale', count: 2 });
  });

  it('is "allCreated" when every counted game exists and is in step', () => {
    expect(planFooterState(three, { g1: 'a', g2: 'b', g3: 'c' }, 0)).toEqual({ kind: 'allCreated', count: 3 });
  });

  /** A started match keeps its plan: the footer must not say the edited one shows on the field. */
  it('is "started" when a counted game has kicked off, unless others still need creating or updating', () => {
    const created = { g1: 'a', g2: 'b', g3: 'c' };
    expect(planFooterState(three, created, 0, new Set(['g2']))).toEqual({ kind: 'started', count: 3 });
    expect(planFooterState(three, created, 1, new Set(['g2']))).toEqual({ kind: 'stale', count: 1 });
    expect(planFooterState(three, { g2: 'b' }, 0, new Set(['g2']))).toMatchObject({ kind: 'missing' });
  });

  it('counts only counted games: a "Not counted" game is never offered', () => {
    const plan = makePlan([planGame('g1'), planGame('g2', { included: false })]);
    expect(planFooterState(plan, {}, 0)).toEqual({ kind: 'missing', created: 0, total: 1, toCreate: 1 });
    expect(planFooterState(plan, { g1: 'a' }, 0)).toEqual({ kind: 'allCreated', count: 1 });
    expect(gamesToCreate(plan, {}).map((g) => g.id)).toEqual(['g1']);
  });

  it('is null when the plan has no counted games', () => {
    expect(planFooterState(makePlan([planGame('g1', { included: false })]), {}, 0)).toBeNull();
  });
});

describe('isLinkedGameStale', () => {
  it('is false for a game exactly as the plan builds it', () => {
    const pg = planGame('g1');
    const plan = makePlan([pg]);
    const { game, subs } = gameFromPlan(plan, pg);
    expect(isLinkedGameStale(game, plan, pg, subs, roster)).toBe(false);
  });

  it('is true when the plan\'s subs were edited since', () => {
    const pg = planGame('g1');
    const plan = makePlan([pg]);
    const { game, subs } = gameFromPlan(plan, pg);
    const edited = { ...pg, subs: [{ id: 'x-g1', slotId: 's0', timeSeconds: 600, inPlayerId: 'f' }] };
    expect(isLinkedGameStale(game, makePlan([edited]), edited, subs, roster)).toBe(true);
  });

  it('is true when the plan\'s starting lineup was edited since', () => {
    const pg = planGame('g1');
    const plan = makePlan([pg]);
    const { game, subs } = gameFromPlan(plan, pg);
    const edited = {
      ...pg,
      startingSlots: pg.startingSlots.map((s) => (s.slotId === 's1' ? { ...s, playerId: 'f' } : s.slotId === 's0' ? s : s)),
      subs: [],
    };
    expect(isLinkedGameStale(game, makePlan([edited]), edited, subs, roster)).toBe(true);
  });

  it('is never true for a played game (it is never updated)', () => {
    const pg = planGame('g1');
    const plan = makePlan([pg]);
    const { game } = gameFromPlan(plan, pg);
    expect(isLinkedGameStale({ ...game, gameStatus: 'inProgress' }, plan, pg, [], roster)).toBe(false);
  });

  it('ignores the order the subs and players are stored in', () => {
    const pg = planGame('g1', {
      subs: [
        { id: 'x1', slotId: 's0', timeSeconds: 720, inPlayerId: 'f' },
        { id: 'x2', slotId: 's1', timeSeconds: 360, inPlayerId: 'b' },
      ],
    });
    const plan = makePlan([pg]);
    const { game, subs } = gameFromPlan(plan, pg);
    const shuffled = { ...game, playersOnField: [...game.playersOnField].reverse() };
    expect(isLinkedGameStale(shuffled, plan, pg, [...subs].reverse(), roster)).toBe(false);
  });
});

describe('staleLinkedGames', () => {
  it('lists only the linked, existing games of this plan that differ', () => {
    const g1 = planGame('g1');
    const g2 = planGame('g2');
    const plan = makePlan([g1, g2]);
    const a = gameFromPlan(plan, g1);
    const b = gameFromPlan(plan, g2);
    const links = {
      game_a: { planId: 'plan-1', planGameId: 'g1' },
      game_b: { planId: 'plan-1', planGameId: 'g2' },
      game_gone: { planId: 'plan-1', planGameId: 'g2' },
      game_other: { planId: 'plan-2', planGameId: 'g1' },
    };
    const games = { game_a: a.game, game_b: b.game, game_other: a.game };
    const subs = { game_a: a.subs, game_b: [] };
    expect(staleLinkedGames(plan, games, links, subs, roster)).toEqual([{ gameId: 'game_b', planGameId: 'g2' }]);
  });
});

describe('findHomePlanPrompt', () => {
  const now = Date.parse('2027-01-10T12:00:00.000Z');
  const plan = (id: string, updatedAt: string, over: Partial<PlaytimePlan> = {}) =>
    makePlan([planGame('g1'), planGame('g2'), planGame('g3')], { id, updatedAt, ...over });

  it('offers the latest plan with counted games without a match', () => {
    const p = plan('p1', '2027-01-09T10:00:00.000Z');
    expect(findHomePlanPrompt([p], {}, {}, new Set(), now)).toEqual({
      planId: 'p1',
      planName: 'Talviturnaus',
      updatedAt: '2027-01-09T10:00:00.000Z',
      gameCount: 3,
      missingCount: 3,
      playerCount: 6,
      firstMissingGameId: 'g1',
    });
  });

  it('counts only counted games, and only games whose match still exists', () => {
    const p = makePlan([planGame('g1'), planGame('g2'), planGame('g3', { included: false })], {
      id: 'p1',
      updatedAt: '2027-01-09T10:00:00.000Z',
    });
    const links = { game_1: { planId: 'p1', planGameId: 'g1' }, game_deleted: { planId: 'p1', planGameId: 'g2' } };
    const result = findHomePlanPrompt([p], links, { game_1: {} }, new Set(), now);
    expect(result).toMatchObject({ gameCount: 2, missingCount: 1, firstMissingGameId: 'g2' });
  });

  it('goes away once every counted game exists', () => {
    const p = plan('p1', '2027-01-09T10:00:00.000Z');
    const links = {
      game_1: { planId: 'p1', planGameId: 'g1' },
      game_2: { planId: 'p1', planGameId: 'g2' },
      game_3: { planId: 'p1', planGameId: 'g3' },
    };
    expect(findHomePlanPrompt([p], links, { game_1: {}, game_2: {}, game_3: {} }, new Set(), now)).toBeNull();
  });

  it(`goes away after ${HOME_PLAN_PROMPT_DAYS} days without edits`, () => {
    expect(findHomePlanPrompt([plan('p1', '2026-12-27T11:00:00.000Z')], {}, {}, new Set(), now)).toBeNull();
    expect(findHomePlanPrompt([plan('p1', '2026-12-27T13:00:00.000Z')], {}, {}, new Set(), now)).not.toBeNull();
  });

  it('skips archived and hidden plans', () => {
    const archived = plan('p1', '2027-01-09T10:00:00.000Z', { archived: true });
    const hidden = plan('p2', '2027-01-09T09:00:00.000Z');
    const older = plan('p3', '2027-01-08T09:00:00.000Z');
    expect(findHomePlanPrompt([archived, hidden, older], {}, {}, new Set(['p2']), now)?.planId).toBe('p3');
  });

  it('looks only at the most recently edited plan: an older draft never resurfaces behind it', () => {
    const done = plan('p-new', '2027-01-09T10:00:00.000Z');
    const draft = plan('p-old', '2027-01-08T10:00:00.000Z');
    const links = {
      game_1: { planId: 'p-new', planGameId: 'g1' },
      game_2: { planId: 'p-new', planGameId: 'g2' },
      game_3: { planId: 'p-new', planGameId: 'g3' },
    };
    expect(findHomePlanPrompt([draft, done], links, { game_1: {}, game_2: {}, game_3: {} }, new Set(), now)).toBeNull();
  });

  it('is null with no plans', () => {
    expect(findHomePlanPrompt([], {}, {}, new Set(), now)).toBeNull();
  });
});

describe('daysSinceEdit', () => {
  it('counts calendar days: 0 today, 1 yesterday', () => {
    const now = new Date(2027, 0, 10, 9, 0).getTime();
    expect(daysSinceEdit(new Date(2027, 0, 10, 8, 0).toISOString(), now)).toBe(0);
    expect(daysSinceEdit(new Date(2027, 0, 9, 23, 0).toISOString(), now)).toBe(1);
    expect(daysSinceEdit(new Date(2027, 0, 5, 23, 0).toISOString(), now)).toBe(5);
  });
});
