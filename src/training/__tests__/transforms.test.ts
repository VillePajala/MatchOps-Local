/**
 * Training planner app <-> Supabase row transforms (migration 071).
 * Pins the CLAUDE.md transform rules that apply: '' <-> NULL for optional text
 * (Rule 1), `??` defaults (Rules 2/8) and lossless round trips.
 * @critical
 */
import { TestFixtures } from '../../../tests/fixtures';
import {
  drillFromDb,
  drillToDb,
  trainingSessionFromDb,
  trainingSessionToDb,
  type DrillRow,
  type TrainingSessionRow,
  activeTimeRecordFromDb,
  activeTimeRecordToDb,
  type ActiveTimeRecordRow,
} from '../transforms';

const { drill, session } = TestFixtures.training;
const USER = 'user_1';

/** What the database hands back for an insert (defaults filled, edited_at stamped). */
const asDrillRow = (insert: ReturnType<typeof drillToDb>): DrillRow => ({
  age_groups: null,
  age_min: null,
  age_max: null,
  easier: null,
  harder: null,
  points_heading: null,
  player_count_min: null,
  player_count_max: null,
  focus_tags: [],
  category: 'other',
  coaching_points: [],
  description: null,
  diagram: null,
  duration_minutes: 0,
  equipment: [],
  game_type: 'soccer',
  is_favorite: false,
  source: 'own',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  edited_at: '2026-01-01T00:00:00.000Z',
  ...insert,
}) as DrillRow;

const asSessionRow = (insert: ReturnType<typeof trainingSessionToDb>): TrainingSessionRow => ({
  attendance: [],
  blocks: [],
  coach_ids: [],
  duration_minutes: null,
  linked_game_id: null,
  location: null,
  next_note: null,
  season_id: null,
  start_time: null,
  status: 'planned',
  theme: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  edited_at: '2026-01-01T00:00:00.000Z',
  ...insert,
}) as TrainingSessionRow;

