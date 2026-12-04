import { drill, session } from '../../../tests/fixtures/training';
import {
  activityFromDrill,
  attendingPlayerIds,
  blocksTotalMinutes,
  effectiveGroups,
  freeBlock,
  localDate,
  moveBlock,
  movePlayerToGroup,
  newStationsBlock,
  newTrainingSession,
  rotationSchedule,
  setRotationMinutes,
  setStationCount,
  setStationDrill,
  splitIntoGroups,
  splitSessions,
} from '../sessionBuilder';
import { normalizeTrainingSession, type StationsBlock } from '../types';

describe('new sessions and blocks', () => {
  it('a new session is for the team, dated, planned, with no blocks', () => {
    const s = newTrainingSession('team_1', '2026-12-10', '2026-12-04T10:00:00.000Z');
    expect(s).toMatchObject({ teamId: 'team_1', date: '2026-12-10', startTime: '', status: 'planned', blocks: [], attendance: [] });
    expect(s.id).toMatch(/^ts_/);
    expect(s.durationMinutes).toBe(75);
    // What the editor builds survives the storage normalizer unchanged.
    expect(normalizeTrainingSession(s)).toEqual(s);
  });

  it('localDate is the device-local YYYY-MM-DD', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });

  /** @critical a block keeps a COPY of the drill, so a later drill edit never changes the session. */
  it('a drill block copies the name, diagram, minutes and coaching points', () => {
    const d = drill();
    const b = activityFromDrill(d);
    expect(b).toMatchObject({ type: 'activity', drillId: 'drill_1', title: 'Rondo 4v1', minutes: 12, phase: 'main' });
    expect(b.diagram).toEqual(d.diagram);
    d.coachingPoints.push('changed later');
    expect(b.coachingPoints).toEqual(['Open body shape', 'Pass to the far foot']);
    expect(activityFromDrill(drill({ category: 'warmup', durationMinutes: 0 }))).toMatchObject({ phase: 'warmup', minutes: 15 });
  });

  it('a free block has a title and no drill', () => {
    expect(freeBlock('Pelit', 20)).toMatchObject({ type: 'activity', drillId: null, title: 'Pelit', minutes: 20 });
    expect(freeBlock()).not.toHaveProperty('title');
  });
});

describe('stations', () => {
  it('a new stations block: labelled stations, one group each, minutes = stations x rotation', () => {
    const b = newStationsBlock(3, 8);
    expect(b.stations.map((s) => s.label)).toEqual(['A', 'B', 'C']);
    expect(b).toMatchObject({ groupCount: 3, rotationMinutes: 8, minutes: 24 });
    expect(newStationsBlock(9).stations).toHaveLength(4);
    expect(newStationsBlock(1).stations).toHaveLength(2);
  });

  it('station count 2-4: stations added / dropped, minutes and groups follow', () => {
    const b: StationsBlock = { ...newStationsBlock(3, 10), groups: [['p1', 'p2'], ['p3'], ['p4', 'p5']] };
    const two = setStationCount(b, 2);
    expect(two.stations.map((s) => s.label)).toEqual(['A', 'B']);
    expect(two).toMatchObject({ groupCount: 2, minutes: 20 });
    // The dropped group's players join the smallest remaining group(s).
    expect(two.groups).toEqual([['p1', 'p2', 'p5'], ['p3', 'p4']]);
    const four = setStationCount(b, 4);
    expect(four.stations.map((s) => s.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(four.groups).toEqual([['p1', 'p2'], ['p3'], ['p4', 'p5'], []]);
    expect(setStationCount(b, 7).stations).toHaveLength(4);
  });

  it('rotation minutes set the block length', () => {
    expect(setRotationMinutes(newStationsBlock(4, 5), 7)).toMatchObject({ rotationMinutes: 7, minutes: 28 });
    expect(setRotationMinutes(newStationsBlock(2), 0).rotationMinutes).toBe(1);
  });

  it('a station takes a drill copy, and can be cleared back to free', () => {
    const st = newStationsBlock(2).stations[0];
    const withDrill = setStationDrill({ ...st, coachIds: ['c1'] }, drill());
    expect(withDrill).toMatchObject({ drillId: 'drill_1', title: 'Rondo 4v1', coachIds: ['c1'], label: 'A' });
    const cleared = setStationDrill(withDrill, null);
    expect(cleared).toEqual({ id: st.id, label: 'A', coachIds: ['c1'], drillId: null });
  });

  it('splits players evenly (sizes differ by one at most)', () => {
    const groups = splitIntoGroups(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 3);
    expect(groups).toEqual([['a', 'd', 'g'], ['b', 'e'], ['c', 'f']]);
    expect(splitIntoGroups([], 2)).toEqual([[], []]);
  });

  it('moves a player from one group to another (select-and-place)', () => {
    expect(movePlayerToGroup([['a', 'b'], ['c']], 'a', 1)).toEqual([['b'], ['c', 'a']]);
    expect(movePlayerToGroup([['a'], ['c']], 'a', 5)).toEqual([['a'], ['c']]);
  });

  /** @critical groups follow attendance (plan Q6). */
  it('groups as shown leave out absent players and place newcomers in the smallest group', () => {
    const attending = attendingPlayerIds(['p1', 'p2', 'p3', 'p4', 'p5'], [
      { playerId: 'p2', status: 'absent' },
      { playerId: 'p3', status: 'late' },
      { playerId: 'p4', status: 'excused' },
    ]);
    expect(attending).toEqual(['p1', 'p3', 'p5']);
    expect(effectiveGroups({ groupCount: 2, groups: [['p1', 'p2', 'gone'], ['p3', 'p4']] }, attending)).toEqual([['p1', 'p5'], ['p3']]);
    // Not split yet: an even split of who is there.
    expect(effectiveGroups({ groupCount: 2 }, attending)).toEqual([['p1', 'p5'], ['p3']]);
  });

  it('rotation schedule: every group visits every station once, moving one on per turn', () => {
    const schedule = rotationSchedule({ stations: newStationsBlock(3).stations, rotationMinutes: 8, groupCount: 3 });
    expect(schedule.map((r) => r.startMinute)).toEqual([0, 8, 16]);
    expect(schedule.map((r) => r.stationOfGroup)).toEqual([
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
    ]);
  });
});

describe('order and totals', () => {
  it('moves a block up and down; out of range is a no-op', () => {
    expect(moveBlock(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveBlock(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveBlock(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveBlock(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });

  it('total minutes count stations as stations x rotation', () => {
    expect(blocksTotalMinutes(session().blocks)).toBe(10 + 15 + 24);
  });
});

describe('splitSessions', () => {
  const list = [
    session({ id: 'a', date: '2026-12-01' }),
    session({ id: 'b', date: '2026-12-04', startTime: '18:00' }),
    session({ id: 'c', date: '2026-12-04', startTime: '17:00' }),
    session({ id: 'd', date: '2026-12-09', teamId: 'team_2' }),
    session({ id: 'e', date: '2026-11-20' }),
  ];
  it('upcoming from today soonest first, past newest first', () => {
    const { upcoming, past } = splitSessions(list, '2026-12-04');
    expect(upcoming.map((s) => s.id)).toEqual(['c', 'b', 'd']);
    expect(past.map((s) => s.id)).toEqual(['a', 'e']);
  });
  it('only the selected team', () => {
    expect(splitSessions(list, '2026-12-04', 'team_2').upcoming.map((s) => s.id)).toEqual(['d']);
  });
});
