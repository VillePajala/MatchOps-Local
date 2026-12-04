/**
 * Training planner data model: normalizers (tolerant reads), save validation
 * and the duration / ordering helpers.
 */
import { TestFixtures } from '../../../tests/fixtures';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import {
  compareTrainingSessions,
  isInTrainingRange,
  normalizeDrill,
  normalizeDrillDiagram,
  normalizeTrainingSession,
  sessionDurationMinutes,
  stationsBlockMinutes,
  validateDrillForSave,
  validateTrainingSessionForSave,
  type StationsBlock,
} from '../types';

const { drill, session } = TestFixtures.training;

describe('normalizeDrill', () => {
  it('keeps a valid drill unchanged', () => {
    expect(normalizeDrill(drill())).toEqual(drill());
  });

  it('refuses a record without id or name', () => {
    expect(normalizeDrill({ ...drill(), name: '   ' })).toBeNull();
    expect(normalizeDrill({ ...drill(), id: '' })).toBeNull();
    expect(normalizeDrill(null)).toBeNull();
    expect(normalizeDrill([drill()])).toBeNull();
  });

  /** @edge-case */
  it('defaults unknown or missing fields instead of failing', () => {
    const result = normalizeDrill({
      id: 'd',
      name: ' Passing ',
      category: 'juggling',
      durationMinutes: -5,
      coachingPoints: ['ok', 3, '', null],
      equipment: [{ type: 'balls' }, { quantity: 3 }, 'x'],
      diagram: { v: 2 },
      gameType: 'beach',
      isFavorite: 'yes',
      source: 'starter',
    });
    expect(result).toEqual({
      id: 'd',
      name: 'Passing',
      category: 'other',
      durationMinutes: 0,
      description: '',
      coachingPoints: ['ok'],
      equipment: [{ type: 'balls', quantity: 1 }],
      diagram: null,
      gameType: 'soccer',
      isFavorite: false,
      source: 'starter',
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
    });
  });

  it('accepts a club source and drops a malformed one', () => {
    expect(normalizeDrill({ ...drill(), source: 'club:pepo-bank' })?.source).toBe('club:pepo-bank');
    expect(normalizeDrill({ ...drill(), source: 'club:' })?.source).toBe('own');
  });
});

describe('normalizeDrillDiagram', () => {
  /** @edge-case */
  it('clamps coordinates to the pitch and drops invalid items', () => {
    const result = normalizeDrillDiagram({
      v: 1,
      area: 'stadium',
      players: [
        { id: 'p', x: -4, y: 140, side: 'A' },
        { id: 'q', x: 1, y: 1, side: 'C' },
      ],
      objects: [{ type: 'ladder', x: 1, y: 1 }, { type: 'ball', x: 70, y: 50 }],
      arrows: [{ kind: 'shot', from: [0, 0], to: [1, 1] }, { kind: 'run', from: [0, 0], to: [1] }, { kind: 'drib', from: [1, 2], to: [3, 4] }],
      zones: [{ kind: 'ellipse', cx: 1 }, { kind: 'rect', x: 1, y: 1, w: 0, h: 5 }],
    });
    expect(result).toEqual({
      v: 1,
      area: 'full',
      players: [{ id: 'p', x: 0, y: 100, side: 'A' }],
      objects: [{ type: 'ball', x: 68, y: 50 }],
      arrows: [{ kind: 'drib', from: [1, 2], to: [3, 4] }],
      zones: [],
    });
  });

  it('returns null for an unknown version', () => {
    expect(normalizeDrillDiagram({ v: 99, players: [] })).toBeNull();
  });
});

