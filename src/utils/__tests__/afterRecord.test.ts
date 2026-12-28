import type { AppState, GameEvent, Player } from '@/types';
import {
  afterRecordEntry,
  isNeverStarted,
  scoreFromGoals,
  prepareAfterRecordEvents,
  addUntimedGoal,
  updateGoal,
  removeEvent,
  stepOpponentGoals,
  opponentGoalBounds,
  lockedPlayerIds,
  buildAfterRecordGame,
} from '../afterRecord';

const TODAY = '2027-01-10';

const game = (over: Partial<AppState> = {}): AppState =>
  ({
    teamName: 'Kotkat',
    opponentName: 'Pallo-Veikot',
    gameDate: '2027-01-09',
    gameTime: '',
    homeOrAway: 'home',
    homeScore: 0,
    awayScore: 0,
    numberOfPeriods: 2,
    periodDurationMinutes: 15,
    gameStatus: 'notStarted',
    timeElapsedInSeconds: 0,
    completedIntervalDurations: [],
    isPlayed: false,
    gameEvents: [],
    selectedPlayerIds: ['p1', 'p2'],
    availablePlayers: [
      { id: 'p1', name: 'Lumi' },
      { id: 'p2', name: 'Eetu' },
    ],
    playersOnField: [{ id: 'p1', name: 'Lumi', relX: 0.5, relY: 0.5 }, { id: 'p2', name: 'Eetu', relX: 0.4, relY: 0.4 }],
    ...over,
  }) as AppState;

const goal = (id: string, over: Partial<GameEvent> = {}): GameEvent => ({ id, type: 'goal', time: 0, timeUnknown: true, ...over });
const opp = (id: string, over: Partial<GameEvent> = {}): GameEvent => ({ id, type: 'opponentGoal', time: 0, timeUnknown: true, ...over });

describe('isNeverStarted', () => {
  it('needs notStarted, no elapsed time and no completed periods', () => {
    expect(isNeverStarted(game())).toBe(true);
    expect(isNeverStarted(game({ timeElapsedInSeconds: 4 }))).toBe(false);
    expect(isNeverStarted(game({ completedIntervalDurations: [{ period: 1, duration: 900, timestamp: 1 }] }))).toBe(false);
    expect(isNeverStarted(game({ gameStatus: 'inProgress' }))).toBe(false);
  });

  it('ignores a score and events (a draft is still never started)', () => {
    expect(isNeverStarted(game({ homeScore: 2, gameEvents: [goal('g1')] }))).toBe(true);
  });
});

describe('afterRecordEntry', () => {
  /** @edge-case results recorded before the played rule keep counting, so they offer editing */
  it('offers edit, not record, for a legacy never-started game with a recorded result', () => {
    expect(afterRecordEntry(game({ isPlayed: true, homeScore: 2, awayScore: 1 }), TODAY, 600)).toBe('edit');
    expect(afterRecordEntry(game({ isPlayed: false, homeScore: 2, awayScore: 1 }), TODAY, 600)).toBe('record');
  });

  /** @critical the entry shows only for a never-started game whose day is over */
  it('offers "record" for a never-started game dated before today', () => {
    expect(afterRecordEntry(game(), TODAY, 600)).toBe('record');
  });

  it('offers nothing for a future game or one still today without kick-off time', () => {
    expect(afterRecordEntry(game({ gameDate: '2027-01-11' }), TODAY, 600)).toBeNull();
    expect(afterRecordEntry(game({ gameDate: TODAY, gameTime: '' }), TODAY, 1439)).toBeNull();
  });

  it('offers "record" today only once the kick-off window has passed', () => {
    const today = game({ gameDate: TODAY, gameTime: '10:00' });
    // 10:00 + 2 x 15 min + 30 min grace = 11:00 (660 min)
    expect(afterRecordEntry(today, TODAY, 659)).toBeNull();
    expect(afterRecordEntry(today, TODAY, 660)).toBe('record');
  });

  it('offers nothing once the clock has run (the C6 path, not this entry)', () => {
    expect(afterRecordEntry(game({ timeElapsedInSeconds: 3 }), TODAY, 600)).toBeNull();
    expect(afterRecordEntry(game({ gameStatus: 'gameEnd', timeElapsedInSeconds: 1800 }), TODAY, 600)).toBeNull();
  });

  it('offers "edit" for an ended game that never had timer progress', () => {
    expect(afterRecordEntry(game({ gameStatus: 'gameEnd', isPlayed: true }), TODAY, 600)).toBe('edit');
  });
});

describe('scoreFromGoals', () => {
  it('maps our goals and theirs onto home/away by homeOrAway', () => {
    const events = [goal('a'), goal('b'), opp('c'), { id: 'n', type: 'note', time: 0 } as GameEvent];
    expect(scoreFromGoals(events, 'home')).toEqual({ homeScore: 2, awayScore: 1 });
    expect(scoreFromGoals(events, 'away')).toEqual({ homeScore: 1, awayScore: 2 });
  });
});

describe('prepareAfterRecordEvents', () => {
  it('flags goals at time 0 as untimed', () => {
    const out = prepareAfterRecordEvents(game({ gameEvents: [{ id: 'g', type: 'goal', time: 0, scorerId: 'p1' }] }), () => 'x');
    expect(out[0]).toMatchObject({ id: 'g', timeUnknown: true, time: 0 });
  });

  it('turns a typed score without its goals into unknown-scorer goals, so the score is never lost', () => {
    let n = 0;
    const out = prepareAfterRecordEvents(game({ homeScore: 2, awayScore: 1, gameEvents: [goal('g1', { scorerId: 'p1' })] }), () => `id${++n}`);
    expect(out.filter((e) => e.type === 'goal')).toHaveLength(2);
    expect(out.filter((e) => e.type === 'opponentGoal')).toHaveLength(1);
    const seeded = out.find((e) => e.id === 'id1');
    expect(seeded).toMatchObject({ type: 'goal', time: 0, timeUnknown: true });
    expect(seeded?.scorerId).toBeUndefined();
  });
});