describe('drill transforms', () => {
  it('round-trips a drill without loss', () => {
    const base = drill({ ageMin: 9, ageMax: 12, easier: 'Isompi alue', harder: 'Kaksi kosketusta', isFavorite: true, gameType: 'futsal' });
    // A futsal drill's drawing is on the futsal court (owner r18): the drawing carries it.
    const original = { ...base, diagram: base.diagram ? { ...base.diagram, court: 'futsal' as const } : null };
    expect(drillFromDb(asDrillRow(drillToDb(original, USER)))).toEqual(original);
  });

  /**
   * The sport travels without a migration (owner r18): drills.game_type is the drill's sport and the
   * drawing's court (JSONB) follows it on read, so an older futsal row draws on the futsal court and
   * a football drill's drawing never says futsal.
   * @critical
   */
  it('the drawing follows the drill\'s sport on read (no column, no migration)', () => {
    const base = drill({ gameType: 'futsal' });
    expect(base.diagram).toBeTruthy();
    const futsalRow = asDrillRow(drillToDb(base, USER));
    expect(drillFromDb(futsalRow)?.diagram?.court).toBe('futsal');
    const soccerRow = asDrillRow(drillToDb({ ...base, gameType: 'soccer', diagram: base.diagram ? { ...base.diagram, court: 'futsal' } : null }, USER));
    expect(drillFromDb(soccerRow)?.diagram?.court).toBeUndefined();
  });

  /**
   * Owner r19: the piece of the pitch travels in drills.diagram (JSONB), and a stored r17 / r18 eighth
   * (upright, no piece) comes back from the row already turned onto today's eighth.
   * @critical
   */
  it('the piece round-trips; a stored pre-r19 eighth is turned on read, an r19 one never', () => {
    const base = drill({ gameType: 'soccer' });
    const r19 = { ...base, diagram: { v: 2 as const, area: 'eighth' as const, areaPart: 5, players: [{ id: 'p1', x: 10, y: 20, side: 'A' as const }], objects: [], arrows: [], zones: [], texts: [] } };
    expect(drillFromDb(asDrillRow(drillToDb(r19, USER)))?.diagram).toEqual(r19.diagram);
    const oldRow = asDrillRow(drillToDb(r19, USER));
    oldRow.diagram = { v: 2, area: 'eighth', players: [{ id: 'p1', x: 10, y: 20, side: 'A' }], objects: [], arrows: [], zones: [], texts: [] } as DrillRow['diagram'];
    const read = drillFromDb(oldRow)?.diagram;
    expect(read?.areaPart).toBe(2);
    expect(read?.players[0]).toMatchObject({ x: 13.6, y: 85.3 });
  });

  /** #33: phases live inside drills.diagram (JSONB object): no column, no migration. */
  it('round-trips a phased diagram through the row', () => {
    const base = drill();
    const diagram = {
      ...base.diagram!,
      objects: [{ id: 'o1', type: 'ball' as const, x: 12, y: 12 }],
      phases: [{ at: { a1: { x: 30, y: 40 }, o1: { x: 31, y: 41 } }, arrows: [{ kind: 'pass' as const, from: [31, 41] as [number, number], to: [50, 50] as [number, number] }] }],
    };
    const original = { ...base, diagram };
    const row = drillToDb(original, USER);
    expect(row.diagram).toMatchObject({ phases: diagram.phases });
    expect(drillFromDb(asDrillRow(row))).toEqual(original);
  });

  /** Route arrows (waypoints) and pen strokes live inside drills.diagram (JSONB): no column, no migration. */
  it('round-trips route arrows and pen strokes through the row', () => {
    const base = drill();
    const diagram = {
      ...base.diagram!,
      arrows: [{ kind: 'drib' as const, from: [34, 90] as [number, number], to: [34, 10] as [number, number], via: [[40, 60], [28, 40]] as [number, number][], n: 1 }],
      drawings: [{ points: [[10, 10], [20, 14], [30, 10]] as [number, number][], color: 'yellow' as const, w: 2 as const }],
    };
    const original = { ...base, diagram };
    const row = drillToDb(original, USER);
    expect(row.diagram).toMatchObject({ arrows: diagram.arrows, drawings: diagram.drawings });
    expect(drillFromDb(asDrillRow(JSON.parse(JSON.stringify(row))))).toEqual(original);
  });

  /** Sizes ("Merkkien koko", an item's own size) live inside drills.diagram (JSONB): no column, no migration. */
  it('round-trips the drawing\'s size and the items\' own sizes through the row', () => {
    const base = drill();
    const diagram = {
      ...base.diagram!,
      itemScale: 0.75,
      players: base.diagram!.players.map((p, i) => (i === 0 ? { ...p, scale: 2 } : p)),
      objects: [{ type: 'goal_small' as const, x: 34, y: 5, scale: 1.5 }],
    };
    const original = { ...base, diagram };
    const row = drillToDb(original, USER);
    expect(row.diagram).toMatchObject({ itemScale: 0.75, objects: [{ scale: 1.5 }] });
    expect(drillFromDb(asDrillRow(JSON.parse(JSON.stringify(row))))).toEqual(original);
  });

  /** Migration 083 (#31): the age range and Helpota / Vaikeuta; none = NULL and absent on read. */
  it('round-trips the age range and the Helpota / Vaikeuta notes; none = NULL', () => {
    const original = drill({ ageMin: 6, ageMax: 9, easier: 'Isompi alue\nVapaat kosketukset', harder: 'Pienempi alue' });
    const row = drillToDb(original, USER);
    expect(row).toMatchObject({ age_min: 6, age_max: 9, easier: 'Isompi alue\nVapaat kosketukset', harder: 'Pienempi alue', age_groups: null });
    expect(drillFromDb(asDrillRow(row))).toEqual(original);

    const open = drill({ ageMin: 13 });
    const openRow = drillToDb(open, USER);
    expect(openRow).toMatchObject({ age_min: 13, age_max: null, easier: null, harder: null });
    const back = drillFromDb(asDrillRow(openRow));
    expect(back).toEqual(open);
    expect(back).not.toHaveProperty('ageMax');
    expect(back).not.toHaveProperty('easier');
    expect(back).not.toHaveProperty('harder');
    // An emptied note is written as NULL (Rule 1).
    expect(drillToDb(drill({ easier: '  ' }), USER).easier).toBeNull();
  });

  /** A row written before 083 (an own copy of a starter drill) still carries age groups: read as the range. */
  it('reads legacy age groups as the age range, and an age range wins over them', () => {
    const legacy = drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), age_groups: ['6-8', '9-11'] }));
    expect(legacy).toMatchObject({ ageMin: 6, ageMax: 11 });
    expect(legacy).not.toHaveProperty('ageGroups');
    const both = drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), age_groups: ['6-8'], age_min: 10, age_max: 12 }));
    expect(both).toMatchObject({ ageMin: 10, ageMax: 12 });
    // Unreadable groups ("U9") give no range.
    expect(drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), age_groups: ['U9'] }))).not.toHaveProperty('ageMin');
  });

  /** Migration 073. */
  it('round-trips the player count and focus tags; none = NULL / [] and absent on read', () => {
    const original = drill({ playersMin: 4, playersMax: 8, focusTags: ['passing', 'Kolmiot'] });
    const row = drillToDb(original, USER);
    expect(row).toMatchObject({ player_count_min: 4, player_count_max: 8, focus_tags: ['passing', 'Kolmiot'] });
    expect(drillFromDb(asDrillRow(row))).toEqual(original);

    const open = drill({ playersMin: 6 });
    const openRow = drillToDb(open, USER);
    expect(openRow).toMatchObject({ player_count_min: 6, player_count_max: null, focus_tags: [] });
    const back = drillFromDb(asDrillRow(openRow));
    expect(back).toEqual(open);
    expect(back).not.toHaveProperty('playersMax');
    expect(back).not.toHaveProperty('focusTags');
  });

  /** Migration 085 (O10): the technical / tactical lists; none = NULL, absent on read. */
  it('round-trips the technical and tactical lists; none = NULL and absent on read', () => {
    const rich = drill({ technicalPoints: ['Inside of the foot'], tacticalPoints: ['Third man', 'Switch play'] });
    const row = drillToDb(rich, USER);
    expect(row).toMatchObject({ technical_points: ['Inside of the foot'], tactical_points: ['Third man', 'Switch play'] });
    expect(drillFromDb(asDrillRow(row))).toEqual(rich);
    const plain = drillToDb(drill(), USER);
    expect(plain.technical_points).toBeNull();
    expect(plain.tactical_points).toBeNull();
    expect(drillToDb(drill({ technicalPoints: [] }), USER).technical_points).toBeNull();
    const back = drillFromDb(asDrillRow(plain));
    expect(back).not.toHaveProperty('technicalPoints');
    expect(back).not.toHaveProperty('tacticalPoints');
  });

  /** O10: 080's points_heading is no longer written, and an old value on a row is ignored. */
  it('never writes points_heading and ignores an old value', () => {
    expect(drillToDb(drill(), USER)).not.toHaveProperty('points_heading');
    const old = drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), points_heading: 'tactical' }));
    expect(old).toEqual(drill());
    expect(old).not.toHaveProperty('pointsHeading');
  });

  it('writes the user id, an empty description as NULL and keeps false / 0', () => {
    const row = drillToDb(drill({ description: '', isFavorite: false, durationMinutes: 0 }), USER);
    expect(row.user_id).toBe(USER);
    expect(row.description).toBeNull();
    expect(row.is_favorite).toBe(false);
    expect(row.duration_minutes).toBe(0);
    expect(row.age_groups).toBeNull();
  });

  it('keeps a null diagram as null and an empty list as []', () => {
    const row = drillToDb(drill({ diagram: null, coachingPoints: [], equipment: [] }), USER);
    expect(row.diagram).toBeNull();
    expect(row.coaching_points).toEqual([]);
    expect(row.equipment).toEqual([]);
  });

  it('reads NULL description as an empty string', () => {
    const result = drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), description: null }));
    expect(result?.description).toBe('');
  });

  /** @edge-case */
  it('returns null for a row with a blank name instead of throwing', () => {
    expect(drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), name: ' ' }))).toBeNull();
  });
});