describe('normalizeTrainingSession', () => {
  it('keeps a valid session unchanged', () => {
    expect(normalizeTrainingSession(session())).toEqual(session());
  });

  it('refuses a session without a team or a valid date', () => {
    expect(normalizeTrainingSession({ ...session(), teamId: '' })).toBeNull();
    expect(normalizeTrainingSession({ ...session(), date: '8.12.2026' })).toBeNull();
    expect(normalizeTrainingSession({ ...session(), date: '2026-13-45' })).toBeNull();
  });

  /**
   * Attendance is children's data: only the four statuses survive, and nothing
   * else is kept per child (no free-text note).
   * @critical
   */
  it('keeps only the four attendance statuses and no extra fields per child', () => {
    const result = normalizeTrainingSession({
      ...session(),
      attendance: [
        { playerId: 'p1', status: 'present', note: 'knee hurts' },
        { playerId: 'p2', status: 'injured' },
        { playerId: 'p1', status: 'absent' },
        { playerId: 'p3', status: 'excused' },
      ],
    });
    expect(result?.attendance).toEqual([
      { playerId: 'p1', status: 'present' },
      { playerId: 'p3', status: 'excused' },
    ]);
  });

  /** @edge-case */
  it('drops unknown blocks and recomputes a stations block from its stations', () => {
    const result = normalizeTrainingSession({
      ...session(),
      startTime: '25:00',
      status: 'postponed',
      blocks: [
        { id: 'x', type: 'video', minutes: 5 },
        { id: 'st', type: 'stations', phase: 'main', minutes: 99, rotationMinutes: 6, stations: [
          { id: 'a', label: 'A', drillId: null, coachIds: ['c', 'c'] },
          { id: 'b', label: 'B', drillId: null, coachIds: [] },
          { label: 'no id' },
        ] },
      ],
    });
    expect(result?.startTime).toBe('');
    expect(result?.status).toBe('planned');
    expect(result?.blocks).toEqual([
      {
        id: 'st',
        type: 'stations',
        phase: 'main',
        minutes: 12,
        rotationMinutes: 6,
        groupCount: 2,
        stations: [
          { id: 'a', label: 'A', drillId: null, coachIds: ['c'] },
          { id: 'b', label: 'B', drillId: null, coachIds: [] },
        ],
      },
    ]);
  });

  /** @edge-case a station has none, one or more coaches; an old single coach reads as a list. */
  it('reads station coaches as a list, migrating an old single-coach value', () => {
    const result = normalizeTrainingSession({
      ...session(),
      blocks: [
        {
          id: 'st', type: 'stations', phase: 'main', minutes: 0, rotationMinutes: 5,
          stations: [
            { id: 'a', label: 'A', drillId: null, coachId: 'c1' },
            { id: 'b', label: 'B', drillId: null, coachIds: 'c2' },
            { id: 'c', label: 'C', drillId: null, coachIds: ['c1', 'c2', 'c1'] },
            { id: 'd', label: 'D', drillId: null },
          ],
        },
      ],
    });
    const stations = result?.blocks[0].type === 'stations' ? result.blocks[0].stations : [];
    expect(stations.map((s) => s.coachIds)).toEqual([['c1'], ['c2'], ['c1', 'c2'], []]);
  });

  /** @edge-case station groups live inside the block JSON (no migration). */
  it('keeps station groups: one group per station at most, each player in one group only', () => {
    const result = normalizeTrainingSession({
      ...session(),
      blocks: [
        {
          id: 'st', type: 'stations', phase: 'main', minutes: 0, rotationMinutes: 5, groupCount: 3,
          stations: [
            { id: 'a', label: 'A', drillId: null, coachIds: [] },
            { id: 'b', label: 'B', drillId: null, coachIds: [] },
            { id: 'c', label: 'C', drillId: null, coachIds: [] },
          ],
          groups: [['p1', 'p2', 'p1'], ['p2', 'p3', 7], 'junk', ['p9']],
        },
      ],
    });
    expect(result?.blocks[0]).toMatchObject({ groupCount: 3, groups: [['p1', 'p2'], ['p3'], []] });
    // No groups stored = none invented.
    expect(normalizeTrainingSession(session())?.blocks[2]).not.toHaveProperty('groups');
  });
});

describe('durations and ordering', () => {
  it('sums the blocks unless the coach overrides the total', () => {
    expect(sessionDurationMinutes(session())).toBe(10 + 15 + 24);
    expect(sessionDurationMinutes(session({ durationMinutes: 75 }))).toBe(75);
  });

  it('a stations block lasts stations x rotation minutes', () => {
    const block = session().blocks[2] as StationsBlock;
    expect(stationsBlockMinutes(block)).toBe(24);
  });

  it('filters by an inclusive date range', () => {
    expect(isInTrainingRange('2026-12-08', { from: '2026-12-08', to: '2026-12-08' })).toBe(true);
    expect(isInTrainingRange('2026-12-07', { from: '2026-12-08' })).toBe(false);
    expect(isInTrainingRange('2026-12-09', { to: '2026-12-08' })).toBe(false);
    expect(isInTrainingRange('2026-12-09')).toBe(true);
  });

  it('orders by date, then start time with an unset time last', () => {
    const list = [
      session({ id: 'c', date: '2026-12-09', startTime: '' }),
      session({ id: 'b', date: '2026-12-09', startTime: '18:00' }),
      session({ id: 'a', date: '2026-12-08', startTime: '19:00' }),
    ].sort(compareTrainingSessions);
    expect(list.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('save validation', () => {
  it('refuses an empty drill name and a starter drill', () => {
    expect(() => validateDrillForSave(drill({ name: ' ' }))).toThrow(ValidationError);
    expect(() => validateDrillForSave(drill({ source: 'starter' }))).toThrow('Starter drills are read-only');
    expect(() => validateDrillForSave(drill())).not.toThrow();
  });

  it('refuses a session without a team or with a bad date', () => {
    expect(() => validateTrainingSessionForSave(session({ teamId: '' }))).toThrow('needs a team');
    expect(() => validateTrainingSessionForSave(session({ date: '2026-12' }))).toThrow(ValidationError);
    expect(() => validateTrainingSessionForSave(session())).not.toThrow();
  });
});
