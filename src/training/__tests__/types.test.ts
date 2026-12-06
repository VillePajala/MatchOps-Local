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
  normalizeTrainingSettings,
  sessionDurationMinutes,
  groupsBlockMinutes,
  sessionWithoutCoach,
  sessionWithoutPlayer,
  validateDrillForSave,
  validateTrainingSessionForSave,
  type GroupsBlock,
} from '../types';

const { drill, session, legacySessionRaw } = TestFixtures.training;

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

  it('refuses a session without a valid date; the team is optional (#2)', () => {
    expect(normalizeTrainingSession({ ...session(), date: '8.12.2026' })).toBeNull();
    expect(normalizeTrainingSession({ ...session(), date: '2026-13-45' })).toBeNull();
    const { teamId: _t, ...teamless } = session();
    expect(normalizeTrainingSession({ ...session(), teamId: '' })).toEqual(teamless);
    expect(normalizeTrainingSession(teamless)).toEqual(teamless);
  });

  it('keeps the expected count (0-200) and drops a bad one (#3)', () => {
    expect(normalizeTrainingSession({ ...session(), expectedCount: 30 })?.expectedCount).toBe(30);
    expect(normalizeTrainingSession({ ...session(), expectedCount: 999 })?.expectedCount).toBe(200);
    expect(normalizeTrainingSession({ ...session(), expectedCount: '30' })).not.toHaveProperty('expectedCount');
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
  it('drops unknown blocks and recomputes a groups part from its pistes', () => {
    const result = normalizeTrainingSession({
      ...session(),
      startTime: '25:00',
      status: 'postponed',
      blocks: [
        { id: 'x', type: 'video', minutes: 5 },
        { id: 'gp', type: 'groups', model: 'rotate', phase: 'main', minutes: 99, rotationMinutes: 6,
          drills: [
            { id: 'a', drillId: null, minutes: 6, coachIds: ['c', 'c'] },
            { id: 'b', drillId: null, minutes: 6, coachIds: [] },
            { title: 'no id' },
          ],
          groups: [
            { id: 'g1', name: ' Leijonat ', playerIds: ['p1', 'p2', 'p1'], coachIds: ['c'], levelId: 'lvl_1' },
            { id: 'g2', playerIds: ['p2', 'p3', 7], coachIds: [] },
            { name: 'no id' },
          ],
          grouping: 'level',
        },
      ],
    });
    expect(result?.startTime).toBe('');
    expect(result?.status).toBe('planned');
    expect(result?.blocks).toEqual([
      {
        id: 'gp',
        type: 'groups',
        model: 'rotate',
        phase: 'main',
        minutes: 12,
        rotationMinutes: 6,
        drills: [
          { id: 'a', drillId: null, minutes: 6, coachIds: ['c'] },
          { id: 'b', drillId: null, minutes: 6, coachIds: [] },
        ],
        groups: [
          { id: 'g1', name: 'Leijonat', playerIds: ['p1', 'p2'], coachIds: ['c'], levelId: 'lvl_1' },
          { id: 'g2', playerIds: ['p3'], coachIds: [] },
        ],
        grouping: 'level',
      },
    ]);
  });

  it('a model A part lasts its harjoitteet one after another; B / C pistes x rotation', () => {
    const a = normalizeTrainingSession({
      ...session(),
      blocks: [{ id: 'a', type: 'groups', model: 'same', minutes: 1, rotationMinutes: 0,
        drills: [{ id: 'd1', drillId: null, minutes: 10, coachIds: [] }, { id: 'd2', drillId: null, minutes: 15, coachIds: [] }],
        groups: [{ id: 'g', playerIds: [], coachIds: [] }] }],
    })?.blocks[0] as GroupsBlock;
    expect(a.minutes).toBe(25);
    expect(groupsBlockMinutes(a)).toBe(25);
    expect(groupsBlockMinutes({ ...a, model: 'coachMoves', rotationMinutes: 7 })).toBe(14);
  });
});

/**
 * Iteration 1 (plan section 13 #7): sessions stored before it convert on read,
 * without loss - local, cloud, backup and sync all read through this.
 * @critical
 */