describe('training session transforms', () => {
  it('round-trips a session with all block types and attendance', () => {
    const original = session({
      seasonId: 'season_1',
      location: 'Kenttä 2',
      theme: 'Avaukset',
      nextNote: 'More 1v1',
      durationMinutes: 60,
      linkedGameId: 'game_1',
      status: 'done',
    });
    expect(trainingSessionFromDb(asSessionRow(trainingSessionToDb(original, USER)))).toEqual(original);
  });

  it("writes '' optional text as NULL (Rule 1) and reads it back as absent", () => {
    const original = session({ seasonId: '', location: '', theme: '', nextNote: '', startTime: '' });
    const row = trainingSessionToDb(original, USER);
    expect(row).toMatchObject({
      season_id: null,
      location: null,
      theme: null,
      next_note: null,
      start_time: null,
      duration_minutes: null,
      linked_game_id: null,
    });
    const back = trainingSessionFromDb(asSessionRow(row));
    expect(back?.startTime).toBe('');
    expect(back).not.toHaveProperty('seasonId');
    expect(back).not.toHaveProperty('location');
    expect(back).not.toHaveProperty('nextNote');
  });

  it('maps the date and team columns', () => {
    const row = trainingSessionToDb(session(), USER);
    expect(row.session_date).toBe('2026-12-08');
    expect(row.team_id).toBe('team_1');
    expect(row.coach_ids).toEqual(['personnel_1']);
  });

  /** @edge-case */
  it('returns null for a row without a usable date', () => {
    const row = asSessionRow({ ...trainingSessionToDb(session(), USER), session_date: 'not-a-date' });
    expect(trainingSessionFromDb(row)).toBeNull();
  });
});