describe('goal edits', () => {
  it('adds an untimed goal with scorer and assist', () => {
    const out = addUntimedGoal([], { scorerId: 'p1', assisterId: 'p2' }, 'g1');
    expect(out).toEqual([{ id: 'g1', type: 'goal', time: 0, timeUnknown: true, scorerId: 'p1', assisterId: 'p2' }]);
  });

  it('adds an unknown-scorer goal with no assist', () => {
    const out = addUntimedGoal([], {}, 'g1');
    expect(out[0].scorerId).toBeUndefined();
    expect(out[0].assisterId).toBeUndefined();
  });

  it('updates scorer and assist but keeps the time and the flag', () => {
    const out = updateGoal([goal('g1', { scorerId: 'p1' })], 'g1', { scorerId: 'p2', assisterId: undefined });
    expect(out[0]).toEqual({ id: 'g1', type: 'goal', time: 0, timeUnknown: true, scorerId: 'p2', assisterId: undefined });
  });

  it('removes an event by id', () => {
    expect(removeEvent([goal('a'), goal('b')], 'a').map((e) => e.id)).toEqual(['b']);
  });

  it('locks every scorer and assister', () => {
    expect([...lockedPlayerIds([goal('a', { scorerId: 'p1', assisterId: 'p2' }), goal('b')])].sort()).toEqual(['p1', 'p2']);
  });
});

describe('stepOpponentGoals', () => {
  /** @critical "−" removes only untimed opponent goals and stops at the timed ones */
  it('adds an untimed opponent goal on +', () => {
    const out = stepOpponentGoals([], 1, 'o1');
    expect(out).toEqual([{ id: 'o1', type: 'opponentGoal', time: 0, timeUnknown: true }]);
  });

  it('removes the last untimed opponent goal on -', () => {
    const out = stepOpponentGoals([opp('o1'), goal('g'), opp('o2')], -1, 'x');
    expect(out.map((e) => e.id)).toEqual(['o1', 'g']);
  });

  it('never removes a timed opponent goal', () => {
    const events = [opp('t', { time: 400, timeUnknown: undefined })];
    expect(stepOpponentGoals(events, -1, 'x')).toBe(events);
    expect(opponentGoalBounds(events)).toEqual({ count: 1, min: 1 });
  });

  it('reports the count and the floor', () => {
    expect(opponentGoalBounds([opp('a'), opp('b', { time: 300, timeUnknown: undefined })])).toEqual({ count: 2, min: 1 });
    expect(opponentGoalBounds([])).toEqual({ count: 0, min: 0 });
  });
});

describe('buildAfterRecordGame', () => {
  const roster: Player[] = [
    { id: 'p1', name: 'Lumi' },
    { id: 'p2', name: 'Eetu' },
    { id: 'p3', name: 'Helmi' },
  ];

  /** @critical a draft never counts: notStarted, isPlayed false, no score written */
  it('saves a draft as notStarted with isPlayed false and the stored score untouched', () => {
    const out = buildAfterRecordGame(game({ homeScore: 0, awayScore: 0 }), {
      events: [goal('g1', { scorerId: 'p1' }), opp('o1')],
      squadIds: ['p1'],
      roster,
      final: false,
    });
    expect(out.gameStatus).toBe('notStarted');
    expect(out.isPlayed).toBe(false);
    expect(out.homeScore).toBe(0);
    expect(out.awayScore).toBe(0);
    expect(out.gameEvents).toHaveLength(2);
    expect(out.selectedPlayerIds).toEqual(['p1']);
  });

  /** @critical Valmis: gameEnd, played, score from the goals by homeOrAway, squad written */
  it('finishes with gameEnd, isPlayed true and the score from the goals', () => {
    const out = buildAfterRecordGame(game({ homeOrAway: 'away' }), {
      events: [goal('g1', { scorerId: 'p1' }), goal('g2'), opp('o1')],
      squadIds: ['p1', 'p3'],
      roster,
      final: true,
    });
    expect(out.gameStatus).toBe('gameEnd');
    expect(out.isPlayed).toBe(true);
    expect(out.homeScore).toBe(1);
    expect(out.awayScore).toBe(2);
    expect(out.selectedPlayerIds).toEqual(['p1', 'p3']);
  });

  it('allows 0-0 when nothing was entered', () => {
    const out = buildAfterRecordGame(game(), { events: [], squadIds: ['p1', 'p2'], roster, final: true });
    expect(out).toMatchObject({ gameStatus: 'gameEnd', isPlayed: true, homeScore: 0, awayScore: 0 });
  });

  it('keeps an already recorded game recorded while it is edited (score follows the goals)', () => {
    const out = buildAfterRecordGame(game({ gameStatus: 'gameEnd', isPlayed: true, homeScore: 1 }), {
      events: [],
      squadIds: ['p1'],
      roster,
      final: false,
    });
    expect(out).toMatchObject({ gameStatus: 'gameEnd', isPlayed: true, homeScore: 0, awayScore: 0 });
  });

  it('keeps playersOnField ⊆ selected ⊆ available (Rule 3)', () => {
    const out = buildAfterRecordGame(game(), { events: [], squadIds: ['p1', 'p3'], roster, final: false });
    expect(out.playersOnField.map((p) => p.id)).toEqual(['p1']);
    expect(out.availablePlayers.map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p3']);
  });
});