describe('conversion of sessions stored before iteration 1', () => {
  it('turns the warm-up block into an ordinary harjoite holding the sections as text', () => {
    const result = normalizeTrainingSession(legacySessionRaw());
    expect(result?.blocks[0]).toEqual({
      id: 'b_warm',
      type: 'activity',
      phase: 'warmup',
      minutes: 10,
      drillId: null,
      description: 'Jog\nTwo laps\n\nBall work\n• Pairs\n• Keepers',
    });
  });

  it('keeps the activity as it was', () => {
    expect(normalizeTrainingSession(legacySessionRaw())?.blocks[1]).toEqual(session().blocks[1]);
  });

  it('turns the stations block into a groups part, model B, keeping pistes, coaches, rotation and groups', () => {
    const part = normalizeTrainingSession(legacySessionRaw())?.blocks[2] as GroupsBlock;
    expect(part).toEqual({
      id: 'b_st',
      type: 'groups',
      model: 'rotate',
      phase: 'main',
      minutes: 24,
      rotationMinutes: 8,
      drills: [
        { id: 's1', drillId: null, title: 'Finishing', minutes: 8, coachIds: ['personnel_1'] },
        { id: 's2', drillId: 'drill_1', title: 'Rondo 4v1', minutes: 8, coachIds: [] },
        { id: 's3', drillId: null, title: '1v1', minutes: 8, coachIds: ['personnel_2'] },
      ],
      groups: [
        { id: 'b_st-g1', playerIds: ['p1', 'p2'], coachIds: [] },
        { id: 'b_st-g2', playerIds: ['p3'], coachIds: [] },
        { id: 'b_st-g3', playerIds: ['p4', 'p5'], coachIds: [] },
      ],
    });
  });

  it('keeps the attendance and the team, and gives the same result every read (stable ids)', () => {
    const once = normalizeTrainingSession(legacySessionRaw());
    expect(once?.attendance).toEqual([
      { playerId: 'p1', status: 'present' },
      { playerId: 'p2', status: 'absent' },
    ]);
    expect(once?.teamId).toBe('team_1');
    expect(normalizeTrainingSession(legacySessionRaw())).toEqual(once);
    // Written back in the new shape, it reads the same again.
    expect(normalizeTrainingSession(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it('a stations block without stored groups gets empty groups (split evenly on the day)', () => {
    const raw = legacySessionRaw();
    const blocks = raw.blocks as Record<string, unknown>[];
    const { groups: _g, ...noGroups } = blocks[2];
    const part = normalizeTrainingSession({ ...raw, blocks: [noGroups] })?.blocks[0] as GroupsBlock;
    expect(part.groups.map((g) => g.playerIds)).toEqual([[], [], []]);
  });

  it('an old station coach as a single value reads as a list', () => {
    const raw = legacySessionRaw();
    const blocks = raw.blocks as Record<string, unknown>[];
    const st = { ...blocks[2], stations: [{ id: 'a', drillId: null, coachIds: 'c2' }, { id: 'b', drillId: null, coachId: 'c1', coachIds: ['c1', 'c3'] }] };
    const part = normalizeTrainingSession({ ...raw, blocks: [st] })?.blocks[0] as GroupsBlock;
    expect(part.drills.map((d) => d.coachIds)).toEqual([['c2'], ['c1', 'c3']]);
  });
});

describe('normalizeTrainingSettings', () => {
  it('keeps levels, the player levels that point at a level, and the attendance switch', () => {
    expect(
      normalizeTrainingSettings({
        attendanceEnabled: true,
        levels: [{ id: 'k', name: ' Kilpa ' }, { id: 'h', name: 'Harraste' }, { id: 'k', name: 'dup' }, { name: 'no id' }],
        playerLevels: { p1: 'k', p2: 'h', p3: 'gone', p4: 5 },
      }),
    ).toEqual({
      attendanceEnabled: true,
      levels: [{ id: 'k', name: 'Kilpa' }, { id: 'h', name: 'Harraste' }],
      playerLevels: { p1: 'k', p2: 'h' },
    });
  });

  it('is undefined for nothing usable', () => {
    expect(normalizeTrainingSettings(null)).toBeUndefined();
    expect(normalizeTrainingSettings({})).toBeUndefined();
    expect(normalizeTrainingSettings('x')).toBeUndefined();
    expect(normalizeTrainingSettings({ attendanceEnabled: false })).toEqual({ attendanceEnabled: false });
  });
});

describe('cascades', () => {
  it('a deleted player leaves the attendance and every group', () => {
    const s = normalizeTrainingSession(legacySessionRaw())!;
    const next = sessionWithoutPlayer(s, 'p1')!;
    expect(next.attendance.map((a) => a.playerId)).toEqual(['p2']);
    expect((next.blocks[2] as GroupsBlock).groups[0].playerIds).toEqual(['p2']);
    expect(sessionWithoutPlayer(s, 'nobody')).toBeNull();
  });

  it('a deleted coach leaves the session, the pistes and the groups', () => {
    const base = normalizeTrainingSession(legacySessionRaw())!;
    const part = base.blocks[2] as GroupsBlock;
    const s = { ...base, blocks: [{ ...part, groups: part.groups.map((g, i) => (i === 0 ? { ...g, coachIds: ['personnel_1'] } : g)) }] };
    const next = sessionWithoutCoach(s, 'personnel_1')!;
    const p = next.blocks[0] as GroupsBlock;
    expect(next.coachIds).toEqual([]);
    expect(p.drills[0].coachIds).toEqual([]);
    expect(p.groups[0].coachIds).toEqual([]);
    expect(sessionWithoutCoach(s, 'nobody')).toBeNull();
  });
});

describe('durations and ordering', () => {
  it('sums the blocks unless the coach overrides the total', () => {
    expect(sessionDurationMinutes(session())).toBe(10 + 15 + 24);
    expect(sessionDurationMinutes(session({ durationMinutes: 75 }))).toBe(75);
  });

  it('a groups part (B) lasts pistes x rotation minutes', () => {
    const block = session().blocks[2] as GroupsBlock;
    expect(groupsBlockMinutes(block)).toBe(24);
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

  it('refuses a bad date; a session without a team saves (#2)', () => {
    expect(() => validateTrainingSessionForSave(session({ teamId: undefined }))).not.toThrow();
    expect(() => validateTrainingSessionForSave(session({ date: '2026-12' }))).toThrow(ValidationError);
    expect(() => validateTrainingSessionForSave(session())).not.toThrow();
  });
});