describe('active_time_records transforms (086)', () => {
  const record = {
    id: 'active_1', source: 'run' as const,
    startedAt: Date.parse('2026-12-17T16:00:00.000Z'), endedAt: Date.parse('2026-12-17T17:14:00.000Z'),
    pauses: [{ from: Date.parse('2026-12-17T16:00:00.000Z'), to: Date.parse('2026-12-17T16:03:00.000Z') }],
    sessionId: 'ts_1', teamId: 'team_1', ageGroup: 'U11', plannedMinutes: 75,
    blocks: [{ blockIndex: 1, at: Date.parse('2026-12-17T16:10:00.000Z'), name: 'Rastit', kind: 'rasti' as const }],
    createdAt: '2026-12-17T17:14:00.000Z', updatedAt: '2026-12-17T17:14:00.000Z',
  };
  const asRow = (insert: ReturnType<typeof activeTimeRecordToDb>): ActiveTimeRecordRow => ({
    created_at: '', updated_at: '', edited_at: null, source: 'clock', pauses: [], blocks: [],
    planned_minutes: null, session_id: null, team_id: null, age_group: null, ...insert,
  } as ActiveTimeRecordRow);

  it('round-trips every field (epoch ms <-> ISO timestamptz)', () => {
    const row = activeTimeRecordToDb(record, USER);
    expect(row).toMatchObject({ user_id: USER, started_at: '2026-12-17T16:00:00.000Z', ended_at: '2026-12-17T17:14:00.000Z', session_id: 'ts_1' });
    expect(activeTimeRecordFromDb(asRow(row))).toEqual(record);
  });

  it('writes absent optional text as NULL and reads NULL back as absent (Rule 1)', () => {
    const { sessionId: _s, teamId: _t, ageGroup: _a, plannedMinutes: _p, blocks: _b, ...bare } = record;
    const row = activeTimeRecordToDb({ ...bare, ageGroup: '' } as never, USER);
    expect(row).toMatchObject({ session_id: null, team_id: null, age_group: null, planned_minutes: null, blocks: [] });
    const back = activeTimeRecordFromDb(asRow(row))!;
    expect(back).not.toHaveProperty('sessionId');
    expect(back).not.toHaveProperty('ageGroup');
    expect(back).not.toHaveProperty('blocks');
  });

  /** @edge-case */
  it('returns null for a row with an unreadable time', () => {
    expect(activeTimeRecordFromDb(asRow({ ...activeTimeRecordToDb(record, USER), started_at: 'nonsense' }))).toBeNull();
  });
});
