import type { AppState, Player } from '@/types';
import { createPlan } from './storage';
import { ensureStartingSlots } from './lineup';
import { buildPrefillFromPlan } from './prefill';
import { replacePlayerInPlan } from './roster';
import { suggestFairShareLineup } from './suggest';
import { planSpread } from './spread';
import { followPlayersOnField, type PlannedGameSub } from './gameSubs';
import type { PlaytimePlan } from './types';
import {
  isMatchBehind,
  NO_TEAM,
  plannedMatches,
  plannedMinutes,
  seasonToShow,
  type PlannedMatch,
  type PlannedMatchInput,
} from './plannedMinutes';

const TODAY = '2027-01-01';
const TEAM = 'team_a';
/** 5v5: a keeper and four outfield players. */
const FORMATION = '5v5-2-2';
const MIN = 60;

const squadOf = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Pelaaja ${i}` }) as Player);

/** One planned game, 2 x 10 min, p0 in goal, p1-p4 outfield; the rest on the bench. */
const planOf = (id: string, players: Player[], subs: PlaytimePlan['games'][number]['subs'] = [], games = 1): PlaytimePlan => {
  const plan = createPlan({
    name: id,
    players: players.map((p) => ({ id: p.id, name: p.name })),
    gameCount: games,
    formationId: FORMATION,
    numberOfPeriods: 2,
    periodMinutes: 10,
    teamId: TEAM,
  });
  return {
    ...plan,
    id,
    games: plan.games.map((g, gi) => {
      const slots = ensureStartingSlots(g);
      const gk = slots.find((s) => s.slotId === 'gk')!;
      const field = slots.filter((s) => s !== gk);
      return {
        ...g,
        id: `${id}_g${gi}`,
        startingSlots: [
          { ...gk, playerId: players[0].id },
          ...field.map((s, i) => ({ ...s, playerId: players[i + 1]?.id ?? null })),
        ],
        subs,
      };
    }),
  };
};
const fieldSlot = (plan: PlaytimePlan, i: number) => plan.games[0].startingSlots[i + 1].slotId;
const sub = (slotId: string, minute: number, inPlayerId: string) => ({ id: `s_${slotId}_${minute}`, slotId, timeSeconds: minute * MIN, inPlayerId });

/** The match the app creates from a planned game, and its stored changes. */
const matchOf = (plan: PlaytimePlan, roster: Player[], over: Partial<AppState> = {}, gameIndex = 0) => {
  const built = buildPrefillFromPlan(plan, plan.games[gameIndex], roster);
  return {
    game: {
      teamId: TEAM,
      teamName: 'Kuusilahti',
      opponentName: 'Lammen Pallo',
      gameDate: '2026-12-01',
      gameStatus: 'notStarted',
      gameEvents: [],
      homeScore: 0,
      awayScore: 0,
      numberOfPeriods: 2,
      periodDurationMinutes: 10,
      availablePlayers: roster,
      selectedPlayerIds: built.selectedPlayerIds,
      playersOnField: [...built.playersOnField, ...built.sidelinePlayers],
      formationSnapPoints: built.formationSnapPoints,
      ...over,
    } as unknown as AppState,
    subs: built.plannedSubs,
  };
};

interface Entry { id: string; plan: PlaytimePlan; gameIndex?: number; match: { game: AppState; subs: PlannedGameSub[] } }
const inputOf = (entries: Entry[], plans: PlaytimePlan[] = entries.map((e) => e.plan)): PlannedMatchInput => ({
  games: Object.fromEntries(entries.map((e) => [e.id, e.match.game])),
  links: Object.fromEntries(entries.map((e) => [e.id, { planId: e.plan.id, planGameId: e.plan.games[e.gameIndex ?? 0].id }])),
  plans: Object.fromEntries(plans.map((p) => [p.id, p])),
  gameSubs: Object.fromEntries(entries.map((e) => [e.id, e.match.subs])),
  today: TODAY,
});
const minutesIn = (match: PlannedMatch) => Object.fromEntries(match.players.map((p) => [p.playerId, p.seconds / MIN]));

describe('plannedMatches', () => {
  const six = squadOf(6);
  const base = planOf('plan1', six);
  const withSub = planOf('plan1', six, [sub(fieldSlot(base, 0), 10, 'p5')]);

  it('reads the planned minutes of a match made from a plan', () => {
    const [match] = plannedMatches(inputOf([{ id: 'game_1_a', plan: withSub, match: matchOf(withSub, six) }]));
    expect(match).toMatchObject({ gameId: 'game_1_a', teamId: TEAM, lengthSeconds: 20 * MIN });
    expect(minutesIn(match)).toEqual({ p0: 20, p1: 10, p2: 20, p3: 20, p4: 20, p5: 10 });
    expect(match.players.find((p) => p.playerId === 'p0')?.goalSeconds).toBe(20 * MIN);
  });

  it('gives the same seconds as the planner for a suggested plan with keepers sharing the goal', () => {
    const roster = squadOf(9);
    const plan = suggestFairShareLineup(planOf('plan1', roster));
    const [match] = plannedMatches(inputOf([{ id: 'game_1_a', plan, match: matchOf(plan, roster) }]));
    const spread = planSpread(plan);
    const keepers = new Set(spread.fullTimeKeepers.map((k) => k.playerId));
    const outfield = match.players.filter((p) => !keepers.has(p.playerId)).map((p) => p.seconds);
    expect(match.players).toHaveLength(9);
    expect({ minSeconds: Math.min(...outfield), maxSeconds: Math.max(...outfield) }).toEqual(spread.outfield);
  });

  it('counts only matches that are over or dated before today', () => {
    const on = (id: string, over: Partial<AppState>) => ({ id, plan: withSub, match: matchOf(withSub, six, { opponentName: id, ...over }) });
    const ids = plannedMatches(
      inputOf([
        on('game_1_past', { gameDate: '2026-12-31' }),
        on('game_2_today', { gameDate: TODAY }),
        on('game_3_todayOver', { gameDate: TODAY, gameStatus: 'gameEnd' }),
        on('game_4_todayRunning', { gameDate: TODAY, gameStatus: 'inProgress' }),
        on('game_5_coming', { gameDate: '2027-01-09' }),
        on('unsaved_game', { gameDate: '2026-12-31' }),
        on('game_6_noDate', { gameDate: '' }),
      ]),
    ).map((m) => m.gameId);
    expect(ids).toEqual(['game_1_past', 'game_3_todayOver']);
  });

  it('skips a link whose match, plan or planned game is gone', () => {
    const input = inputOf([{ id: 'game_1_a', plan: withSub, match: matchOf(withSub, six) }]);
    expect(plannedMatches({ ...input, games: {} })).toEqual([]);
    expect(plannedMatches({ ...input, plans: {} })).toEqual([]);
    expect(plannedMatches({ ...input, plans: { plan1: { ...withSub, games: [] } } })).toEqual([]);
  });

  it('counts a what-if planned game once a real match was made from it', () => {
    const plan = { ...withSub, games: withSub.games.map((g) => ({ ...g, included: false })) };
    expect(plannedMatches(inputOf([{ id: 'game_1_a', plan, match: matchOf(plan, six) }]))).toHaveLength(1);
  });

  it('leaves an absent player out of the match', () => {
    const plan = { ...withSub, games: withSub.games.map((g) => ({ ...g, subs: [], absentIds: ['p5'] })) };
    const [match] = plannedMatches(inputOf([{ id: 'game_1_a', plan, match: matchOf(plan, six) }]));
    expect(minutesIn(match)).not.toHaveProperty('p5');
  });

  it('counts a player planned for the bench only as available with no minutes', () => {
    const [match] = plannedMatches(inputOf([{ id: 'game_1_a', plan: base, match: matchOf(base, six) }]));
    expect(minutesIn(match).p5).toBe(0);
  });

  it('uses the match length the coach set on the match', () => {
    const [match] = plannedMatches(
      inputOf([{ id: 'game_1_a', plan: withSub, match: matchOf(withSub, six, { periodDurationMinutes: 15 }) }]),
    );
    expect(match.lengthSeconds).toBe(30 * MIN);
    expect(minutesIn(match)).toMatchObject({ p1: 10, p5: 20, p2: 30 });
  });

  describe('the match keeps the plan it was played with', () => {
    const played = { gameStatus: 'gameEnd' } as Partial<AppState>;

    it('is not changed by a later edit of the plan', () => {
      const match = matchOf(withSub, six, played);
      const edited = { ...withSub, games: withSub.games.map((g) => ({ ...g, subs: [sub(fieldSlot(base, 1), 5, 'p5')], absentIds: [] })) };
      const [read] = plannedMatches(inputOf([{ id: 'game_1_a', plan: withSub, match }], [edited]));
      expect(minutesIn(read)).toEqual({ p0: 20, p1: 10, p2: 20, p3: 20, p4: 20, p5: 10 });
    });

    it('is not changed when an injured player is replaced in the whole plan afterwards', () => {
      // p2 plays the whole match, so no planned change names them.
      const match = matchOf(withSub, six, played);
      const replaced = replacePlayerInPlan(withSub, 'p2', { id: 'p9', name: 'Uusi' });
      const [read] = plannedMatches(inputOf([{ id: 'game_1_a', plan: withSub, match }], [replaced]));
      expect(minutesIn(read)).toEqual({ p0: 20, p1: 10, p2: 20, p3: 20, p4: 20, p5: 10 });
    });

    it('does not follow the real changes made on the pitch during the match', () => {
      const seven = squadOf(7);
      const plan = planOf('plan1', seven, withSub.games[0].subs);
      const match = matchOf(plan, seven, played);
      // p6, planned for the bench, really came on for p2.
      const field = match.game.playersOnField.map((p) => (p.id === 'p2' ? { ...p, id: 'p6' } : p));
      const [read] = plannedMatches(inputOf([{ id: 'game_1_a', plan, match: { ...match, game: { ...match.game, playersOnField: field } } }]));
      expect(minutesIn(read)).toMatchObject({ p2: 20, p6: 0 });
    });

    it('reads the plan when the match has no stored changes of its own', () => {
      const match = { ...matchOf(withSub, six, played), subs: [] };
      const [read] = plannedMatches(inputOf([{ id: 'game_1_a', plan: withSub, match }]));
      expect(minutesIn(read)).toMatchObject({ p1: 10, p5: 10 });
    });
  });

  it('follows players the coach moved on the pitch before kick-off', () => {
    const seven = squadOf(7);
    const plan = planOf('plan1', seven, withSub.games[0].subs);
    const match = matchOf(plan, seven);
    // p6 takes the place of p1, who was to come off at 10'.
    const field = match.game.playersOnField.map((p) => (p.id === 'p1' ? { ...p, id: 'p6' } : p));
    const subs = followPlayersOnField(match.subs, match.game.playersOnField, field, match.game.formationSnapPoints ?? [], {
      elapsedSeconds: 0,
      beforeKickoff: true,
    });
    const [read] = plannedMatches(inputOf([{ id: 'game_1_a', plan, match: { game: { ...match.game, playersOnField: field }, subs } }]));
    expect(minutesIn(read)).toMatchObject({ p6: 10, p5: 10, p1: 0 });
  });

  describe('two matches from one planned game', () => {
    const entry = (id: string, over: Partial<AppState>) => ({ id, plan: withSub, match: matchOf(withSub, six, over) });

    it('count both when they are different fixtures', () => {
      expect(plannedMatches(inputOf([entry('game_1_a', {}), entry('game_2_b', { opponentName: 'Harjun Haukat' })]))).toHaveLength(2);
    });

    it('count once when the same fixture was made twice, the played one first', () => {
      const ids = (entries: Entry[]) => plannedMatches(inputOf(entries)).map((m) => m.gameId);
      expect(ids([entry('game_1_a', { gameStatus: 'gameEnd' }), entry('game_2_b', { opponentName: ' lammen pallo ' })])).toEqual(['game_1_a']);
      expect(ids([entry('game_1_a', {}), entry('game_2_b', {})])).toEqual(['game_2_b']);
    });
  });

  it('puts a match without a team in its own bucket', () => {
    const [match] = plannedMatches(inputOf([{ id: 'game_1_a', plan: withSub, match: matchOf(withSub, six, { teamId: '' }) }]));
    expect(match.teamId).toBe(NO_TEAM);
  });
});

describe('isMatchBehind', () => {
  it('counts an under-way match only once its day has passed', () => {
    const running = { gameDate: TODAY, gameStatus: 'inProgress', timeElapsedInSeconds: 300 } as AppState;
    expect(isMatchBehind(running, TODAY)).toBe(false);
    expect(isMatchBehind(running, '2027-01-02')).toBe(true);
  });
});

describe('seasonToShow', () => {
  const start = '2000-10-01';
  it('shows the current season once it has a match', () => {
    expect(seasonToShow(['2026-11-01', '2026-03-01'], TODAY, start)).toEqual({ label: '26/27', current: true });
  });
  it('shows last season under its own name until then', () => {
    expect(seasonToShow(['2026-03-01'], TODAY, start)).toEqual({ label: '25/26', current: false });
  });
  it('stays on the current season when there is nothing in either', () => {
    expect(seasonToShow(['2020-03-01'], TODAY, start)).toEqual({ label: '26/27', current: true });
    expect(seasonToShow([], TODAY, start)).toEqual({ label: '26/27', current: true });
  });
});

describe('plannedMinutes', () => {
  const match = (id: string, minutes: Record<string, number>, goal: Record<string, number> = {}, length = 50): PlannedMatch => ({
    gameId: id,
    teamId: TEAM,
    gameDate: '2026-12-01',
    lengthSeconds: length * MIN,
    players: Object.entries(minutes).map(([playerId, m]) => ({ playerId, seconds: m * MIN, goalSeconds: (goal[playerId] ?? 0) * MIN })),
    planPlayerIds: Object.keys(minutes),
  });
  const everyone = (matches: PlannedMatch[]) => new Set(matches.flatMap((m) => m.players.map((p) => p.playerId)));

  it('names those who were away from every match, outside the comparison', () => {
    const played = { ...match('a', { x: 30, y: 25 }), planPlayerIds: ['x', 'y', 'ill', 'deleted', 'guest'] };
    const list = plannedMinutes([played], new Set(['x', 'y', 'ill', 'guest', 'new']), new Set(['x', 'y', 'ill', 'new']));
    expect(list.neverThereIds.sort()).toEqual(['ill', 'new']);
    expect(list.rows.map((r) => r.playerId).sort()).toEqual(['x', 'y']);
    // Without a player list of the team, everybody in the plan counts.
    expect(plannedMinutes([played], new Set(['x', 'y', 'ill', 'guest']), null).neverThereIds.sort()).toEqual(['guest', 'ill']);
  });

  it('sorts by share of the matches attended, not by minutes', () => {
    const matches = [match('a', { x: 30, y: 25 }), match('b', { x: 15 })];
    const { rows, averageShare } = plannedMinutes(matches, everyone(matches), null);
    expect(rows.map((r) => [r.playerId, r.seconds / MIN, r.matchCount, r.share])).toEqual([['x', 45, 2, 0.45], ['y', 25, 1, 0.5]]);
    expect(averageShare).toBeCloseTo(70 / 150);
  });

  it('marks those under 70 % of the average, and nobody exactly at it', () => {
    // Average 20/50; 70 % of it is 14.
    const matches = ['a', 'b', 'c'].map((id) => match(id, { low: 13, edge: 14, c: 26, d: 27 }));
    const { rows } = plannedMinutes(matches, everyone(matches), null);
    expect(rows.filter((r) => r.low).map((r) => r.playerId)).toEqual(['low']);
  });

  it('marks nobody before the third match', () => {
    const two = ['a', 'b'].map((id) => match(id, { low: 5, c: 23, d: 24 }));
    const early = plannedMinutes(two, everyone(two), null);
    expect(early.comparing).toBe(false);
    expect(early.rows.some((r) => r.low)).toBe(false);
    const three = [...two, match('c', { low: 5, c: 23, d: 24 })];
    const list = plannedMinutes(three, everyone(three), null);
    expect(list.comparing).toBe(true);
    expect(list.rows.filter((r) => r.low).map((r) => r.playerId)).toEqual(['low']);
  });

  it('keeps a whole-time goalkeeper out of the average and never marks them', () => {
    const matches = ['a', 'b', 'c'].map((id) => match(id, { gk: 50, x: 20, y: 20 }, { gk: 50 }));
    const { rows, averageShare } = plannedMinutes(matches, everyone(matches), null);
    expect(averageShare).toBe(0.4);
    expect(rows.at(-1)).toMatchObject({ playerId: 'gk', keeper: true, low: false });
  });

  it('compares somebody in goal for one match of two like everybody else', () => {
    const matches = [match('a', { gk: 50, x: 20 }, { gk: 50 }), match('b', { gk: 20, x: 50 })];
    expect(plannedMinutes(matches, everyone(matches), null).rows.every((r) => !r.keeper)).toBe(true);
  });

  it('drops a deleted player from the list and the average', () => {
    const matches = [match('a', { gone: 0, x: 20, y: 20 })];
    const { rows, averageShare } = plannedMinutes(matches, new Set(['x', 'y']), null);
    expect(rows.map((r) => r.playerId)).toEqual(['x', 'y']);
    expect(averageShare).toBe(0.4);
  });

  it('shows a player who is not in the team last, unmarked and outside the average', () => {
    const matches = ['a', 'b', 'c'].map((id) => match(id, { guest: 5, x: 20, y: 22 }));
    const { rows, averageShare } = plannedMinutes(matches, everyone(matches), new Set(['x', 'y']));
    expect(rows.at(-1)).toMatchObject({ playerId: 'guest', inTeam: false, low: false });
    expect(averageShare).toBe(0.42);
  });

  it('handles no matches and nobody with planned time', () => {
    expect(plannedMinutes([], new Set(), null)).toEqual({ matchCount: 0, comparing: false, averageShare: null, neverThereIds: [], rows: [] });
    const empty = ['a', 'b', 'c'].map((id) => match(id, { x: 0, y: 0 }));
    expect(plannedMinutes(empty, everyone(empty), null).rows.every((r) => !r.low && r.share === 0)).toBe(true);
  });
});
