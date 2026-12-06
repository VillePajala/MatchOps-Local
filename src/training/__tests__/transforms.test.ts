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
} from '../transforms';

const { drill, session } = TestFixtures.training;
const USER = 'user_1';

/** What the database hands back for an insert (defaults filled, edited_at stamped). */
const asDrillRow = (insert: ReturnType<typeof drillToDb>): DrillRow => ({
  age_groups: null,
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
    const original = drill({ ageGroups: ['U9', 'U10'], isFavorite: true, gameType: 'futsal' });
    expect(drillFromDb(asDrillRow(drillToDb(original, USER)))).toEqual(original);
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

  /** Migration 080 (#9): the heading of the goals list; the default "goals" is stored as NULL. */
  it('round-trips the points heading; goals / none = NULL and absent on read', () => {
    const tactical = drill({ pointsHeading: 'tactical' });
    const row = drillToDb(tactical, USER);
    expect(row.points_heading).toBe('tactical');
    expect(drillFromDb(asDrillRow(row))).toEqual(tactical);
    expect(drillToDb(drill(), USER).points_heading).toBeNull();
    expect(drillToDb({ ...drill(), pointsHeading: 'goals' }, USER).points_heading).toBeNull();
    expect(drillFromDb(asDrillRow({ ...drillToDb(drill(), USER), points_heading: null }))).not.toHaveProperty('pointsHeading');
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
